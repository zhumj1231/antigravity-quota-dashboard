#!/usr/bin/env node
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/auto-sync-hook.mjs
var import_node_child_process2 = require("node:child_process");
var import_node_fs2 = __toESM(require("node:fs"), 1);

// src/core/storage.mjs
var import_node_child_process = require("node:child_process");
var import_node_crypto = __toESM(require("node:crypto"), 1);
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_os = __toESM(require("node:os"), 1);
var import_node_path = __toESM(require("node:path"), 1);

// src/core/quota-model.mjs
function deepClone(value) {
  return typeof globalThis.structuredClone === "function" ? globalThis.structuredClone(value) : JSON.parse(JSON.stringify(value));
}
function maskEmail(email) {
  if (!email || typeof email !== "string") return "\u672A\u7ED1\u5B9A\u90AE\u7BB1";
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length <= 1) return `*@${domain}`;
  if (local.length === 2) return `${local[0]}*@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 2)}***@${domain}`;
  if (local.length <= 7) return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 4)}***${local.slice(-1)}@${domain}`;
}
function classifyBucketId(rawKey) {
  if (!rawKey || typeof rawKey !== "string") return null;
  const norm = rawKey.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const is5h = /(^|-)5h($|-)|5-?hour|five-?hour|short/.test(norm);
  const isWeekly = /weekly|week|7d/.test(norm);
  const isGemini = /gemini/.test(norm);
  const isClaudeOrGpt = /(^|-)3p($|-)|claude|gpt|anthropic|openai|partner|third-?party/.test(norm);
  if (isGemini && is5h) return "gemini_5h";
  if (isGemini && isWeekly) return "gemini_weekly";
  if (isClaudeOrGpt && is5h) return "claude_gpt_5h";
  if (isClaudeOrGpt && isWeekly) return "claude_gpt_weekly";
  if (["gemini_5h", "gemini_weekly", "claude_gpt_5h", "claude_gpt_weekly"].includes(rawKey)) {
    return rawKey;
  }
  return `extra:${rawKey.trim()}`;
}
function normalizeBucketEntry(raw, observedAtIso, source) {
  if (!raw || typeof raw !== "object") return null;
  let remainingFraction = null;
  if (typeof raw.remaining_fraction === "number" && Number.isFinite(raw.remaining_fraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_fraction));
  } else if (typeof raw.remainingFraction === "number" && Number.isFinite(raw.remainingFraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingFraction));
  } else if (typeof raw.remaining_percentage === "number" && Number.isFinite(raw.remaining_percentage)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_percentage / 100));
  } else if (typeof raw.remainingPercentage === "number" && Number.isFinite(raw.remainingPercentage)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingPercentage / 100));
  } else if (typeof raw.remainingPercent === "number" && Number.isFinite(raw.remainingPercent)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingPercent / 100));
  }
  let remainingAmount = null;
  if (typeof raw.remaining_amount === "number" && Number.isFinite(raw.remaining_amount)) {
    remainingAmount = raw.remaining_amount;
  } else if (typeof raw.remainingAmount === "number" && Number.isFinite(raw.remainingAmount)) {
    remainingAmount = raw.remainingAmount;
  }
  let resetTime = null;
  const rawResetTime = raw.reset_time ?? raw.resetTime ?? raw.resets_at ?? raw.resetsAt;
  if (typeof rawResetTime === "string" && rawResetTime.trim()) {
    const parsed = Date.parse(rawResetTime.trim());
    if (Number.isFinite(parsed)) {
      resetTime = new Date(parsed).toISOString();
    }
  } else if (typeof raw.reset_in_seconds === "number" && Number.isFinite(raw.reset_in_seconds) && raw.reset_in_seconds >= 0) {
    const baseMs = Date.parse(observedAtIso) || Date.now();
    resetTime = new Date(baseMs + raw.reset_in_seconds * 1e3).toISOString();
  } else if (typeof raw.resetInSeconds === "number" && Number.isFinite(raw.resetInSeconds) && raw.resetInSeconds >= 0) {
    const baseMs = Date.parse(observedAtIso) || Date.now();
    resetTime = new Date(baseMs + raw.resetInSeconds * 1e3).toISOString();
  }
  const disabled = Boolean(raw.disabled);
  if (remainingFraction === null && remainingAmount === null && !disabled && !resetTime) {
    return null;
  }
  return {
    remainingFraction,
    remainingAmount,
    resetTime,
    disabled,
    observedAt: observedAtIso,
    source: source || "statusline"
  };
}
function extractSanitizedObservation(payload, defaultSource = "statusline", nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  if (!payload || typeof payload !== "object") {
    throw new Error("\u8F93\u5165\u4E0D\u662F\u6709\u6548\u7684 JSON \u5BF9\u8C61");
  }
  const email = typeof payload.email === "string" && payload.email.trim() ? payload.email.trim().toLowerCase() : typeof payload.account?.email === "string" ? payload.account.email.trim().toLowerCase() : null;
  const planTier = typeof payload.plan_tier === "string" && payload.plan_tier.trim() ? payload.plan_tier.trim() : typeof payload.planTier === "string" && payload.planTier.trim() ? payload.planTier.trim() : null;
  const observedAt = typeof payload.observedAt === "string" && Number.isFinite(Date.parse(payload.observedAt)) ? new Date(Date.parse(payload.observedAt)).toISOString() : nowIso;
  const buckets = {};
  const extraBuckets = {};
  if (payload.quota && typeof payload.quota === "object" && !Array.isArray(payload.quota)) {
    for (const [rawKey, rawVal] of Object.entries(payload.quota)) {
      const normalized = normalizeBucketEntry(rawVal, observedAt, defaultSource);
      if (!normalized) continue;
      const mapped = classifyBucketId(rawKey);
      if (!mapped) continue;
      if (mapped.startsWith("extra:")) {
        extraBuckets[rawKey.trim()] = normalized;
      } else {
        buckets[mapped] = normalized;
      }
    }
  }
  const listCandidate = Array.isArray(payload.limits) ? payload.limits : Array.isArray(payload.quotas) ? payload.quotas : Array.isArray(payload.buckets) ? payload.buckets : null;
  if (listCandidate) {
    for (const item of listCandidate) {
      if (!item || typeof item !== "object") continue;
      const rawKey = item.id || item.bucket || item.model_group || item.modelGroup || item.group || item.name;
      const windowHint = item.limit_type || item.limitType || item.window || item.period || "";
      const combinedKey = windowHint && rawKey && !String(rawKey).toLowerCase().includes(String(windowHint).toLowerCase()) ? `${rawKey}-${windowHint}` : String(rawKey || "");
      const normalized = normalizeBucketEntry(item, observedAt, defaultSource);
      if (!normalized || !combinedKey) continue;
      const mapped = classifyBucketId(combinedKey);
      if (!mapped) continue;
      if (mapped.startsWith("extra:")) {
        extraBuckets[combinedKey.trim()] = normalized;
      } else {
        buckets[mapped] = normalized;
      }
    }
  }
  const groupsCandidate = Array.isArray(payload.command?.data?.groups) ? payload.command.data.groups : Array.isArray(payload.data?.groups) ? payload.data.groups : Array.isArray(payload.groups) ? payload.groups : null;
  if (groupsCandidate) {
    for (const group of groupsCandidate) {
      if (!group || typeof group !== "object" || !Array.isArray(group.buckets)) continue;
      for (const item of group.buckets) {
        if (!item || typeof item !== "object") continue;
        const rawKey = item.id || `${group.name || ""}-${item.window || item.name || ""}`;
        const normalized = normalizeBucketEntry(item, observedAt, defaultSource);
        if (!normalized || !rawKey) continue;
        const mapped = classifyBucketId(rawKey);
        if (!mapped) continue;
        if (mapped.startsWith("extra:")) {
          extraBuckets[rawKey.trim()] = normalized;
        } else {
          buckets[mapped] = normalized;
        }
      }
    }
  }
  return {
    email,
    planTier,
    observedAt,
    source: defaultSource,
    buckets,
    extraBuckets
  };
}
function createInitialStore() {
  return {
    schemaVersion: 1,
    activeEmail: null,
    lastSyncAttemptAt: null,
    lastSyncStatus: null,
    lastSyncMessage: null,
    accounts: [
      createEmptyAccount({ id: "acct-1", alias: "\u8D26\u53F7 #1\uFF08\u4E3B\u529B Pro\uFF09", planTier: "Pro" }),
      createEmptyAccount({ id: "acct-2", alias: "\u8D26\u53F7 #2\uFF08\u5907\u7528 Pro\uFF09", planTier: "Pro" }),
      createEmptyAccount({ id: "acct-3", alias: "\u8D26\u53F7 #3\uFF08\u6269\u5C55 Pro\uFF09", planTier: "Pro" })
    ]
  };
}
function createEmptyAccount({ id, alias = null, email = null, planTier = null, region = null } = {}) {
  return {
    id: id || `acct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    alias: alias || null,
    email: email ? email.trim().toLowerCase() : null,
    planTier: planTier || null,
    region: region || null,
    lastObservedAt: null,
    lastSource: null,
    buckets: {
      gemini_5h: null,
      gemini_weekly: null,
      claude_gpt_5h: null,
      claude_gpt_weekly: null
    },
    extraBuckets: {}
  };
}
function mergeObservationIntoStore(store, observation) {
  const next = deepClone(store && Array.isArray(store.accounts) ? store : createInitialStore());
  const normEmail = observation.email ? observation.email.trim().toLowerCase() : null;
  let target = null;
  if (normEmail) {
    target = next.accounts.find((a) => a.email && a.email.toLowerCase() === normEmail);
    if (!target) {
      target = next.accounts.find((a) => !a.email && !a.lastObservedAt);
      if (target) {
        target.email = normEmail;
      } else {
        target = createEmptyAccount({
          alias: `\u8D26\u53F7 #${next.accounts.length + 1}`,
          email: normEmail,
          planTier: observation.planTier
        });
        next.accounts.push(target);
      }
    }
  } else if (observation.accountId) {
    target = next.accounts.find((a) => a.id === observation.accountId);
  } else if (next.activeEmail) {
    target = next.accounts.find((a) => a.email && a.email.toLowerCase() === next.activeEmail.toLowerCase());
  }
  if (!target && next.accounts.length > 0) {
    target = next.accounts[0];
  }
  if (!target) {
    throw new Error("\u89C2\u6D4B\u6570\u636E\u7F3A\u5C11\u8D26\u53F7\u90AE\u7BB1\u6216 ID\uFF0C\u4E14\u672C\u5730\u65E0\u53EF\u7528\u8D26\u53F7\u5361\u7247");
  }
  if (observation.planTier) {
    target.planTier = observation.planTier;
  }
  let updatedCount = 0;
  if (observation.buckets && typeof observation.buckets === "object") {
    for (const [key, val] of Object.entries(observation.buckets)) {
      if (!val) continue;
      const existing = target.buckets[key];
      target.buckets[key] = {
        remainingFraction: val.remainingFraction !== null ? val.remainingFraction : existing?.remainingFraction ?? null,
        remainingAmount: val.remainingAmount !== null ? val.remainingAmount : existing?.remainingAmount ?? null,
        resetTime: val.resetTime !== null ? val.resetTime : existing?.resetTime ?? null,
        disabled: val.disabled,
        observedAt: val.observedAt || observation.observedAt,
        source: val.source || observation.source
      };
      updatedCount++;
    }
  }
  if (observation.extraBuckets && typeof observation.extraBuckets === "object") {
    target.extraBuckets = target.extraBuckets || {};
    for (const [key, val] of Object.entries(observation.extraBuckets)) {
      if (!val) continue;
      const existing = target.extraBuckets[key];
      target.extraBuckets[key] = {
        remainingFraction: val.remainingFraction !== null ? val.remainingFraction : existing?.remainingFraction ?? null,
        remainingAmount: val.remainingAmount !== null ? val.remainingAmount : existing?.remainingAmount ?? null,
        resetTime: val.resetTime !== null ? val.resetTime : existing?.resetTime ?? null,
        disabled: val.disabled,
        observedAt: val.observedAt || observation.observedAt,
        source: val.source || observation.source
      };
      updatedCount++;
    }
  }
  if (updatedCount > 0 || observation.observedAt) {
    target.lastObservedAt = observation.observedAt;
    target.lastSource = observation.source;
  }
  if (normEmail && (observation.source === "statusline" || observation.source === "cli_usage")) {
    next.activeEmail = normEmail;
  }
  return { store: next, account: target, updatedCount };
}

