# Quota Dashboard

只读、多账号的 Antigravity 额度快照监控面板（MCP App 插件），支持在 **AGY Desktop** 左侧栏 **Plugins > Quota Dashboard** 全页视图与聊天右侧边栏 (`aux_pane`) 中打开。

## 功能特性
- 同时管理多个 Google 账号卡片（默认预置 3 个 Pro 槽位），支持自定义备注/别名、脱敏邮箱展示、套餐标识与“当前会话”标记。
- 按官方额度池展示 **Gemini 5h / Gemini Weekly / Claude/GPT 5h / Claude/GPT Weekly**（及额外真实官方池）剩余比例、颜色预警（>50% 绿、20–50% 黄、<20% 红、未知/待确认灰）与本地时区重置倒计时。
- **数据来源透明**：
  1. 官方 `agy usage --json` 一键同步当前登录的 CLI 账号；
  2. 官方 CLI `statusLine` 轻量采集器（不覆盖已有自定义脚本），在日常使用 CLI 时自动增量更新当前账号快照；
  3. 纯 GUI 手动录入 & 官方 JSON 快照粘贴导入，支持导出备份。
- 内置隔离的 **模拟预览模式**，覆盖 0%、低额度、100%、无额度、过期待确认、三账号与部分更新测试场景，绝不混入正式记录。

## 数据存储与安全边界
- 本地存储路径：`${PLUGIN_DATA}/quota-store.json`（Windows 默认为 `%USERPROFILE%\.gemini\antigravity\plugin_data\quota-dashboard\quota-store.json`）。
- 只保存账号别名、邮箱、套餐、各池剩余比例、重置时间、观测时间与来源；不存储工程路径、对话 ID、Token、Cookie 或认证凭据。
