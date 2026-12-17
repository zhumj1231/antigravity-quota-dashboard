import './styles.css';
import {
  applyManualQuotaPatch,
  createEmptyAccount,
  createInitialStore,
  importAnySnapshotIntoStore,
} from '../core/quota-model.mjs';
import { createDashboardController } from './dashboard-ui.js';

const STORAGE_KEY = 'agy_quota_dashboard_store_v1';
const THEME_KEY = 'agy_quota_dashboard_theme_v1';
const LANG_KEY = 'agy_quota_dashboard_lang_v1';

function detectInitialLocale() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    // ignore
  }
  return 'en';
}

function loadLocalStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialStore();
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.accounts)) return parsed;
  } catch {
    // ignore corrupted localStorage
  }
  return createInitialStore();
}

function saveLocalStore(store) {
  const clean = { ...store, isSimulation: false, schemaVersion: 1 };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
}

function detectInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

const initialTheme = detectInitialTheme();
document.documentElement.setAttribute('data-theme', initialTheme);

const rootEl = document.getElementById('app');

const controller = createDashboardController(rootEl, {
  mode: 'web',
  initialTheme,
  initialLocale: detectInitialLocale(),
  onToggleLang(lang) {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      // ignore
    }
  },
  onToggleTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  },
  async refreshLocal() {
    return { store: loadLocalStore() };
  },
  async upsertAccount(args) {
    const store = loadLocalStore();
    if (args.action === 'delete' && args.id) {
      store.accounts = store.accounts.filter((a) => a.id !== args.id);
      if (store.accounts.length === 0) {
        store.accounts = createInitialStore().accounts.slice(0, 1);
      }
      return { store: saveLocalStore(store) };
    }

    const normEmail = typeof args.email === 'string' && args.email.trim()
      ? args.email.trim().toLowerCase()
      : null;
    const normRegion = typeof args.region === 'string' && args.region.trim()
      ? args.region.trim()
      : null;

    let target = args.id ? store.accounts.find((a) => a.id === args.id) : null;
    if (!target) {
      target = createEmptyAccount({
        alias: (args.alias || '').trim() || null,
        email: normEmail,
        planTier: (args.planTier || '').trim() || 'Pro',
        region: normRegion,
      });
      store.accounts.push(target);
    } else {
      if (args.alias !== undefined) target.alias = args.alias?.trim() || null;
      if (args.email !== undefined) target.email = normEmail;
      if (args.planTier !== undefined) target.planTier = args.planTier?.trim() || null;
      if (args.region !== undefined) target.region = normRegion;
    }
    return { store: saveLocalStore(store) };
  },
  async saveManualQuota(args) {
    const store = loadLocalStore();
    const { store: updated } = applyManualQuotaPatch(store, args.accountId, args.buckets);
    return { store: saveLocalStore(updated) };
  },
  async importSnapshotJson({ jsonText, targetAccountId }) {
    const parsed = JSON.parse(jsonText);
    const current = loadLocalStore();
    const { store } = importAnySnapshotIntoStore(current, parsed, targetAccountId);
    return { store: saveLocalStore(store) };
  },
});

controller.applyPayload({ store: loadLocalStore() });
controller.render();