// src/core/storage.mjs
function parseSignedInEmail(statusOutput) {
  if (!statusOutput || typeof statusOutput !== "string") return null;
  const m = statusOutput.match(/Signed in as\s+([^\s()]+@[^\s()]+)/i) || statusOutput.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return m ? m[1].trim().toLowerCase() : null;
}
function resolveAgyExecutable() {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || import_node_path.default.join(import_node_os.default.homedir(), "AppData", "Local");
    const candidate = import_node_path.default.join(localAppData, "agy", "bin", "agy.exe");
    if (import_node_fs.default.existsSync(candidate)) return candidate;
  }
  return "agy";
}
function detectSignedInEmail(agyBin = resolveAgyExecutable()) {
  try {
    const out = (0, import_node_child_process.execFileSync)(agyBin, ["login", "--status"], {
      timeout: 5e3,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    return parseSignedInEmail(out);
  } catch {
    return null;
  }
}
function resolveDataDir(explicitDir) {
  if (explicitDir && explicitDir.trim()) return import_node_path.default.resolve(explicitDir.trim());
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return import_node_path.default.resolve(process.env.PLUGIN_DATA.trim());
  }
  return import_node_path.default.join(import_node_os.default.homedir(), ".gemini", "antigravity", "plugin_data", "quota-dashboard");
}
function getStorePath(dataDir) {
  return import_node_path.default.join(resolveDataDir(dataDir), "quota-store.json");
}
function ensureDir(dirPath) {
  import_node_fs.default.mkdirSync(dirPath, { recursive: true });
}
function readStore(dataDir) {
  const filePath = getStorePath(dataDir);
  if (!import_node_fs.default.existsSync(filePath)) {
    return createInitialStore();
  }
  const raw = import_node_fs.default.readFileSync(filePath, "utf8");
  if (!raw.trim()) {
    return createInitialStore();
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.accounts)) {
      throw new Error("Invalid store structure");
    }
    return parsed;
  } catch (err) {
    const backupPath = `${filePath}.corrupt.${Date.now()}.bak`;
    try {
      import_node_fs.default.copyFileSync(filePath, backupPath);
    } catch {
    }
    return {
      ...createInitialStore(),
      lastSyncStatus: "warning",
      lastSyncMessage: `\u672C\u5730\u5B58\u50A8\u635F\u574F\u5DF2\u5907\u4EFD\u81F3 ${import_node_path.default.basename(backupPath)}\uFF0C\u5DF2\u91CD\u65B0\u521D\u59CB\u5316`
    };
  }
}
function writeStore(dataDir, store, options = {}) {
  const resolvedDir = resolveDataDir(dataDir);
  ensureDir(resolvedDir);
  const filePath = import_node_path.default.join(resolvedDir, "quota-store.json");
  const cleanStore = {
    ...store,
    isSimulation: false,
    // Never persist simulation flag
    schemaVersion: 1
  };
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  import_node_fs.default.writeFileSync(tmpPath, JSON.stringify(cleanStore, null, 2), "utf8");
  import_node_fs.default.renameSync(tmpPath, filePath);
  if (!options.skipSyncExport) {
    try {
      exportDeviceSnapshotToSyncDir(dataDir, cleanStore);
    } catch {
    }
  }
  return filePath;
}
function hashEmail(email) {
  if (!email || typeof email !== "string") return null;
  const norm = email.trim().toLowerCase();
  if (!norm || norm.includes("*")) return null;
  return import_node_crypto.default.createHash("sha256").update(norm).digest("hex").slice(0, 24);
}
function sanitizeDeviceId(raw) {
  const str = String(raw || "").trim();
  const ascii = str.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (ascii && ascii !== "device") return ascii;
  const hostAscii = String(import_node_os.default.hostname() || "pc").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "pc";
  const suffix = str ? import_node_crypto.default.createHash("sha256").update(str).digest("hex").slice(0, 6) : "default";
  return `${hostAscii}-${suffix}`;
}
function detectSuggestedOneDriveDir() {
  const base = process.env.OneDrive || process.env.OneDriveConsumer || process.env.OneDriveCommercial || import_node_path.default.join(import_node_os.default.homedir(), "OneDrive");
  if (base && import_node_fs.default.existsSync(base)) {
    return import_node_path.default.join(base, "agy-quota-sync");
  }
  return null;
}
function getSyncConfigPath(dataDir) {
  return import_node_path.default.join(resolveDataDir(dataDir), "sync-config.json");
}
function readSyncConfig(dataDir) {
  const cfgPath = getSyncConfigPath(dataDir);
  const suggested = detectSuggestedOneDriveDir();
  const autoDiscovered = suggested && import_node_fs.default.existsSync(suggested) ? suggested : null;
  const defaultCfg = {
    syncDir: autoDiscovered,
    autoDiscovered: Boolean(autoDiscovered),
    disabled: false,
    deviceId: sanitizeDeviceId(import_node_os.default.hostname()),
    deviceName: import_node_os.default.hostname() || "\u672C\u673A",
    maskEmailInSync: true,
    autoSyncEnabled: true,
    autoSyncIntervalMin: 5,
    activeAccountId: null,
    lastAutoSyncAt: null
  };
  if (!import_node_fs.default.existsSync(cfgPath)) return defaultCfg;
  try {
    const parsed = JSON.parse(import_node_fs.default.readFileSync(cfgPath, "utf8"));
    const common = {
      deviceId: sanitizeDeviceId(parsed.deviceId || parsed.deviceName || import_node_os.default.hostname()),
      deviceName: typeof parsed.deviceName === "string" && parsed.deviceName.trim() ? parsed.deviceName.trim() : import_node_os.default.hostname() || "\u672C\u673A",
      maskEmailInSync: parsed.maskEmailInSync !== false,
      autoSyncEnabled: parsed.autoSyncEnabled !== false,
      autoSyncIntervalMin: typeof parsed.autoSyncIntervalMin === "number" && parsed.autoSyncIntervalMin >= 1 ? parsed.autoSyncIntervalMin : 5,
      activeAccountId: typeof parsed.activeAccountId === "string" && parsed.activeAccountId.trim() ? parsed.activeAccountId.trim() : null,
      lastAutoSyncAt: typeof parsed.lastAutoSyncAt === "string" ? parsed.lastAutoSyncAt : null
    };
    if (parsed.disabled) {
      return {
        ...defaultCfg,
        ...common,
        syncDir: null,
        autoDiscovered: false,
        disabled: true
      };
    }
    return {
      ...defaultCfg,
      ...common,
      syncDir: typeof parsed.syncDir === "string" && parsed.syncDir.trim() ? parsed.syncDir.trim() : null,
      autoDiscovered: false,
      disabled: false
    };
  } catch {
    return defaultCfg;
  }
}
function writeSyncConfig(dataDir, patch) {
  const resolvedDir = resolveDataDir(dataDir);
  ensureDir(resolvedDir);
  const current = readSyncConfig(dataDir);
  const nextDeviceName = patch.deviceName !== void 0 && String(patch.deviceName).trim() ? String(patch.deviceName).trim() : current.deviceName;
  const explicitlyDisabled = patch.syncDir === null || patch.syncDir === "";
  const next = {
    syncDir: explicitlyDisabled ? null : patch.syncDir !== void 0 ? import_node_path.default.resolve(String(patch.syncDir).trim()) : current.syncDir,
    disabled: patch.syncDir !== void 0 ? explicitlyDisabled : current.disabled,
    deviceName: nextDeviceName,
    deviceId: sanitizeDeviceId(patch.deviceId || nextDeviceName || current.deviceId),
    maskEmailInSync: patch.maskEmailInSync !== void 0 ? Boolean(patch.maskEmailInSync) : current.maskEmailInSync,
    autoSyncEnabled: patch.autoSyncEnabled !== void 0 ? Boolean(patch.autoSyncEnabled) : current.autoSyncEnabled,
    autoSyncIntervalMin: typeof patch.autoSyncIntervalMin === "number" && patch.autoSyncIntervalMin >= 1 ? patch.autoSyncIntervalMin : current.autoSyncIntervalMin,
    activeAccountId: patch.activeAccountId !== void 0 ? patch.activeAccountId : current.activeAccountId,
    lastAutoSyncAt: patch.lastAutoSyncAt !== void 0 ? patch.lastAutoSyncAt : current.lastAutoSyncAt
  };
  const cfgPath = getSyncConfigPath(dataDir);
  const tmpPath = `${cfgPath}.tmp.${process.pid}`;
  import_node_fs.default.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  import_node_fs.default.renameSync(tmpPath, cfgPath);
  return next;
}
function exportDeviceSnapshotToSyncDir(dataDir, store) {
  const cfg = readSyncConfig(dataDir);
  if (!cfg.syncDir) return null;
  ensureDir(cfg.syncDir);
  const fileName = `snapshot-${cfg.deviceId}.json`;
  const outPath = import_node_path.default.join(cfg.syncDir, fileName);
  const payload = {
    schemaVersion: 1,
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    accounts: (store.accounts || []).map((a) => ({
      id: a.id,
      alias: a.alias,
      email: a.email ? cfg.maskEmailInSync ? maskEmail(a.email) : a.email : null,
      emailHash: a.emailHash || hashEmail(a.email),
      planTier: a.planTier || null,
      region: a.region || null,
      lastObservedAt: a.lastObservedAt || null,
      lastSource: a.lastSource || null,
      lastDevice: a.lastDevice || cfg.deviceName,
      buckets: a.buckets || {},
      extraBuckets: a.extraBuckets || {}
    }))
  };
  const tmpPath = `${outPath}.tmp.${process.pid}.${Date.now()}`;
  import_node_fs.default.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  import_node_fs.default.renameSync(tmpPath, outPath);
  return outPath;
}
function recordObservation(dataDir, rawPayload, source = "statusline", targetAccountId = null) {
  const observation = extractSanitizedObservation(rawPayload, source);
  if (!observation.email && targetAccountId) {
    observation.accountId = targetAccountId;
  }
  const current = readStore(dataDir);
  const { store, account, updatedCount } = mergeObservationIntoStore(current, observation);
  store.lastSyncAttemptAt = observation.observedAt;
  store.lastSyncStatus = source === "cli_usage" ? "synced" : "observed";
  store.lastSyncMessage = source === "cli_usage" ? `Synced ${account.email ? maskEmail(account.email) : account.id} via CLI /usage (${updatedCount} buckets)` : `Recorded ${source} snapshot (${updatedCount} buckets)`;
  writeStore(dataDir, store);
  if (account?.id && (source === "cli_usage" || source === "statusline")) {
    try {
      writeSyncConfig(dataDir, {
        activeAccountId: account.id,
        lastAutoSyncAt: observation.observedAt
      });
    } catch {
    }
  }
  return { store, account, updatedCount };
}

