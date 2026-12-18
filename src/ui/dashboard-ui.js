import {
  CANONICAL_BUCKETS,
  createSimulationStore,
  evaluateBucketDisplay,
  evaluateFreshness,
  formatLocalDateTime,
  getSourceLabel,
  maskEmail,
} from '../core/quota-model.mjs';
import { formatRegionLabel, resolveLang, t } from './i18n.js';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pillClass(color) {
  if (color === 'green') return 'qd-pill qd-pill-green';
  if (color === 'yellow') return 'qd-pill qd-pill-yellow';
  if (color === 'red') return 'qd-pill qd-pill-red';
  return 'qd-pill qd-pill-gray';
}

function barClass(color) {
  if (color === 'green') return 'qd-bar-fill qd-bar-green';
  if (color === 'yellow') return 'qd-bar-fill qd-bar-yellow';
  if (color === 'red') return 'qd-bar-fill qd-bar-red';
  return 'qd-bar-fill qd-bar-gray';
}

// Unified 5-stop perceptual HSL ramp for both quota remaining and reset recharge:
// 0.00 = vivid alert red (#ff3b30), 0.25 = bright orange (#f97316),
// 0.50 = vivid amber-yellow (#eab308), 0.75 = lime-green (#84cc16),
// 1.00 = emerald green (#22c55e).
const RAMP_STOPS = [
  { t: 0.0, h: 3, s: 100, l: 59 },
  { t: 0.25, h: 25, s: 95, l: 53 },
  { t: 0.5, h: 45, s: 93, l: 50 },
  { t: 0.75, h: 84, s: 81, l: 48 },
  { t: 1.0, h: 142, s: 71, l: 45 },
];

function ratioToRampColor(ratio) {
  const x = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  for (let i = 0; i < RAMP_STOPS.length - 1; i++) {
    const a = RAMP_STOPS[i];
    const b = RAMP_STOPS[i + 1];
    if (x <= b.t) {
      const k = (x - a.t) / (b.t - a.t);
      const h = Math.round(a.h + (b.h - a.h) * k);
      const s = Math.round(a.s + (b.s - a.s) * k);
      const l = Math.round(a.l + (b.l - a.l) * k);
      return `hsl(${h} ${s}% ${l}%)`;
    }
  }
  return 'hsl(142 71% 45%)';
}

