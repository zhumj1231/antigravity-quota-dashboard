# Antigravity Quota Dashboard

只读、多账号的 **Antigravity (AGY)** 额度快照监控面板，同时提供：

1. **AGY Desktop 原生 MCP App 插件**（`plugin/`）：在左侧栏 **Plugins → Quota Dashboard** 全页打开，或在聊天右侧栏 **`+` → Quota Dashboard** 紧凑打开。
2. **独立静态网页版（GitHub Pages）**（`docs/index.html`）：纯前端零后端请求，数据仅存在浏览器 `localStorage`，支持与插件导出/导入脱敏 JSON 互通。
   - 在线地址：**https://zhumj1231.github.io/antigravity-quota-dashboard/**

---

## 给另一个 AGY 的一键安装说明（公司电脑 / 老家电脑通用）

直接把下面这段话发给另一台电脑上的 AGY 即可自动拉取、安装插件、开启 `statusLine` 采集并自动接入 OneDrive 多机同步：

> 请克隆 `https://github.com/zhumj1231/antigravity-quota-dashboard.git`，在仓库目录执行 `node setup.mjs --device "老家电脑"`（可替换为当前电脑名称，如 `公司电脑`），完成后确认插件已加载并刷新 MCP Server。仓库已包含预构建产物，无需 `npm install`。

### 一条命令完成初始化（推荐）

仓库中的 `plugin/` 目录已包含预构建好的 `scripts/server.cjs`、`scripts/collector.cjs` 和 `ui/app.html`，**拉下代码后无需 `npm install`**：

**Windows (PowerShell):**
```powershell
git clone https://github.com/zhumj1231/antigravity-quota-dashboard.git
cd antigravity-quota-dashboard
.\setup.ps1 -DeviceName "老家电脑"
```

**macOS / Linux:**
```bash
git clone https://github.com/zhumj1231/antigravity-quota-dashboard.git
cd antigravity-quota-dashboard
./setup.sh --device "公司电脑"
```

`setup` 脚本会自动完成 5 件事（全程只读安全、不碰 Token）：
1. 安装预构建 `plugin/` 到 `~/.gemini/config/plugins/quota-dashboard`
2. 执行 `agy plugin validate --strict` 校验
3. 若未配置其他自定义 `statusLine`，自动启用官方 CLI 额度快照采集器（存在自定义配置时自动跳过防覆盖）
4. 自动识别本机 `OneDrive\agy-quota-sync` 目录并写入设备名，**立即合并其他电脑同步过来的最新快照**
5. 若本机 `agy` CLI 已登录，顺手执行一次 `agy usage --json` 同步当前账号

> 即使新电脑未运行 `setup`，只要 OneDrive 已经把 `OneDrive\agy-quota-sync` 目录同步到本地，首次打开插件也会**自动识别并接入**该同步目录。

<details>
<summary>手动分步安装（可选）</summary>

```bash
git clone https://github.com/zhumj1231/antigravity-quota-dashboard.git
cd antigravity-quota-dashboard
agy plugin validate --strict ./plugin
agy plugin install ./plugin
```

Windows 若遇 `agy plugin install` 目录重命名报错，直接复制即可：
```powershell
Copy-Item -Path .\plugin -Destination "$env:USERPROFILE\.gemini\config\plugins\quota-dashboard" -Recurse -Force
```
</details>

---

## 功能与数据来源说明

- **多账号卡片**：默认预置 3 个 Pro 账号槽位，支持自定义别名、脱敏邮箱展示（默认隐藏局部字符防截图泄露）、套餐标签与动态增删。
- **官方额度池**：展示 **Gemini 5h / Gemini Weekly / Claude/GPT 5h / Claude/GPT Weekly**（以及额外真实官方 bucket）的**剩余百分比**、颜色预警（`>50%` 绿、`20–50%` 黄、`<20%` 红、未知/待确认灰）与本地时区重置倒计时。
- **四种数据采集与同步方式**：
  1. **官方 CLI 同步（`⚡ 同步 CLI (/usage)`）**：调用只读命令 `agy usage --json` 更新当前已登录 CLI 账号。
  2. **官方 CLI `statusLine` 增量采集器**：可在面板中一键启用/移除；若检测到已有其他自定义 `statusLine`，自动暂停并给出转发示例，绝不覆盖用户配置。
  3. **OneDrive / 同步文件夹多机互通（`☁ OneDrive 同步`）**：在家里电脑和公司电脑上指向同一个 OneDrive 子目录（如 `OneDrive\agy-quota-sync`）。每台设备只写自己的 `snapshot-<设备>.json`（零文件冲突，默认脱敏邮箱并用哈希跨机匹配），刷新时按各额度池最新 `observedAt` 时间戳自动合并。
  4. **纯 GUI 手动录入 & `.json` 文件导入/导出**：支持参照官方 View Usage 页面手动更新，或直接选择本地 `.json` 快照文件 / 粘贴 JSON 导入。
- **内置模拟预览模式**：点击右上角 **模拟预览** 可验证 0%、低额度、20–50%、>50%、100%、无额度、已过重置时间待确认、3 账号与部分更新场景，模拟数据绝不写入正式文件。

---

## 安全边界与已知限制

- **不实现三账号后台同时实时轮询**：AGY Desktop / CLI 共享单一本地登录会话，本工具只读观察当前已登录账号的官方输出，非当前账号展示最近一次快照或手动记录；重置时间已过但未重新观测的条目明确标注为 **“待确认”**，不自动填为 100%。
- **隐私与最小存储**：不读取、不复制、不上传 OAuth Token、Refresh Token、Keyring、Cookie 或密码；采集 `statusLine` 时仅保留邮箱、套餐与额度字段，自动剔除工程路径与对话 ID。
- **数据存储路径**：
  - AGY 插件：`${PLUGIN_DATA}/quota-store.json`（Windows 默认 `%USERPROFILE%\.gemini\antigravity\plugin_data\quota-dashboard\quota-store.json`）
  - 静态网页版：浏览器 `localStorage`（`agy_quota_dashboard_store_v1`）

---

## 从源码重新构建与测试（可选）

```bash
npm install
npm run build
npm test
```

- `npm run build` 会同时重新生成 `plugin/scripts/server.cjs`、`plugin/scripts/collector.cjs`、`plugin/ui/app.html` 与 `docs/index.html`。
- 如需同步更新本机已安装的插件，重新执行步骤 3 覆盖 `~/.gemini/config/plugins/quota-dashboard` 即可。

---

## 卸载插件

1. 若曾在面板中启用 `statusLine` 采集器，请先点击面板顶部 **`采集器` → `移除采集器配置`** 还原 `~/.gemini/antigravity-cli/settings.json`。
2. 在 AGY Desktop 的 **Customizations → Installed → Quota Dashboard** 卸载，或手动删除：
   - `~/.gemini/config/plugins/quota-dashboard`
   - `~/.gemini/antigravity/plugin_data/quota-dashboard`
