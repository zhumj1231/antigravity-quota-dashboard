/**
 * Shared pure-JS data model, sanitization, merging, formatting, and simulation
 * logic for AGY Quota Dashboard (used by Node MCP server, statusLine collector,
 * MCP App UI, and standalone GitHub Pages static web app).
 */

function deepClone(value) {
  return typeof globalThis.structuredClone === 'function'
    ? globalThis.structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export const CANONICAL_BUCKETS = [
  { id: 'gemini_5h', label: 'Gemini 5h', shortLabel: 'Gemini 5h', window: '5h' },
  { id: 'gemini_weekly', label: 'Gemini Weekly', shortLabel: 'Gemini 周', window: 'weekly' },
  { id: 'claude_gpt_5h', label: 'Claude/GPT 5h', shortLabel: 'Claude/GPT 5h', window: '5h' },
  { id: 'claude_gpt_weekly', label: 'Claude/GPT Weekly', shortLabel: 'Claude/GPT 周', window: 'weekly' },
];

export const SOURCE_LABELS = {
  cli_usage: 'CLI /usage 同步',
  statusline: 'statusLine 快照',
  manual: '手动录入',
  import: 'JSON 导入',
  simulated: '模拟数据（测试）',
};

export const SOURCE_LABELS_EN = {
  cli_usage: 'CLI /usage',
  statusline: 'statusLine',
  manual: 'Manual',
  import: 'JSON Import',
  simulated: 'Simulated',
};

export function getSourceLabel(source, lang = 'en') {
  const map = lang === 'zh' ? SOURCE_LABELS : SOURCE_LABELS_EN;
  return map[source] || source || '—';
}

/**
 * Mask an email address for safe screenshot/log display.
 * e.g. "developer@example.com" -> "de***@example.com"
 */
export function maskEmail(email) {
  if (!email || typeof email !== 'string') return '未绑定邮箱';
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length <= 1) return `*@${domain}`;
  if (local.length === 2) return `${local[0]}*@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 2)}***@${domain}`;
  if (local.length <= 7) return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 4)}***${local.slice(-1)}@${domain}`;
}

/**
 * Map official quota bucket IDs to canonical UI pool keys when recognizable,
 * or preserve unknown official bucket IDs cleanly without fabricating Neon/Carbon/Hydrogen splits.
 */
export function classifyBucketId(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return null;
  const norm = rawKey.trim().toLowerCase().replace(/[\s_]+/g, '-');

  const is5h = /(^|-)5h($|-)|5-?hour|five-?hour|short/.test(norm);
  const isWeekly = /weekly|week|7d/.test(norm);
  const isGemini = /gemini/.test(norm);
  const isClaudeOrGpt = /(^|-)3p($|-)|claude|gpt|anthropic|openai|partner|third-?party/.test(norm);

  if (isGemini && is5h) return 'gemini_5h';
  if (isGemini && isWeekly) return 'gemini_weekly';
  if (isClaudeOrGpt && is5h) return 'claude_gpt_5h';
  if (isClaudeOrGpt && isWeekly) return 'claude_gpt_weekly';

  // Exact canonical keys
  if (['gemini_5h', 'gemini_weekly', 'claude_gpt_5h', 'claude_gpt_weekly'].includes(rawKey)) {
    return rawKey;
  }

  return `extra:${rawKey.trim()}`;
}

/**
 * Normalize a raw official bucket object into our minimal persisted shape.
 */
export function normalizeBucketEntry(raw, observedAtIso, source) {
  if (!raw || typeof raw !== 'object') return null;

  let remainingFraction = null;
  if (typeof raw.remaining_fraction === 'number' && Number.isFinite(raw.remaining_fraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_fraction));
  } else if (typeof raw.remainingFraction === 'number' && Number.isFinite(raw.remainingFraction)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingFraction));
  } else if (typeof raw.remaining_percentage === 'number' && Number.isFinite(raw.remaining_percentage)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remaining_percentage / 100));
  } else if (typeof raw.remainingPercentage === 'number' && Number.isFinite(raw.remainingPercentage)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingPercentage / 100));
  } else if (typeof raw.remainingPercent === 'number' && Number.isFinite(raw.remainingPercent)) {
    remainingFraction = Math.max(0, Math.min(1, raw.remainingPercent / 100));
  }

  let remainingAmount = null;
  if (typeof raw.remaining_amount === 'number' && Number.isFinite(raw.remaining_amount)) {
    remainingAmount = raw.remaining_amount;
  } else if (typeof raw.remainingAmount === 'number' && Number.isFinite(raw.remainingAmount)) {
    remainingAmount = raw.remainingAmount;
  }

  let resetTime = null;
  const rawResetTime = raw.reset_time ?? raw.resetTime ?? raw.resets_at ?? raw.resetsAt;
  if (typeof rawResetTime === 'string' && rawResetTime.trim()) {
    const parsed = Date.parse(rawResetTime.trim());
    if (Number.isFinite(parsed)) {
      resetTime = new Date(parsed).toISOString();
    }
  } else if (typeof raw.reset_in_seconds === 'number' && Number.isFinite(raw.reset_in_seconds) && raw.reset_in_seconds >= 0) {
    const baseMs = Date.parse(observedAtIso) || Date.now();
    resetTime = new Date(baseMs + raw.reset_in_seconds * 1000).toISOString();
  } else if (typeof raw.resetInSeconds === 'number' && Number.isFinite(raw.resetInSeconds) && raw.resetInSeconds >= 0) {
    const baseMs = Date.parse(observedAtIso) || Date.now();
    resetTime = new Date(baseMs + raw.resetInSeconds * 1000).toISOString();
  }

  const disabled = Boolean(raw.disabled);

  // If completely empty (no fraction, no amount, not disabled), return null so we don't overwrite known data
  if (remainingFraction === null && remainingAmount === null && !disabled && !resetTime) {
    return null;
  }

  return {
    remainingFraction,
    remainingAmount,
    resetTime,
    disabled,
    observedAt: observedAtIso,
    source: source || 'statusline',
  };
}

/**
 * Extract ONLY minimal allowed fields from an official statusLine or agy usage JSON payload.
 * Never retains cwd, transcript_path, conversation_id, workspace, cost, or tokens.
 */
export function extractSanitizedObservation(payload, defaultSource = 'statusline', nowIso = new Date().toISOString()) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('输入不是有效的 JSON 对象');
  }

  const email = typeof payload.email === 'string' && payload.email.trim()
    ? payload.email.trim().toLowerCase()
    : (typeof payload.account?.email === 'string' ? payload.account.email.trim().toLowerCase() : null);

  const planTier = typeof payload.plan_tier === 'string' && payload.plan_tier.trim()
    ? payload.plan_tier.trim()
    : (typeof payload.planTier === 'string' && payload.planTier.trim() ? payload.planTier.trim() : null);

  const observedAt = typeof payload.observedAt === 'string' && Number.isFinite(Date.parse(payload.observedAt))
    ? new Date(Date.parse(payload.observedAt)).toISOString()
    : nowIso;

  const buckets = {};
  const extraBuckets = {};

  // Format A: statusLine payload -> payload.quota = { "gemini-weekly": { remaining_fraction, reset_time, ... } }
  if (payload.quota && typeof payload.quota === 'object' && !Array.isArray(payload.quota)) {
    for (const [rawKey, rawVal] of Object.entries(payload.quota)) {
      const normalized = normalizeBucketEntry(rawVal, observedAt, defaultSource);
      if (!normalized) continue;
      const mapped = classifyBucketId(rawKey);
      if (!mapped) continue;
      if (mapped.startsWith('extra:')) {
        extraBuckets[rawKey.trim()] = normalized;
      } else {
        buckets[mapped] = normalized;
      }
    }
  }

  // Format B: array-based limits (e.g., if agy usage --json returns { limits: [...] } or { quotas: [...] })
  const listCandidate = Array.isArray(payload.limits)
    ? payload.limits
    : (Array.isArray(payload.quotas) ? payload.quotas : (Array.isArray(payload.buckets) ? payload.buckets : null));
  if (listCandidate) {
    for (const item of listCandidate) {
      if (!item || typeof item !== 'object') continue;
      const rawKey = item.id || item.bucket || item.model_group || item.modelGroup || item.group || item.name;
      const windowHint = item.limit_type || item.limitType || item.window || item.period || '';
      const combinedKey = windowHint && rawKey && !String(rawKey).toLowerCase().includes(String(windowHint).toLowerCase())
        ? `${rawKey}-${windowHint}`
        : String(rawKey || '');
      const normalized = normalizeBucketEntry(item, observedAt, defaultSource);
      if (!normalized || !combinedKey) continue;
      const mapped = classifyBucketId(combinedKey);
      if (!mapped) continue;
      if (mapped.startsWith('extra:')) {
        extraBuckets[combinedKey.trim()] = normalized;
      } else {
        buckets[mapped] = normalized;
      }
    }
  }

  // Format C: official `agy usage --json` -> payload.command.data.groups[].buckets[]
  const groupsCandidate = Array.isArray(payload.command?.data?.groups)
    ? payload.command.data.groups
    : (Array.isArray(payload.data?.groups) ? payload.data.groups : (Array.isArray(payload.groups) ? payload.groups : null));
  if (groupsCandidate) {
    for (const group of groupsCandidate) {
      if (!group || typeof group !== 'object' || !Array.isArray(group.buckets)) continue;
      for (const item of group.buckets) {
        if (!item || typeof item !== 'object') continue;
        const rawKey = item.id || `${group.name || ''}-${item.window || item.name || ''}`;
        const normalized = normalizeBucketEntry(item, observedAt, defaultSource);
        if (!normalized || !rawKey) continue;
        const mapped = classifyBucketId(rawKey);
        if (!mapped) continue;
        if (mapped.startsWith('extra:')) {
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
    extraBuckets,
  };
}

/**
 * Create a clean default empty store with 3 starter account slots or empty list.
 * Default starts with 0 fake numbers; creates 3 editable placeholder slots only if user requests,
 * OR starts with empty accounts + quick "初始化 3 个账号槽位" / "添加账号".
 * Let's pre-create 3 clean unconfigured account slots with null values ("未知") so the 3-card layout
 * is immediately ready for the user's 3 Google AI Pro accounts without fabricating any quota numbers!
 */
export function createInitialStore() {
  return {
    schemaVersion: 1,
    activeEmail: null,
    lastSyncAttemptAt: null,
    lastSyncStatus: null,
    lastSyncMessage: null,
    accounts: [
      createEmptyAccount({ id: 'acct-1', alias: '账号 #1（主力 Pro）', planTier: 'Pro' }),
      createEmptyAccount({ id: 'acct-2', alias: '账号 #2（备用 Pro）', planTier: 'Pro' }),
      createEmptyAccount({ id: 'acct-3', alias: '账号 #3（扩展 Pro）', planTier: 'Pro' }),
    ],
  };
}

export function createEmptyAccount({ id, alias = null, email = null, planTier = null, region = null } = {}) {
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
      claude_gpt_weekly: null,
    },
    extraBuckets: {},
  };
}

/**
 * Merge a sanitized observation into the persistent store without clobbering
 * missing buckets (partial updates keep independent observedAt per bucket).
 */
export function mergeObservationIntoStore(store, observation) {
  const next = deepClone(store && Array.isArray(store.accounts) ? store : createInitialStore());
  const normEmail = observation.email ? observation.email.trim().toLowerCase() : null;

  let target = null;
  if (normEmail) {
    target = next.accounts.find((a) => a.email && a.email.toLowerCase() === normEmail);
    if (!target) {
      // Bind to first unconfigured placeholder slot if one has no email and no observations yet
      target = next.accounts.find((a) => !a.email && !a.lastObservedAt);
      if (target) {
        target.email = normEmail;
      } else {
        target = createEmptyAccount({
          alias: `账号 #${next.accounts.length + 1}`,
          email: normEmail,
          planTier: observation.planTier,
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
    throw new Error('观测数据缺少账号邮箱或 ID，且本地无可用账号卡片');
  }

  if (observation.planTier) {
    target.planTier = observation.planTier;
  }

  let updatedCount = 0;
  if (observation.buckets && typeof observation.buckets === 'object') {
    for (const [key, val] of Object.entries(observation.buckets)) {
      if (!val) continue;
      const existing = target.buckets[key];
      // Preserve known remainingFraction if incoming partial update only had resetTime or vice versa
      target.buckets[key] = {
        remainingFraction: val.remainingFraction !== null ? val.remainingFraction : (existing?.remainingFraction ?? null),
        remainingAmount: val.remainingAmount !== null ? val.remainingAmount : (existing?.remainingAmount ?? null),
        resetTime: val.resetTime !== null ? val.resetTime : (existing?.resetTime ?? null),
        disabled: val.disabled,
        observedAt: val.observedAt || observation.observedAt,
        source: val.source || observation.source,
      };
      updatedCount++;
    }
  }

  if (observation.extraBuckets && typeof observation.extraBuckets === 'object') {
    target.extraBuckets = target.extraBuckets || {};
    for (const [key, val] of Object.entries(observation.extraBuckets)) {
      if (!val) continue;
      const existing = target.extraBuckets[key];
      target.extraBuckets[key] = {
        remainingFraction: val.remainingFraction !== null ? val.remainingFraction : (existing?.remainingFraction ?? null),
        remainingAmount: val.remainingAmount !== null ? val.remainingAmount : (existing?.remainingAmount ?? null),
        resetTime: val.resetTime !== null ? val.resetTime : (existing?.resetTime ?? null),
        disabled: val.disabled,
        observedAt: val.observedAt || observation.observedAt,
        source: val.source || observation.source,
      };
      updatedCount++;
    }
  }

  if (updatedCount > 0 || observation.observedAt) {
    target.lastObservedAt = observation.observedAt;
    target.lastSource = observation.source;
  }

  if (normEmail && (observation.source === 'statusline' || observation.source === 'cli_usage')) {
    next.activeEmail = normEmail;
  }

  return { store: next, account: target, updatedCount };
}

