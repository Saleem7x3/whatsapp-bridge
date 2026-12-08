import readline from 'node:readline';

const BRIDGE_URL = process.env.WA_BRIDGE_URL || 'http://127.0.0.1:3847';

const TOOLS = [
  {
    name: 'wa_status',
    description: 'Get WhatsApp bridge connection status, linked user info, and cached chat/contact counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'wa_pair',
    description:
      'Request an 8-digit WhatsApp pairing code for linking a phone number (include country code, digits only, e.g. 919876543210).',
    inputSchema: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'Phone number with country code, e.g. 919876543210' },
      },
      required: ['phone'],
    },
  },
  {
    name: 'wa_list_chats',
    description: 'List recent WhatsApp chats with optional search filter.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of chats to return (default 30)' },
        search: { type: 'string', description: 'Optional case-insensitive name or JID filter' },
      },
    },
  },
  {
    name: 'wa_read_messages',
    description: 'Read recent messages from a WhatsApp chat (by JID or phone number).',
    inputSchema: {
      type: 'object',
      properties: {
        jid: { type: 'string', description: 'Chat JID (e.g. 12345@s.whatsapp.net or group@g.us) or phone number' },
        limit: { type: 'number', description: 'Max number of messages to return (default 30)' },
      },
      required: ['jid'],
    },
  },
  {
    name: 'wa_search_contacts',
    description: 'Search cached WhatsApp contacts by name or JID.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Search query' },
        limit: { type: 'number', description: 'Max results (default 30)' },
      },
    },
  },
  {
    name: 'wa_send_message',
    description: 'Send a text message to a WhatsApp phone number or JID.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (with country code) or JID' },
        text: { type: 'string', description: 'Message text to send' },
      },
      required: ['to', 'text'],
    },
  },
  {
    name: 'wa_send_media',
    description: 'Send an image, video, audio, or document file from disk to a WhatsApp chat.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (with country code) or JID' },
        filePath: { type: 'string', description: 'Absolute path to the file on disk' },
        caption: { type: 'string', description: 'Optional caption' },
      },
      required: ['to', 'filePath'],
    },
  },
  {
    name: 'wa_mark_read',
    description: 'Mark recent incoming messages in a WhatsApp chat as read.',
    inputSchema: {
      type: 'object',
      properties: {
        jid: { type: 'string', description: 'Chat JID or phone number' },
      },
      required: ['jid'],
    },
  },
];

async function callBridge(method, path, body) {
  const res = await fetch(`${BRIDGE_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'wa_status':
      return callBridge('GET', '/status');
    case 'wa_pair':
      return callBridge('POST', '/pair', { phone: args.phone });
    case 'wa_list_chats': {
      const qs = new URLSearchParams();
      if (args.limit) qs.set('limit', String(args.limit));
      if (args.search) qs.set('search', args.search);
      return callBridge('GET', `/chats?${qs.toString()}`);
    }
    case 'wa_read_messages': {
      const qs = new URLSearchParams({ jid: args.jid || '' });
      if (args.limit) qs.set('limit', String(args.limit));
      return callBridge('GET', `/messages?${qs.toString()}`);
    }
    case 'wa_search_contacts': {
      const qs = new URLSearchParams();
      if (args.search) qs.set('search', args.search);
      if (args.limit) qs.set('limit', String(args.limit));
      return callBridge('GET', `/contacts?${qs.toString()}`);
    }
    case 'wa_send_message':
      return callBridge('POST', '/send', { to: args.to, text: args.text });
    case 'wa_send_media':
      return callBridge('POST', '/send-media', {
        to: args.to,
        filePath: args.filePath,
        caption: args.caption,
      });
    case 'wa_mark_read':
      return callBridge('POST', '/mark-read', { jid: args.jid });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendResponse(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function sendError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = msg;
  if (id === undefined || id === null) {
    // Notification (e.g. notifications/initialized) - no response expected
    return;
  }

  try {
    if (method === 'initialize') {
      return sendResponse(id, {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'whatsapp-bridge', version: '1.0.0' },
      });
    }
    if (method === 'ping') {
      return sendResponse(id, {});
    }
    if (method === 'tools/list') {
      return sendResponse(id, { tools: TOOLS });
    }
    if (method === 'tools/call') {
      try {
        const result = await handleToolCall(params?.name, params?.arguments);
        return sendResponse(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        });
      } catch (err) {
        return sendResponse(id, {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        });
      }
    }
    return sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    return sendError(id, -32603, err.message || 'Internal error');
  }
});
