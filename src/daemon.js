import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import { spawn } from 'node:child_process';
import { ensureContextFile } from './context.js';
import { BridgeStore, extractMessageContent, normalizeJid, toTimestampSeconds } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const AUTH_DIR = path.join(DATA_DIR, 'auth_info');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const CONTEXTS_DIR = path.join(DATA_DIR, 'contexts');
const ROLES_PATH = path.join(DATA_DIR, 'roles.json');
const EXTERNAL_DISPATCH = process.env.WA_EXTERNAL_DISPATCH === '1';

const HOST = process.env.WA_BRIDGE_HOST || '127.0.0.1';
const PORT = Number(process.env.WA_BRIDGE_PORT || 3847);

const logger = pino({ level: process.env.WA_LOG_LEVEL || 'warn' });
const store = new BridgeStore(DATA_DIR);

let sock = null;
let connectionState = 'disconnected';
let lastError = null;
let latestQr = null;
let reconnectAttempt = 0;
let reconnectTimer = null;
let isShuttingDown = false;

const incomingQueue = [];
const waiters = new Set();
const sentByBridgeIds = new Set();
const dispatchChains = new Map();

function loadRoles() {
  try {
    if (!fs.existsSync(ROLES_PATH)) return { admin: [], managed: [], monitor: [] };
    const parsed = JSON.parse(fs.readFileSync(ROLES_PATH, 'utf8'));
    return {
      admin: Array.isArray(parsed.admin) ? parsed.admin : [],
      managed: Array.isArray(parsed.managed) ? parsed.managed : [],
      monitor: Array.isArray(parsed.monitor) ? parsed.monitor : [],
    };
  } catch {
    return { admin: [], managed: [], monitor: [] };
  }
}

function resolveRole(jid, candidatePhones) {
  const roles = loadRoles();
  if (roles.monitor.includes(jid)) return 'monitor';
  if (roles.managed.includes(jid)) return 'managed';
  if (candidatePhones.some((p) => roles.admin.includes(p))) return 'admin';
  return null;
}

function runExternalDispatch(event) {
  const prev = dispatchChains.get(event.jid) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(
      () =>
        new Promise((resolve) => {
          const args = [
            path.join(__dirname, 'runner.py'),
            '--jid',
            event.jid,
            '--reply-to',
            event.replyTo,
            '--chat-name',
            event.chatName || '',
            '--sender',
            event.senderName || 'User',
            '--text',
            event.text || '',
            '--role',
            event.role === 'admin' ? 'admin' : 'managed',
          ];
          if (event.mediaPath) args.push('--media-path', event.mediaPath);
          if (event.contextFile) args.push('--context-file', event.contextFile);
          if (event.quoted?.text) args.push('--quoted', event.quoted.text);
          const child = spawn('python3', args, { stdio: 'ignore' });
          child.on('exit', () => resolve());
          child.on('error', () => resolve());
        })
    );
  dispatchChains.set(event.jid, next);
}

function extractDigits(jid) {
  if (!jid || typeof jid !== 'string') return '';
  const user = jid.split('@')[0].split(':')[0];
  return user.replace(/\D/g, '');
}

function parseAllowSet(allowParam) {
  if (!allowParam || allowParam === '*') return null;
  const phones = new Set();
  const jids = new Set();
  for (const raw of allowParam.split(',')) {
    const item = raw.trim();
    if (!item) continue;
    if (item.includes('@')) {
      jids.add(item);
    } else {
      const digits = item.replace(/\D/g, '');
      if (digits) phones.add(digits);
    }
  }
  return phones.size > 0 || jids.size > 0 ? { phones, jids } : null;
}

function matchesAllowSet(event, allowSet) {
  if (!allowSet) return !event.fromMe;
  if (allowSet.jids.has(event.jid)) return true;
  if (event.fromMe) return false;
  return event.candidatePhones.some((p) => allowSet.phones.has(p));
}

function getContextInfo(rawMsg) {
  const m = rawMsg?.message || {};
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    null
  );
}

function isBotMentioned(rawMsg, text) {
  const botPhone = extractDigits(sock?.user?.id);
  const botLid = extractDigits(sock?.user?.lid);
  const botIds = [botPhone, botLid].filter(Boolean);
  if (botIds.length === 0) return false;

  const ctx = getContextInfo(rawMsg);
  const mentioned = ctx?.mentionedJid || [];

  for (const jid of mentioned) {
    const digits = extractDigits(jid);
    if (botIds.includes(digits)) return true;
  }

  if (ctx?.participant && botIds.includes(extractDigits(ctx.participant))) {
    return true;
  }

  return botIds.some((id) => text.includes(`@${id}`));
}

