import fs from 'node:fs';
import path from 'node:path';

export function toSlug(name, fallbackId) {
  const base = (name || fallbackId || 'chat')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'chat';
}

export function getContextPath(contextsDir, jid, name) {
  const slug = toSlug(name, jid.split('@')[0]);
  return path.join(contextsDir, `${slug}.md`);
}

export function ensureContextFile(contextsDir, jid, name) {
  fs.mkdirSync(contextsDir, { recursive: true });
  const filePath = getContextPath(contextsDir, jid, name);
  if (!fs.existsSync(filePath)) {
    const header = `# ${name || jid}

- **JID:** \`${jid}\`
- **Role:** managed

## Thoughts & Brainstorms

## Active Goals

- (none yet)

## To-Do

- [ ] (none yet)

## Links & Resources

## Done
`;
    fs.writeFileSync(filePath, header);
  }
  return filePath;
}
