/**
 * Lightweight i18n dictionary for Quota Dashboard (English default / Chinese).
 * Automatically follows Antigravity hostContext.locale (`zh*` -> zh, otherwise en),
 * with an optional manual EN / 中文 toggle.
 */

export function resolveLang(locale) {
  if (typeof locale === 'string' && /^zh\b/i.test(locale.trim())) {
    return 'zh';
  }
  return 'en';
}

const REGION_ZH_TO_EN = {
  美区: 'US',
  美国: 'US',
  日区: 'JP',
  日本: 'JP',
  新加坡: 'SG',
  狮城: 'SG',
  港区: 'HK',
  香港: 'HK',
  台区: 'TW',
  台湾: 'TW',
  英区: 'UK',
  英国: 'UK',
  土区: 'TR',
  土耳其: 'TR',
  韩区: 'KR',
  韩国: 'KR',
};

const REGION_EN_TO_ZH = {
  us: '美区',
  usa: '美区',
  jp: '日区',
  japan: '日区',
  sg: '新加坡',
  singapore: '新加坡',
  hk: '港区',
  tw: '台区',
  uk: '英区',
  gb: '英区',
  tr: '土区',
  kr: '韩区',
};

export function formatRegionLabel(region, lang = 'en') {
  if (!region || typeof region !== 'string') return '';
  const trimmed = region.trim();
  if (!trimmed) return '';
  if (lang === 'zh') {
    return REGION_EN_TO_ZH[trimmed.toLowerCase()] || trimmed;
  }
  return REGION_ZH_TO_EN[trimmed] || trimmed;
}

