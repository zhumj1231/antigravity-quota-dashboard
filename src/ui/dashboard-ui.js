import {
  CANONICAL_BUCKETS,
  SOURCE_LABELS,
  createSimulationStore,
  evaluateBucketDisplay,
  evaluateFreshness,
  formatLocalDateTime,
  maskEmail,
} from '../core/quota-model.mjs';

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
    store: null,
    statusLineInfo: null,
    syncConfig: null,
    syncSummary: null,
    suggestedOneDriveDir: null,
    storePath: null,
    collectorPath: null,
    simulation: false,
    simNowOffsetMs: 0,
    showFullEmails: false,
    revealedEmails: new Set(),
    busyAction: null,
    notice: null, // { type: 'info'|'err', text }
    modal: null, // { kind: 'account'|'quota'|'import'|'export'|'statusline', ... }
    webTheme: adapter.initialTheme || 'light',
  };

  let tickTimer = null;

  function setNotice(type, text) {
    state.notice = text ? { type, text } : null;
  }

  function getActiveStore() {
    if (state.simulation) {
      return createSimulationStore(Date.now());
    }
    return state.store;
  }

  function renderBucketRow(label, bucket, nowMs) {
    const d = evaluateBucketDisplay(bucket, nowMs);
    const widthPct = d.percent !== null ? d.percent : d.status === 'disabled' ? 0 : 100;
    const rightVal =
      d.percent !== null
        ? `${d.percent}%${d.expiredPendingConfirm ? ' · 待确认' : ''}`
        : d.statusBadge;

    const deviceSuffix = bucket?.sourceDevice ? ` · ${bucket.sourceDevice}` : '';
    const observedNote = bucket?.observedAt
      ? `观测: ${d.observedAgoText} (${d.sourceLabel}${deviceSuffix})`
      : '尚未观测';

    return `
      <div class="qd-bucket">
        <div class="qd-bucket-top">
          <span class="qd-bucket-label">${esc(label)}</span>
          <span class="qd-bucket-val" style="color: var(--qd-${d.color})">${esc(rightVal)}</span>
        </div>
        <div class="qd-bar-track" title="${esc(d.statusBadge)}">
          <div class="${barClass(d.color)}" style="width: ${widthPct}%"></div>
        </div>
        <div class="qd-bucket-sub">
          <span>${esc(d.countdownText)}${d.resetTimeText !== '—' ? ` (${esc(d.resetTimeText)})` : ''}</span>
          <span>${esc(observedNote)}</span>
        </div>
      </div>
    `;
  }

  function getAccountLabel(acct, index) {
    if (acct?.email) return state.showFullEmails ? acct.email : maskEmail(acct.email);
    if (acct?.displayEmail) return acct.displayEmail;
    return `未绑定账号 #${index + 1}`;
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
    const freshness = evaluateFreshness(acct.lastObservedAt, nowMs);
    const sourceText = SOURCE_LABELS[acct.lastSource] || acct.lastSource || '无记录';
    const extraEntries = Object.entries(acct.extraBuckets || {});

    return `
      <article class="qd-card ${isActive ? 'qd-card-active' : ''}" data-account-id="${esc(acct.id)}">
        <div class="qd-card-head">
          <div>
            ${emailDisplay
              ? `<h2 class="qd-acct-alias qd-mono" style="font-size:13.5px;">${esc(emailDisplay)}</h2>`
              : `<button class="qd-btn qd-btn-sm qd-btn-warn" data-action="edit-account" data-id="${esc(acct.id)}" ${state.simulation ? 'disabled' : ''}>✉ 点击绑定邮箱</button>`}
            <div class="qd-acct-meta">
              ${acct.planTier ? `<span class="qd-pill qd-pill-accent">${esc(acct.planTier)}</span>` : ''}
              ${acct.region ? `<span class="qd-pill">${esc(acct.region)}</span>` : ''}
              ${hasEmail ? `<button class="qd-btn qd-btn-sm" data-action="toggle-email" data-id="${esc(acct.id)}" title="切换邮箱显示">${revealed ? '脱敏' : '明文'}</button>` : ''}
              ${isActive ? `<span class="qd-pill qd-pill-green">当前会话</span>` : ''}
              ${isAutoSyncTarget ? `<span class="qd-pill qd-pill-green" title="每次对话结束后（限流 5 分钟）自动后台同步到这张卡并写入 OneDrive">自动同步中</span>` : ''}
            </div>
          </div>
          <span class="${pillClass(freshness.color)}" title="最后成功观测时间">${esc(freshness.label)}</span>
        </div>

        <div class="qd-buckets">
          ${CANONICAL_BUCKETS.map((def) => renderBucketRow(def.label, acct.buckets?.[def.id], nowMs)).join('')}
          ${extraEntries.map(([k, v]) => renderBucketRow(`其他 (${k})`, v, nowMs)).join('')}
        </div>

        <div class="qd-card-foot">
          <span>最后观测: ${acct.lastObservedAt ? esc(formatLocalDateTime(acct.lastObservedAt)) : '—'} · ${esc(sourceText)}</span>
          <div class="qd-toolbar">
            ${state.mode === 'mcp' ? `<button class="qd-btn qd-btn-sm qd-btn-primary" data-action="sync-cli-account" data-id="${esc(acct.id)}" ${state.busyAction || state.simulation ? 'disabled' : ''} title="将当前 agy CLI 额度同步到此卡片">⚡ 同步到此卡</button>` : ''}
            <button class="qd-btn qd-btn-sm" data-action="edit-quota" data-id="${esc(acct.id)}" ${state.simulation ? 'disabled title="模拟模式下禁止修改正式记录"' : ''}>手动更新</button>
            <button class="qd-btn qd-btn-sm" data-action="edit-account" data-id="${esc(acct.id)}" ${state.simulation ? 'disabled title="模拟模式下禁止修改正式记录"' : ''}>编辑账号</button>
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
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">${acct ? '编辑账号信息' : '添加账号卡片'}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <form id="qd-account-form">
              <div class="qd-field">
                <label>Google 邮箱（直接作为卡片标题展示，仅本地保存）</label>
                <input class="qd-input" name="email" type="email" required value="${esc(acct?.email || '')}" placeholder="example@gmail.com" />
              </div>
              <div class="qd-field">
                <label>订阅套餐</label>
                <select class="qd-select" name="planTier">
                  ${['Pro', 'Ultra', 'Plus', 'Free', '未知'].map((t) => `<option value="${t}" ${(acct?.planTier || 'Pro') === t ? 'selected' : ''}>${t}</option>`).join('')}
                </select>
              </div>
              <div class="qd-field">
                <label>账号归属地（与 Pro 平级展示；官方 CLI 不暴露地区信息，可手动标注）</label>
                <input class="qd-input" name="region" list="qd-region-options" value="${esc(acct?.region || '')}" placeholder="例如：美区 / 日区 / 新加坡 / 港区 / 土区" />
                <datalist id="qd-region-options">
                  <option value="美区"></option>
                  <option value="日区"></option>
                  <option value="新加坡"></option>
                  <option value="港区"></option>
                  <option value="台区"></option>
                  <option value="英区"></option>
                  <option value="土区"></option>
                </datalist>
              </div>
              <div class="qd-modal-actions">
                ${acct && store.accounts.length > 1 ? `<button type="button" class="qd-btn qd-btn-danger" data-action="delete-account" data-id="${esc(acct.id)}">删除卡片</button>` : ''}
                <button type="button" class="qd-btn" data-action="close-modal">取消</button>
                <button type="submit" class="qd-btn qd-btn-primary">保存</button>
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
              <h3 class="qd-modal-title">手动更新额度 · ${esc(getAccountLabel(acct, idx))}</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <div class="qd-subtitle">参考客户端 Models / View Usage 页面录入；留空则保持原值不覆盖。重置时间支持相对格式（如 <code>3h 20m</code>、<code>4d 5h</code>）或绝对时间（<code>2026-12-13 18:00</code>）。</div>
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
                        <input type="checkbox" name="disabled_${def.id}" ${b?.disabled ? 'checked' : ''} /> 无额度/未启用
                        <input type="checkbox" name="clear_${def.id}" /> 清空(未知)
                      </label>
                    </div>
                    <div class="qd-field">
                      <label>剩余百分比 (0–100)</label>
                      <input class="qd-input" name="pct_${def.id}" type="number" min="0" max="100" step="0.1" value="${esc(pctVal)}" placeholder="例如 82" />
                    </div>
                    <div class="qd-field">
                      <label>重置时间或倒计时</label>
                      <input class="qd-input" name="reset_${def.id}" value="${esc(resetVal)}" placeholder="${def.window === '5h' ? '例如 3h 20m' : '例如 5d 12h'}" />
                    </div>
                  </div>
                `;
              }).join('')}
              <div class="qd-modal-actions">
                <button type="button" class="qd-btn" data-action="close-modal">取消</button>
                <button type="submit" class="qd-btn qd-btn-primary">保存为手动录入快照</button>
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
              <h3 class="qd-modal-title">导入官方 JSON 快照 / 备份</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <div class="qd-subtitle">支持选择 OneDrive 中的 <code>snapshot-*.json</code> 文件，或粘贴 <code>agy usage --json</code> / <code>statusLine</code> JSON（自动剔除工程路径和对话 ID）。</div>
            <div class="qd-field">
              <label>直接选择本地 .json 快照文件（可选）</label>
              <input class="qd-input" type="file" id="qd-import-file" accept=".json,application/json" />
            </div>
            <form id="qd-import-form">
              <div class="qd-field">
                <label>若 JSON 不含邮箱，写入到目标账号：</label>
                <select class="qd-select" name="targetAccountId">
                  ${store.accounts.map((a, idx) => `<option value="${esc(a.id)}">${esc(getAccountLabel(a, idx))}${a.region ? ` · ${esc(a.region)}` : ''}</option>`).join('')}
                </select>
              </div>
              <div class="qd-field">
                <label>JSON 内容</label>
                <textarea class="qd-textarea" id="qd-import-textarea" name="jsonText" required placeholder='{"email":"you@gmail.com","plan_tier":"Pro","quota":{"gemini-weekly":{"remaining_fraction":0.85,"reset_in_seconds":432000}}}'></textarea>
              </div>
              <div class="qd-modal-actions">
                <button type="button" class="qd-btn" data-action="close-modal">取消</button>
                <button type="submit" class="qd-btn qd-btn-primary">解析并导入</button>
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
        .map((d) => `${d.name}${d.updatedAt ? ` (${formatLocalDateTime(d.updatedAt)})` : ''}`)
        .join('、');
      return `
        <div class="qd-modal-backdrop" data-action="close-modal">
          <div class="qd-modal">
            <div class="qd-modal-head">
              <h3 class="qd-modal-title">OneDrive / 同步文件夹多机互通</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <div class="qd-subtitle">每台电脑只写自己独立的 <code>snapshot-&lt;设备&gt;.json</code>（零文件冲突），刷新时按各额度池最新的 <code>observedAt</code> 时间戳自动合并。</div>
            ${sum.error ? `<div class="qd-banner qd-banner-err"><span>${esc(sum.error)}</span></div>` : ''}
            ${cfg.syncDir ? `
              <div class="qd-banner qd-banner-info">
                <span>已启用同步 · 发现 ${sum.peerFiles || 0} 台其他设备${devicesList ? `：${esc(devicesList)}` : '（等待另一台电脑写入快照）'}</span>
              </div>
            ` : ''}
            <form id="qd-sync-form">
              <div class="qd-field">
                <label>本机设备名称（用于区分来源，如“家里电脑”或“公司电脑”）</label>
                <input class="qd-input" name="deviceName" required value="${esc(cfg.deviceName || '')}" placeholder="例如：家里电脑" />
              </div>
              <div class="qd-field">
                <label>OneDrive 本地同步子目录路径</label>
                <div style="display:flex;gap:6px;">
                  <input class="qd-input" id="qd-sync-dir-input" name="syncDir" value="${esc(cfg.syncDir || '')}" placeholder="例如：C:\\Users\\你的用户名\\OneDrive\\agy-quota-sync" />
                  ${suggested ? `<button type="button" class="qd-btn qd-btn-sm" data-action="fill-onedrive">填入本机 OneDrive</button>` : ''}
                </div>
              </div>
              <div class="qd-field">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;">
                  <input type="checkbox" name="maskEmailInSync" ${cfg.maskEmailInSync !== false ? 'checked' : ''} /> 同步文件内脱敏邮箱（通过邮箱哈希跨机匹配，不写入明文邮箱）
                </label>
              </div>
              <div class="qd-field">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:400;">
                  <input type="checkbox" name="autoSyncEnabled" ${cfg.autoSyncEnabled !== false ? 'checked' : ''} /> 对话结束后自动后台同步（Stop Hook，每 5 分钟最多 1 次，不阻塞对话）
                </label>
              </div>
              <div class="qd-field">
                <label>本机自动同步目标卡片（切号时点目标卡片「⚡ 同步到此卡」也会自动切换）</label>
                <select class="qd-select" name="activeAccountId">
                  ${store.accounts.map((a, idx) => `<option value="${esc(a.id)}" ${(cfg.activeAccountId || store.accounts[0]?.id) === a.id ? 'selected' : ''}>${esc(getAccountLabel(a, idx))}${a.region ? ` · ${esc(a.region)}` : ''}</option>`).join('')}
                </select>
              </div>
              <div class="qd-modal-actions">
                ${cfg.syncDir ? `<button type="button" class="qd-btn qd-btn-danger" data-action="disable-sync">停用同步</button>` : ''}
                ${cfg.syncDir ? `<button type="button" class="qd-btn" data-action="sync-folder-now">立即双向合并</button>` : ''}
                <button type="submit" class="qd-btn qd-btn-primary">保存并启用</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (m.kind === 'export') {
      const sanitized = structuredClone(store);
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
              <h3 class="qd-modal-title">导出本地额度快照</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <div class="qd-toolbar">
              <label style="font-size:12px;display:inline-flex;align-items:center;gap:6px;">
                <input type="checkbox" data-action="toggle-export-mask" ${m.maskEmails ? 'checked' : ''} /> 导出时脱敏邮箱（推荐用于迁移到静态网页或分享排错）
              </label>
            </div>
            <textarea class="qd-textarea" id="qd-export-text" readonly>${esc(jsonOut)}</textarea>
            <div class="qd-modal-actions">
              ${state.mode === 'web' ? `<button type="button" class="qd-btn" data-action="download-export">下载 .json 文件</button>` : ''}
              <button type="button" class="qd-btn qd-btn-primary" data-action="copy-export">复制 JSON</button>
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
              <h3 class="qd-modal-title">官方 CLI statusLine 自动快照采集</h3>
              <button class="qd-btn qd-btn-sm" data-action="close-modal">关闭</button>
            </div>
            <div class="qd-banner ${info.status === 'conflict' ? 'qd-banner-err' : 'qd-banner-info'}">
              <span>${esc(info.message || '正在检测配置...')}</span>
            </div>
            <div class="qd-field">
              <label>CLI 配置文件路径</label>
              <div class="qd-mono">${esc(info.settingsPath || '~/.gemini/antigravity-cli/settings.json')}</div>
            </div>
            <div class="qd-field">
              <label>本地快照保存路径（仅存脱敏后必须字段）</label>
              <div class="qd-mono">${esc(state.storePath || 'PLUGIN_DATA/quota-store.json')}</div>
            </div>
            ${info.status === 'conflict' ? `
              <div class="qd-field">
                <label>兼容性说明：您可以在现有自定义 statusLine 脚本中将 stdin JSON 顺便管道转发给采集器：</label>
                <textarea class="qd-textarea" readonly style="min-height:60px;">${esc(snippet)}</textarea>
              </div>
            ` : ''}
            <div class="qd-modal-actions">
              <button type="button" class="qd-btn" data-action="close-modal">关闭</button>
              ${info.canInstall && info.status !== 'installed_active' ? `<button type="button" class="qd-btn qd-btn-primary" data-action="install-statusline">一键启用采集器</button>` : ''}
              ${info.status === 'installed_active' || info.status === 'installed_disabled' ? `<button type="button" class="qd-btn qd-btn-danger" data-action="remove-statusline">移除采集器配置</button>` : ''}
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
      rootEl.innerHTML = `<div class="qd-shell"><div class="qd-banner">正在加载额度看板...</div></div>`;
      return;
    }

    const nowMs = Date.now();
    const slStatus = state.statusLineInfo?.status;
    const slBadge =
      slStatus === 'installed_active'
        ? '采集器: 已启用'
        : slStatus === 'conflict'
          ? '采集器: 冲突暂停'
          : '采集器: 未启用';

    rootEl.innerHTML = `
      <div class="qd-shell">
        <header class="qd-header">
          <div class="qd-title-group">
            <div class="qd-title-row">
              <h1 class="qd-title">Quota Dashboard</h1>
              <span class="qd-pill">${state.mode === 'mcp' ? 'AGY MCP App' : '静态网页版'}</span>
              ${state.simulation ? '<span class="qd-pill qd-pill-yellow">模拟预览</span>' : ''}
            </div>
            <div class="qd-subtitle">多账号本地额度快照与重置倒计时 · 本地时区（仅显示已观测或手动录入数据）</div>
          </div>

          <div class="qd-toolbar">
            <button class="qd-btn" data-action="refresh-local" ${state.busyAction ? 'disabled' : ''}>↻ 本地刷新</button>
            ${state.mode === 'mcp' ? `<button class="qd-btn qd-btn-primary" data-action="sync-cli" ${state.busyAction || state.simulation ? 'disabled' : ''}>⚡ 同步 CLI (/usage)</button>` : ''}
            ${state.mode === 'mcp' ? `<button class="qd-btn" data-action="open-sync">${state.syncConfig?.syncDir ? '☁ OneDrive: 已启用' : '☁ OneDrive 同步'}</button>` : ''}
            ${state.mode === 'mcp' ? `<button class="qd-btn" data-action="open-statusline">${esc(slBadge)}</button>` : ''}
            <button class="qd-btn" data-action="toggle-all-emails" title="全局切换明文/脱敏邮箱显示">${state.showFullEmails ? '🙈 脱敏邮箱' : '👁 明文邮箱'}</button>
            <button class="qd-btn" data-action="add-account" ${state.simulation ? 'disabled' : ''}>+ 账号</button>
            <button class="qd-btn" data-action="open-import" ${state.simulation ? 'disabled' : ''}>导入</button>
            <button class="qd-btn" data-action="open-export">导出</button>
            <button class="qd-btn ${state.simulation ? 'qd-btn-warn' : ''}" data-action="toggle-sim">
              ${state.simulation ? '退出模拟' : '模拟预览'}
            </button>
            ${state.mode === 'web' ? `<button class="qd-btn" data-action="toggle-theme">${state.webTheme === 'dark' ? '☀ 浅色' : '🌙 深色'}</button>` : ''}
          </div>
        </header>

        ${state.simulation ? `
          <div class="qd-banner qd-banner-sim">
            <span><strong>⚠ 模拟数据预览模式已开启</strong>：以下 3 个账号覆盖了 0%、低额度(&lt;20%)、20–50%、&gt;50%、100%、无额度、已过重置时间待确认及部分更新场景，<strong>不会混入正式本地记录</strong>。</span>
            <button class="qd-btn qd-btn-sm" data-action="toggle-sim">切回真实数据</button>
          </div>
        ` : ''}

        ${!state.simulation && state.notice ? `
          <div class="qd-banner ${state.notice.type === 'err' ? 'qd-banner-err' : 'qd-banner-info'}">
            <span>${esc(state.notice.text)}</span>
            <button class="qd-btn qd-btn-sm" data-action="dismiss-notice">知道了</button>
          </div>
        ` : ''}

        ${!state.simulation && !state.notice && store.lastSyncMessage ? `
          <div class="qd-banner">
            <span>状态：${esc(store.lastSyncMessage)}${store.lastSyncAttemptAt ? `（${esc(formatLocalDateTime(store.lastSyncAttemptAt))}）` : ''}</span>
          </div>
        ` : ''}

        <section class="qd-grid">
          ${(store.accounts || []).map((a) => renderAccountCard(a, store.activeEmail, nowMs)).join('')}
        </section>

        <footer class="qd-footer-note">
          <span>说明：AGY 客户端共享单一本地登录态，非当前登录账号显示最近观测快照或手动记录；不会读取 Token 或后台切换账号。</span>
          <span>数据位置：${state.mode === 'mcp' ? esc(state.storePath || 'PLUGIN_DATA/quota-store.json') : '浏览器本地 localStorage（可随时导出备份）'}</span>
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
        setNotice('info', '已从本地重新读取最新快照并刷新倒计时（未向官方后端发起查询）。');
      });
      return;
    }
    if ((action === 'sync-cli' || action === 'sync-cli-account') && adapter.syncCli) {
      await runAction('sync', async () => {
        const res = await adapter.syncCli(action === 'sync-cli-account' ? id : undefined);
        applyPayload(res);
        if (res?.syncResult?.ok) {
          setNotice('info', res.syncResult.message);
        } else {
          setNotice('err', res?.syncResult?.message || res?.store?.lastSyncMessage || 'CLI 同步未成功');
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
          setNotice('info', '已复制导出 JSON 到剪贴板。');
        } catch {
          ta.select();
          document.execCommand('copy');
          setNotice('info', '已选中导出文本（如未自动复制请按 Ctrl+C）。');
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
        setNotice('info', '已停用 OneDrive 多机目录同步。');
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
          s?.error || `同步完成：检测到 ${s?.peerFiles || 0} 台其他设备，合并 ${s?.mergedBuckets || 0} 项较新数据。`,
        );
      });
      return;
    }
    if (action === 'install-statusline' && adapter.manageStatusLine) {
      await runAction('statusline-install', async () => {
        const res = await adapter.manageStatusLine('install');
        applyPayload(res);
        setNotice('info', res?.statusLineInfo?.message || '已启用 statusLine 采集器');
      });
      return;
    }
    if (action === 'remove-statusline' && adapter.manageStatusLine) {
      await runAction('statusline-remove', async () => {
        const res = await adapter.manageStatusLine('remove');
        applyPayload(res);
        setNotice('info', res?.statusLineInfo?.message || '已移除 statusLine 采集器');
      });
      return;
    }
    if (action === 'delete-account' && id) {
      await runAction('delete-account', async () => {
        const res = await adapter.upsertAccount({ action: 'delete', id });
        applyPayload(res);
        state.modal = null;
        setNotice('info', '已删除账号卡片。');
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
        setNotice('err', `读取文件失败：${err?.message || err}`);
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
        setNotice('info', '账号信息已保存。');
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
        setNotice('info', '已保存手动录入额度。');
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
        setNotice('info', '快照 JSON 已解析并保存到本地。');
      });
      return;
    }

    if (form.id === 'qd-sync-form' && adapter.configureSyncFolder) {
      const fd = new FormData(form);
      const syncDir = String(fd.get('syncDir') || '').trim();
      const deviceName = String(fd.get('deviceName') || '').trim();
      const maskEmailInSync = fd.get('maskEmailInSync') === 'on';
      const autoSyncEnabled = fd.get('autoSyncEnabled') === 'on';
      const activeAccountId = String(fd.get('activeAccountId') || '').trim() || null;
      await runAction('sync-save', async () => {
        const res = await adapter.configureSyncFolder({
          action: 'save',
          syncDir: syncDir || null,
          deviceName,
          maskEmailInSync,
          autoSyncEnabled,
          activeAccountId,
        });
        applyPayload(res);
        state.modal = null;
        setNotice('info', syncDir ? `已启用 OneDrive 多机同步（${deviceName} -> ${syncDir}）。` : '已停用多机同步。');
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
    setTheme(theme) {
      state.webTheme = theme;
      render();
    },
  };
}
