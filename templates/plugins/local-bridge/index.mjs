// Example plugin: connects other programs on this PC to Dinos ASW, both ways.
//   In:  POST http://127.0.0.1:7830/send  with header "x-token: <token>" and JSON {"text": "...", "chatId": "..."}
//   Out: finished replies are appended to outbox.jsonl, and AIs get a "notify" tool that writes there too.
// The token is in token.txt, next to outbox.jsonl, in this plugin's data folder.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = 7830;

export default function activate(app) {
  const tokenFile = path.join(app.storageDir, 'token.txt');
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(24).toString('hex'));
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const outbox = entry => fs.appendFileSync(path.join(app.storageDir, 'outbox.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);

  const server = http.createServer((req, res) => {
    const reply = (code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.method !== 'POST' || req.url !== '/send' || req.headers['x-token'] !== token) return reply(403, { error: 'no' });
    let body = '';
    req.on('data', d => { body += d; if (body.length > 100000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { text, chatId } = JSON.parse(body);
        // messages from outside run in read-only mode: the sender can ask, but not change files
        reply(200, await app.sendMessage({ text, chatId }));
      } catch (err) {
        reply(400, { error: err.message });
      }
    });
  });
  server.on('error', err => app.log(err.message));
  server.listen(PORT, '127.0.0.1');   // this PC only

  app.on('turn-end', e => outbox({ kind: 'reply', chatId: e.chatId, text: e.reply }));
  app.registerTool({
    name: 'notify',
    description: 'Send a short note to the user\'s other programs (it is written to the local bridge outbox).',
    parameters: { type: 'object', properties: { message: { type: 'string', description: 'The note' } }, required: ['message'] },
    run: ({ message }) => { outbox({ kind: 'note', text: message }); return 'Sent.'; },
  });

  app.onUnload(() => new Promise(done => server.close(done)));
}
