import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import './styles.css';
import { createDashboardController } from './dashboard-ui.js';

const rootEl = document.getElementById('app');

const app = new App({ name: 'Quota Dashboard', version: '1.0.0' }, {});

async function callServer(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const msg = res?.content?.map((c) => c.text).filter(Boolean).join('\n') || '工具调用失败';
    throw new Error(msg);
  }
  return res?.structuredContent || null;
}

const controller = createDashboardController(rootEl, {
  mode: 'mcp',
  refreshLocal: () => callServer('get_dashboard_state', {}),
  syncCli: (targetAccountId) =>
    callServer('sync_cli_usage', targetAccountId ? { targetAccountId } : {}),
  upsertAccount: (args) => callServer('upsert_account', args),
  saveManualQuota: (args) => callServer('save_manual_quota', args),
  importSnapshotJson: (args) => callServer('import_snapshot_json', args),
  manageStatusLine: (action) => callServer('manage_statusline_collector', { action }),
  configureSyncFolder: (args) => callServer('configure_sync_folder', args),
});

let receivedInitialResult = false;

function syncHostTheme(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    document.documentElement.setAttribute('data-theme', ctx.theme);
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

// Register handlers BEFORE connect() so no notification is missed
app.ontoolinput = () => {
  if (!receivedInitialResult) {
    controller.render();
  }
};

app.ontoolresult = (result) => {
  receivedInitialResult = true;
  if (result?.structuredContent) {
    controller.applyPayload(result.structuredContent);
  }
  controller.render();
};

app.onhostcontextchanged = (ctx) => {
  syncHostTheme(ctx);
};

async function boot() {
  controller.render();
  await app.connect();
  const ctx = app.getHostContext();
  syncHostTheme(ctx);

  // Fallback read if host opened the frame without replaying ontoolresult immediately
  setTimeout(async () => {
    if (!receivedInitialResult) {
      try {
        const data = await callServer('get_dashboard_state', {});
        if (data) {
          controller.applyPayload(data);
          controller.render();
        }
      } catch (err) {
        controller.setNotice('err', `初始化读取失败：${err?.message || err}`);
        controller.render();
      }
    }
  }, 250);
}

boot().catch((err) => {
  controller.setNotice('err', `MCP App 连接失败：${err?.message || err}`);
  controller.render();
});
