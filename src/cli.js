const BRIDGE_URL = process.env.WA_BRIDGE_URL || 'http://127.0.0.1:3847';

async function req(method, path, body) {
  const res = await fetch(`${BRIDGE_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    console.error(JSON.stringify(data, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(data, null, 2));
}

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'status':
    await req('GET', '/status');
    break;
  case 'pair':
    if (!args[0]) {
      console.error('Usage: node src/cli.js pair <phone_with_country_code>');
      process.exit(1);
    }
    await req('POST', '/pair', { phone: args[0] });
    break;
  case 'chats':
    await req('GET', `/chats?search=${encodeURIComponent(args.join(' '))}`);
    break;
  case 'messages':
    if (!args[0]) {
      console.error('Usage: node src/cli.js messages <jid_or_phone> [limit]');
      process.exit(1);
    }
    await req('GET', `/messages?jid=${encodeURIComponent(args[0])}&limit=${args[1] || 30}`);
    break;
  case 'search':
    if (!args[0]) {
      console.error('Usage: node src/cli.js search <query> [jid_or_phone]');
      process.exit(1);
    }
    await req(
      'GET',
      `/search?q=${encodeURIComponent(args[0])}&jid=${encodeURIComponent(args[1] || '')}`
    );
    break;
  case 'send':
    if (!args[0] || !args[1]) {
      console.error('Usage: node src/cli.js send <jid_or_phone> <message...>');
      process.exit(1);
    }
    await req('POST', '/send', { to: args[0], text: args.slice(1).join(' ') });
    break;
  case 'logout':
    await req('POST', '/logout');
    break;
  default:
    console.log(`Commands:
  status
  pair <phone_with_country_code>
  chats [search]
  messages <jid_or_phone> [limit]
  search <query> [jid_or_phone]
  send <jid_or_phone> <text...>
  logout`);
}
