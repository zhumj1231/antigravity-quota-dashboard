import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createInitialStore,
  extractSanitizedObservation,
  maskEmail,
  mergeDeviceSnapshotIntoStore,
  mergeObservationIntoStore,
} from './quota-model.mjs';

export function parseSignedInEmail(statusOutput) {
  if (!statusOutput || typeof statusOutput !== 'string') return null;
  const m = statusOutput.match(/Signed in as\s+([^\s()]+@[^\s()]+)/i) || statusOutput.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return m ? m[1].trim().toLowerCase() : null;
}

export function resolveAgyExecutable() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidate = path.join(localAppData, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'agy';
}

export function detectSignedInEmail(agyBin = resolveAgyExecutable()) {
  try {
    const out = execFileSync(agyBin, ['login', '--status'], {
      timeout: 5000,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseSignedInEmail(out);
  } catch {
    return null;
  }
}

export function resolveDataDir(explicitDir) {
  if (explicitDir && explicitDir.trim()) return path.resolve(explicitDir.trim());
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'quota-dashboard');
}

export function getStorePath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'quota-store.json');
}

export function getCliSettingsPath() {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readStore(dataDir) {
  const filePath = getStorePath(dataDir);
  if (!fs.existsSync(filePath)) {
    return createInitialStore();
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.trim()) {
    return createInitialStore();
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.accounts)) {
      throw new Error('Invalid store structure');
    }
    return parsed;
  } catch (err) {
    const backupPath = `${filePath}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(filePath, backupPath);
    } catch {
      // ignore backup error
    }
    return {
      ...createInitialStore(),
      lastSyncStatus: 'warning',
      lastSyncMessage: `本地存储损坏已备份至 ${path.basename(backupPath)}，已重新初始化`,
    };
  }
}

export function writeStore(dataDir, store, options = {}) {
  const resolvedDir = resolveDataDir(dataDir);
  ensureDir(resolvedDir);
  const filePath = path.join(resolvedDir, 'quota-store.json');
  const cleanStore = {
    ...store,
    isSimulation: false, // Never persist simulation flag
    schemaVersion: 1,
  };
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(cleanStore, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);

  if (!options.skipSyncExport) {
    try {
      exportDeviceSnapshotToSyncDir(dataDir, cleanStore);
    } catch {
      // Never fail local save if OneDrive folder is temporarily unavailable
    }
  }
  return filePath;
}

export function hashEmail(email) {
  if (!email || typeof email !== 'string') return null;
  const norm = email.trim().toLowerCase();
  if (!norm || norm.includes('*')) return null;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}

function sanitizeDeviceId(raw) {
  const str = String(raw || '').trim();
  const ascii = str
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii && ascii !== 'device') return ascii;
  const hostAscii = String(os.hostname() || 'pc')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pc';
  const suffix = str
    ? crypto.createHash('sha256').update(str).digest('hex').slice(0, 6)
    : 'default';
  return `${hostAscii}-${suffix}`;
}

export function detectSuggestedOneDriveDir() {
  const base =
    process.env.OneDrive ||
    process.env.OneDriveConsumer ||
    process.env.OneDriveCommercial ||
    path.join(os.homedir(), 'OneDrive');
  if (base && fs.existsSync(base)) {
    return path.join(base, 'agy-quota-sync');
  }
  return null;
}

export function getSyncConfigPath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'sync-config.json');
}

export function readSyncConfig(dataDir) {
  const cfgPath = getSyncConfigPath(dataDir);
  const suggested = detectSuggestedOneDriveDir();
  const autoDiscovered = suggested && fs.existsSync(suggested) ? suggested : null;
  const defaultCfg = {
    syncDir: autoDiscovered,
    autoDiscovered: Boolean(autoDiscovered),
    disabled: false,
    deviceId: sanitizeDeviceId(os.hostname()),
    deviceName: os.hostname() || '本机',
    maskEmailInSync: true,
    autoSyncEnabled: true,
    autoSyncIntervalMin: 5,
    activeAccountId: null,
    lastAutoSyncAt: null,
  };
  if (!fs.existsSync(cfgPath)) return defaultCfg;
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const common = {
      deviceId: sanitizeDeviceId(parsed.deviceId || parsed.deviceName || os.hostname()),
      deviceName: typeof parsed.deviceName === 'string' && parsed.deviceName.trim()
        ? parsed.deviceName.trim()
        : (os.hostname() || '本机'),
      maskEmailInSync: parsed.maskEmailInSync !== false,
      autoSyncEnabled: parsed.autoSyncEnabled !== false,
      autoSyncIntervalMin:
        typeof parsed.autoSyncIntervalMin === 'number' && parsed.autoSyncIntervalMin >= 1
          ? parsed.autoSyncIntervalMin
          : 5,
      activeAccountId:
        typeof parsed.activeAccountId === 'string' && parsed.activeAccountId.trim()
          ? parsed.activeAccountId.trim()
          : null,
      lastAutoSyncAt:
        typeof parsed.lastAutoSyncAt === 'string' ? parsed.lastAutoSyncAt : null,
    };
    if (parsed.disabled) {
      return {
        ...defaultCfg,
        ...common,
        syncDir: null,
        autoDiscovered: false,
        disabled: true,
      };
    }
    return {
      ...defaultCfg,
      ...common,
      syncDir: typeof parsed.syncDir === 'string' && parsed.syncDir.trim() ? parsed.syncDir.trim() : null,
      autoDiscovered: false,
      disabled: false,
    };
  } catch {
    return defaultCfg;
  }
}

export function writeSyncConfig(dataDir, patch) {
  const resolvedDir = resolveDataDir(dataDir);
  ensureDir(resolvedDir);
  const current = readSyncConfig(dataDir);
  const nextDeviceName =
    patch.deviceName !== undefined && String(patch.deviceName).trim()
      ? String(patch.deviceName).trim()
      : current.deviceName;
  const explicitlyDisabled = patch.syncDir === null || patch.syncDir === '';
  const next = {
    syncDir: explicitlyDisabled
      ? null
      : (patch.syncDir !== undefined ? path.resolve(String(patch.syncDir).trim()) : current.syncDir),
    disabled: patch.syncDir !== undefined ? explicitlyDisabled : current.disabled,
    deviceName: nextDeviceName,
    deviceId: sanitizeDeviceId(patch.deviceId || nextDeviceName || current.deviceId),
    maskEmailInSync:
      patch.maskEmailInSync !== undefined ? Boolean(patch.maskEmailInSync) : current.maskEmailInSync,
    autoSyncEnabled:
      patch.autoSyncEnabled !== undefined ? Boolean(patch.autoSyncEnabled) : current.autoSyncEnabled,
    autoSyncIntervalMin:
      typeof patch.autoSyncIntervalMin === 'number' && patch.autoSyncIntervalMin >= 1
        ? patch.autoSyncIntervalMin
        : current.autoSyncIntervalMin,
    activeAccountId:
      patch.activeAccountId !== undefined ? patch.activeAccountId : current.activeAccountId,
    lastAutoSyncAt:
      patch.lastAutoSyncAt !== undefined ? patch.lastAutoSyncAt : current.lastAutoSyncAt,
  };
  const cfgPath = getSyncConfigPath(dataDir);
  const tmpPath = `${cfgPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, cfgPath);
  return next;
}

