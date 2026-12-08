import fs from 'node:fs';
import path from 'node:path';

const MAX_MESSAGES_PER_CHAT = 2000;

export function normalizeJid(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

export function extractMessageContent(msg) {
  const m = msg?.message;
  if (!m) return { type: 'unknown', text: '' };

  if (m.conversation) return { type: 'text', text: m.conversation };
  if (m.extendedTextMessage?.text) return { type: 'text', text: m.extendedTextMessage.text };
  if (m.imageMessage) {
    return { type: 'image', text: m.imageMessage.caption || '[image]' };
  }
  if (m.videoMessage) {
    return { type: 'video', text: m.videoMessage.caption || '[video]' };
  }
  if (m.audioMessage) {
    return { type: 'audio', text: m.audioMessage.ptt ? '[voice note]' : '[audio]' };
  }
  if (m.documentMessage) {
    const name = m.documentMessage.fileName || 'file';
    return { type: 'document', text: m.documentMessage.caption || `[document: ${name}]` };
  }
  if (m.documentWithCaptionMessage?.message?.documentMessage) {
    const doc = m.documentWithCaptionMessage.message.documentMessage;
    return { type: 'document', text: doc.caption || `[document: ${doc.fileName || 'file'}]` };
  }
  if (m.stickerMessage) return { type: 'sticker', text: '[sticker]' };
  if (m.locationMessage) {
    return {
      type: 'location',
      text: `[location: ${m.locationMessage.degreesLatitude}, ${m.locationMessage.degreesLongitude}]`,
    };
  }
  if (m.contactMessage) {
    return { type: 'contact', text: `[contact: ${m.contactMessage.displayName || 'unknown'}]` };
  }
  if (m.reactionMessage) {
    return { type: 'reaction', text: `[reaction: ${m.reactionMessage.text || ''}]` };
  }
  if (m.protocolMessage) return { type: 'protocol', text: '' };

  const keys = Object.keys(m);
  return { type: keys[0] || 'unknown', text: `[${keys[0] || 'message'}]` };
}

export function toTimestampSeconds(ts) {
  if (!ts) return Math.floor(Date.now() / 1000);
  if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : ts;
  if (typeof ts === 'object' && typeof ts.toNumber === 'function') return ts.toNumber();
  if (typeof ts === 'object' && typeof ts.low === 'number') return ts.low;
  return Number(ts) || Math.floor(Date.now() / 1000);
}

export class BridgeStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.storePath = path.join(dataDir, 'store.json');
    this.chats = new Map();
    this.contacts = new Map();
    this.messages = new Map();
    this._saveTimer = null;
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      for (const chat of raw.chats || []) {
        if (chat?.id) this.chats.set(chat.id, chat);
      }
      for (const contact of raw.contacts || []) {
        if (contact?.id) this.contacts.set(contact.id, contact);
      }
      for (const [jid, msgs] of Object.entries(raw.messages || {})) {
        if (Array.isArray(msgs)) this.messages.set(jid, msgs);
      }
    } catch {
      // Ignore corrupt store on startup
    }
  }

  scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.saveNow();
    }, 15000);
  }

  saveNow() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const payload = {
        chats: Array.from(this.chats.values()),
        contacts: Array.from(this.contacts.values()),
        messages: Object.fromEntries(this.messages.entries()),
      };
      fs.writeFileSync(this.storePath, JSON.stringify(payload));
    } catch {
      // Ignore write errors
    }
  }

  upsertContact(contact) {
    if (!contact?.id) return;
    const prev = this.contacts.get(contact.id) || {};
    this.contacts.set(contact.id, {
      id: contact.id,
      name: contact.name || contact.notify || contact.verifiedName || prev.name || '',
      notify: contact.notify || prev.notify || '',
    });
    this.scheduleSave();
  }

  upsertChat(chat) {
    if (!chat?.id) return;
    const prev = this.chats.get(chat.id) || {};
    this.chats.set(chat.id, {
      id: chat.id,
      name: chat.name || chat.subject || prev.name || '',
      unreadCount: chat.unreadCount ?? prev.unreadCount ?? 0,
      conversationTimestamp:
        toTimestampSeconds(chat.conversationTimestamp) || prev.conversationTimestamp || 0,
      lastMessageText: prev.lastMessageText || '',
    });
    this.scheduleSave();
  }

  addMessage(rawMsg) {
    const jid = rawMsg?.key?.remoteJid;
    if (!jid || jid === 'status@broadcast') return;

    const { type, text } = extractMessageContent(rawMsg);
    if (type === 'protocol' && !text) return;

    const timestamp = toTimestampSeconds(rawMsg.messageTimestamp);
    const id = rawMsg.key.id || `${timestamp}-${Math.random().toString(36).slice(2, 8)}`;
    const senderJid = rawMsg.key.participant || (rawMsg.key.fromMe ? 'me' : jid);

    if (rawMsg.pushName && !rawMsg.key.fromMe && senderJid !== 'me') {
      this.upsertContact({ id: senderJid, notify: rawMsg.pushName });
    }

    const entry = {
      id,
      jid,
      fromMe: Boolean(rawMsg.key.fromMe),
      senderJid,
      pushName: rawMsg.pushName || '',
      timestamp,
      type,
      text,
    };

    const list = this.messages.get(jid) || [];
    const existingIdx = list.findIndex((m) => m.id === id);
    if (existingIdx >= 0) {
      list[existingIdx] = entry;
    } else {
      list.push(entry);
      list.sort((a, b) => a.timestamp - b.timestamp);
      if (list.length > MAX_MESSAGES_PER_CHAT) {
        list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
      }
    }
    this.messages.set(jid, list);

    const prevChat = this.chats.get(jid) || { id: jid, name: '', unreadCount: 0 };
    const contactName = this.contacts.get(jid)?.name;
    this.chats.set(jid, {
      id: jid,
      name: prevChat.name || contactName || (!rawMsg.key.fromMe ? rawMsg.pushName : '') || '',
      unreadCount: rawMsg.key.fromMe ? prevChat.unreadCount : (prevChat.unreadCount || 0) + 1,
      conversationTimestamp: Math.max(prevChat.conversationTimestamp || 0, timestamp),
      lastMessageText: text,
    });

    this.scheduleSave();
  }

  getDisplayName(jid) {
    return (
      this.chats.get(jid)?.name ||
      this.contacts.get(jid)?.name ||
      this.contacts.get(jid)?.notify ||
      jid.split('@')[0]
    );
  }

  listChats({ limit = 30, search = '' } = {}) {
    const q = search.trim().toLowerCase();
    return Array.from(this.chats.values())
      .map((c) => ({ ...c, name: c.name || this.getDisplayName(c.id) }))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
      .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
      .slice(0, limit);
  }

  getMessages(jidInput, limit = 30) {
    const jid = normalizeJid(jidInput);
    const list = this.messages.get(jid) || [];
    return list.slice(-limit);
  }

  searchMessages(query = '', { jid = '', limit = 30 } = {}) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const targetJid = jid ? normalizeJid(jid) : '';
    const results = [];
    const entries = targetJid
      ? [[targetJid, this.messages.get(targetJid) || []]]
      : Array.from(this.messages.entries());

    for (const [chatJid, list] of entries) {
      for (const m of list) {
        if ((m.text || '').toLowerCase().includes(q)) {
          results.push({ ...m, chatName: this.getDisplayName(chatJid) });
        }
      }
    }
    results.sort((a, b) => b.timestamp - a.timestamp);
    return results.slice(0, limit);
  }

  searchContacts(search = '', limit = 30) {
    const q = search.trim().toLowerCase();
    return Array.from(this.contacts.values())
      .filter(
        (c) =>
          !q ||
          (c.name || '').toLowerCase().includes(q) ||
          (c.notify || '').toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
      )
      .slice(0, limit);
  }
}
