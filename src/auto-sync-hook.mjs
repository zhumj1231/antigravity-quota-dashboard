#!/usr/bin/env node
/**
 * Non-blocking Antigravity `Stop` lifecycle hook for automatic quota syncing.
 * - On normal hook invocation: checks throttle (default 5 min) & `fullyIdle`,
 *   spawns a detached `--run-worker` child, outputs `{"decision":"allow"}`, and exits in <20ms.
 * - On `--run-worker`: runs read-only `agy usage --json` and writes the snapshot
 *   to local quota-store.json + OneDrive sync folder for this PC's activeAccountId.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readSyncConfig,
  recordObservation,
  resolveDataDir,
  writeSyncConfig,
} from './core/storage.mjs';

function resolveAgyBin() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidate = path.join(localAppData, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'agy';
}

function allowAndExit() {
  process.stdout.write('{"decision":"allow"}\n');
  process.exit(0);
}

function runWorker(dataDir) {
  try {
    const cfg = readSyncConfig(dataDir);
    if (!cfg.autoSyncEnabled) process.exit(0);

    const agyBin = resolveAgyBin();
    const stdout = execFileSync(agyBin, ['usage', '--json'], {
      timeout: 12000,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

    if (stdout) {
      const parsed = JSON.parse(stdout);
      recordObservation(dataDir, parsed, 'cli_usage', cfg.activeAccountId || null);
    }
  } catch {
    // Silent failure: never disturb user when CLI is offline or not signed in
  }
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);
  let dataDir = resolveDataDir();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) {
      dataDir = resolveDataDir(argv[++i]);
    }
  }

  if (argv.includes('--run-worker')) {
    runWorker(dataDir);
    return;
  }

  // Hook mode: inspect stdin payload quickly
  let stdinText = '';
  try {
    stdinText = fs.readFileSync(0, 'utf8');
  } catch {
    // ignore empty stdin
  }

  if (stdinText.trim()) {
    try {
      const payload = JSON.parse(stdinText);
      if (payload && payload.fullyIdle === false) {
        allowAndExit();
      }
    } catch {
      // ignore malformed stdin
    }
  }

  try {
    const cfg = readSyncConfig(dataDir);
    if (!cfg.autoSyncEnabled) {
      allowAndExit();
    }

    const intervalMs = Math.max(1, cfg.autoSyncIntervalMin || 5) * 60 * 1000;
    const lastMs = cfg.lastAutoSyncAt ? Date.parse(cfg.lastAutoSyncAt) : 0;
    if (Number.isFinite(lastMs) && Date.now() - lastMs < intervalMs) {
      allowAndExit();
    }

    // Claim throttle slot immediately so concurrent stops don't double-spawn
    writeSyncConfig(dataDir, { lastAutoSyncAt: new Date().toISOString() });

    const scriptPath = process.argv[1];
    if (scriptPath && fs.existsSync(scriptPath)) {
      const child = spawn(
        process.execPath,
        [scriptPath, '--run-worker', '--data-dir', dataDir],
        {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        },
      );
      child.unref();
    }
  } catch {
    // Never block Antigravity's execution loop
  }

  allowAndExit();
}

main();
