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
  exportDeviceSnapshotToSyncDir,
  inspectStatusLineConfig,
  installStatusLineCollector,
  parseSignedInEmail,
  pullFromSyncDir,
  removeStatusLineCollector,
  writeStore,
  writeSyncConfig,
} from '../src/core/storage.mjs';

test('maskEmail protects sensitive local part while keeping domain', () => {
  assert.equal(maskEmail('developer@example.com'), 'deve***r@example.com');
  assert.equal(maskEmail('alice@gmail.com'), 'al***e@gmail.com');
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

test('OneDrive multi-device sync merges per-bucket by newest observedAt without leaking plaintext email', () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-home-'));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-work-'));
  const syncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-onedrive-'));

  try {
    writeSyncConfig(homeDir, { syncDir, deviceName: '家里电脑', deviceId: 'home-pc', maskEmailInSync: true });
    writeSyncConfig(workDir, { syncDir, deviceName: '公司电脑', deviceId: 'work-pc', maskEmailInSync: true });

    // Home PC records Account #1 at 10:00 (80% remaining)
    const homeStore = createInitialStore();
    homeStore.accounts[0].email = 'user.one@gmail.com';
    homeStore.accounts[0].buckets.gemini_5h = {
      remainingFraction: 0.8,
      remainingAmount: null,
      resetTime: '2026-12-12T15:00:00.000Z',
      disabled: false,
      observedAt: '2026-12-12T10:00:00.000Z',
      source: 'cli_usage',
    };
    homeStore.accounts[0].lastObservedAt = '2026-12-12T10:00:00.000Z';
    writeStore(homeDir, homeStore);

    // Verify synced file does NOT contain plaintext email
    const homeSnapText = fs.readFileSync(path.join(syncDir, 'snapshot-home-pc.json'), 'utf8');
    assert.equal(homeSnapText.includes('user.one@gmail.com'), false);
    assert.equal(homeSnapText.includes('user***e@gmail.com'), true);

    // Work PC later uses Account #1 at 11:00 (30% remaining) and Account #2 at 11:05 (65% weekly)
    const workStore = createInitialStore();
    workStore.accounts[0].email = 'user.one@gmail.com';
    workStore.accounts[0].buckets.gemini_5h = {
      remainingFraction: 0.3,
      remainingAmount: null,
      resetTime: '2026-12-12T15:00:00.000Z',
      disabled: false,
      observedAt: '2026-12-12T11:00:00.000Z',
      source: 'statusline',
    };
    workStore.accounts[0].lastObservedAt = '2026-12-12T11:00:00.000Z';
    workStore.accounts[1].email = 'user.two@gmail.com';
    workStore.accounts[1].buckets.gemini_weekly = {
      remainingFraction: 0.65,
      remainingAmount: null,
      resetTime: '2026-12-18T00:00:00.000Z',
      disabled: false,
      observedAt: '2026-12-12T11:05:00.000Z',
      source: 'manual',
    };
    workStore.accounts[1].lastObservedAt = '2026-12-12T11:05:00.000Z';
    writeStore(workDir, workStore);

    // Home PC pulls from OneDrive sync folder
    const { store: merged, syncSummary } = pullFromSyncDir(homeDir);
    assert.equal(syncSummary.peerFiles, 1);
    assert.equal(syncSummary.mergedBuckets, 2);

    const a1 = merged.accounts.find((a) => a.email === 'user.one@gmail.com');
    assert.ok(a1, 'Home PC plaintext email must be preserved and matched via emailHash');
    assert.equal(a1.buckets.gemini_5h.remainingFraction, 0.3);
    assert.equal(a1.buckets.gemini_5h.sourceDevice, '公司电脑');

    const a2 = merged.accounts.find((a) => a.buckets?.gemini_weekly?.remainingFraction === 0.65);
    assert.ok(a2);
    assert.equal(a2.buckets.gemini_weekly.sourceDevice, '公司电脑');

    // Pulling again on Work PC must NOT downgrade 11:00 (0.3) back to Home PC's older 10:00 (0.8)
    const { store: workAfter } = pullFromSyncDir(workDir);
    assert.equal(workAfter.accounts[0].buckets.gemini_5h.remainingFraction, 0.3);
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(syncDir, { recursive: true, force: true });
  }
});

test('real agy usage --json command.data.groups payload (with 3p-* and no email) parses all 4 buckets cleanly', () => {
  const realPayload = {
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.083287, reset_time: '2026-12-19T05:16:31Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.914216, reset_time: '2026-12-16T20:52:44Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.522801, reset_time: '2026-12-19T08:20:58Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 1 },
            ],
          },
        ],
      },
    },
  };

  const obs = extractSanitizedObservation(realPayload, 'cli_usage', '2026-12-16T15:54:00.000Z');
  assert.equal(obs.email, null);
  assert.equal(Object.keys(obs.buckets).length, 4);
  assert.equal(obs.buckets.gemini_weekly.remainingFraction, 0.083287);
  assert.equal(obs.buckets.gemini_5h.remainingFraction, 0.914216);
  assert.equal(obs.buckets.claude_gpt_weekly.remainingFraction, 0.522801);
  assert.equal(obs.buckets.claude_gpt_5h.remainingFraction, 1);

  // Merging without email defaults cleanly to first account (or explicit targetAccountId) without throwing
  const store = createInitialStore();
  const { store: merged, account, updatedCount } = mergeObservationIntoStore(store, obs);
  assert.equal(updatedCount, 4);
  assert.equal(account.id, 'acct-1');
  assert.equal(merged.accounts[0].buckets.claude_gpt_5h.remainingFraction, 1);
  assert.equal(merged.accounts[0].buckets.gemini_weekly.remainingFraction, 0.083287);
});

test('Chinese device names produce distinct non-colliding deviceIds', () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-cn-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-cn-b-'));
  try {
    const cfgA = writeSyncConfig(dirA, { syncDir: dirA, deviceName: '家里电脑' });
    const cfgB = writeSyncConfig(dirB, { syncDir: dirB, deviceName: '公司电脑' });
    assert.notEqual(cfgA.deviceId, 'device');
    assert.notEqual(cfgB.deviceId, 'device');
    assert.notEqual(cfgA.deviceId, cfgB.deviceId);
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('auto-sync-hook.cjs returns allow quickly and respects throttle without blocking', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-hook-'));
  try {
    writeSyncConfig(tmpDir, {
      syncDir: null,
      autoSyncEnabled: true,
      autoSyncIntervalMin: 5,
      lastAutoSyncAt: new Date().toISOString(), // recently synced -> throttled
    });
    const hookPath = path.resolve('plugin/scripts/auto-sync-hook.cjs');
    const out = execFileSync(process.execPath, [hookPath, '--data-dir', tmpDir], {
      input: JSON.stringify({ hookEventName: 'Stop', fullyIdle: true }),
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out.trim());
    assert.equal(parsed.decision, 'allow');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseSignedInEmail extracts email from official agy login --status output', () => {
  assert.equal(parseSignedInEmail('Signed in as developer@gmail.com (Google OAuth).\n'), 'developer@gmail.com');
  assert.equal(parseSignedInEmail('Not signed in.'), null);
});
