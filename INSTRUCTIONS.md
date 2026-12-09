# AI Agent Setup Guide (`whatsapp-bridge`)

If a user pasted this repository link and asked you to set up **WhatsApp Bridge**, follow these steps **automatically** on their behalf. Do **not** ask the user to run terminal commands manually, and keep technical jargon to a minimum.

---

## 1. Check Environment & Clone
1. Check that `node` and `pnpm` (or `npm`) are installed.
2. If not already in `whatsapp-bridge`, clone and enter the repo:
   ```bash
   git clone https://github.com/Saleem7x3/whatsapp-bridge.git ~/projects/whatsapp-bridge
   cd ~/projects/whatsapp-bridge
   ```
3. Before running `pnpm install`, ask the user for brief confirmation if your environment requires approval to install Node dependencies (`@whiskeysockets/baileys`, `pino`). Then run:
   ```bash
   pnpm install
   ```

## 2. Start the Daemon & Enable Auto-Start / Auto-Restart
Run the idempotent startup script (starts a `--supervise` watchdog loop in the background that keeps `src/daemon.js` running with `WA_EXTERNAL_DISPATCH=1` and restarts it automatically if it exits):
```bash
chmod +x ensure-daemon.sh start-mcp.sh && ./ensure-daemon.sh
```
To auto-start **even after AntiGem server restarts**, register `start-mcp.sh` as a stdio MCP server in `~/.gemini/config/mcp_config.json` (it runs `ensure-daemon.sh` on server startup and exposes WhatsApp MCP tools):
```json
"whatsapp_bridge": {
  "command": "bash",
  "args": ["<repo_path>/start-mcp.sh"]
}
```
Also wire auto-start into `~/.bashrc` (idempotent) for terminal sessions:
```bash
if ! grep -q "whatsapp-bridge-autostart" ~/.bashrc 2>/dev/null; then
  cat <<'EOF' >> ~/.bashrc

# >>> whatsapp-bridge-autostart >>>
if [ -x "$HOME/projects/whatsapp-bridge/ensure-daemon.sh" ]; then "$HOME/projects/whatsapp-bridge/ensure-daemon.sh" >/dev/null 2>&1 & fi
# <<< whatsapp-bridge-autostart <<<
EOF
fi
```
Check status:
```bash
node src/cli.js status
```

## 3. Link the User's WhatsApp Number (8-Digit Pairing Code)
1. Ask the user for the **WhatsApp phone number** they want to connect (including country code, e.g. `+1 555 123 4567`).
2. Request an 8-digit pairing code (digits only, no `+` or spaces):
   ```bash
   node src/cli.js pair <digits_with_country_code>
   ```
3. Give the user the 8-digit code and tell them simply:
   - Open **WhatsApp** on that phone.
   - Tap **Linked Devices** → **Link a device** → **Link with phone number instead**.
   - Enter the 8-digit code and reply **"done"**.
4. Once they reply, verify `"connectionState": "connected"` via `node src/cli.js status`.

## 4. Configure Roles (`data/roles.json`) With Minimal Effort
Do **not** ask the user for raw `@g.us` JIDs. Fetch their groups for them:
```bash
curl -s http://127.0.0.1:3847/groups
```
Present the list of group names clearly and ask only two quick questions:
1. **Who should have full Jarvis control (`admin`)?** (Default: the user's own number, plus any trusted numbers they want to message the bot from.)
2. **Which groups should be `managed` (interactive Boards when `@mentioned` or replied to) vs. `monitor` (silent read-only for summaries, like college/work announcement groups)?**

Create `data/roles.json` using `roles.example.json` as the template:
```json
{
  "admin": ["<phone_digits>"],
  "managed": ["<group_jid>"],
  "monitor": ["<group_jid>"]
}
```
*(Note: `data/roles.json` is gitignored. Never commit personal phone numbers or group JIDs.)*

## 5. Choose Wakeup Mode (Default: External Dispatch)
- **External Dispatch (`WA_EXTERNAL_DISPATCH=1`, default in `ensure-daemon.sh`):**
  - `src/daemon.js` automatically runs `src/runner.py` when an `admin` DM or a `managed` group `@mention`/reply arrives.
  - Each `managed` group gets a persistent Board at `data/contexts/<slug>.md` (`Thoughts & Brainstorms`, `Active Goals`, `To-Do`, `Links & Resources`, `Done`).
  - `monitor` groups are silently saved to `data/store.json` without waking the agent.
- **Single-Chat Waiter Mode (optional alternative):**
  - Start daemon with `WA_EXTERNAL_DISPATCH=0 ./ensure-daemon.sh`, create `allowlist.txt`, and run `node src/wait.js` as a background task.

## 6. Optional Extras to Tell the User Simply
- **Native MCP Tools (optional):** Tell them they can add a stdio MCP server in **App Settings → MCP** with command `node` and arg `<repo_path>/src/mcp.js`.
- **Keep it alive on Android:** Remind them to set **Android Settings → Apps → AntiGem → Battery → Unrestricted** so Android doesn't pause the background bridge when the screen turns off.
- **Verify:** Ask the user to send a test message (`"hi"` in DM or `@mention` in a managed group) to confirm everything works!