export function exportDeviceSnapshotToSyncDir(dataDir, store) {
  const cfg = readSyncConfig(dataDir);
  if (!cfg.syncDir) return null;
  ensureDir(cfg.syncDir);

  const fileName = `snapshot-${cfg.deviceId}.json`;
  const outPath = path.join(cfg.syncDir, fileName);

  const payload = {
    schemaVersion: 1,
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    updatedAt: new Date().toISOString(),
    accounts: (store.accounts || []).map((a) => ({
      id: a.id,
      alias: a.alias,
      email: a.email ? (cfg.maskEmailInSync ? maskEmail(a.email) : a.email) : null,
      emailHash: a.emailHash || hashEmail(a.email),
      planTier: a.planTier || null,
      region: a.region || null,
      lastObservedAt: a.lastObservedAt || null,
      lastSource: a.lastSource || null,
      lastDevice: a.lastDevice || cfg.deviceName,
      buckets: a.buckets || {},
      extraBuckets: a.extraBuckets || {},
    })),
  };

  const tmpPath = `${outPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, outPath);
  return outPath;
}

export function pullFromSyncDir(dataDir, currentStore = null) {
  const cfg = readSyncConfig(dataDir);
  const baseStore = currentStore || readStore(dataDir);

  if (!cfg.syncDir) {
    return {
      store: baseStore,
      syncSummary: { enabled: false, peerFiles: 0, mergedBuckets: 0, devices: [] },
    };
  }
  if (!fs.existsSync(cfg.syncDir)) {
    return {
      store: baseStore,
      syncSummary: {
        enabled: true,
        error: `同步目录不存在：${cfg.syncDir}`,
        peerFiles: 0,
        mergedBuckets: 0,
        devices: [],
      },
    };
  }

  let mergedStore = baseStore;
  let totalMergedBuckets = 0;
  let peerFiles = 0;
  const devices = [];
  const selfFile = `snapshot-${cfg.deviceId}.json`;

  const entries = fs.readdirSync(cfg.syncDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    if (!/^snapshot-.+\.json$/i.test(ent.name)) continue;
    if (ent.name.toLowerCase() === selfFile.toLowerCase()) continue;

    peerFiles++;
    const fullPath = path.join(cfg.syncDir, ent.name);
    try {
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const devLabel = raw.deviceName || raw.deviceId || ent.name;
      devices.push({ name: devLabel, file: ent.name, updatedAt: raw.updatedAt || null });
      const res = mergeDeviceSnapshotIntoStore(mergedStore, raw, hashEmail);
      mergedStore = res.store;
      totalMergedBuckets += res.mergedBuckets;
    } catch {
      // Ignore transient/partial sync files safely
    }
  }

  if (totalMergedBuckets > 0) {
    mergedStore.lastSyncAttemptAt = new Date().toISOString();
    mergedStore.lastSyncStatus = 'folder_merged';
    mergedStore.lastSyncMessage = `已从同步目录合并 ${totalMergedBuckets} 项较新额度（来源设备：${devices.map((d) => d.name).join('、')}）`;
    writeStore(dataDir, mergedStore, { skipSyncExport: true });
  }

  return {
    store: mergedStore,
    syncSummary: {
      enabled: true,
      syncDir: cfg.syncDir,
      deviceName: cfg.deviceName,
      peerFiles,
      mergedBuckets: totalMergedBuckets,
      devices,
    },
  };
}

export function recordObservation(dataDir, rawPayload, source = 'statusline', targetAccountId = null) {
  const observation = extractSanitizedObservation(rawPayload, source);
  if (!observation.email && targetAccountId) {
    observation.accountId = targetAccountId;
  }
  const current = readStore(dataDir);
  const { store, account, updatedCount } = mergeObservationIntoStore(current, observation);
  store.lastSyncAttemptAt = observation.observedAt;
  store.lastSyncStatus = source === 'cli_usage' ? 'synced' : 'observed';
  store.lastSyncMessage =
    source === 'cli_usage'
      ? `Synced ${account.email ? maskEmail(account.email) : account.id} via CLI /usage (${updatedCount} buckets)`
      : `Recorded ${source} snapshot (${updatedCount} buckets)`;
  writeStore(dataDir, store);
  if (account?.id && (source === 'cli_usage' || source === 'statusline')) {
    try {
      writeSyncConfig(dataDir, {
        activeAccountId: account.id,
        lastAutoSyncAt: observation.observedAt,
      });
    } catch {
      // ignore sync-config update failure
    }
  }
  return { store, account, updatedCount };
}

const COLLECTOR_MARKER = 'quota-dashboard';

export function inspectStatusLineConfig(cliSettingsPath = getCliSettingsPath()) {
  if (!fs.existsSync(cliSettingsPath)) {
    return {
      settingsPath: cliSettingsPath,
      status: 'not_configured',
      canInstall: true,
      message: '未检测到自定义 statusLine，可一键启用自动快照采集',
    };
  }

  let parsed = {};
  try {
    const raw = fs.readFileSync(cliSettingsPath, 'utf8');
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    return {
      settingsPath: cliSettingsPath,
      status: 'parse_error',
      canInstall: false,
      message: `无法解析 CLI settings.json：${err.message}`,
    };
  }

  const sl = parsed.statusLine;
  if (!sl || typeof sl !== 'object' || !sl.command) {
    return {
      settingsPath: cliSettingsPath,
      status: 'not_configured',
      canInstall: true,
      message: '当前未配置 statusLine，可安全安装额度快照采集器',
    };
  }

  const cmdStr = String(sl.command);
  if (cmdStr.includes(COLLECTOR_MARKER)) {
    return {
      settingsPath: cliSettingsPath,
      status: sl.enabled === false ? 'installed_disabled' : 'installed_active',
      canInstall: true,
      enabled: sl.enabled !== false,
      command: cmdStr,
      message:
        sl.enabled === false
          ? '已安装额度采集器，但当前处于禁用状态'
          : '已启用官方 statusLine 额度快照自动采集（stack_with_default: true）',
    };
  }

  return {
    settingsPath: cliSettingsPath,
    status: 'conflict',
    canInstall: false,
    existingCommand: cmdStr,
    message: `检测到您已配置其他自定义 statusLine（${cmdStr}），为避免覆盖您的配置，已暂停自动写入。`,
  };
}

export function installStatusLineCollector(collectorScriptPath, dataDir, cliSettingsPath = getCliSettingsPath()) {
  const status = inspectStatusLineConfig(cliSettingsPath);
  if (status.status === 'conflict' || status.status === 'parse_error') {
    throw new Error(status.message);
  }

  ensureDir(path.dirname(cliSettingsPath));
  let parsed = {};
  if (fs.existsSync(cliSettingsPath)) {
    const raw = fs.readFileSync(cliSettingsPath, 'utf8');
    parsed = raw.trim() ? JSON.parse(raw) : {};
  }

  const resolvedScript = path.resolve(collectorScriptPath);
  const resolvedDataDir = resolveDataDir(dataDir);
  parsed.statusLine = {
    type: 'command',
    command: `node "${resolvedScript}" --data-dir "${resolvedDataDir}"`,
    stack_with_default: true,
    enabled: true,
  };

  const tmpPath = `${cliSettingsPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(parsed, null, 2), 'utf8');
  fs.renameSync(tmpPath, cliSettingsPath);

  return inspectStatusLineConfig(cliSettingsPath);
}

export function removeStatusLineCollector(cliSettingsPath = getCliSettingsPath()) {
  const status = inspectStatusLineConfig(cliSettingsPath);
  if (status.status !== 'installed_active' && status.status !== 'installed_disabled') {
    return status;
  }
  const raw = fs.readFileSync(cliSettingsPath, 'utf8');
  const parsed = raw.trim() ? JSON.parse(raw) : {};
  delete parsed.statusLine;
  const tmpPath = `${cliSettingsPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(parsed, null, 2), 'utf8');
  fs.renameSync(tmpPath, cliSettingsPath);
  return inspectStatusLineConfig(cliSettingsPath);
}
