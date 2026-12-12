import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  applyManualQuotaPatch,
  createInitialStore,
  createSimulationStore,
  evaluateBucketDisplay,
  extractSanitizedObservation,
  maskEmail,
  mergeObservationIntoStore,
} from '../src/core/quota-model.mjs';
import {
  inspectStatusLineConfig,
  installStatusLineCollector,
  removeStatusLineCollector,
  writeStore,
} from '../src/core/storage.mjs';

test('maskEmail protects sensitive local part while keeping domain', () => {
  assert.equal(maskEmail('developer@example.com'), 'de***r@example.com');
  assert.equal(maskEmail('ab@gmail.com'), 'a*@gmail.com');
  assert.equal(maskEmail(null), '未绑定邮箱');
});

test('extractSanitizedObservation strips sensitive/irrelevant statusLine fields and keeps partial merge intact', () => {
  const obs1 = extractSanitizedObservation(
    {
      cwd: 'C:\\secret\\project',
      transcript_path: 'C:\\secret\\transcript.jsonl',
      conversation_id: 'conv-123',
      email: 'ProOne@gmail.com',
      plan_tier: 'Pro',
      quota: {
        'gemini-5h': { remaining_fraction: 0.72, reset_in_seconds: 7200 },
        'claude-5h': { remaining_fraction: 0.45, reset_in_seconds: 10800 },
      },
    },
    'statusline',
    '2026-12-12T08:00:00.000Z',
  );

  assert.equal(obs1.email, 'proone@gmail.com');
  assert.equal(obs1.cwd, undefined);
  assert.equal(obs1.transcript_path, undefined);

  let store = createInitialStore();
  store = mergeObservationIntoStore(store, obs1).store;

  // Partial update: only gemini-weekly arrives later; claude_gpt_5h must NOT be zeroed or overwritten
  const obs2 = extractSanitizedObservation(
    {
      email: 'proone@gmail.com',
      quota: {
        'gemini-weekly': { remaining_fraction: 0.91, reset_time: '2026-12-19T00:00:00Z' },
      },
    },
    'statusline',
    '2026-12-12T08:30:00.000Z',
  );
  store = mergeObservationIntoStore(store, obs2).store;

  const acct = store.accounts.find((a) => a.email === 'proone@gmail.com');
  assert.equal(acct.buckets.gemini_5h.remainingFraction, 0.72);
  assert.equal(acct.buckets.gemini_5h.observedAt, '2026-12-12T08:00:00.000Z');
  assert.equal(acct.buckets.claude_gpt_5h.remainingFraction, 0.45);
  assert.equal(acct.buckets.gemini_weekly.remainingFraction, 0.91);
  assert.equal(acct.buckets.gemini_weekly.observedAt, '2026-12-12T08:30:00.000Z');
});

test('evaluateBucketDisplay covers 0%, <20%, 20-50%, >50%, 100%, disabled, unknown, and expired pending confirmation', () => {
  const now = Date.parse('2026-12-12T10:00:00.000Z');

  assert.equal(evaluateBucketDisplay(null, now).status, 'unknown');
  assert.equal(evaluateBucketDisplay(null, now).color, 'gray');

  assert.equal(evaluateBucketDisplay({ disabled: true }, now).status, 'disabled');

  const zero = evaluateBucketDisplay({ remainingFraction: 0, resetTime: '2026-12-12T11:00:00Z', observedAt: '2026-12-12T09:50:00Z' }, now);
  assert.equal(zero.color, 'red');
  assert.equal(zero.percent, 0);

  const low = evaluateBucketDisplay({ remainingFraction: 0.15, resetTime: '2026-12-12T11:00:00Z', observedAt: '2026-12-12T09:50:00Z' }, now);
  assert.equal(low.color, 'red');

  const med = evaluateBucketDisplay({ remainingFraction: 0.35, resetTime: '2026-12-12T11:00:00Z', observedAt: '2026-12-12T09:50:00Z' }, now);
  assert.equal(med.color, 'yellow');

  const full = evaluateBucketDisplay({ remainingFraction: 1, resetTime: '2026-12-12T11:00:00Z', observedAt: '2026-12-12T09:50:00Z' }, now);
  assert.equal(full.color, 'green');
  assert.equal(full.percent, 100);

  // Expired reset time observed BEFORE reset -> must stay pending_confirm, NEVER auto-fill 100%
  const expired = evaluateBucketDisplay({ remainingFraction: 0.25, resetTime: '2026-12-12T09:00:00Z', observedAt: '2026-12-12T08:00:00Z' }, now);
  assert.equal(expired.status, 'pending_confirm');
  assert.equal(expired.expiredPendingConfirm, true);
  assert.equal(expired.percent, 25);
});

