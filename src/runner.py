#!/usr/bin/env python3
import argparse
import fcntl
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
MCP_CONFIG_PATH = Path.home() / ".gemini" / "config" / "mcp_config.json"
DEFAULT_SERVER_URL = "http://127.0.0.1:8767/jarvis"
SESSIONS_FILE = ROOT_DIR / "data" / "chat_sessions.json"


def build_full_prompt(args: argparse.Namespace) -> str:
    board_block = "(none)"
    if args.context_file and Path(args.context_file).exists():
        board_block = Path(args.context_file).read_text(encoding="utf8")[-3000:]

    role_note = (
        "You have full Jarvis control (admin). You can summarize monitored college groups, "
        "run workspace tasks, and message contacts. If you act on or send a message to a specific "
        "WhatsApp group, check `data/chat_sessions.json` for its `group:<jid>` chat_id and "
        "forward a brief note via `jarvis_send_to_chat` so that group's chat stays in sync."
        if args.role == "admin"
        else f"This is a managed group. Help organize thoughts, manage tasks/decisions, and keep its Board/Slate (`{args.context_file}`) updated."
    )

    media_line = f"\n- **Media downloaded:** `{args.media_path}`" if args.media_path else ""
    quoted_line = f"\n- **Replying to:** {args.quoted}" if args.quoted else ""

    return f"""Incoming WhatsApp message ({args.role}):
- **Chat:** {args.chat_name} (`{args.jid}`)
- **Reply-To JID:** `{args.reply_to}`
- **Sender:** {args.sender}
- **Message:** {args.text}{quoted_line}{media_line}

### Role Instructions
{role_note}
- **Search history on demand:**
  - Recent messages: `node {ROOT_DIR}/src/cli.js messages {args.jid} 50`
  - Keyword search: `node {ROOT_DIR}/src/cli.js search "<query>" {args.jid}`
- **Reply on WhatsApp:**
  `node {ROOT_DIR}/src/cli.js send {args.reply_to} "<your reply>"`

### Group Board / Slate (`{args.context_file or 'none'}`)
{board_block}
"""


def build_followup_prompt(args: argparse.Namespace) -> str:
    quoted_line = f"\n- Replying to: {args.quoted}" if args.quoted else ""
    media_line = f"\n- Media: `{args.media_path}`" if args.media_path else ""
    board_line = f"\n- Board: `{args.context_file}`" if args.context_file else ""
    chat_label = f" in {args.chat_name}" if args.jid.endswith("@g.us") and args.chat_name else ""
    return (
        f"**{args.sender}**{chat_label} (`{args.reply_to}`): {args.text}"
        f"{quoted_line}{media_line}{board_line}"
    )


def load_jarvis_config() -> tuple[str, dict]:
    if not MCP_CONFIG_PATH.exists():
        return DEFAULT_SERVER_URL, {}
    try:
        cfg = json.loads(MCP_CONFIG_PATH.read_text(encoding="utf8"))
        jarvis_cfg = cfg.get("mcpServers", {}).get("jarvis_mcp", {})
        return jarvis_cfg.get("serverUrl") or DEFAULT_SERVER_URL, jarvis_cfg.get("headers") or {}
    except Exception:
        return DEFAULT_SERVER_URL, {}


def call_jarvis_tool(server_url: str, headers: dict, name: str, arguments: dict) -> dict:
    payload = json.dumps({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments},
    }).encode("utf8")
    req_headers = {"Content-Type": "application/json", **headers}
    req = urllib.request.Request(server_url, data=payload, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf8"))
    if "error" in data:
        raise RuntimeError(f"MCP error: {data['error']}")
    result = data.get("result", {})
    if result.get("isError"):
        raise RuntimeError(f"Tool error ({name}): {result}")
    content = result.get("content", [])
    text = content[0].get("text", "") if content and isinstance(content[0], dict) else ""
    try:
        return json.loads(text) if text else result
    except json.JSONDecodeError:
        return {"text": text}


def get_routing_key(args: argparse.Namespace) -> tuple[str, str]:
    if args.role == "admin" or not args.jid.endswith("@g.us"):
        return "dm:danish", "WhatsApp: Danish (DM)"
    return f"group:{args.jid}", f"WA: {args.chat_name or args.jid}"


def dispatch_to_chat(server_url: str, headers: dict, key: str, title: str, args: argparse.Namespace) -> str:
    SESSIONS_FILE.parent.mkdir(parents=True, exist_ok=True)
    lock_path = SESSIONS_FILE.with_suffix(".lock")
    with open(lock_path, "w") as lock_f:
        fcntl.flock(lock_f, fcntl.LOCK_EX)
        sessions = {}
        if SESSIONS_FILE.exists():
            try:
                sessions = json.loads(SESSIONS_FILE.read_text(encoding="utf8"))
            except Exception:
                sessions = {}

        chat_id = sessions.get(key)
        if chat_id:
            try:
                call_jarvis_tool(server_url, headers, "jarvis_send_to_chat", {
                    "id": chat_id,
                    "message": build_followup_prompt(args),
                    "reason": "continues_that_chats_work",
                })
                return chat_id
            except Exception:
                chat_id = None

        res = call_jarvis_tool(server_url, headers, "jarvis_new_chat", {
            "agent": "agy",
            "project": "whatsapp-bridge",
            "message": build_full_prompt(args),
            "open": False,
        })
        chat_id = res.get("id") or res.get("chat_id") or res.get("task_id")
        if not chat_id:
            raise RuntimeError(f"No chat_id returned from jarvis_new_chat: {res}")

        try:
            call_jarvis_tool(server_url, headers, "jarvis_rename_chat", {
                "id": chat_id,
                "title": title,
            })
        except Exception:
            pass

        sessions[key] = chat_id
        SESSIONS_FILE.write_text(json.dumps(sessions, indent=2) + "\n", encoding="utf8")
        return chat_id


def main() -> int:
    parser = argparse.ArgumentParser(description="Standalone WhatsApp Bridge Agent Dispatcher")
    parser.add_argument("--jid", required=True)
    parser.add_argument("--reply-to", required=True)
    parser.add_argument("--chat-name", default="")
    parser.add_argument("--sender", default="User")
    parser.add_argument("--text", default="")
    parser.add_argument("--media-path", default="")
    parser.add_argument("--context-file", default="")
    parser.add_argument("--quoted", default="")
    parser.add_argument("--role", default="managed", choices=["admin", "managed"])
    parser.add_argument("--keep-ui-chat", action="store_true")
    args = parser.parse_args()

    server_url, headers = load_jarvis_config()
    key, title = get_routing_key(args)
    chat_id = dispatch_to_chat(server_url, headers, key, title, args)
    print(f"[runner] Dispatched {key} -> chat {chat_id}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