/**
 * Apply manual bucket edits to a specific account in a store (shared by MCP server and static web UI).
 */
export function applyManualQuotaPatch(store, accountId, bucketsPatch, nowMs = Date.now()) {
  const next = deepClone(store && Array.isArray(store.accounts) ? store : createInitialStore());
  const target = next.accounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error(`未找到目标账号 ${accountId}`);
  }

  const nowIso = new Date(nowMs).toISOString();
  let updatedCount = 0;

  for (const [bucketKey, patch] of Object.entries(bucketsPatch || {})) {
    if (!patch) continue;
    const isCanonical = CANONICAL_BUCKETS.some((b) => b.id === bucketKey);
    const bucketMap = isCanonical ? target.buckets : (target.extraBuckets = target.extraBuckets || {});

    if (patch.clear) {
      if (isCanonical) bucketMap[bucketKey] = null;
      else delete bucketMap[bucketKey];
      updatedCount++;
      continue;
    }

    const prev = bucketMap[bucketKey];
    const disabled = Boolean(patch.disabled);
    let remainingFraction = prev?.remainingFraction ?? null;
    if (patch.remainingPercent !== undefined) {
      remainingFraction =
        patch.remainingPercent === null
          ? null
          : Math.max(0, Math.min(1, patch.remainingPercent / 100));
    }

    let resetTime = prev?.resetTime ?? null;
    if (patch.resetInput !== undefined) {
      if (patch.resetInput === null || !String(patch.resetInput).trim()) {
        resetTime = null;
      } else {
        const parsedIso = parseResetInput(String(patch.resetInput), nowMs);
        if (!parsedIso) {
          throw new Error(
            `无法解析重置时间「${patch.resetInput}」，可使用如 "3h 20m"、"2d 4h" 或 "2026-12-13 18:00"`,
          );
        }
        resetTime = parsedIso;
      }
    }

    if (remainingFraction === null && resetTime === null && !disabled && !prev) {
      continue;
    }

    bucketMap[bucketKey] = {
      remainingFraction: disabled ? null : remainingFraction,
      remainingAmount: prev?.remainingAmount ?? null,
      resetTime: disabled ? null : resetTime,
      disabled,
      observedAt: nowIso,
      source: 'manual',
    };
    updatedCount++;
  }

  if (updatedCount > 0) {
    target.lastObservedAt = nowIso;
    target.lastSource = 'manual';
    next.lastSyncAttemptAt = nowIso;
    next.lastSyncStatus = 'manual_updated';
    next.lastSyncMessage = `已手动更新 ${target.alias}（${updatedCount} 项额度）`;
  }

  return { store: next, account: target, updatedCount };
}

