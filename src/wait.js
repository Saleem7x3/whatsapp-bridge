import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ALLOW_FILE = path.resolve(__dirname, '..', 'allowlist.txt');
const BRIDGE_URL = process.env.WA_BRIDGE_URL || 'http://127.0.0.1:3847';

function loadAllowList() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--allow' && args[i + 1]) {
      return args[i + 1];
    }
  }
  if (process.env.WA_ALLOW_NUMBERS) return process.env.WA_ALLOW_NUMBERS;
  if (fs.existsSync(DEFAULT_ALLOW_FILE)) {
    return fs
      .readFileSync(DEFAULT_ALLOW_FILE, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .join(',');
  }
  return '';
}

const allow = loadAllowList();
if (!allow) {
  console.error('Provide --allow <list> or create allowlist.txt');
  process.exit(1);
}

const qs = new URLSearchParams({ allow });

while (true) {
  try {
    const res = await fetch(`${BRIDGE_URL}/wait-message?${qs.toString()}`);
    if (!res.ok) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    const data = await res.json();
    if (data?.message) {
      console.log(JSON.stringify(data.message, null, 2));
      process.exit(0);
    }
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