// src/auto-sync-hook.mjs
function allowAndExit() {
  process.stdout.write('{"decision":"allow"}\n');
  process.exit(0);
}
function runWorker(dataDir) {
  try {
    const cfg = readSyncConfig(dataDir);
    if (!cfg.autoSyncEnabled) process.exit(0);
    const agyBin = resolveAgyExecutable();
    const signedInEmail = detectSignedInEmail(agyBin);
    const stdout = (0, import_node_child_process2.execFileSync)(agyBin, ["usage", "--json"], {
      timeout: 12e3,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
    if (stdout) {
      const parsed = JSON.parse(stdout);
      if (signedInEmail && !parsed.email) {
        parsed.email = signedInEmail;
      }
      recordObservation(dataDir, parsed, "cli_usage", signedInEmail ? null : cfg.activeAccountId || null);
    }
  } catch {
  }
  process.exit(0);
}
function main() {
  const argv = process.argv.slice(2);
  let dataDir = resolveDataDir();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--data-dir" && argv[i + 1]) {
      dataDir = resolveDataDir(argv[++i]);
    }
  }
  if (argv.includes("--run-worker")) {
    runWorker(dataDir);
    return;
  }
  let stdinText = "";
  try {
    stdinText = import_node_fs2.default.readFileSync(0, "utf8");
  } catch {
  }
  if (stdinText.trim()) {
    try {
      const payload = JSON.parse(stdinText);
      if (payload && payload.fullyIdle === false) {
        allowAndExit();
      }
    } catch {
    }
  }
  try {
    const cfg = readSyncConfig(dataDir);
    if (!cfg.autoSyncEnabled) {
      allowAndExit();
    }
    const intervalMs = Math.max(1, cfg.autoSyncIntervalMin || 5) * 60 * 1e3;
    const lastMs = cfg.lastAutoSyncAt ? Date.parse(cfg.lastAutoSyncAt) : 0;
    if (Number.isFinite(lastMs) && Date.now() - lastMs < intervalMs) {
      allowAndExit();
    }
    writeSyncConfig(dataDir, { lastAutoSyncAt: (/* @__PURE__ */ new Date()).toISOString() });
    const scriptPath = process.argv[1];
    if (scriptPath && import_node_fs2.default.existsSync(scriptPath)) {
      const child = (0, import_node_child_process2.spawn)(
        process.execPath,
        [scriptPath, "--run-worker", "--data-dir", dataDir],
        {
          detached: true,
          windowsHide: true,
          stdio: "ignore"
        }
      );
      child.unref();
    }
  } catch {
  }
  allowAndExit();
}
main();