/**
 * Import either an exported dashboard store JSON or a single official statusLine/CLI usage JSON.
 */
export function importAnySnapshotIntoStore(store, parsed, targetAccountId = null, nowIso = new Date().toISOString()) {
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) {
    let current = deepClone(store && Array.isArray(store.accounts) ? store : createInitialStore());
    let importedAccounts = 0;
    for (const acct of parsed.accounts) {
      if (!acct || typeof acct !== 'object') continue;
      const obs = {
        accountId: acct.id,
        email: acct.email || null,
        planTier: acct.planTier || null,
        observedAt: acct.lastObservedAt || nowIso,
        source: 'import',
        buckets: acct.buckets || {},
        extraBuckets: acct.extraBuckets || {},
      };
      if (obs.email || current.accounts.some((a) => a.id === obs.accountId)) {
        const res = mergeObservationIntoStore(current, obs);
        if (acct.alias) res.account.alias = acct.alias;
        current = res.store;
        importedAccounts++;
      }
    }
    current.lastSyncAttemptAt = nowIso;
    current.lastSyncStatus = 'imported';
    current.lastSyncMessage = `已导入 ${importedAccounts} 个账号的快照记录`;
    return { store: current, message: current.lastSyncMessage };
  }

  const obs = extractSanitizedObservation(parsed, 'import', nowIso);
  if (!obs.email && targetAccountId) {
    obs.accountId = targetAccountId;
  }
  const res = mergeObservationIntoStore(store, obs);
  res.store.lastSyncAttemptAt = obs.observedAt;
  res.store.lastSyncStatus = 'imported';
  res.store.lastSyncMessage = `已导入 ${res.account.alias} 的快照（更新 ${res.updatedCount} 项）`;
  return { store: res.store, message: res.store.lastSyncMessage };
}