const MEDIA_EXT = {
  image: '.jpg',
  video: '.mp4',
  audio: '.ogg',
  sticker: '.webp',
  document: '.bin',
};

async function saveIncomingMedia(rawMsg, type, msgId) {
  if (!MEDIA_EXT[type]) return null;
  try {
    const buffer = await downloadMediaMessage(
      rawMsg,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    const docName = rawMsg.message?.documentMessage?.fileName;
    const ext = docName ? path.extname(docName) || '.bin' : MEDIA_EXT[type];
    const filePath = path.join(MEDIA_DIR, `${Date.now()}_${msgId || 'media'}${ext}`);
    fs.writeFileSync(filePath, buffer);
    return filePath;
  } catch {
    return null;
  }
}

async function dispatchIncoming(rawMsg) {
  if (!rawMsg?.key) return;
  const msgId = rawMsg.key.id;
  if (msgId && sentByBridgeIds.has(msgId)) return;

  const jid = rawMsg.key.remoteJid;
  if (!jid || jid === 'status@broadcast') return;

  const fromMe = Boolean(rawMsg.key.fromMe);
  if (fromMe && !jid.endsWith('@g.us')) return;

  const { type, text } = extractMessageContent(rawMsg);
  if ((type === 'protocol' || type === 'senderKeyDistributionMessage') && (!text || type === 'senderKeyDistributionMessage')) {
    return;
  }

  if (jid.endsWith('@g.us') && !isBotMentioned(rawMsg, text)) {
    return;
  }

  const candidatePhones = [
    rawMsg.key.remoteJid,
    rawMsg.key.remoteJidAlt,
    rawMsg.key.participant,
    rawMsg.key.participantAlt,
  ]
    .map(extractDigits)
    .filter(Boolean);

  const ctx = getContextInfo(rawMsg);
  const quoted = ctx?.quotedMessage
    ? {
        id: ctx.stanzaId || null,
        participant: ctx.participant || null,
        text: extractMessageContent({ message: ctx.quotedMessage }).text,
      }
    : null;

  const role = resolveRole(jid, candidatePhones);
  if (role === 'monitor') return;

  const chatName = store.getDisplayName(jid);
  const contextFile = role === 'managed' ? ensureContextFile(CONTEXTS_DIR, jid, chatName) : null;
  const mediaPath = await saveIncomingMedia(rawMsg, type, msgId);

  const event = {
    id: msgId || String(Date.now()),
    jid,
    chatName,
    role: role || 'unlisted',
    replyTo: jid.endsWith('@g.us') ? jid : rawMsg.key.remoteJidAlt || jid,
    fromMe,
    senderName: rawMsg.pushName || chatName,
    candidatePhones,
    timestamp: toTimestampSeconds(rawMsg.messageTimestamp),
    type,
    text,
    ...(contextFile ? { contextFile } : {}),
    ...(mediaPath ? { mediaPath } : {}),
    ...(quoted ? { quoted } : {}),
  };

  if (EXTERNAL_DISPATCH && (role === 'admin' || role === 'managed')) {
    sock?.sendPresenceUpdate('composing', event.replyTo).catch(() => {});
    runExternalDispatch(event);
    return;
  }

  for (const waiter of waiters) {
    if (matchesAllowSet(event, waiter.allowSet)) {
      waiters.delete(waiter);
      sock?.sendPresenceUpdate('composing', event.replyTo).catch(() => {});
      waiter.resolve(event);
      return;
    }
  }

  incomingQueue.push(event);
  if (incomingQueue.length > 100) incomingQueue.shift();
}

async function startWhatsApp() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  connectionState = 'connecting';
  latestQr = null;

  sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: true,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      latestQr = qr;
      connectionState = 'awaiting_pairing';
    }
    if (connection === 'open') {
      connectionState = 'connected';
      latestQr = null;
      lastError = null;
      reconnectAttempt = 0;
      console.error(`[wa-bridge] Connected as ${sock.user?.id || 'unknown'}`);
    } else if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const reason = lastDisconnect?.error?.message || `code ${statusCode ?? 'unknown'}`;
      lastError = reason;
      connectionState = 'disconnected';
      console.error(`[wa-bridge] Disconnected: ${reason}`);

      if (isShuttingDown) return;
      if (statusCode === DisconnectReason.loggedOut) {
        console.error('[wa-bridge] Logged out. Clear auth_info or call /pair to re-link.');
        return;
      }

      const delayMs = Math.min(30000, 2000 * Math.pow(1.5, reconnectAttempt));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        startWhatsApp().catch((err) => {
          lastError = err.message;
          console.error('[wa-bridge] Reconnect failed:', err);
        });
      }, delayMs);
    }
  });

  sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
    for (const c of contacts || []) store.upsertContact(c);
    for (const c of chats || []) store.upsertChat(c);
    for (const m of messages || []) store.addMessage(m);
  });

  sock.ev.on('chats.upsert', (chats) => {
    for (const c of chats) store.upsertChat(c);
  });

  sock.ev.on('chats.update', (updates) => {
    for (const u of updates) store.upsertChat(u);
  });

  sock.ev.on('contacts.upsert', (contacts) => {
    for (const c of contacts) store.upsertContact(c);
  });

  sock.ev.on('contacts.update', (updates) => {
    for (const u of updates) store.upsertContact(u);
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    for (const m of messages || []) {
      store.addMessage(m);
      if (type === 'notify') dispatchIncoming(m);
    }
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function detectMediaPayload(filePath, caption) {
  const ext = path.extname(filePath).toLowerCase();
  const buffer = fs.readFileSync(filePath);
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
    return { image: buffer, caption };
  }
  if (['.mp4', '.mov', '.mkv', '.webm'].includes(ext)) {
    return { video: buffer, caption };
  }
  if (['.mp3', '.ogg', '.wav', '.m4a', '.opus'].includes(ext)) {
    return { audio: buffer, ptt: ext === '.ogg' || ext === '.opus' };
  }
  return {
    document: buffer,
    fileName: path.basename(filePath),
    mimetype: 'application/octet-stream',
    caption,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/roles') {
      return sendJson(res, 200, loadRoles());
    }

    if (req.method === 'GET' && pathname === '/status') {
      return sendJson(res, 200, {
        connectionState,
        registered: Boolean(sock?.authState?.creds?.registered),
        user: sock?.user || null,
        hasQr: Boolean(latestQr),
        lastError,
        counts: {
          chats: store.chats.size,
          contacts: store.contacts.size,
        },
      });
    }

    if (req.method === 'GET' && pathname === '/wait-message') {
      const allowSet = parseAllowSet(url.searchParams.get('allow') || '');
      const queuedIdx = incomingQueue.findIndex((ev) => matchesAllowSet(ev, allowSet));
      if (queuedIdx >= 0) {
        const [event] = incomingQueue.splice(queuedIdx, 1);
        return sendJson(res, 200, { message: event });
      }

      const waiter = {
        allowSet,
        resolve: (event) => sendJson(res, 200, { message: event }),
      };
      waiters.add(waiter);
      req.on('close', () => waiters.delete(waiter));
      return;
    }

    if (req.method === 'POST' && pathname === '/pair') {
      const body = await readJsonBody(req);
      const phone = String(body.phone || '').replace(/\D/g, '');
      if (!phone || phone.length < 8) {
        return sendJson(res, 400, { error: 'Provide phone number with country code, e.g. 919876543210' });
      }
      if (sock?.authState?.creds?.registered) {
        return sendJson(res, 409, { error: 'Already registered/linked. Call POST /logout first to re-link.' });
      }
      if (!sock || connectionState === 'disconnected') {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        await startWhatsApp();
        await new Promise((r) => setTimeout(r, 1500));
      }
      const code = await sock.requestPairingCode(phone);
      return sendJson(res, 200, { phone, code });
    }

    if (req.method === 'GET' && pathname === '/groups') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const participating = await sock.groupFetchAllParticipating();
      const groups = Object.values(participating).map((g) => {
        store.upsertChat({ id: g.id, name: g.subject });
        return { id: g.id, subject: g.subject, size: g.participants?.length || 0 };
      });
      return sendJson(res, 200, { groups });
    }

    if (req.method === 'GET' && pathname === '/chats') {
      const limit = Math.min(100, Number(url.searchParams.get('limit') || 30));
      const search = url.searchParams.get('search') || '';
      return sendJson(res, 200, { chats: store.listChats({ limit, search }) });
    }

    if (req.method === 'GET' && pathname === '/search') {
      const q = url.searchParams.get('q') || '';
      const jid = url.searchParams.get('jid') || '';
      const limit = Math.min(100, Number(url.searchParams.get('limit') || 30));
      return sendJson(res, 200, { results: store.searchMessages(q, { jid, limit }) });
    }

    if (req.method === 'GET' && pathname === '/messages') {
      const jid = url.searchParams.get('jid') || url.searchParams.get('to') || '';
      if (!jid) return sendJson(res, 400, { error: 'Missing jid query parameter' });
      const limit = Math.min(200, Number(url.searchParams.get('limit') || 30));
      return sendJson(res, 200, {
        jid: normalizeJid(jid),
        messages: store.getMessages(jid, limit),
      });
    }

    if (req.method === 'GET' && pathname === '/contacts') {
      const limit = Math.min(100, Number(url.searchParams.get('limit') || 30));
      const search = url.searchParams.get('search') || '';
      return sendJson(res, 200, { contacts: store.searchContacts(search, limit) });
    }

    if (req.method === 'POST' && pathname === '/send') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const body = await readJsonBody(req);
      const jid = normalizeJid(body.to || body.jid);
      const text = String(body.text || '');
      if (!jid || !text) {
        return sendJson(res, 400, { error: 'Provide both "to" (phone or JID) and "text"' });
      }
      const sent = await sock.sendMessage(jid, { text });
      sock.sendPresenceUpdate('paused', jid).catch(() => {});
      if (sent?.key?.id) sentByBridgeIds.add(sent.key.id);
      if (sent) store.addMessage(sent);
      return sendJson(res, 200, { ok: true, id: sent?.key?.id || null, jid });
    }

    if (req.method === 'POST' && pathname === '/send-media') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const body = await readJsonBody(req);
      const jid = normalizeJid(body.to || body.jid);
      const filePath = body.filePath;
      if (!jid || !filePath || !fs.existsSync(filePath)) {
        return sendJson(res, 400, { error: 'Provide valid "to" and existing "filePath"' });
      }
      const payload = detectMediaPayload(filePath, body.caption || undefined);
      const sent = await sock.sendMessage(jid, payload);
      sock.sendPresenceUpdate('paused', jid).catch(() => {});
      if (sent?.key?.id) sentByBridgeIds.add(sent.key.id);
      if (sent) store.addMessage(sent);
      return sendJson(res, 200, { ok: true, id: sent?.key?.id || null, jid });
    }

    if (req.method === 'POST' && pathname === '/join-group') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const body = await readJsonBody(req);
      const raw = String(body.code || body.url || '').trim();
      const match = raw.match(/(?:chat\.whatsapp\.com\/)?([A-Za-z0-9]{15,})/);
      const code = match?.[1];
      if (!code) {
        return sendJson(res, 400, { error: 'Provide a valid WhatsApp group invite URL or code' });
      }
      const jid = await sock.groupAcceptInvite(code);
      return sendJson(res, 200, { ok: true, jid });
    }

    if (req.method === 'POST' && pathname === '/delete') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const body = await readJsonBody(req);
      const jid = normalizeJid(body.jid || body.to);
      const ids = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
      if (!jid || ids.length === 0) {
        return sendJson(res, 400, { error: 'Provide "jid" and "id" or "ids"' });
      }
      const deleted = [];
      for (const id of ids) {
        await sock.sendMessage(jid, { delete: { remoteJid: jid, fromMe: true, id } });
        deleted.push(id);
      }
      return sendJson(res, 200, { ok: true, jid, deleted });
    }

    if (req.method === 'POST' && pathname === '/mark-read') {
      if (connectionState !== 'connected' || !sock) {
        return sendJson(res, 503, { error: `WhatsApp not connected (state: ${connectionState})` });
      }
      const body = await readJsonBody(req);
      const jid = normalizeJid(body.jid || body.to);
      if (!jid) return sendJson(res, 400, { error: 'Provide "jid"' });
      const msgs = store.getMessages(jid, 5).filter((m) => !m.fromMe);
      if (msgs.length > 0) {
        await sock.readMessages(msgs.map((m) => ({ remoteJid: jid, id: m.id })));
      }
      const chat = store.chats.get(jid);
      if (chat) {
        chat.unreadCount = 0;
        store.scheduleSave();
      }
      return sendJson(res, 200, { ok: true, jid });
    }

    if (req.method === 'POST' && pathname === '/logout') {
      try {
        if (sock) await sock.logout();
      } catch {
        // Ignore logout errors if already disconnected
      }
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      connectionState = 'disconnected';
      await startWhatsApp();
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal error' });
  }
});

function shutdown() {
  isShuttingDown = true;
  store.saveNow();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.error(`[wa-bridge] HTTP API listening on http://${HOST}:${PORT}`);
  startWhatsApp().catch((err) => {
    lastError = err.message;
    console.error('[wa-bridge] Initial WhatsApp start error:', err);
  });
});
