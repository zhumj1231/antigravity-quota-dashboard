---
name: quota-dashboard
description: >-
  Open or inspect the multi-account Quota Dashboard MCP App, check local
  quota snapshots, or guide setup of the official CLI statusLine collector.
---

# Quota Dashboard

Use the `open_quota_dashboard` tool from the `quota-dashboard_quota` MCP server
to open the interactive Quota Dashboard UI (in the side panel or full-page
Plugins view) and summarize locally stored account snapshots.

## Safety & Accuracy Rules
- Never read or request OAuth tokens, refresh tokens, keyrings, or cookies.
- Never claim all 3 Google accounts are polled simultaneously in the background;
  Antigravity shares a single local login session, so non-active accounts show
  their latest observed snapshot or manual entry.
- Never overwrite an existing user `statusLine` configuration in
  `~/.gemini/antigravity-cli/settings.json`.
