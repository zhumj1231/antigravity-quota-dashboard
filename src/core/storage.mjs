import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createInitialStore,
  extractSanitizedObservation,
  mergeObservationIntoStore,
} from './quota-model.mjs';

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

export function writeStore(dataDir, store) {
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
  return filePath;
}

export function recordObservation(dataDir, rawPayload, source = 'statusline') {
  const observation = extractSanitizedObservation(rawPayload, source);
  const current = readStore(dataDir);
  const { store, account, updatedCount } = mergeObservationIntoStore(current, observation);
  store.lastSyncAttemptAt = observation.observedAt;
  store.lastSyncStatus = source === 'cli_usage' ? 'synced' : 'observed';
  store.lastSyncMessage =
    source === 'cli_usage'
      ? `已通过官方 CLI /usage 同步 ${account.alias || '当前账号'}（更新 ${updatedCount} 项）`
      : `已记录 ${source} 快照（更新 ${updatedCount} 项）`;
  writeStore(dataDir, store);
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
