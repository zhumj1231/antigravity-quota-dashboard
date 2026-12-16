#!/usr/bin/env node
/**
 * One-command zero-touch installer for Antigravity Quota Dashboard.
 * 1. Installs prebuilt plugin/ to ~/.gemini/config/plugins/quota-dashboard
 * 2. Validates plugin with `agy plugin validate --strict` (if agy is available)
 * 3. Safely enables official CLI statusLine collector (skips if a custom statusLine exists)
 * 4. Auto-detects OneDrive\agy-quota-sync, configures per-device snapshot sync, and merges peers
 * 5. Runs read-only `agy usage --json` if CLI is already signed in
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectSignedInEmail,
  detectSuggestedOneDriveDir,
  exportDeviceSnapshotToSyncDir,
  getCliSettingsPath,
  inspectStatusLineConfig,
  installStatusLineCollector,
  pullFromSyncDir,
  readStore,
  recordObservation,
  resolveAgyExecutable,
  resolveDataDir,
  writeSyncConfig,
} from './src/core/storage.mjs';

function parseArgs(argv) {
  let deviceName = os.hostname() || 'my-pc';
  let syncDir = null;
  let noStatusLine = false;
  let noSync = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--device' || a === '-d') && argv[i + 1]) {
      deviceName = argv[++i];
    } else if (a.startsWith('--device=')) {
      deviceName = a.slice('--device='.length);
    } else if (a === '--sync-dir' && argv[i + 1]) {
      syncDir = argv[++i];
    } else if (a.startsWith('--sync-dir=')) {
      syncDir = a.slice('--sync-dir='.length);
    } else if (a === '--no-statusline') {
      noStatusLine = true;
    } else if (a === '--no-sync') {
      noSync = true;
    }
  }
  return { deviceName, syncDir, noStatusLine, noSync };
}

function resolveAgyBin() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidate = path.join(localAppData, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'agy';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(path.dirname(process.argv[1] || '.'));
  const srcPluginDir = path.join(repoRoot, 'plugin');
  const destPluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'quota-dashboard');
  const dataDir = resolveDataDir();
  const agyBin = resolveAgyBin();

  if (!fs.existsSync(path.join(srcPluginDir, 'plugin.json'))) {
    console.error('Error: plugin/ directory not found. Run from the repository root.');
    process.exit(1);
  }

  // 1. Copy plugin files
  fs.mkdirSync(destPluginDir, { recursive: true });
  fs.cpSync(srcPluginDir, destPluginDir, { recursive: true, force: true });
  console.log(`[1/5] 已安装插件到: ${destPluginDir}`);

  // 2. Validate with agy CLI
  try {
    execFileSync(agyBin, ['plugin', 'validate', '--strict', destPluginDir], {
      stdio: 'inherit',
      windowsHide: true,
    });
    console.log('[2/5] agy plugin validate --strict 校验通过');
  } catch (err) {
    console.warn(`[2/5] 跳过或校验提示：${err?.message || err}`);
  }

  // 3. Safely enable statusLine collector (never overwrite existing custom statusLine)
  if (args.noStatusLine) {
    console.log('[3/5] 已按参数跳过 statusLine 采集器配置');
  } else {
    const collectorPath = path.join(destPluginDir, 'scripts', 'collector.cjs');
    const slStatus = inspectStatusLineConfig(getCliSettingsPath());
    if (slStatus.status === 'conflict' || slStatus.status === 'parse_error') {
      console.warn(`[3/5] ${slStatus.message}`);
    } else {
      const res = installStatusLineCollector(collectorPath, dataDir, getCliSettingsPath());
      console.log(`[3/5] ${res.message}`);
    }
  }

  // 4. Configure OneDrive sync folder & pull peer snapshots
  if (args.noSync) {
    console.log('[4/5] 已按参数跳过 OneDrive 多机同步配置');
  } else {
    const resolvedSyncDir = args.syncDir || detectSuggestedOneDriveDir();
    if (resolvedSyncDir) {
      const cfg = writeSyncConfig(dataDir, {
        syncDir: resolvedSyncDir,
        deviceName: args.deviceName,
        maskEmailInSync: true,
      });
      const pulled = pullFromSyncDir(dataDir);
      exportDeviceSnapshotToSyncDir(dataDir, pulled.store);
      console.log(
        `[4/5] 已启用 OneDrive 多机同步（设备：${cfg.deviceName} -> ${cfg.syncDir}；发现 ${pulled.syncSummary.peerFiles} 台其他设备，合并 ${pulled.syncSummary.mergedBuckets} 项较新数据）`,
      );
    } else {
      console.log('[4/5] 未检测到本机 OneDrive 目录，可在面板中手动点击「☁ OneDrive 同步」指定路径');
    }
  }

  // 5. Try one read-only `agy usage --json` + `agy login --status` sync if CLI is already signed in
  try {
    const signedInEmail = detectSignedInEmail(agyBin);
    const stdout = execFileSync(agyBin, ['usage', '--json'], {
      timeout: 12000,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (stdout) {
      const parsed = JSON.parse(stdout);
      if (signedInEmail && !parsed.email) {
        parsed.email = signedInEmail;
      }
      const { account, updatedCount } = recordObservation(dataDir, parsed, 'cli_usage');
      console.log(`[5/5] 已自动识别并同步当前 CLI 登录账号：${account.email || account.id}（更新 ${updatedCount} 项）`);
    }
  } catch (err) {
    const msg = [err?.stderr, err?.message].filter(Boolean).join(' ').trim();
    if (/sign in|login|authenticate/i.test(msg)) {
      console.log('[5/5] 本机 agy CLI 尚未登录（不影响插件使用；以后在终端运行一次 agy 登录后即可自动采集）');
    } else {
      console.log(`[5/5] 未执行 CLI 实时同步（${msg.slice(0, 120)}）`);
    }
  }

  const finalStore = readStore(dataDir);
  console.log(`\n完成！当前共追踪 ${finalStore.accounts.length} 个账号。请在 AGY Desktop 左侧 Plugins -> Quota Dashboard 打开面板。`);
}

main();
