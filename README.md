# WhatsApp Bridge (HTTP + MCP)

Local WhatsApp Multi-Device bridge powered by `@whiskeysockets/baileys`, exposing both a local HTTP REST API (`http://127.0.0.1:3847`) and a stdio MCP server.

## Files
- [src/daemon.js](src/daemon.js) — Persistent WhatsApp Web socket + local HTTP server + auto-reconnect.
- [src/store.js](src/store.js) — In-memory + JSON-backed store (`data/store.json`) for chats, contacts, and recent messages.
- [src/mcp.js](src/mcp.js) — Stdio MCP server exposing `wa_status`, `wa_pair`, `wa_list_chats`, `wa_read_messages`, `wa_search_contacts`, `wa_send_message`, `wa_send_media`, and `wa_mark_read`.
- [src/cli.js](src/cli.js) — Terminal helper for status, pairing, listing chats, reading, and sending.

## Quick Start
1. Start the daemon:
   ```bash
   node src/daemon.js
   ```
2. Pair with your phone number (include country code, digits only):
   ```bash
   node src/cli.js pair 919876543210
   ```
   Open WhatsApp on your phone → **Linked Devices** → **Link a device** → **Link with phone number instead**, and enter the 8-digit code.

## Registering as an MCP Server in AntiGem
Add a stdio MCP server in AntiGem's MCP settings:
- **Command**: `node`
- **Args**: `/data/user/0/ai.antigem/files/home/projects/whatsapp-bridge/src/mcp.js`
- **Env** (optional): `WA_BRIDGE_URL=http://127.0.0.1:3847`
