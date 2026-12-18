#!/usr/bin/env node
/**
 * Quota Dashboard MCP Server (stdio)
 * Implements the MCP Apps protocol (ui:// resource + global/aux_pane entrypoints)
 * with strictly local storage under PLUGIN_DATA and read-only official CLI integration.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  CANONICAL_BUCKETS,
  applyManualQuotaPatch,
  createEmptyAccount,
  createInitialStore,
  evaluateBucketDisplay,
  importAnySnapshotIntoStore,
  maskEmail,
} from './core/quota-model.mjs';
import {
  detectSignedInEmail,
  detectSuggestedOneDriveDir,
  exportDeviceSnapshotToSyncDir,
  getCliSettingsPath,
  getStorePath,
  inspectStatusLineConfig,
  installStatusLineCollector,
  pullFromSyncDir,
  readStore,
  readSyncConfig,
  recordObservation,
  removeStatusLineCollector,
  resolveAgyExecutable,
  resolveDataDir,
  writeStore,
  writeSyncConfig,
} from './core/storage.mjs';

const execFileAsync = promisify(execFile);

const APP_URI = 'ui://quota-dashboard/app.html';

function parseCliArgs(argv) {
  let dataDir = null;
  let htmlPath = null;
  let collectorPath = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (a.startsWith('--data-dir=')) {
      dataDir = a.slice('--data-dir='.length);
    } else if (a === '--html' && argv[i + 1]) {
      htmlPath = argv[++i];
    } else if (a.startsWith('--html=')) {
      htmlPath = a.slice('--html='.length);
    } else if (a === '--collector' && argv[i + 1]) {
      collectorPath = argv[++i];
    } else if (a.startsWith('--collector=')) {
      collectorPath = a.slice('--collector='.length);
    }
  }
  return { dataDir, htmlPath, collectorPath };
}

const cliArgs = parseCliArgs(process.argv.slice(2));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || path.resolve(path.dirname(process.argv[1] || '.'), '..');
const DATA_DIR = resolveDataDir(cliArgs.dataDir);
const HTML_PATH =
  process.env.QUOTA_DASHBOARD_HTML ||
  cliArgs.htmlPath ||
  path.join(PLUGIN_ROOT, 'ui', 'app.html');
const COLLECTOR_PATH =
  cliArgs.collectorPath || path.join(PLUGIN_ROOT, 'scripts', 'collector.cjs');

function getUiPrefsPath(dataDir) {
  return path.join(dataDir, 'ui-prefs.json');
}

function readUiPrefs(dataDir) {
  try {
    const raw = fs.readFileSync(getUiPrefsPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw);
    const uiLang = parsed?.uiLang === 'en' || parsed?.uiLang === 'zh' ? parsed.uiLang : null;
    return { uiLang };
  } catch {
    return { uiLang: null };
  }
}

function writeUiPrefs(dataDir, patch) {
  fs.mkdirSync(dataDir, { recursive: true });
  const next = { ...readUiPrefs(dataDir), ...patch };
  fs.writeFileSync(getUiPrefsPath(dataDir), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function buildStatePayload(extra = {}) {
  const pulled = extra.store
    ? { store: extra.store, syncSummary: pullFromSyncDir(DATA_DIR, extra.store).syncSummary }
    : pullFromSyncDir(DATA_DIR);
  const statusLineInfo = inspectStatusLineConfig(getCliSettingsPath());
  const syncConfig = readSyncConfig(DATA_DIR);
  const uiPrefs = readUiPrefs(DATA_DIR);
  return {
    store: pulled.store,
    statusLineInfo,
    syncConfig,
    syncSummary: pulled.syncSummary,
    suggestedOneDriveDir: detectSuggestedOneDriveDir(),
    storePath: getStorePath(DATA_DIR),
    collectorPath: COLLECTOR_PATH,
    uiLang: uiPrefs.uiLang,
    serverTime: new Date().toISOString(),
    ...extra,
  };
}

function formatPlainTextSummary(store) {
  const now = Date.now();
  const lines = ['AGY 多账号额度快照摘要（仅读取本地已保存观测，未触发后台跨号拉取）：'];
  for (const acct of store.accounts || []) {
    const masked = maskEmail(acct.email);
    const tier = acct.planTier || '未知套餐';
    const parts = [];
    for (const def of CANONICAL_BUCKETS) {
      const disp = evaluateBucketDisplay(acct.buckets?.[def.id], now);
      const pct = disp.percent !== null ? `${disp.percent}%` : disp.statusBadge;
      parts.push(`${def.shortLabel}: ${pct} (${disp.countdownText})`);
    }
    lines.push(`- ${acct.alias} [${masked} · ${tier}] -> ${parts.join(' | ')}`);
  }
  return lines.join('\n');
}

function wrapAppResult(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

const server = new McpServer(
  {
    name: 'quota-dashboard',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

registerAppResource(
  server,
  'Quota Dashboard UI',
  APP_URI,
  {
    description: 'Interactive multi-account quota dashboard for Antigravity',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const html = fs.readFileSync(HTML_PATH, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

// Primary launcher tool exposed to global sidebar Plugins, aux_pane "+", and model
registerAppTool(
  server,
  'open_quota_dashboard',
  {
    title: 'Quota Dashboard',
    description:
      'Open the multi-account Quota Dashboard UI showing Gemini 5h/Weekly and Claude/GPT 5h/Weekly snapshots across configured accounts.',
    inputSchema: z.object({
      focusAccount: z.string().optional().describe('Optional alias or masked email hint to highlight'),
    }),
    annotations: {
      readOnlyHint: true,
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Quota Dashboard' },
          { type: 'aux_pane', title: 'Quota Dashboard' },
        ],
      },
    },
  },
  async (args = {}) => {
    const payload = buildStatePayload({ focusAccount: args?.focusAccount || null });
    return wrapAppResult(formatPlainTextSummary(payload.store), payload);
  },
);

// App-only: read local persisted state (never queries backend)
registerAppTool(
  server,
  'get_dashboard_state',
  {
    title: 'Read Local Quota State',
    description: 'Read persisted local quota snapshots and statusLine collector status without calling backend.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async () => {
    const payload = buildStatePayload();
    return wrapAppResult(formatPlainTextSummary(payload.store), payload);
  },
);

// App-only: run official `agy usage --json` + `agy login --status` for automatic email attribution
registerAppTool(
  server,
  'sync_cli_usage',
  {
    title: 'Sync Active CLI Usage',
    description: 'Execute official `agy usage --json` and `agy login --status` to automatically sync the signed-in account.',
    inputSchema: z.object({
      silent: z.boolean().optional(),
    }),
    annotations: { readOnlyHint: true },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args = {}) => {
    const silent = Boolean(args?.silent);
    const agyBin = resolveAgyExecutable();
    const nowIso = new Date().toISOString();
    const store = readStore(DATA_DIR);

    try {
      const signedInEmail = detectSignedInEmail(agyBin);
      const { stdout, stderr } = await execFileAsync(agyBin, ['usage', '--json'], {
        timeout: 12000,
        windowsHide: true,
        encoding: 'utf8',
      });
      const text = (stdout || '').trim();
      if (!text) {
        throw new Error((stderr || '').trim() || 'agy usage --json 返回空输出');
      }
      const parsed = JSON.parse(text);
      if (signedInEmail && !parsed.email) {
        parsed.email = signedInEmail;
      }
      const { store: updated, account, updatedCount } = recordObservation(
        DATA_DIR,
        parsed,
        'cli_usage',
      );
      const label = account.email ? maskEmail(account.email) : account.id;
      return wrapAppResult(
        `Synced ${label} (${updatedCount} quota buckets updated).`,
        buildStatePayload({
          store: updated,
          syncResult: {
            ok: true,
            accountId: account.id,
            updatedCount,
            message: `Synced ${label} (${updatedCount} quota buckets updated)`,
          },
        }),
      );
    } catch (err) {
      const rawMsg = [err?.stderr, err?.stdout, err?.message].filter(Boolean).join(' ').trim();
      const notSignedIn = /sign in|login|authenticate/i.test(rawMsg);
      const message = notSignedIn
        ? 'Local agy CLI is not signed in (run `agy login` in a terminal). Kept existing local snapshots.'
        : `CLI sync failed: ${rawMsg.slice(0, 240)}`;
      if (!silent) {
        store.lastSyncAttemptAt = nowIso;
        store.lastSyncStatus = notSignedIn ? 'not_signed_in' : 'sync_error';
        store.lastSyncMessage = message;
        writeStore(DATA_DIR, store);
      }

      return wrapAppResult(
        message,
        buildStatePayload({
          syncResult: {
            ok: false,
            notSignedIn,
            silent,
            message,
          },
        }),
      );
    }
  },
);

// App-only: add, update, or remove an account slot
registerAppTool(
  server,
  'upsert_account',
  {
    title: 'Upsert Account',
    description: 'Add, rename, update email/planTier, or delete a tracked account slot locally.',
    inputSchema: z.object({
      action: z.enum(['upsert', 'delete']).default('upsert'),
      id: z.string().optional(),
      alias: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
      planTier: z.string().nullable().optional(),
      region: z.string().nullable().optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const store = readStore(DATA_DIR);
    if (args.action === 'delete' && args.id) {
      store.accounts = store.accounts.filter((a) => a.id !== args.id);
      if (store.accounts.length === 0) {
        store.accounts = createInitialStore().accounts.slice(0, 1);
      }
      writeStore(DATA_DIR, store);
      return wrapAppResult('已删除账号卡片。', buildStatePayload());
    }

    const normEmail = typeof args.email === 'string' && args.email.trim()
      ? args.email.trim().toLowerCase()
      : null;
    const normRegion = typeof args.region === 'string' && args.region.trim()
      ? args.region.trim()
      : null;

    let target = args.id ? store.accounts.find((a) => a.id === args.id) : null;
    if (!target) {
      target = createEmptyAccount({
        alias: (args.alias || '').trim() || null,
        email: normEmail,
        planTier: (args.planTier || '').trim() || 'Pro',
        region: normRegion,
      });
      store.accounts.push(target);
    } else {
      if (args.alias !== undefined) {
        target.alias = args.alias && args.alias.trim() ? args.alias.trim() : null;
      }
      if (args.email !== undefined) {
        target.email = normEmail;
      }
      if (args.planTier !== undefined) {
        target.planTier = args.planTier && args.planTier.trim() ? args.planTier.trim() : null;
      }
      if (args.region !== undefined) {
        target.region = normRegion;
      }
    }

    writeStore(DATA_DIR, store);
    return wrapAppResult(`已保存账号 ${target.email || target.id}。`, buildStatePayload());
  },
);

// App-only: manually update one or more buckets for an account
registerAppTool(
  server,
  'save_manual_quota',
  {
    title: 'Save Manual Quota',
    description: 'Manually record remaining percentages and reset times for an account.',
    inputSchema: z.object({
      accountId: z.string(),
      buckets: z.record(
        z.string(),
        z.object({
          remainingPercent: z.number().min(0).max(100).nullable().optional(),
          resetInput: z.string().nullable().optional(),
          disabled: z.boolean().optional(),
          clear: z.boolean().optional(),
        }),
      ),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const store = readStore(DATA_DIR);
    const { store: updated, account, updatedCount } = applyManualQuotaPatch(
      store,
      args.accountId,
      args.buckets,
    );
    if (updatedCount > 0) {
      writeStore(DATA_DIR, updated);
    }
    return wrapAppResult(`已手动更新 ${account.alias} 的 ${updatedCount} 项额度。`, buildStatePayload());
  },
);

// App-only: import sanitized JSON snapshot (statusLine JSON, agy usage JSON, or exported dashboard store)
registerAppTool(
  server,
  'import_snapshot_json',
  {
    title: 'Import Snapshot JSON',
    description: 'Import sanitized quota data from user-provided JSON text.',
    inputSchema: z.object({
      jsonText: z.string(),
      targetAccountId: z.string().optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    let parsed;
    try {
      parsed = JSON.parse(args.jsonText);
    } catch (err) {
      throw new Error(`JSON 解析失败：${err.message}`);
    }
    const current = readStore(DATA_DIR);
    const { store, message } = importAnySnapshotIntoStore(current, parsed, args.targetAccountId);
    writeStore(DATA_DIR, store);
    return wrapAppResult(message, buildStatePayload());
  },
);

// App-only: safely install or remove official statusLine collector without overwriting custom user scripts
registerAppTool(
  server,
  'manage_statusline_collector',
  {
    title: 'Manage StatusLine Collector',
    description: 'Inspect, safely enable, or disable the official CLI statusLine quota collector.',
    inputSchema: z.object({
      action: z.enum(['inspect', 'install', 'remove']),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    let statusLineInfo;
    if (args.action === 'install') {
      statusLineInfo = installStatusLineCollector(COLLECTOR_PATH, DATA_DIR, getCliSettingsPath());
    } else if (args.action === 'remove') {
      statusLineInfo = removeStatusLineCollector(getCliSettingsPath());
    } else {
      statusLineInfo = inspectStatusLineConfig(getCliSettingsPath());
    }
    return wrapAppResult(statusLineInfo.message, buildStatePayload({ statusLineInfo }));
  },
);

// App-only: configure or run OneDrive / shared-folder multi-PC snapshot sync
registerAppTool(
  server,
  'configure_sync_folder',
  {
    title: 'Configure OneDrive Sync Folder',
    description:
      'Configure a local synced folder (e.g. OneDrive) for conflict-free per-device sanitized quota snapshot merging.',
    inputSchema: z.object({
      action: z.enum(['inspect', 'save', 'disable', 'sync_now']),
      syncDir: z.string().nullable().optional(),
      deviceName: z.string().optional(),
      maskEmailInSync: z.boolean().optional(),
      autoSyncEnabled: z.boolean().optional(),
      activeAccountId: z.string().nullable().optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    if (args.action === 'disable') {
      writeSyncConfig(DATA_DIR, { syncDir: null });
      return wrapAppResult('已停用 OneDrive 多机目录同步。', buildStatePayload());
    }
    if (args.action === 'save') {
      const nextCfg = writeSyncConfig(DATA_DIR, {
        syncDir: args.syncDir,
        deviceName: args.deviceName,
        maskEmailInSync: args.maskEmailInSync,
        autoSyncEnabled: args.autoSyncEnabled,
        activeAccountId: args.activeAccountId,
      });
      const current = readStore(DATA_DIR);
      if (nextCfg.syncDir) {
        exportDeviceSnapshotToSyncDir(DATA_DIR, current);
      }
      const payload = buildStatePayload();
      return wrapAppResult(
        `已保存同步目录配置（${nextCfg.deviceName} -> ${nextCfg.syncDir || '未启用'}），并已写入本机快照。`,
        payload,
      );
    }
    if (args.action === 'sync_now') {
      const current = readStore(DATA_DIR);
      exportDeviceSnapshotToSyncDir(DATA_DIR, current);
      const payload = buildStatePayload();
      const s = payload.syncSummary;
      const msg = s?.error
        ? s.error
        : `同步完成：已导出本机快照，检测到 ${s?.peerFiles || 0} 个其他设备快照，合并 ${s?.mergedBuckets || 0} 项较新数据。`;
      return wrapAppResult(msg, payload);
    }
    return wrapAppResult('已读取多机同步配置。', buildStatePayload());
  },
);

registerAppTool(
  server,
  'set_ui_lang',
  {
    title: 'Set UI Language Preference',
    description: 'Persist the manual UI language override (en or zh) locally for Quota Dashboard.',
    inputSchema: z.object({
      lang: z.enum(['en', 'zh']),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ lang }) => {
    writeUiPrefs(DATA_DIR, { uiLang: lang });
    return wrapAppResult(`UI language preference saved: ${lang}`, buildStatePayload());
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[quota-dashboard] fatal error:', err);
  process.exit(1);
});