function parseTs(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return 0;
  const ms = Date.parse(isoStr);
  return Number.isFinite(ms) ? ms : 0;
}

function isMaskedEmail(email) {
  return typeof email === 'string' && email.includes('*');
}

/**
 * Merge a remote device's sanitized snapshot into the local store strictly by
 * newest per-bucket observedAt timestamp (conflict-free multi-PC sync).
 */
export function mergeDeviceSnapshotIntoStore(localStore, remoteSnapshot, emailHashFn = null) {
  const next = deepClone(
    localStore && Array.isArray(localStore.accounts) ? localStore : createInitialStore(),
  );
  if (!remoteSnapshot || typeof remoteSnapshot !== 'object' || !Array.isArray(remoteSnapshot.accounts)) {
    return { store: next, mergedBuckets: 0, matchedAccounts: 0 };
  }

  const remoteDevice = remoteSnapshot.deviceName || remoteSnapshot.deviceId || '其他设备';
  let mergedBuckets = 0;
  let matchedAccounts = 0;

  const hashOf = (email) => {
    if (!email || isMaskedEmail(email) || !emailHashFn) return null;
    return emailHashFn(email.trim().toLowerCase());
  };

  for (const rAcct of remoteSnapshot.accounts) {
    if (!rAcct || typeof rAcct !== 'object') continue;
    const rHasAnyBucket =
      Object.values(rAcct.buckets || {}).some(Boolean) ||
      Object.values(rAcct.extraBuckets || {}).some(Boolean);
    if (!rHasAnyBucket && !rAcct.lastObservedAt) continue;

    const rEmailClean =
      typeof rAcct.email === 'string' && rAcct.email.trim() && !isMaskedEmail(rAcct.email)
        ? rAcct.email.trim().toLowerCase()
        : null;
    const rHash = rAcct.emailHash || (rEmailClean ? hashOf(rEmailClean) : null);

    // Match priority: 1) emailHash  2) plaintext email  3) id  4) alias
    let target = null;
    if (rHash) {
      target = next.accounts.find((a) => {
        const localHash = a.emailHash || hashOf(a.email);
        return localHash && localHash === rHash;
      });
    }
    if (!target && rEmailClean) {
      target = next.accounts.find((a) => a.email && a.email.toLowerCase() === rEmailClean);
    }
    if (!target && rAcct.id) {
      target = next.accounts.find((a) => a.id === rAcct.id);
    }
    if (!target && rAcct.alias) {
      target = next.accounts.find((a) => a.alias && a.alias === rAcct.alias);
    }
    if (!target) {
      // Reuse an unconfigured placeholder slot if available
      target = next.accounts.find((a) => !a.email && !a.lastObservedAt);
      if (!target) {
        target = createEmptyAccount({
          id: rAcct.id || undefined,
          alias: rAcct.alias || `账号 #${next.accounts.length + 1}`,
          email: rEmailClean,
          planTier: rAcct.planTier || null,
        });
        next.accounts.push(target);
      }
    }

    if (rEmailClean && !target.email) {
      target.email = rEmailClean;
    } else if (!target.email && typeof rAcct.email === 'string' && rAcct.email.trim()) {
      target.displayEmail = rAcct.email.trim();
    }
    if (rHash && !target.emailHash) {
      target.emailHash = rHash;
    }
    if (rAcct.planTier && !target.planTier) {
      target.planTier = rAcct.planTier;
    }
    if (rAcct.region && !target.region) {
      target.region = rAcct.region;
    }
    if (rAcct.alias && (!target.alias || target.alias.startsWith('账号 #')) && !target.lastObservedAt) {
      target.alias = rAcct.alias;
    }

    let acctChanged = false;

    const mergeBucketMap = (localMap, remoteMap) => {
      for (const [key, rBucket] of Object.entries(remoteMap || {})) {
        if (!rBucket || typeof rBucket !== 'object') continue;
        const lBucket = localMap[key];
        const rTs = parseTs(rBucket.observedAt);
        const lTs = parseTs(lBucket?.observedAt);
        if (!lBucket || (rTs > 0 && rTs > lTs)) {
          localMap[key] = {
            remainingFraction: rBucket.remainingFraction ?? null,
            remainingAmount: rBucket.remainingAmount ?? null,
            resetTime: rBucket.resetTime ?? null,
            disabled: Boolean(rBucket.disabled),
            observedAt: rBucket.observedAt,
            source: rBucket.source || 'import',
            sourceDevice: rBucket.sourceDevice || remoteDevice,
          };
          mergedBuckets++;
          acctChanged = true;
        }
      }
    };

    target.buckets = target.buckets || {
      gemini_5h: null,
      gemini_weekly: null,
      claude_gpt_5h: null,
      claude_gpt_weekly: null,
    };
    target.extraBuckets = target.extraBuckets || {};

    mergeBucketMap(target.buckets, rAcct.buckets);
    mergeBucketMap(target.extraBuckets, rAcct.extraBuckets);

    const rLastTs = parseTs(rAcct.lastObservedAt);
    const lLastTs = parseTs(target.lastObservedAt);
    if (acctChanged && rLastTs >= lLastTs) {
      target.lastObservedAt = rAcct.lastObservedAt || target.lastObservedAt;
      target.lastSource = rAcct.lastSource || target.lastSource;
      target.lastDevice = rAcct.lastDevice || remoteDevice;
    }

    if (acctChanged) matchedAccounts++;
  }

  return { store: next, mergedBuckets, matchedAccounts };
}

