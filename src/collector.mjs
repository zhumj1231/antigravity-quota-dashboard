#!/usr/bin/env node
/**
 * Official AGY CLI statusLine collector.
 * Reads session state JSON from stdin, extracts ONLY email, plan_tier, and quota buckets,
 * merges them into quota-store.json without overwriting missing buckets, and exits cleanly.
 */
import fs from 'node:fs';
import { recordObservation } from './core/storage.mjs';

function parseArgs(argv) {
  let dataDir = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i++;
    } else if (argv[i].startsWith('--data-dir=')) {
      dataDir = argv[i].slice('--data-dir='.length);
    }
  }
  return { dataDir };
}

async function main() {
  const { dataDir } = parseArgs(process.argv.slice(2));
  let stdinText = '';
  try {
    stdinText = fs.readFileSync(0, 'utf8');
  } catch {
    process.exit(0);
  }

  if (!stdinText || !stdinText.trim()) {
    process.exit(0);
  }

  try {
    const payload = JSON.parse(stdinText);
    if (payload && typeof payload === 'object' && (payload.email || payload.quota)) {
      recordObservation(dataDir, payload, 'statusline');
    }
  } catch {
    // Never fail the CLI statusLine loop on malformed transient stdin
  }
  process.exit(0);
}

main();
