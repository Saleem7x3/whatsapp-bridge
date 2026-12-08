---
name: whatsapp-bridge
description: Use the local WhatsApp Multi-Device HTTP + MCP bridge (daemon, pairing, chats, messages, media, and instant wakeup).
---

# WhatsApp Bridge Skill

## Setup
If `whatsapp-bridge` is not yet cloned on the device:
```bash
git clone https://github.com/Saleem7x3/whatsapp-bridge.git ~/projects/whatsapp-bridge
cd ~/projects/whatsapp-bridge && pnpm install
```

## Start & Pair
1. Start the daemon idempotently:
   ```bash
   ~/projects/whatsapp-bridge/ensure-daemon.sh
   ```
2. Pair via 8-digit code (include country code, digits only):
   ```bash
   node ~/projects/whatsapp-bridge/src/cli.js pair <phone>
   ```
   Enter the code in WhatsApp → **Linked Devices** → **Link a device** → **Link with phone number instead**.

## Common Commands
- Check status: `node ~/projects/whatsapp-bridge/src/cli.js status`
- List chats: `node ~/projects/whatsapp-bridge/src/cli.js chats [search]`
- Read messages: `node ~/projects/whatsapp-bridge/src/cli.js messages <jid_or_phone> [limit]`
- Send text: `node ~/projects/whatsapp-bridge/src/cli.js send <jid_or_phone> <text>`
- Arm instant wakeup: `node ~/projects/whatsapp-bridge/src/wait.js` (reads `allowlist.txt`)

## HTTP API (`http://127.0.0.1:3847`)
- `GET /status`, `GET /chats`, `GET /groups`, `GET /messages?jid=...`, `GET /contacts?search=...`
- `POST /send`, `POST /send-media`, `POST /delete`, `POST /mark-read`, `POST /pair`, `POST /logout`
- `GET /wait-message?allow=...`

## MCP Server
Register in **App Settings → MCP**:
- **Command:** `node`
- **Args:** `/data/user/0/ai.antigem/files/home/projects/whatsapp-bridge/src/mcp.js`
