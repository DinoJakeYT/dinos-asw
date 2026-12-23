// A Discord bot of your own that talks to Dinos ASW. Only the user IDs you list are answered, and the
// messages run read only (a rule of the app for every plugin).
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://discord.com/api/v10';
const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
const INTENTS = (1 << 9) | (1 << 12);   // server messages and direct messages (mentions and DMs carry their text)
const FATAL = { 4004: 'Discord rejected the bot token.', 4014: 'Discord refused the bot\'s permissions.' };

export default function activate(app) {
  const token = app.getSetting('token');
  const allowed = new Set(String(app.getSetting('users') || '').split(/[\s,]+/).filter(id => /^\d{5,25}$/.test(id)));
  const channel = String(app.getSetting('channel') || '').trim();
  if (!token) return app.status('Add your bot token below to connect.');
  if (!allowed.size) return app.status('Add your Discord user ID below: without it the bot answers nobody.');

  const mapFile = path.join(app.storageDir, 'chats.json');
  let chats = {};                  // Discord channel -> Dinos ASW chat
  try { chats = JSON.parse(fs.readFileSync(mapFile, 'utf8')); } catch {}
  const waiting = new Map();       // chat id -> Discord channel waiting for the reply
  let ws = null;
  let beat = null;
  let retry = null;
  let seq = null;
  let me = null;
  let stopped = false;

  async function post(to, text, tries = 2) {
    const res = await fetch(`${API}/channels/${encodeURIComponent(to)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),   // a reply can't ping anyone
    });
    if (res.status === 429 && tries > 0) {
      const wait = (await res.json().catch(() => ({}))).retry_after || 1;
      await new Promise(r => setTimeout(r, wait * 1000));
      return post(to, text, tries - 1);
    }
    if (!res.ok) throw new Error(`Discord said ${res.status}.`);
  }
  async function say(to, text) {
    const all = String(text || '(no reply)').slice(0, 7600);
    for (let i = 0; i < all.length; i += 1900) await post(to, all.slice(i, i + 1900));
  }

  async function onMessage(m) {
    if (m.author?.bot || !allowed.has(m.author?.id)) return;
    const mentioned = (m.mentions || []).some(u => u.id === me);
    if (m.guild_id && !mentioned) return;
    const text = String(m.content || '').replace(new RegExp(`<@!?${me}>`, 'g'), '').trim();
    if (!text) return;
    if (text === '!new') {
      delete chats[m.channel_id];
      fs.writeFileSync(mapFile, JSON.stringify(chats));
      return say(m.channel_id, 'Started fresh. Send your next message.');
    }
    try {
      let chatId = chats[m.channel_id];
      if (chatId && !(await app.listChats()).some(c => c.id === chatId)) chatId = undefined;
      const r = await app.sendMessage({ text, chatId });
      chats[m.channel_id] = r.chatId;
      fs.writeFileSync(mapFile, JSON.stringify(chats));
      waiting.set(r.chatId, m.channel_id);
      await fetch(`${API}/channels/${encodeURIComponent(m.channel_id)}/typing`, { method: 'POST', headers: { Authorization: `Bot ${token}` } });
    } catch (err) {
      await say(m.channel_id, `I couldn't send that: ${err.message}`);
    }
  }

  function connect() {
    if (stopped) return;
    app.status('Connecting to Discord…');
    seq = null;
    ws = new WebSocket(GATEWAY);
    const send = (op, d) => ws.readyState === 1 && ws.send(JSON.stringify({ op, d }));
    ws.addEventListener('message', ev => {
      let p;
      try { p = JSON.parse(ev.data); } catch { return; }
      if (p.s != null) seq = p.s;
      if (p.op === 10) {
        clearInterval(beat);
        beat = setInterval(() => send(1, seq), p.d.heartbeat_interval);
        send(2, { token, intents: INTENTS, properties: { os: process.platform, browser: 'dinos-asw', device: 'dinos-asw' } });
      } else if (p.op === 1) send(1, seq);
      else if (p.op === 7 || p.op === 9) ws.close(4000);
      else if (p.t === 'READY') {
        me = p.d.user.id;
        app.status(`Connected as ${p.d.user.username}.`);
      } else if (p.t === 'MESSAGE_CREATE') onMessage(p.d).catch(err => app.log(err.message));
    });
    ws.addEventListener('close', ev => {
      clearInterval(beat);
      if (stopped) return;
      if (FATAL[ev.code]) return app.status(FATAL[ev.code]);
      app.status('Lost the connection to Discord, trying again…');
      retry = setTimeout(connect, 8000);
    });
    ws.addEventListener('error', () => {});
  }

  app.on('turn-end', ({ chatId, reply }) => {
    const to = waiting.get(chatId);
    if (!to) return;
    waiting.delete(chatId);
    return say(to, reply || 'That didn\'t work. Look at the chat on the PC.');
  });

  if (/^\d{5,25}$/.test(channel)) {
    app.registerTool({
      name: 'post',
      description: 'Post a short update to the user\'s Discord channel. Never include passwords, keys or file contents.',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      async run({ text }) {
        await say(channel, text);
        return 'Posted to Discord.';
      },
    });
  }

  app.onUnload(() => {
    stopped = true;
    clearInterval(beat);
    clearTimeout(retry);
    ws?.close(1000);
  });
  connect();
}
