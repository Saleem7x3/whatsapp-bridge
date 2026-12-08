# WhatsApp Bridge (HTTP + MCP)

Local WhatsApp Multi-Device bridge powered by `@whiskeysockets/baileys`, exposing a local HTTP REST API (`http://127.0.0.1:3847`), a stdio MCP server, and an instant-wakeup long-poll waiter (`src/wait.js`).

## Features
- **8-digit Pairing Code** linking (no QR camera scan required)
- **Local HTTP REST API**: `/status`, `/pair`, `/chats`, `/groups`, `/messages`, `/contacts`, `/send`, `/send-media`, `/delete`, `/mark-read`, `/wait-message`, `/logout`
- **Stdio MCP Server** (`src/mcp.js`): exposes `wa_status`, `wa_pair`, `wa_list_chats`, `wa_read_messages`, `wa_search_contacts`, `wa_send_message`, `wa_send_media`, `wa_mark_read`
- **Instant Wakeup + Typing Indicator** (`src/wait.js`): long-polls `/wait-message` with allowlist filtering, sends `composing` presence on arrival, and downloads incoming media to `data/media/`
- **Group `@mention` & Quoted-Reply Detection**: in group chats (`@g.us`), only triggers when the bot is `@mentioned` or a user replies to one of its messages

## Files
- `src/daemon.js` — Persistent WhatsApp Web socket + local HTTP server + auto-reconnect
- `src/store.js` — In-memory + JSON-backed store (`data/store.json`) for chats, contacts, and recent messages
- `src/mcp.js` — Stdio MCP server
- `src/wait.js` — Long-poll waiter for instant agent wakeups
- `src/cli.js` — Terminal helper for status, pairing, listing chats, reading, and sending
- `ensure-daemon.sh` — Idempotent daemon starter

## Quick Start
1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Start the daemon:
   ```bash
   ./ensure-daemon.sh
   ```
3. Pair with your phone number (include country code, digits only):
   ```bash
   node src/cli.js pair 15551234567
   ```
   Open WhatsApp on your phone → **Linked Devices** → **Link a device** → **Link with phone number instead**, and enter the 8-digit code.
4. Create `allowlist.txt` (gitignored) with one phone number or group JID (`@g.us`) per line, then run:
   ```bash
   node src/wait.js
   ```

## Registering as an MCP Server
Add a stdio MCP server in your client's MCP settings:
- **Command:** `node`
- **Args:** `/path/to/whatsapp-bridge/src/mcp.js`
- **Env** (optional): `WA_BRIDGE_URL=http://127.0.0.1:3847`
