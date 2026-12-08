#!/usr/bin/env python3
import argparse
import json
import os
import subprocess
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_JARVIS_RUNNER = Path.home() / ".antigem_bridge" / "jarvis_runner.py"
BRIDGE_URL = os.environ.get("WA_BRIDGE_URL", "http://127.0.0.1:3847")


def fetch_recent_messages(jid: str, limit: int = 5) -> list[dict]:
    try:
        qs = urllib.parse.urlencode({"jid": jid, "limit": limit})
        with urllib.request.urlopen(f"{BRIDGE_URL}/messages?{qs}", timeout=5) as resp:
            data = json.loads(resp.read().decode("utf8"))
            return data.get("messages", [])
    except Exception:
        return []


def build_prompt(args: argparse.Namespace) -> str:
    recent = fetch_recent_messages(args.jid, 5)
    recent_lines = []
    for m in recent:
        who = "Me" if m.get("fromMe") else (m.get("pushName") or m.get("senderJid") or "User")
        recent_lines.append(f"- {who}: {m.get('text', '')}")
    recent_block = "\n".join(recent_lines) if recent_lines else "(none)"

    context_block = "(none)"
    if args.context_file and Path(args.context_file).exists():
        context_block = Path(args.context_file).read_text(encoding="utf8")[-3000:]

    role_note = (
        "You have full Jarvis control (admin). You can summarize monitored college groups, "
        "run workspace tasks, and message contacts."
        if args.role == "admin"
        else f"This is a managed group. Help organize thoughts, manage tasks/decisions, and keep `{args.context_file}` updated."
    )

    media_line = f"\n- **Media downloaded:** `{args.media_path}`" if args.media_path else ""

    return f"""Incoming WhatsApp message ({args.role}):
- **Chat:** {args.chat_name} (`{args.jid}`)
- **Reply-To JID:** `{args.reply_to}`
- **Sender:** {args.sender}
- **Message:** {args.text}{media_line}

### Role Instructions
{role_note}
Reply on WhatsApp using:
`node {ROOT_DIR}/src/cli.js send {args.reply_to} "<your reply>"`

### Recent Messages
{recent_block}

### Group Context (`{args.context_file or 'none'}`)
{context_block}
"""


def main() -> int:
    parser = argparse.ArgumentParser(description="Standalone WhatsApp Bridge Agent Dispatcher")
    parser.add_argument("--jid", required=True)
    parser.add_argument("--reply-to", required=True)
    parser.add_argument("--chat-name", default="")
    parser.add_argument("--sender", default="User")
    parser.add_argument("--text", default="")
    parser.add_argument("--media-path", default="")
    parser.add_argument("--context-file", default="")
    parser.add_argument("--role", default="managed", choices=["admin", "managed"])
    parser.add_argument("--keep-ui-chat", action="store_true")
    args = parser.parse_args()

    prompt = build_prompt(args)
    runner_path = Path(os.environ.get("WA_JARVIS_RUNNER", str(DEFAULT_JARVIS_RUNNER)))
    if not runner_path.exists():
        print(f"Runner not found: {runner_path}", flush=True)
        return 1

    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf8") as tmp:
        tmp.write(prompt)
        tmp_path = tmp.name

    try:
        title = "Main (WhatsApp Jarvis)" if args.role == "admin" else f"WA: {args.chat_name or args.sender}"
        cmd = [
            "python3",
            str(runner_path),
            "--agent",
            "agy",
            "--project",
            "whatsapp-bridge",
            "--title",
            title,
            "--prompt-file",
            tmp_path,
            "--no-open",
        ]
        if args.keep_ui_chat:
            cmd.append("--keep-ui-chat")
        proc = subprocess.run(cmd, check=False)
        return proc.returncode
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