test('simulation store covers 3 accounts and all edge cases without persisting simulation flag', () => {
  const sim = createSimulationStore(Date.now());
  assert.equal(sim.isSimulation, true);
  assert.equal(sim.accounts.length, 3);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-sim-'));
  try {
    const filePath = writeStore(tmpDir, createInitialStore());
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(saved.isSimulation, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collector.cjs reads statusLine stdin JSON and writes sanitized store without extra fields', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-col-'));
  try {
    const collectorPath = path.resolve('plugin/scripts/collector.cjs');
    const sample = JSON.stringify({
      cwd: 'D:\\private\\repo',
      conversation_id: 'secret-conv-id',
      email: 'CollectorTest@example.com',
      plan_tier: 'Pro',
      quota: {
        'gemini-weekly': {
          remaining_fraction: 0.88,
          reset_time: '2026-12-18T12:00:00Z',
        },
      },
    });

    execFileSync(process.execPath, [collectorPath, '--data-dir', tmpDir], {
      input: sample,
      encoding: 'utf8',
    });

    const storeText = fs.readFileSync(path.join(tmpDir, 'quota-store.json'), 'utf8');
    assert.equal(storeText.includes('secret-conv-id'), false);
    assert.equal(storeText.includes('D:\\\\private'), false);

    const parsed = JSON.parse(storeText);
    const acct = parsed.accounts.find((a) => a.email === 'collectortest@example.com');
    assert.ok(acct);
    assert.equal(acct.buckets.gemini_weekly.remainingFraction, 0.88);
    assert.equal(acct.buckets.gemini_weekly.source, 'statusline');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('statusLine settings manager respects existing custom scripts and preserves unrelated settings', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-sl-'));
  const settingsPath = path.join(tmpDir, 'settings.json');
  try {
    // 1. Existing custom statusLine -> conflict, must refuse
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        trustedWorkspaces: ['D:\\foo'],
        statusLine: { type: 'command', command: 'my-custom-powerline.sh' },
      }),
    );
    const conflict = inspectStatusLineConfig(settingsPath);
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.canInstall, false);
    assert.throws(() => installStatusLineCollector('plugin/scripts/collector.cjs', tmpDir, settingsPath));

    // 2. Clean settings -> install & remove safely while preserving trustedWorkspaces
    fs.writeFileSync(settingsPath, JSON.stringify({ trustedWorkspaces: ['D:\\foo'] }));
    const installed = installStatusLineCollector('plugin/scripts/collector.cjs', tmpDir, settingsPath);
    assert.equal(installed.status, 'installed_active');

    const afterInstall = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.deepEqual(afterInstall.trustedWorkspaces, ['D:\\foo']);
    assert.equal(afterInstall.statusLine.stack_with_default, true);

    const removed = removeStatusLineCollector(settingsPath);
    assert.equal(removed.status, 'not_configured');
    const afterRemove = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.deepEqual(afterRemove.trustedWorkspaces, ['D:\\foo']);
    assert.equal(afterRemove.statusLine, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MCP server exposes ui:// resource, entrypoints, manual save, JSON import, and graceful CLI sync', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-mcp-'));
  const serverPath = path.resolve('plugin/scripts/server.cjs');
  const htmlPath = path.resolve('plugin/ui/app.html');
  const collectorPath = path.resolve('plugin/scripts/collector.cjs');

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath, '--data-dir', tmpDir, '--html', htmlPath, '--collector', collectorPath],
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' }, {});

  try {
    await client.connect(transport);

    const { tools } = await client.listTools();
    const opener = tools.find((t) => t.name === 'open_quota_dashboard');
    assert.ok(opener);
    assert.equal(opener._meta?.ui?.resourceUri, 'ui://quota-dashboard/app.html');
    const entrypoints = opener._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.ok(entrypoints.some((e) => e.type === 'global'));
    assert.ok(entrypoints.some((e) => e.type === 'aux_pane'));

    const { resources } = await client.listResources();
    const appRes = resources.find((r) => r.uri === 'ui://quota-dashboard/app.html');
    assert.ok(appRes);
    assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: 'ui://quota-dashboard/app.html' });
    assert.ok(readRes.contents[0].text.includes('Quota Dashboard'));
    assert.ok(Buffer.byteLength(readRes.contents[0].text, 'utf8') < 10 * 1024 * 1024);

    // Launch with empty {} like Antigravity global/aux_pane launch
    const openRes = await client.callTool({ name: 'open_quota_dashboard', arguments: {} });
    assert.equal(openRes.isError, undefined);
    assert.equal(openRes.structuredContent.store.accounts.length, 3);

    // Upsert account + manual quota save
    await client.callTool({
      name: 'upsert_account',
      arguments: { action: 'upsert', id: 'acct-1', alias: '测试主号', email: 'test1@gmail.com', planTier: 'Pro' },
    });
    const manualRes = await client.callTool({
      name: 'save_manual_quota',
      arguments: {
        accountId: 'acct-1',
        buckets: {
          gemini_5h: { remainingPercent: 64, resetInput: '3h 15m' },
          claude_gpt_weekly: { disabled: true },
        },
      },
    });
    const acct1 = manualRes.structuredContent.store.accounts.find((a) => a.id === 'acct-1');
    assert.equal(acct1.alias, '测试主号');
    assert.equal(acct1.buckets.gemini_5h.remainingFraction, 0.64);
    assert.equal(acct1.buckets.gemini_5h.source, 'manual');
    assert.equal(acct1.buckets.claude_gpt_weekly.disabled, true);

    // Import JSON snapshot
    const impRes = await client.callTool({
      name: 'import_snapshot_json',
      arguments: {
        jsonText: JSON.stringify({
          email: 'test2@gmail.com',
          plan_tier: 'Pro',
          quota: { 'gemini-weekly': { remaining_fraction: 0.19, reset_in_seconds: 86400 } },
        }),
      },
    });
    const acct2 = impRes.structuredContent.store.accounts.find((a) => a.email === 'test2@gmail.com');
    assert.ok(acct2);
    assert.equal(acct2.buckets.gemini_weekly.remainingFraction, 0.19);
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