/**
 * Evaluate display state for a single quota bucket at current timestamp.
 */
export function evaluateBucketDisplay(bucket, nowMs = Date.now(), lang = 'en') {
  const isZh = lang === 'zh';
  if (!bucket) {
    return {
      status: 'unknown',
      color: 'gray',
      percent: null,
      amountText: null,
      statusBadge: isZh ? '未知' : 'Unknown',
      countdownText: isZh ? '尚未观测' : 'Not observed',
      remainingMs: null,
      resetTimeText: '—',
      observedAgoText: isZh ? '从未观测' : 'Never observed',
      expiredPendingConfirm: false,
      sourceLabel: '—',
    };
  }

  if (bucket.disabled) {
    return {
      status: 'disabled',
      color: 'gray',
      percent: null,
      amountText: null,
      statusBadge: isZh ? '未启用 / 无额度' : 'Disabled / N/A',
      countdownText: isZh ? '当前不可用' : 'Unavailable',
      remainingMs: null,
      resetTimeText: '—',
      observedAgoText: formatRelativePast(bucket.observedAt, nowMs, lang),
      expiredPendingConfirm: false,
      sourceLabel: getSourceLabel(bucket.source, lang),
    };
  }

  const hasFraction = typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction);
  const percent = hasFraction ? Math.max(0, Math.min(100, Math.round(bucket.remainingFraction * 1000) / 10)) : null;
  const amountText = typeof bucket.remainingAmount === 'number' ? String(bucket.remainingAmount) : null;

  let expiredPendingConfirm = false;
  let countdownText = isZh ? '未提供重置时间' : 'No reset time';
  let remainingMs = null;
  let resetTimeText = '—';

  if (bucket.resetTime) {
    const resetMs = Date.parse(bucket.resetTime);
    const observedMs = Date.parse(bucket.observedAt || 0) || 0;
    if (Number.isFinite(resetMs)) {
      resetTimeText = formatLocalDateTime(resetMs, lang);
      remainingMs = Math.max(0, resetMs - nowMs);
      if (resetMs <= nowMs && observedMs < resetMs) {
        expiredPendingConfirm = true;
        countdownText = isZh ? '已过重置时间 · 待确认' : 'Reset passed · Pending confirm';
      } else if (resetMs <= nowMs) {
        countdownText = isZh ? '已到重置窗口 · 待刷新' : 'Reset window reached · Refresh';
      } else {
        countdownText = isZh
          ? `还剩 ${formatDuration(resetMs - nowMs, lang)}`
          : `Resets in ${formatDuration(resetMs - nowMs, lang)}`;
      }
    }
  }

  let color = 'gray';
  let status = 'unknown';
  let statusBadge = isZh ? '未知' : 'Unknown';

  if (expiredPendingConfirm) {
    color = 'gray';
    status = 'pending_confirm';
    statusBadge = isZh ? '待确认（重置时间已过）' : 'Pending confirm (reset passed)';
  } else if (percent !== null) {
    if (percent === 0) {
      color = 'red';
      status = 'exhausted';
      statusBadge = isZh ? '已耗尽 (0%)' : 'Exhausted (0%)';
    } else if (percent < 20) {
      color = 'red';
      status = 'low';
      statusBadge = isZh ? '低额度预警' : 'Low quota';
    } else if (percent <= 50) {
      color = 'yellow';
      status = 'medium';
      statusBadge = isZh ? '中等余量' : 'Moderate';
    } else {
      color = 'green';
      status = 'healthy';
      statusBadge = isZh ? '充足' : 'Healthy';
    }
  } else if (amountText !== null) {
    color = 'green';
    status = 'amount_only';
    statusBadge = isZh ? `余量 ${amountText}` : `Remaining ${amountText}`;
  }

  return {
    status,
    color,
    percent,
    amountText,
    statusBadge,
    countdownText,
    remainingMs,
    resetTimeText,
    observedAgoText: formatRelativePast(bucket.observedAt, nowMs, lang),
    expiredPendingConfirm,
    sourceLabel: getSourceLabel(bucket.source, lang),
  };
}