function formatInputDate(isoStr) {
  if (!isoStr) return '';
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function createDashboardController(rootEl, adapter) {
  const state = {
    mode: adapter.mode || 'mcp', // 'mcp' | 'web'
    lang: resolveLang(adapter.initialLocale || 'en'),
    manualLangOverride: false,
    store: null,
    statusLineInfo: null,
    syncConfig: null,
    syncSummary: null,
    suggestedOneDriveDir: null,
    storePath: null,
    collectorPath: null,
    simulation: false,
    showFullEmails: false,
    revealedEmails: new Set(),
    busyAction: null,
    notice: null, // { type: 'info'|'err', text }
    modal: null,
    webTheme: adapter.initialTheme || 'light',
  };

  let tickTimer = null;

  const msg = (key, params) => t(state.lang, key, params);

  function setNotice(type, text) {
    state.notice = text ? { type, text } : null;
  }

  function getActiveStore() {
    if (state.simulation) {
      return createSimulationStore(Date.now(), state.lang);
    }
    return state.store;
  }

  function renderResetPips(windowType, remainingMs) {
    if (remainingMs === null || remainingMs <= 0) return '';
    if (windowType !== '5h' && windowType !== 'weekly') return '';
    const total = windowType === '5h' ? 5 : 7;
    const unitMs = windowType === '5h' ? 3_600_000 : 86_400_000;
    const unitsLeft = Math.min(total, Math.max(0, remainingMs / unitMs));
    const chargedUnits = Math.max(0, Math.min(total, total - unitsLeft));
    const chargeRatio = chargedUnits / total;
    const pipColor = ratioToRampColor(chargeRatio);
    const roundedCharged = Math.round(chargedUnits * 10) / 10;
    const roundedLeft = Math.round(unitsLeft * 10) / 10;
    const title =
      state.lang === 'zh'
        ? windowType === '5h'
          ? `5 小时充能进度 · 每格 1 小时（已充 ${roundedCharged}/5h，还剩 ${roundedLeft}h）`
          : `7 天充能进度 · 每格 1 天（已充 ${roundedCharged}/7 天，还剩 ${roundedLeft} 天）`
        : windowType === '5h'
          ? `5h recharge · 1 segment = 1h (${roundedCharged}/5h charged, ~${roundedLeft}h left)`
          : `7-day recharge · 1 segment = 1d (${roundedCharged}/7d charged, ~${roundedLeft}d left)`;

    let pipsHtml = '';
    for (let i = 0; i < total; i++) {
      const fill = Math.max(0, Math.min(1, chargedUnits - i));
      const pct = Math.round(fill * 100);
      pipsHtml += `<span class="qd-pip"><span class="qd-pip-fill" style="width:${pct}%"></span></span>`;
    }
    return `<span class="qd-pips${unitsLeft <= 1.0 ? ' qd-pips-soon' : ''}" style="--qd-pip-color:${pipColor}" title="${esc(title)}" aria-label="${esc(title)}">${pipsHtml}</span>`;
  }

  function renderBucketRow(label, bucket, nowMs, windowType = null) {
    const d = evaluateBucketDisplay(bucket, nowMs, state.lang);
    const isResetReady = d.expiredPendingConfirm;
    const widthPct = isResetReady ? 100 : (d.percent !== null ? d.percent : d.status === 'disabled' ? 0 : 100);
    const hasRampColor = !isResetReady && d.percent !== null;
    const rampColor = hasRampColor ? ratioToRampColor(d.percent / 100) : null;
    const isExhausted = hasRampColor && d.percent === 0;
    const pendingSuffix = state.lang === 'zh' ? ' · 待确认' : ' · Pending';
    const rightVal =
      d.percent !== null
        ? `${d.percent}%${isResetReady ? pendingSuffix : ''}`
        : d.statusBadge;

    const deviceSuffix = bucket?.sourceDevice ? ` · ${bucket.sourceDevice}` : '';
    const observedNote = bucket?.observedAt
      ? `${msg('observedPrefix')}${d.observedAgoText} (${d.sourceLabel}${deviceSuffix})`
      : msg('neverObserved');

    const pipsHtml = isResetReady ? '' : renderResetPips(windowType, d.remainingMs);
    const leftSubHtml = isResetReady
      ? `<span class="qd-reset-alert">${esc(msg('resetAlertPrefix'))}${d.resetTimeText !== '—' ? ` (${esc(d.resetTimeText)})` : ''}</span>`
      : `<span class="qd-reset-wrap">${pipsHtml}<span>${esc(d.countdownText)}${d.resetTimeText !== '—' ? ` (${esc(d.resetTimeText)})` : ''}</span></span>`;

    const valStyle = isResetReady
      ? ''
      : `style="color: ${rampColor || `var(--qd-${d.color})`}"`;
    const fillStyle = rampColor
      ? `width: ${widthPct}%; background: ${rampColor}`
      : `width: ${widthPct}%`;

    return `
      <div class="qd-bucket">
        <div class="qd-bucket-top">
          <span class="qd-bucket-label">${esc(label)}</span>
          <span class="qd-bucket-val ${isResetReady ? 'qd-reset-val' : ''}" ${valStyle}>${esc(rightVal)}</span>
        </div>
        <div class="qd-bar-track${isExhausted ? ' qd-bar-track-empty' : ''}" title="${esc(d.statusBadge)}">
          <div class="${isResetReady ? 'qd-bar-fill qd-bar-reset-ready' : barClass(d.color)}" style="${fillStyle}"></div>
        </div>
        <div class="qd-bucket-sub">
          ${leftSubHtml}
          <span>${esc(observedNote)}</span>
        </div>
      </div>
    `;
  }

  function getAccountLabel(acct, index) {
    if (acct?.email) return state.showFullEmails ? acct.email : maskEmail(acct.email);
    if (acct?.displayEmail) return acct.displayEmail;
    return `${msg('unboundAccount')} #${index + 1}`;
  }

  function renderAccountCard(acct, activeEmail, nowMs) {
    const isActive = Boolean(activeEmail && acct.email && activeEmail.toLowerCase() === acct.email.toLowerCase());
    const isAutoSyncTarget =
      state.mode === 'mcp' &&
      !state.simulation &&
      state.syncConfig?.autoSyncEnabled !== false &&
      state.syncConfig?.activeAccountId === acct.id;
    const revealed = state.showFullEmails || state.revealedEmails.has(acct.id);
    const hasEmail = Boolean(acct.email);
    const emailDisplay = hasEmail
      ? (revealed ? acct.email : maskEmail(acct.email))
      : (acct.displayEmail || null);
    const freshness = evaluateFreshness(acct.lastObservedAt, nowMs, state.lang);
    const sourceText = acct.lastSource ? getSourceLabel(acct.lastSource, state.lang) : msg('noRecord');
    const extraEntries = Object.entries(acct.extraBuckets || {});

    return `
      <article class="qd-card ${isActive ? 'qd-card-active' : ''}" data-account-id="${esc(acct.id)}">
        <div class="qd-card-head">
          <div>
            ${emailDisplay
              ? `<h2 class="qd-acct-alias qd-mono" style="font-size:13.5px;">${esc(emailDisplay)}</h2>`
              : `<button class="qd-btn qd-btn-sm qd-btn-warn" data-action="edit-account" data-id="${esc(acct.id)}" ${state.simulation ? 'disabled' : ''}>${esc(msg('bindEmailBtn'))}</button>`}
            <div class="qd-acct-meta">
              ${acct.planTier ? `<span class="qd-pill qd-pill-accent">${esc(acct.planTier)}</span>` : ''}
              ${acct.region ? `<span class="qd-pill">${esc(formatRegionLabel(acct.region, state.lang))}</span>` : ''}
              ${hasEmail ? `<button class="qd-btn qd-btn-sm" data-action="toggle-email" data-id="${esc(acct.id)}">${esc(revealed ? msg('btnMask') : msg('btnReveal'))}</button>` : ''}
              ${isActive ? `<span class="qd-pill qd-pill-green">${esc(msg('pillActiveSession'))}</span>` : ''}
              ${isAutoSyncTarget ? `<span class="qd-pill qd-pill-green" title="${esc(msg('pillAutoSyncTitle'))}">${esc(msg('pillAutoSync'))}</span>` : ''}
            </div>
          </div>
          <span class="${pillClass(freshness.color)}">${esc(freshness.label)}</span>
        </div>

        <div class="qd-buckets">
          ${CANONICAL_BUCKETS.map((def) => renderBucketRow(def.label, acct.buckets?.[def.id], nowMs, def.window)).join('')}
          ${extraEntries.map(([k, v]) => renderBucketRow(`${msg('extraPoolPrefix')} (${k})`, v, nowMs, null)).join('')}
        </div>

        <div class="qd-card-foot">
          <span>${esc(msg('lastObservedPrefix'))}${acct.lastObservedAt ? esc(formatLocalDateTime(acct.lastObservedAt, state.lang)) : '—'} · ${esc(sourceText)}</span>
          <div class="qd-toolbar">
            <button class="qd-btn qd-btn-sm" data-action="edit-quota" data-id="${esc(acct.id)}" ${state.simulation ? `disabled title="${esc(msg('simDisabledTitle'))}"` : ''}>${esc(msg('btnManualUpdate'))}</button>
            <button class="qd-btn qd-btn-sm" data-action="edit-account" data-id="${esc(acct.id)}" ${state.simulation ? `disabled title="${esc(msg('simDisabledTitle'))}"` : ''}>${esc(msg('btnEditAccount'))}</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderModal() {
    const m = state.modal;
    if (!m) return '';
    const store = getActiveStore();

    if (m.kind === 'account') {
      const acct = m.id ? store.accounts.find((a) => a.id === m.id) : null;
      const presets = msg('regionPresets');
      const planOptions = ['Pro', 'Ultra', 'Plus', 'Free', msg('planUnknown')];
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(acct ? msg('modalEditAccount') : msg('modalAddAccount'))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <form id="qd-account-form">
              <div class="qd-field">
                <label>${esc(msg('labelEmail'))}</label>
                <input class="qd-input" name="email" type="email" required value="${esc(acct?.email || '')}" placeholder="example@gmail.com" />
              </div>
              <div class="qd-field">
                <label>${esc(msg('labelPlanTier'))}</label>
                <select class="qd-select" name="planTier">
                  ${planOptions.map((opt) => `<option value="${esc(opt)}" ${(acct?.planTier || 'Pro') === opt ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
                </select>
              </div>
              <div class="qd-field">
                <label>${esc(msg('labelRegion'))}</label>
                <input class="qd-input" name="region" list="qd-region-options" value="${esc(acct?.region || '')}" placeholder="${esc(msg('regionPlaceholder'))}" />
                <datalist id="qd-region-options">
                  ${(Array.isArray(presets) ? presets : []).map((r) => `<option value="${esc(r)}"></option>`).join('')}
                </datalist>
              </div>
              <div class="qd-modal-actions">
                ${acct && store.accounts.length > 1 ? `<button type="button" class="qd-btn qd-btn-danger" data-action="delete-account" data-id="${esc(acct.id)}">${esc(msg('btnDeleteCard'))}</button>` : ''}
                <button type="button" class="qd-btn" data-action="close-modal">${esc(msg('cancel'))}</button>
                <button type="submit" class="qd-btn qd-btn-primary">${esc(msg('save'))}</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (m.kind === 'quota') {
      const acct = store.accounts.find((a) => a.id === m.id);
      if (!acct) return '';
      const idx = store.accounts.indexOf(acct);
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(msg('modalManualQuota'))}${esc(getAccountLabel(acct, idx))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <div class="qd-subtitle">${msg('manualQuotaHint')}</div>
            <form id="qd-quota-form" data-id="${esc(acct.id)}">
              ${CANONICAL_BUCKETS.map((def) => {
                const b = acct.buckets?.[def.id];
                const pctVal = b && typeof b.remainingFraction === 'number' ? Math.round(b.remainingFraction * 1000) / 10 : '';
                const resetVal = b?.resetTime ? formatInputDate(b.resetTime) : '';
                return `
                  <div class="qd-edit-bucket-row">
                    <div class="qd-edit-bucket-title">
                      <span>${esc(def.label)}</span>
                      <label style="font-weight:400;font-size:11px;display:inline-flex;gap:6px;align-items:center;">
                        <input type="checkbox" name="disabled_${def.id}" ${b?.disabled ? 'checked' : ''} /> ${esc(msg('labelDisabledBucket'))}
                        <input type="checkbox" name="clear_${def.id}" /> ${esc(msg('labelClearBucket'))}
                      </label>
                    </div>
                    <div class="qd-field">
                      <label>${esc(msg('labelRemainingPct'))}</label>
                      <input class="qd-input" name="pct_${def.id}" type="number" min="0" max="100" step="0.1" value="${esc(pctVal)}" placeholder="${esc(msg('placeholderPct'))}" />
                    </div>
                    <div class="qd-field">
                      <label>${esc(msg('labelResetInput'))}</label>
                      <input class="qd-input" name="reset_${def.id}" value="${esc(resetVal)}" placeholder="${esc(def.window === '5h' ? msg('placeholderReset5h') : msg('placeholderResetWeekly'))}" />
                    </div>
                  </div>
                `;
              }).join('')}
              <div class="qd-modal-actions">
                <button type="button" class="qd-btn" data-action="close-modal">${esc(msg('cancel'))}</button>
                <button type="submit" class="qd-btn qd-btn-primary">${esc(msg('btnSaveManual'))}</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (m.kind === 'import') {
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(msg('modalImport'))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <div class="qd-subtitle">${msg('importHint')}</div>
            <div class="qd-field">
              <label>${esc(msg('labelImportFile'))}</label>
              <input class="qd-input" type="file" id="qd-import-file" accept=".json,application/json" />
            </div>
            <form id="qd-import-form">
              <div class="qd-field">
                <label>${esc(msg('labelImportTarget'))}</label>
                <select class="qd-select" name="targetAccountId">
                  ${store.accounts.map((a, idx) => `<option value="${esc(a.id)}">${esc(getAccountLabel(a, idx))}${a.region ? ` · ${esc(formatRegionLabel(a.region, state.lang))}` : ''}</option>`).join('')}
                </select>
              </div>
              <div class="qd-field">
                <label>${esc(msg('labelJsonContent'))}</label>
                <textarea class="qd-textarea" id="qd-import-textarea" name="jsonText" required placeholder='{"email":"you@gmail.com","plan_tier":"Pro","quota":{"gemini-weekly":{"remaining_fraction":0.85,"reset_in_seconds":432000}}}'></textarea>
              </div>
              <div class="qd-modal-actions">
                <button type="button" class="qd-btn" data-action="close-modal">${esc(msg('cancel'))}</button>
                <button type="submit" class="qd-btn qd-btn-primary">${esc(msg('btnParseImport'))}</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (m.kind === 'sync') {
      const cfg = state.syncConfig || {};
      const sum = state.syncSummary || {};
      const suggested = state.suggestedOneDriveDir;
      const devicesList = (sum.devices || [])
        .map((d) => `${d.name}${d.updatedAt ? ` (${formatLocalDateTime(d.updatedAt, state.lang)})` : ''}`)
        .join(', ');
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(msg('modalSync'))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <div class="qd-subtitle">${msg('syncHint')}</div>
            ${sum.error ? `<div class="qd-banner qd-banner-err"><span>${esc(sum.error)}</span></div>` : ''}
            ${cfg.syncDir ? `
              <div class="qd-banner qd-banner-info">
                <span>${esc(msg('syncActivePrefix'))}${esc(msg('syncPeersCount', { count: sum.peerFiles || 0 }))}${devicesList ? `: ${esc(devicesList)}` : esc(msg('syncWaitingPeers'))}</span>
              </div>
            ` : ''}
            <form id="qd-sync-form">
              <div class="qd-field">
                <label>${esc(msg('labelDeviceName'))}</label>
                <input class="qd-input" name="deviceName" required value="${esc(cfg.deviceName || '')}" placeholder="${esc(msg('devicePlaceholder'))}" />
              </div>
              <div class="qd-field">
                <label>${esc(msg('labelSyncDir'))}</label>
                <div style="display:flex;gap:6px;">
                  <input class="qd-input" id="qd-sync-dir-input" name="syncDir" value="${esc(cfg.syncDir || '')}" placeholder="${esc(msg('syncDirPlaceholder'))}" />
                  ${suggested ? `<button type="button" class="qd-btn qd-btn-sm" data-action="fill-onedrive">${esc(msg('btnFillOneDrive'))}</button>` : ''}
                </div>
              </div>
              <div class="qd-field">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;">
                  <input type="checkbox" name="maskEmailInSync" ${cfg.maskEmailInSync !== false ? 'checked' : ''} /> ${esc(msg('labelMaskSync'))}
                </label>
              </div>
              <div class="qd-field">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;">
                  <input type="checkbox" name="autoSyncEnabled" ${cfg.autoSyncEnabled !== false ? 'checked' : ''} /> ${msg('labelAutoSync')}
                </label>
              </div>
              <div class="qd-modal-actions">
                ${cfg.syncDir ? `<button type="button" class="qd-btn qd-btn-danger" data-action="disable-sync">${esc(msg('btnDisableSync'))}</button>` : ''}
                ${cfg.syncDir ? `<button type="button" class="qd-btn" data-action="sync-folder-now">${esc(msg('btnSyncNow'))}</button>` : ''}
                <button type="submit" class="qd-btn qd-btn-primary">${esc(msg('btnSaveSync'))}</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (m.kind === 'export') {
      const sanitized = JSON.parse(JSON.stringify(store));
      if (m.maskEmails) {
        sanitized.accounts = sanitized.accounts.map((a) => ({
          ...a,
          email: a.email ? maskEmail(a.email) : null,
        }));
      }
      const jsonOut = JSON.stringify(sanitized, null, 2);
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(msg('modalExport'))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <div class="qd-toolbar">
              <label style="font-size:12px;display:inline-flex;align-items:center;gap:6px;">
                <input type="checkbox" data-action="toggle-export-mask" ${m.maskEmails ? 'checked' : ''} /> ${esc(msg('labelMaskExport'))}
              </label>
            </div>
            <textarea class="qd-textarea" id="qd-export-text" readonly>${esc(jsonOut)}</textarea>
            <div class="qd-modal-actions">
              ${state.mode === 'web' ? `<button type="button" class="qd-btn" data-action="download-export">${esc(msg('btnDownloadJson'))}</button>` : ''}
              <button type="button" class="qd-btn qd-btn-primary" data-action="copy-export">${esc(msg('btnCopyJson'))}</button>
            </div>
          </div>
        </div>
      `;
    }

    if (m.kind === 'statusline') {
      const info = state.statusLineInfo || {};
      const snippet = `node "${state.collectorPath || 'collector.cjs'}" --data-dir "${state.storePath ? state.storePath.replace(/[\\/][^\\/]+$/, '') : ''}"`;
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${esc(msg('modalStatusLine'))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">${esc(msg('close'))}</button>
            </div>
            <div class="qd-banner ${info.status === 'conflict' ? 'qd-banner-err' : 'qd-banner-info'}">
              <span>${esc(info.message || '')}</span>
            </div>
            <div class="qd-field">
              <label>${esc(msg('labelCliSettingsPath'))}</label>
              <div class="qd-mono">${esc(info.settingsPath || '~/.gemini/antigravity-cli/settings.json')}</div>
            </div>
            <div class="qd-field">
              <label>${esc(msg('labelStorePath'))}</label>
              <div class="qd-mono">${esc(state.storePath || 'PLUGIN_DATA/quota-store.json')}</div>
            </div>
            ${info.status === 'conflict' ? `
              <div class="qd-field">
                <label>${esc(msg('labelConflictHint'))}</label>
                <textarea class="qd-textarea" readonly style="min-height:60px;">${esc(snippet)}</textarea>
              </div>
            ` : ''}
            <div class="qd-modal-actions">
              <button type="button" class="qd-btn" data-action="close-modal">${esc(msg('close'))}</button>
              ${info.canInstall && info.status !== 'installed_active' ? `<button type="button" class="qd-btn qd-btn-primary" data-action="install-statusline">${esc(msg('btnInstallCollector'))}</button>` : ''}
              ${info.status === 'installed_active' || info.status === 'installed_disabled' ? `<button type="button" class="qd-btn qd-btn-danger" data-action="remove-statusline">${esc(msg('btnRemoveCollector'))}</button>` : ''}
            </div>
          </div>
        </div>
      `;
    }

    return '';
  }

  function render() {
    const store = getActiveStore();
    if (!store) {
      rootEl.innerHTML = `<div class="qd-shell"><div class="qd-banner">${esc(msg('loading'))}</div></div>`;
      return;
    }

    const nowMs = Date.now();
    const slStatus = state.statusLineInfo?.status;
    const slBadge =
      slStatus === 'installed_active'
        ? msg('btnCollectorOn')
        : slStatus === 'conflict'
          ? msg('btnCollectorConflict')
          : msg('btnCollectorOff');

    rootEl.innerHTML = `
      <div class="qd-shell">
        <header class="qd-header">
          <div class="qd-title-group">
            <div class="qd-title-row">
              <h1 class="qd-title">Quota Dashboard</h1>
              <span class="qd-pill">${esc(state.mode === 'mcp' ? msg('badgeMcp') : msg('badgeWeb'))}</span>
              ${state.simulation ? `<span class="qd-pill qd-pill-yellow">${esc(msg('badgeSim'))}</span>` : ''}
            </div>
            <div class="qd-subtitle">${esc(msg('subtitle'))}</div>
          </div>

          <div class="qd-toolbar">
            <button class="qd-btn" data-action="refresh-local" ${state.busyAction ? 'disabled' : ''}>${esc(msg('btnRefresh'))}</button>
            ${state.mode === 'mcp' ? `<button class="qd-btn qd-btn-primary" data-action="sync-cli" ${state.busyAction || state.simulation ? 'disabled' : ''}>${esc(msg('btnSyncCli'))}</button>` : ''}
            ${state.mode === 'mcp' ? `<button class="qd-btn" data-action="open-sync">${esc(state.syncConfig?.syncDir ? msg('btnOneDriveOn') : msg('btnOneDriveOff'))}</button>` : ''}
            ${state.mode === 'mcp' ? `<button class="qd-btn" data-action="open-statusline">${esc(slBadge)}</button>` : ''}
            <button class="qd-btn" data-action="toggle-all-emails">${esc(state.showFullEmails ? msg('btnMaskEmails') : msg('btnShowEmails'))}</button>
            <button class="qd-btn" data-action="add-account" ${state.simulation ? 'disabled' : ''}>${esc(msg('btnAddAccount'))}</button>
            <button class="qd-btn" data-action="open-import" ${state.simulation ? 'disabled' : ''}>${esc(msg('btnImport'))}</button>
            <button class="qd-btn" data-action="open-export">${esc(msg('btnExport'))}</button>
            <button class="qd-btn ${state.simulation ? 'qd-btn-warn' : ''}" data-action="toggle-sim">
              ${esc(state.simulation ? msg('btnSimOn') : msg('btnSimOff'))}
            </button>
            <button class="qd-btn" data-action="toggle-lang" title="Switch language">${state.lang === 'zh' ? 'EN' : '中文'}</button>
            ${state.mode === 'web' ? `<button class="qd-btn" data-action="toggle-theme">${esc(state.webTheme === 'dark' ? msg('btnLight') : msg('btnDark'))}</button>` : ''}
          </div>
        </header>

        ${state.simulation ? `
          <div class="qd-banner qd-banner-sim">
            <span>${msg('simBanner')}</span>
            <button class="qd-btn qd-btn-sm" data-action="toggle-sim">${esc(msg('btnExitSim'))}</button>
          </div>
        ` : ''}

        ${!state.simulation && state.notice ? `
          <div class="qd-banner ${state.notice.type === 'err' ? 'qd-banner-err' : 'qd-banner-info'}">
            <span>${esc(state.notice.text)}</span>
            <button class="qd-btn qd-btn-sm" data-action="dismiss-notice">${esc(msg('btnDismiss'))}</button>
          </div>
        ` : ''}

        ${!state.simulation && !state.notice && store.lastSyncMessage ? `
          <div class="qd-banner">
            <span>${esc(msg('statusPrefix'))}${esc(store.lastSyncMessage)}${store.lastSyncAttemptAt ? ` (${esc(formatLocalDateTime(store.lastSyncAttemptAt, state.lang))})` : ''}</span>
          </div>
        ` : ''}

        <section class="qd-grid">
          ${(store.accounts || []).map((a) => renderAccountCard(a, store.activeEmail, nowMs)).join('')}
        </section>

        <footer class="qd-footer-note">
          <span>${esc(msg('footerNote'))}</span>
          <span>${esc(msg('dataPathLabel'))}${state.mode === 'mcp' ? esc(state.storePath || 'PLUGIN_DATA/quota-store.json') : esc(msg('webStorageNote'))}</span>
        </footer>
      </div>
      ${renderModal()}
    `;
  }

  async function runAction(name, fn) {
    state.busyAction = name;
    render();
    try {
      await fn();
    } catch (err) {
      setNotice('err', err?.message || String(err));
    } finally {
      state.busyAction = null;
      render();
    }
  }

  rootEl.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;

    if (action === 'close-modal') {
      if (e.target === target || target.tagName === 'BUTTON') {
        state.modal = null;
        render();
      }
      return;
    }
    if (action === 'dismiss-notice') {
      state.notice = null;
      render();
      return;
    }
    if (action === 'toggle-sim') {
      state.simulation = !state.simulation;
      state.modal = null;
      render();
      return;
    }
    if (action === 'toggle-lang') {
      state.manualLangOverride = true;
      state.lang = state.lang === 'zh' ? 'en' : 'zh';
      document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
      if (adapter.onToggleLang) adapter.onToggleLang(state.lang);
      render();
      return;
    }
    if (action === 'toggle-all-emails') {
      state.showFullEmails = !state.showFullEmails;
      render();
      return;
    }
    if (action === 'toggle-email' && id) {
      if (state.revealedEmails.has(id)) state.revealedEmails.delete(id);
      else state.revealedEmails.add(id);
      render();
      return;
    }
    if (action === 'toggle-theme' && adapter.onToggleTheme) {
      state.webTheme = state.webTheme === 'dark' ? 'light' : 'dark';
      adapter.onToggleTheme(state.webTheme);
      render();
      return;
    }
    if (action === 'refresh-local') {
      await runAction('refresh', async () => {
        const res = await adapter.refreshLocal();
        applyPayload(res);
        setNotice('info', msg('noticeRefreshed'));
      });
      return;
    }
    if (action === 'sync-cli' && adapter.syncCli) {
      await runAction('sync', async () => {
        const res = await adapter.syncCli();
        applyPayload(res);
        if (res?.syncResult?.ok) {
          setNotice('info', res.syncResult.message);
        } else {
          setNotice('err', res?.syncResult?.message || res?.store?.lastSyncMessage || 'CLI sync failed');
        }
      });
      return;
    }
    if (action === 'add-account') {
      state.modal = { kind: 'account', id: null };
      render();
      return;
    }
    if (action === 'edit-account' && id) {
      state.modal = { kind: 'account', id };
      render();
      return;
    }
    if (action === 'edit-quota' && id) {
      state.modal = { kind: 'quota', id };
      render();
      return;
    }
    if (action === 'open-import') {
      state.modal = { kind: 'import' };
      render();
      return;
    }
    if (action === 'open-export') {
      state.modal = { kind: 'export', maskEmails: true };
      render();
      return;
    }
    if (action === 'toggle-export-mask') {
      state.modal = { kind: 'export', maskEmails: target.checked };
      render();
      return;
    }
    if (action === 'copy-export') {
      const ta = rootEl.querySelector('#qd-export-text');
      if (ta) {
        try {
          await navigator.clipboard.writeText(ta.value);
          setNotice('info', msg('noticeCopied'));
        } catch {
          ta.select();
          document.execCommand('copy');
          setNotice('info', msg('noticeSelected'));
        }
        state.modal = null;
        render();
      }
      return;
    }
    if (action === 'download-export') {
      const ta = rootEl.querySelector('#qd-export-text');
      if (ta) {
        const blob = new Blob([ta.value], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `agy-quota-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      return;
    }
    if (action === 'open-statusline' && adapter.manageStatusLine) {
      await runAction('statusline', async () => {
        const res = await adapter.manageStatusLine('inspect');
        applyPayload(res);
        state.modal = { kind: 'statusline' };
      });
      return;
    }
    if (action === 'open-sync' && adapter.configureSyncFolder) {
      await runAction('sync-inspect', async () => {
        const res = await adapter.configureSyncFolder({ action: 'inspect' });
        applyPayload(res);
        state.modal = { kind: 'sync' };
      });
      return;
    }
    if (action === 'fill-onedrive') {
      const input = rootEl.querySelector('#qd-sync-dir-input');
      if (input && state.suggestedOneDriveDir) {
        input.value = state.suggestedOneDriveDir;
      }
      return;
    }
    if (action === 'disable-sync' && adapter.configureSyncFolder) {
      await runAction('sync-disable', async () => {
        const res = await adapter.configureSyncFolder({ action: 'disable' });
        applyPayload(res);
        state.modal = null;
        setNotice('info', msg('noticeSyncDisabled'));
      });
      return;
    }
    if (action === 'sync-folder-now' && adapter.configureSyncFolder) {
      await runAction('sync-now', async () => {
        const res = await adapter.configureSyncFolder({ action: 'sync_now' });
        applyPayload(res);
        const s = res?.syncSummary;
        setNotice(
          s?.error ? 'err' : 'info',
          s?.error || msg('noticeSyncDone', { peers: s?.peerFiles || 0, merged: s?.mergedBuckets || 0 }),
        );
      });
      return;
    }
    if (action === 'install-statusline' && adapter.manageStatusLine) {
      await runAction('statusline-install', async () => {
        const res = await adapter.manageStatusLine('install');
        applyPayload(res);
        setNotice('info', res?.statusLineInfo?.message || 'Collector enabled');
      });
      return;
    }
    if (action === 'remove-statusline' && adapter.manageStatusLine) {
      await runAction('statusline-remove', async () => {
        const res = await adapter.manageStatusLine('remove');
        applyPayload(res);
        setNotice('info', res?.statusLineInfo?.message || 'Collector removed');
      });
      return;
    }
    if (action === 'delete-account' && id) {
      await runAction('delete-account', async () => {
        const res = await adapter.upsertAccount({ action: 'delete', id });
        applyPayload(res);
        state.modal = null;
        setNotice('info', msg('noticeDeleted'));
      });
    }
  });

  rootEl.addEventListener('change', async (e) => {
    if (e.target && e.target.id === 'qd-import-file') {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const ta = rootEl.querySelector('#qd-import-textarea');
        if (ta) ta.value = text;
      } catch (err) {
        setNotice('err', `${msg('noticeReadFileErr')}${err?.message || err}`);
        render();
      }
    }
  });

  rootEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;

    if (form.id === 'qd-account-form') {
      const fd = new FormData(form);
      const acctId = state.modal?.id || undefined;
      await runAction('save-account', async () => {
        const res = await adapter.upsertAccount({
          action: 'upsert',
          id: acctId,
          email: String(fd.get('email') || '').trim() || null,
          planTier: String(fd.get('planTier') || '').trim() || null,
          region: String(fd.get('region') || '').trim() || null,
        });
        applyPayload(res);
        state.modal = null;
        setNotice('info', msg('noticeAccountSaved'));
      });
      return;
    }

    if (form.id === 'qd-quota-form') {
      const fd = new FormData(form);
      const acctId = form.dataset.id;
      const buckets = {};
      for (const def of CANONICAL_BUCKETS) {
        const clear = fd.get(`clear_${def.id}`) === 'on';
        const disabled = fd.get(`disabled_${def.id}`) === 'on';
        const pctRaw = String(fd.get(`pct_${def.id}`) || '').trim();
        const resetRaw = String(fd.get(`reset_${def.id}`) || '').trim();

        if (clear) {
          buckets[def.id] = { clear: true };
          continue;
        }
        if (disabled || pctRaw !== '' || resetRaw !== '') {
          buckets[def.id] = {
            disabled,
            remainingPercent: pctRaw === '' ? undefined : Number(pctRaw),
            resetInput: resetRaw === '' ? undefined : resetRaw,
          };
        }
      }
      await runAction('save-quota', async () => {
        const res = await adapter.saveManualQuota({ accountId: acctId, buckets });
        applyPayload(res);
        state.modal = null;
        setNotice('info', msg('noticeQuotaSaved'));
      });
      return;
    }

    if (form.id === 'qd-import-form') {
      const fd = new FormData(form);
      const jsonText = String(fd.get('jsonText') || '');
      const targetAccountId = String(fd.get('targetAccountId') || '');
      await runAction('import-json', async () => {
        const res = await adapter.importSnapshotJson({ jsonText, targetAccountId });
        applyPayload(res);
        state.modal = null;
        setNotice('info', msg('noticeImported'));
      });
      return;
    }

    if (form.id === 'qd-sync-form' && adapter.configureSyncFolder) {
      const fd = new FormData(form);
      const syncDir = String(fd.get('syncDir') || '').trim();
      const deviceName = String(fd.get('deviceName') || '').trim();
      const maskEmailInSync = fd.get('maskEmailInSync') === 'on';
      const autoSyncEnabled = fd.get('autoSyncEnabled') === 'on';
      await runAction('sync-save', async () => {
        const res = await adapter.configureSyncFolder({
          action: 'save',
          syncDir: syncDir || null,
          deviceName,
          maskEmailInSync,
          autoSyncEnabled,
        });
        applyPayload(res);
        state.modal = null;
        setNotice(
          'info',
          syncDir
            ? msg('noticeSyncSaved', { device: deviceName, dir: syncDir })
            : msg('noticeSyncDisabled'),
        );
      });
    }
  });

  function applyPayload(payload) {
    if (!payload) return;
    if (payload.store) state.store = payload.store;
    if (payload.statusLineInfo !== undefined) state.statusLineInfo = payload.statusLineInfo;
    if (payload.syncConfig !== undefined) state.syncConfig = payload.syncConfig;
    if (payload.syncSummary !== undefined) state.syncSummary = payload.syncSummary;
    if (payload.suggestedOneDriveDir !== undefined) state.suggestedOneDriveDir = payload.suggestedOneDriveDir;
    if (payload.storePath !== undefined) state.storePath = payload.storePath;
    if (payload.collectorPath !== undefined) state.collectorPath = payload.collectorPath;
    if (!state.manualLangOverride && (payload.uiLang === 'en' || payload.uiLang === 'zh')) {
      state.lang = payload.uiLang;
      document.documentElement.lang = payload.uiLang === 'zh' ? 'zh-CN' : 'en';
    }
  }

  function startTicker() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (!state.modal && state.store) {
        render();
      }
    }, 30000);
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modal) {
      state.modal = null;
      render();
    }
  });

  startTicker();

  return {
    applyPayload,
    render,
    setNotice,
    setLocale(locale) {
      if (state.manualLangOverride || !locale) return;
      const nextLang = resolveLang(locale);
      if (nextLang !== state.lang) {
        state.lang = nextLang;
        document.documentElement.lang = nextLang === 'zh' ? 'zh-CN' : 'en';
        render();
      }
    },
    setTheme(theme) {
      state.webTheme = theme;
      render();
    },
  };
}
