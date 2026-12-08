# WhatsApp Bridge (HTTP + MCP + Agent Dispatch)

Local WhatsApp Multi-Device bridge powered by `@whiskeysockets/baileys`, featuring:
- A local **HTTP REST API** (`http://127.0.0.1:3847`)
- A stdio **MCP Server** (`src/mcp.js`)
- A **3-tier role system** (`admin` / `managed` / `monitor`) via `data/roles.json`
- **Per-group Board / Slate files** (`data/contexts/<slug>.md`) for organizing thoughts, goals, tasks, and links
- **External agent dispatch** (`src/runner.py`) or **instant single-chat wakeup** (`src/wait.js`)

---

## Easiest Setup (Let an AI Agent Set Everything Up)

Open **AntiGem** (or Claude Code, Codex, OpenCode, etc.) and paste:

> ```text
> Set up WhatsApp Bridge for me by following https://github.com/Saleem7x3/whatsapp-bridge/blob/main/INSTRUCTIONS.md step by step. Handle all setup automatically and only pause when you need my approval, phone number, or group choices.
> ```

*(Or add `Saleem7x3/whatsapp-bridge` in AntiGem under **Settings → Custom AntiGem Plugins → Repositories**.)*

---

## Architecture & Roles

- **`admin` (Phone numbers):** Full Jarvis control in DMs—run workspace tasks, search across all chats, summarize `monitor` groups, and message contacts.
- **`managed` (Project / Goal groups):** Wakes the agent only when `@mentioned` or replied to. Automatically maintains a per-group Board at `data/contexts/<slug>.md` (`Thoughts & Brainstorms`, `Active Goals`, `To-Do`, `Links & Resources`, `Done`) and downloads incoming media to `data/media/`.
- **`monitor` (Silent read-only groups):** Logs messages quietly to `data/store.json` (up to 2,000 per chat) without ever waking the agent or replying—ready for on-demand summaries.

---

## Files
- `src/daemon.js` — Persistent WhatsApp Web socket, HTTP API, role router, typing indicator (`composing`), media downloader, and external dispatcher
- `src/runner.py` — External dispatcher that injects the group's Board/Slate (`data/contexts/<slug>.md`), quoted reply context, and on-demand history/search commands
- `src/context.js` — Per-group Board/Slate file helper (`data/contexts/<slug>.md`)
- `src/store.js` — In-memory + JSON-backed store (`data/store.json`) with keyword search
- `src/mcp.js` — Stdio MCP server (`wa_status`, `wa_pair`, `wa_list_chats`, `wa_read_messages`, `wa_search_contacts`, `wa_send_message`, `wa_send_media`, `wa_mark_read`)
- `src/wait.js` — Long-poll waiter for single-chat wakeup mode
- `src/cli.js` — Terminal helper (`status`, `pair`, `chats`, `messages`, `search`, `send`, `logout`)
- `ensure-daemon.sh` — Idempotent daemon starter (`WA_EXTERNAL_DISPATCH=1` by default)
- `roles.example.json` — Template for `data/roles.json`

---

## Manual Quick Start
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
   Open WhatsApp → **Linked Devices** → **Link a device** → **Link with phone number instead**, and enter the 8-digit code.
4. Copy `roles.example.json` to `data/roles.json` and add your `admin` phone numbers and `managed` / `monitor` group JIDs (use `curl -s http://127.0.0.1:3847/groups` to view JIDs).

---

## HTTP API (`http://127.0.0.1:3847`)
- `GET /status`, `GET /roles`, `GET /chats`, `GET /groups`, `GET /messages?jid=...`, `GET /search?q=...&jid=...`, `GET /contacts?search=...`, `GET /wait-message?allow=...`
- `POST /pair`, `POST /send`, `POST /send-media`, `POST /delete`, `POST /join-group`, `POST /mark-read`, `POST /logout`

## Registering as an MCP Server
Add a stdio MCP server in your client's MCP settings:
- **Command:** `node`
- **Args:** `/path/to/whatsapp-bridge/src/mcp.js`
- **Env** (optional): `WA_BRIDGE_URL=http://127.0.0.1:3847`
