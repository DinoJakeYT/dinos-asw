// The agent map's records: team helpers, the sub-agents and background tasks Claude starts, what each
// one is doing, how long it has run and what it used. Kept with the chat, so it can be looked at later.
const MAX_NODES = 80;
const MAX_STEPS = 200;

const stoppers = new Map();   // `${chat.id}:${node id}` -> function that stops that one agent

const clip = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// one line about a tool call, for the activity list
export const stepText = input => clip(input?.description || input?.command || input?.file_path || input?.path
  || input?.pattern || input?.query || input?.url || input?.task || input?.prompt || '');

export const running = node => node.status === 'running' || node.status === 'waiting';
export const find = (chat, id) => chat.agents?.find(n => n.id === id);

export function add(chat, node, stop) {
  chat.agents ||= [];
  const full = { status: 'running', startedAt: Date.now(), endedAt: null, tokens: 0, detail: '', steps: [], ...node, title: clip(node.title, 100) };
  const i = chat.agents.findIndex(n => n.id === full.id);
  if (i >= 0) chat.agents[i] = full;   // a resumed task keeps its id
  else chat.agents.push(full);
  while (chat.agents.length > MAX_NODES) {
    const old = chat.agents.findIndex(n => !running(n));
    if (old < 0) break;
    chat.agents.splice(old, 1);
  }
  if (stop) stoppers.set(`${chat.id}:${full.id}`, stop);
  return full;
}

export function set(chat, id, patch) {
  const node = find(chat, id);
  if (!node) return;
  Object.assign(node, patch);
  if (!running(node)) {
    node.endedAt ||= Date.now();
    stoppers.delete(`${chat.id}:${id}`);
  }
}

export function step(node, id, name, input) {
  const found = id && node.steps.find(s => s.id === id);
  if (found) return void (found.text = stepText(input) || found.text);
  node.steps.push({ id, name, text: stepText(input) });
  if (node.steps.length > MAX_STEPS) node.steps.shift();
}

export function stop(chat, id) {
  const fn = stoppers.get(`${chat.id}:${id}`);
  if (!fn) return false;
  find(chat, id).stopping = true;
  Promise.resolve().then(fn).catch(err => console.error('[agents] stop', err));
  return true;
}

// Nothing outlives the turn that started it.
export function endTurn(chat) {
  for (const n of chat.agents || []) if (running(n)) set(chat, n.id, { status: 'stopped' });
}