const MESSAGES = {
  en: {
    badgeMcp: 'AGY MCP App',
    badgeWeb: 'Static Web',
    badgeSim: 'Simulation',
    subtitle: 'Multi-account local quota snapshots & reset countdowns · Local time zone (observed or manual data only)',
    btnRefresh: '↻ Refresh',
    btnSyncCli: '⚡ Sync CLI (/usage)',
    btnOneDriveOn: '☁ OneDrive: On',
    btnOneDriveOff: '☁ OneDrive Sync',
    btnCollectorOn: 'Collector: On',
    btnCollectorConflict: 'Collector: Conflict',
    btnCollectorOff: 'Collector: Off',
    btnShowEmails: '👁 Full Emails',
    btnMaskEmails: '🙈 Mask Emails',
    btnAddAccount: '+ Account',
    btnImport: 'Import',
    btnExport: 'Export',
    btnSimOn: 'Exit Sim',
    btnSimOff: 'Simulate',
    btnDark: '🌙 Dark',
    btnLight: '☀ Light',
    simBanner:
      '<strong>⚠ Simulation Preview Active</strong>: Showing 3 sample accounts covering 0%, low (&lt;20%), 20–50%, &gt;50%, 100%, disabled, expired reset (pending confirm), and partial updates. <strong>Never saved to real local data.</strong>',
    btnExitSim: 'Back to Real Data',
    btnDismiss: 'Dismiss',
    statusPrefix: 'Status: ',
    footerNote:
      'Note: AGY shares a single local login session. Non-active accounts show their latest snapshot or manual entry; tokens and credentials are never accessed.',
    dataPathLabel: 'Data file: ',
    webStorageNote: 'Browser localStorage (exportable anytime)',
    loading: 'Loading Quota Dashboard...',
    bindEmailBtn: '✉ Bind Email',
    btnReveal: 'Show',
    btnMask: 'Mask',
    pillActiveSession: 'Active',
    pillAutoSync: 'Auto-sync',
    pillAutoSyncTitle: 'Automatically syncs in the background after turns (throttled to 5 min) and writes to OneDrive',
    lastObservedPrefix: 'Last observed: ',
    noRecord: 'No record',
    btnManualUpdate: 'Update',
    btnEditAccount: 'Edit',
    simDisabledTitle: 'Disabled in simulation mode to protect real records',
    observedPrefix: 'Observed: ',
    neverObserved: 'Never observed',
    resetAlertPrefix: '✦ Reset passed · Pending confirm',
    extraPoolPrefix: 'Other',

    // Modals
    close: 'Close',
    cancel: 'Cancel',
    save: 'Save',
    modalEditAccount: 'Edit Account',
    modalAddAccount: 'Add Account Card',
    labelEmail: 'Google Email (shown as card title, stored locally only)',
    labelPlanTier: 'Subscription Plan',
    planUnknown: 'Unknown',
    labelRegion: 'Account Region (badge next to Plan; not exposed by CLI, optional manual tag)',
    regionPlaceholder: 'e.g. US / JP / SG / HK / TW / UK',
    regionPresets: ['US', 'JP', 'SG', 'HK', 'TW', 'UK', 'TR'],
    btnDeleteCard: 'Delete Card',

    modalManualQuota: 'Manual Quota Update · ',
    manualQuotaHint:
      'Enter values from Models / View Usage; leave blank to keep existing values. Reset time supports relative durations (e.g. <code>3h 20m</code>, <code>4d 5h</code>) or local date-time (<code>2026-12-13 18:00</code>).',
    labelDisabledBucket: 'Disabled / N/A',
    labelClearBucket: 'Clear (Unknown)',
    labelRemainingPct: 'Remaining % (0–100)',
    labelResetInput: 'Reset Time or Countdown',
    placeholderPct: 'e.g. 82',
    placeholderReset5h: 'e.g. 3h 20m',
    placeholderResetWeekly: 'e.g. 5d 12h',
    btnSaveManual: 'Save Manual Snapshot',

    modalImport: 'Import Official JSON Snapshot / Backup',
    importHint:
      'Pick a OneDrive <code>snapshot-*.json</code> file or paste <code>agy usage --json</code> / <code>statusLine</code> JSON (workspace paths & conversation IDs are stripped automatically).',
    labelImportFile: 'Choose local .json snapshot file (optional)',
    labelImportTarget: 'If JSON has no email, assign to account:',
    labelJsonContent: 'JSON Content',
    btnParseImport: 'Parse & Import',

    modalExport: 'Export Local Quota Snapshot',
    labelMaskExport: 'Mask emails on export (recommended for static web or sharing)',
    btnDownloadJson: 'Download .json',
    btnCopyJson: 'Copy JSON',

    modalSync: 'OneDrive / Sync Folder (Multi-PC)',
    syncHint:
      'Each computer writes its own <code>snapshot-&lt;device&gt;.json</code> (zero conflicts) and merges buckets by newest <code>observedAt</code> timestamp on refresh.',
    syncActivePrefix: 'Sync enabled · ',
    syncPeersCount: '{count} peer device(s) detected',
    syncWaitingPeers: ' (waiting for another PC to write a snapshot)',
    labelDeviceName: 'This PC Name (e.g. Home PC, Work PC)',
    devicePlaceholder: 'e.g. Home PC',
    labelSyncDir: 'OneDrive Local Sync Subfolder',
    syncDirPlaceholder: 'e.g. C:\\Users\\You\\OneDrive\\agy-quota-sync',
    btnFillOneDrive: 'Use Local OneDrive',
    labelMaskSync: 'Mask emails in synced files (cross-PC match via SHA-256 hash, no plaintext email)',
    labelAutoSync: 'Auto-sync in background after turns (uses <code>agy login --status</code>, max once per 5 min)',
    btnDisableSync: 'Disable Sync',
    btnSyncNow: 'Sync Now',
    btnSaveSync: 'Save & Enable',

    modalStatusLine: 'Official CLI statusLine Auto-Collector',
    labelCliSettingsPath: 'CLI Settings File',
    labelStorePath: 'Local Snapshot File (minimal sanitized fields only)',
    labelConflictHint: 'Compatibility: you can pipe stdin JSON from your existing statusLine script into the collector:',
    btnInstallCollector: 'Enable Collector',
    btnRemoveCollector: 'Remove Collector',

    // Notices
    noticeRefreshed: 'Reloaded latest local & OneDrive snapshots (no backend query made).',
    noticeCopied: 'Exported JSON copied to clipboard.',
    noticeSelected: 'Export text selected (press Ctrl+C if not copied automatically).',
    noticeDeleted: 'Account card deleted.',
    noticeAccountSaved: 'Account details saved.',
    noticeQuotaSaved: 'Manual quota snapshot saved.',
    noticeImported: 'Snapshot JSON parsed and saved locally.',
    noticeSyncDisabled: 'OneDrive folder sync disabled.',
    noticeSyncSaved: 'OneDrive sync enabled ({device} -> {dir}).',
    noticeSyncDone: 'Sync complete: {peers} peer device(s), merged {merged} newer bucket(s).',
    noticeReadFileErr: 'Failed to read file: ',
    noticeInitErr: 'Initial load failed: ',
    noticeConnectErr: 'MCP App connection failed: ',
    unboundAccount: 'Unbound Account',
  },
  zh: {
    badgeMcp: 'AGY MCP App',
    badgeWeb: '静态网页版',
    badgeSim: '模拟预览',
    subtitle: '多账号本地额度快照与重置倒计时 · 本地时区（仅显示已观测或手动录入数据）',
    btnRefresh: '↻ 本地刷新',
    btnSyncCli: '⚡ 同步 CLI (/usage)',
    btnOneDriveOn: '☁ OneDrive: 已启用',
    btnOneDriveOff: '☁ OneDrive 同步',
    btnCollectorOn: '采集器: 已启用',
    btnCollectorConflict: '采集器: 冲突暂停',
    btnCollectorOff: '采集器: 未启用',
    btnShowEmails: '👁 明文邮箱',
    btnMaskEmails: '🙈 脱敏邮箱',
    btnAddAccount: '+ 账号',
    btnImport: '导入',
    btnExport: '导出',
    btnSimOn: '退出模拟',
    btnSimOff: '模拟预览',
    btnDark: '🌙 深色',
    btnLight: '☀ 浅色',
    simBanner:
      '<strong>⚠ 模拟数据预览模式已开启</strong>：以下 3 个账号覆盖了 0%、低额度(&lt;20%)、20–50%、&gt;50%、100%、无额度、已过重置时间待确认及部分更新场景，<strong>不会混入正式本地记录</strong>。',
    btnExitSim: '切回真实数据',
    btnDismiss: '知道了',
    statusPrefix: '状态：',
    footerNote:
      '说明：AGY 客户端共享单一本地登录态，非当前登录账号显示最近观测快照或手动记录；不会读取 Token 或后台切换账号。',
    dataPathLabel: '数据位置：',
    webStorageNote: '浏览器本地 localStorage（可随时导出备份）',
    loading: '正在加载额度看板...',
    bindEmailBtn: '✉ 点击绑定邮箱',
    btnReveal: '明文',
    btnMask: '脱敏',
    pillActiveSession: '当前会话',
    pillAutoSync: '自动同步中',
    pillAutoSyncTitle: '每次对话结束后（限流 5 分钟）自动后台同步并写入 OneDrive',
    lastObservedPrefix: '最后观测: ',
    noRecord: '无记录',
    btnManualUpdate: '手动更新',
    btnEditAccount: '编辑账号',
    simDisabledTitle: '模拟模式下禁止修改正式记录',
    observedPrefix: '观测: ',
    neverObserved: '尚未观测',
    resetAlertPrefix: '✦ 已过重置时间 · 待确认',
    extraPoolPrefix: '其他',

    // Modals
    close: '关闭',
    cancel: '取消',
    save: '保存',
    modalEditAccount: '编辑账号信息',
    modalAddAccount: '添加账号卡片',
    labelEmail: 'Google 邮箱（直接作为卡片标题展示，仅本地保存）',
    labelPlanTier: '订阅套餐',
    planUnknown: '未知',
    labelRegion: '账号归属地（与 Pro 平级展示；官方 CLI 不暴露地区信息，可手动标注）',
    regionPlaceholder: '例如：美区 / 日区 / 新加坡 / 港区 / 土区',
    regionPresets: ['美区', '日区', '新加坡', '港区', '台区', '英区', '土区'],
    btnDeleteCard: '删除卡片',

    modalManualQuota: '手动更新额度 · ',
    manualQuotaHint:
      '参考客户端 Models / View Usage 页面录入；留空则保持原值不覆盖。重置时间支持相对格式（如 <code>3h 20m</code>、<code>4d 5h</code>）或绝对时间（<code>2026-12-13 18:00</code>）。',
    labelDisabledBucket: '无额度/未启用',
    labelClearBucket: '清空(未知)',
    labelRemainingPct: '剩余百分比 (0–100)',
    labelResetInput: '重置时间或倒计时',
    placeholderPct: '例如 82',
    placeholderReset5h: '例如 3h 20m',
    placeholderResetWeekly: '例如 5d 12h',
    btnSaveManual: '保存为手动录入快照',

    modalImport: '导入官方 JSON 快照 / 备份',
    importHint:
      '支持选择 OneDrive 中的 <code>snapshot-*.json</code> 文件，或粘贴 <code>agy usage --json</code> / <code>statusLine</code> JSON（自动剔除工程路径和对话 ID）。',
    labelImportFile: '直接选择本地 .json 快照文件（可选）',
    labelImportTarget: '若 JSON 不含邮箱，写入到目标账号：',
    labelJsonContent: 'JSON 内容',
    btnParseImport: '解析并导入',

    modalExport: '导出本地额度快照',
    labelMaskExport: '导出时脱敏邮箱（推荐用于迁移到静态网页或分享排错）',
    btnDownloadJson: '下载 .json 文件',
    btnCopyJson: '复制 JSON',

    modalSync: 'OneDrive / 同步文件夹多机互通',
    syncHint:
      '每台电脑只写自己独立的 <code>snapshot-&lt;设备&gt;.json</code>（零文件冲突），刷新时按各额度池最新的 <code>observedAt</code> 时间戳自动合并。',
    syncActivePrefix: '已启用同步 · ',
    syncPeersCount: '发现 {count} 台其他设备',
    syncWaitingPeers: '（等待另一台电脑写入快照）',
    labelDeviceName: '本机设备名称（用于区分来源，如“家里电脑”或“公司电脑”）',
    devicePlaceholder: '例如：家里电脑',
    labelSyncDir: 'OneDrive 本地同步子目录路径',
    syncDirPlaceholder: '例如：C:\\Users\\你的用户名\\OneDrive\\agy-quota-sync',
    btnFillOneDrive: '填入本机 OneDrive',
    labelMaskSync: '同步文件内脱敏邮箱（通过邮箱哈希跨机匹配，不写入明文邮箱）',
    labelAutoSync: '对话结束后自动后台同步（通过 <code>agy login --status</code> 自动按邮箱归属，每 5 分钟最多 1 次）',
    btnDisableSync: '停用同步',
    btnSyncNow: '立即双向合并',
    btnSaveSync: '保存并启用',

    modalStatusLine: '官方 CLI statusLine 自动快照采集',
    labelCliSettingsPath: 'CLI 配置文件路径',
    labelStorePath: '本地快照保存路径（仅存脱敏后必须字段）',
    labelConflictHint: '兼容性说明：您可以在现有自定义 statusLine 脚本中将 stdin JSON 顺便管道转发给采集器：',
    btnInstallCollector: '一键启用采集器',
    btnRemoveCollector: '移除采集器配置',

    // Notices
    noticeRefreshed: '已从本地与 OneDrive 重新读取最新快照并刷新倒计时（未向官方后端发起查询）。',
    noticeCopied: '已复制导出 JSON 到剪贴板。',
    noticeSelected: '已选中导出文本（如未自动复制请按 Ctrl+C）。',
    noticeDeleted: '已删除账号卡片。',
    noticeAccountSaved: '账号信息已保存。',
    noticeQuotaSaved: '已保存手动录入额度。',
    noticeImported: '快照 JSON 已解析并保存到本地。',
    noticeSyncDisabled: '已停用 OneDrive 多机目录同步。',
    noticeSyncSaved: '已启用 OneDrive 多机同步（{device} -> {dir}）。',
    noticeSyncDone: '同步完成：检测到 {peers} 台其他设备，合并 {merged} 项较新数据。',
    noticeReadFileErr: '读取文件失败：',
    noticeInitErr: '初始化读取失败：',
    noticeConnectErr: 'MCP App 连接失败：',
    unboundAccount: '未绑定账号',
  },
};

export function t(lang, key, params = null) {
  const dict = MESSAGES[lang === 'zh' ? 'zh' : 'en'] || MESSAGES.en;
  let str = dict[key] ?? MESSAGES.en[key] ?? key;
  if (params && typeof str === 'string') {
    for (const [k, v] of Object.entries(params)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}