export function evaluateFreshness(observedAtIso, nowMs = Date.now(), lang = 'en') {
  const isZh = lang === 'zh';
  if (!observedAtIso) {
    return { level: 'none', label: isZh ? '从未观测' : 'Never observed', color: 'gray' };
  }
  const ts = Date.parse(observedAtIso);
  if (!Number.isFinite(ts)) {
    return { level: 'none', label: isZh ? '时间无效' : 'Invalid time', color: 'gray' };
  }
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 300) return { level: 'fresh', label: isZh ? '刚刚' : 'Just now', color: 'green' };
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return { level: 'recent', label: isZh ? `${mins} 分钟前` : `${mins}m ago`, color: 'green' };
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return { level: 'aging', label: isZh ? `${hrs} 小时前` : `${hrs}h ago`, color: 'yellow' };
  }
  const days = Math.floor(diffSec / 86400);
  return { level: 'stale', label: isZh ? `${days} 天前（陈旧）` : `${days}d ago (stale)`, color: 'red' };
}

export function formatRelativePast(isoStr, nowMs = Date.now(), lang = 'en') {
  const isZh = lang === 'zh';
  if (!isoStr) return isZh ? '从未观测' : 'Never observed';
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return isZh ? '时间无效' : 'Invalid time';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return isZh ? '刚刚' : 'Just now';
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return isZh ? `${mins} 分钟前` : `${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return isZh ? `${hrs} 小时前` : `${hrs}h ago`;
  }
  const days = Math.floor(diffSec / 86400);
  return isZh ? `${days} 天前` : `${days}d ago`;
}

export function formatDuration(ms, lang = 'en') {
  const isZh = lang === 'zh';
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return isZh ? `${days}天 ${hours}小时` : `${days}d ${hours}h`;
  if (hours > 0) return isZh ? `${hours}小时 ${mins}分` : `${hours}h ${mins}m`;
  return isZh ? `${mins}分钟` : `${mins}m`;
}

export function formatLocalDateTime(msOrIso, lang = 'en') {
  const ms = typeof msOrIso === 'number' ? msOrIso : Date.parse(msOrIso);
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

/**
 * Parse a relative duration input like "3h 20m", "45m", "2d 4h", or ISO/local datetime string
 * into an ISO UTC timestamp.
 */
export function parseResetInput(inputStr, nowMs = Date.now()) {
  if (!inputStr || typeof inputStr !== 'string') return null;
  const s = inputStr.trim();
  if (!s) return null;

  // Try relative pattern: e.g. 2d 3h 15m, 4.5h, 30m, 120s
  const relRegex = /^(?:(\d+(?:\.\d+)?)\s*(?:d|天))?\s*(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|小时))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|分|分钟))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|秒))?$/i;
  const m = s.match(relRegex);
  if (m && (m[1] || m[2] || m[3] || m[4])) {
    const days = parseFloat(m[1] || '0');
    const hrs = parseFloat(m[2] || '0');
    const mins = parseFloat(m[3] || '0');
    const secs = parseFloat(m[4] || '0');
    const totalMs = (((days * 24 + hrs) * 60 + mins) * 60 + secs) * 1000;
    if (totalMs >= 0) {
      return new Date(nowMs + totalMs).toISOString();
    }
  }

  // Fallback: standard date parser (ISO or YYYY-MM-DD HH:mm)
  const normalized = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
  const parsed = Date.parse(normalized);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }
  return null;
}

/**
 * Build isolated simulation dataset covering all acceptance scenarios:
 * - 3 accounts
 * - 0%, <20% low, 20-50% yellow, >50% green, 100% full
 * - unknown / disabled (无额度)
 * - expired resetTime (已过重置时间·待确认)
 * - partial update (independent observedAt timestamps per bucket)
 */
export function createSimulationStore(nowMs = Date.now(), lang = 'en') {
  const isZh = lang === 'zh';
  const min = 60 * 1000;
  const hr = 60 * min;
  const iso = (deltaMs) => new Date(nowMs + deltaMs).toISOString();

  return {
    schemaVersion: 1,
    isSimulation: true,
    activeEmail: 'alpha.pro@example.com',
    lastSyncAttemptAt: iso(-2 * min),
    lastSyncStatus: 'simulated',
    lastSyncMessage: isZh
      ? '当前处于模拟测试模式（仅用于 UI/边界验证，不写入本地正式文件）'
      : 'Simulation mode active (for UI verification only, never saved locally)',
    accounts: [
      {
        id: 'sim-1',
        alias: null,
        email: 'alpha.pro@example.com',
        planTier: 'Pro',
        region: isZh ? '美区' : 'US',
        lastObservedAt: iso(-2 * min),
        lastSource: 'simulated',
        buckets: {
          gemini_5h: {
            remainingFraction: 0.14, // <20% Red
            remainingAmount: null,
            resetTime: iso(2 * hr + 18 * min),
            disabled: false,
            observedAt: iso(-2 * min),
            source: 'simulated',
          },
          gemini_weekly: {
            remainingFraction: 0.68, // >50% Green
            remainingAmount: null,
            resetTime: iso(3 * 24 * hr + 5 * hr),
            disabled: false,
            observedAt: iso(-2 * min),
            source: 'simulated',
          },
          claude_gpt_5h: {
            remainingFraction: 0.36, // 20-50% Yellow
            remainingAmount: null,
            resetTime: iso(4 * hr + 5 * min),
            disabled: false,
            observedAt: iso(-45 * min), // Partial update: older observedAt than gemini
            source: 'simulated',
          },
          claude_gpt_weekly: {
            remainingFraction: 1.0, // 100% Full
            remainingAmount: null,
            resetTime: iso(6 * 24 * hr),
            disabled: false,
            observedAt: iso(-45 * min),
            source: 'simulated',
          },
        },
        extraBuckets: {},
      },
      {
        id: 'sim-2',
        alias: null,
        email: 'beta.backup@example.com',
        planTier: 'Pro',
        region: isZh ? '日区' : 'JP',
        lastObservedAt: iso(-7 * hr),
        lastSource: 'simulated',
        buckets: {
          gemini_5h: {
            remainingFraction: 0.0, // 0% Exhausted
            remainingAmount: null,
            resetTime: iso(42 * min),
            disabled: false,
            observedAt: iso(-25 * min),
            source: 'simulated',
          },
          gemini_weekly: {
            remainingFraction: 0.21, // 20-50% Yellow boundary
            remainingAmount: null,
            resetTime: iso(-90 * min), // Expired! observedAt < resetTime -> 待确认
            disabled: false,
            observedAt: iso(-7 * hr),
            source: 'simulated',
          },
          claude_gpt_5h: {
            remainingFraction: null,
            remainingAmount: null,
            resetTime: null,
            disabled: true, // Disabled / 无额度
            observedAt: iso(-7 * hr),
            source: 'simulated',
          },
          claude_gpt_weekly: null, // Unknown (gray)
        },
        extraBuckets: {},
      },
      {
        id: 'sim-3',
        alias: null,
        email: 'gamma.work@example.com',
        planTier: 'Pro',
        region: isZh ? '新加坡' : 'SG',
        lastObservedAt: iso(-12 * min),
        lastSource: 'simulated',
        buckets: {
          gemini_5h: {
            remainingFraction: 1.0, // 100%
            remainingAmount: null,
            resetTime: iso(4 * hr + 55 * min),
            disabled: false,
            observedAt: iso(-12 * min),
            source: 'simulated',
          },
          gemini_weekly: {
            remainingFraction: 0.94, // >50% Green
            remainingAmount: null,
            resetTime: iso(5 * 24 * hr + 12 * hr),
            disabled: false,
            observedAt: iso(-12 * min),
            source: 'simulated',
          },
          claude_gpt_5h: {
            remainingFraction: 0.49, // 20-50% Yellow
            remainingAmount: null,
            resetTime: iso(1 * hr + 50 * min),
            disabled: false,
            observedAt: iso(-36 * hr), // Stale partial bucket
            source: 'simulated',
          },
          claude_gpt_weekly: {
            remainingFraction: 0.85,
            remainingAmount: null,
            resetTime: iso(4 * 24 * hr),
            disabled: false,
            observedAt: iso(-36 * hr),
            source: 'simulated',
          },
        },
        extraBuckets: {},
      },
    ],
  };
}
