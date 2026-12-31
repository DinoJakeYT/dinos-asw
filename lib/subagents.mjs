// Sub-agents that have already done work (from Dinos ASW, Claude Code or the Claude app): find them, keep a
// copy, and carry one (or several together) on as the main AI of a chat. Claude writes each sub-agent's
// conversation to <session>/subagents/agent-<id>.jsonl; carrying one on means writing that conversation
// back as an ordinary session, which Claude then resumes with its memory intact.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, accountDir, PROVIDERS, baseOf } from './config.mjs';

const SAVED_DIR = path.join(DATA_DIR, 'subagents');
export const MAX_TEAM = 6;
const MAX_ITEMS = 500;

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const dirs = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

// every "projects" folder a Claude on this PC writes to
function roots() {
  const out = [path.join(claudeHome(), 'projects')];
  for (const id of Object.keys(PROVIDERS)) if (id !== 'sub' && baseOf(id) === 'sub') out.push(path.join(accountDir(id), 'projects'));
  // the Claude app's Cowork sessions keep their own .claude folders
  const appData = process.env.APPDATA;
  if (appData) findProjects(path.join(appData, 'Claude', 'local-agent-mode-sessions'), 5, out);
  return out;
}

function findProjects(dir, depth, out) {
  if (depth < 0) return;
  for (const e of dirs(dir)) {
    if (!e.isDirectory()) continue;
    const full = path.join(dir, e.name);
    if (e.name === '.claude') { out.push(path.join(full, 'projects')); continue; }
    if (e.name !== 'node_modules') findProjects(full, depth - 1, out);
  }
}

function walk(dir, out) {
  for (const e of dirs(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/^agent-[\w-]+\.jsonl$/.test(e.name)) out.push(full);
  }
}

function head(file, size = 65536) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, size, 0));
  } finally { fs.closeSync(fd); }
}

const jsonString = (text, key) => {
  const m = text.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`));
  try { return m ? JSON.parse(m[1]) : ''; } catch { return ''; }
};

const lines = file => fs.readFileSync(file, 'utf8').split('\n').flatMap(l => {
  try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; }
});

const textOf = content => (typeof content === 'string' ? content
  : (content || []).filter(b => b.type === 'text').map(b => b.text).join('\n'));

function describe(file) {
  const meta = readJson(file.replace(/\.jsonl$/, '.meta.json')) || {};
  const start = head(file);
  const stat = fs.statSync(file);
  const title = meta.description || jsonString(start, 'content').replace(/\s+/g, ' ').slice(0, 80) || 'Sub-agent';
  return {
    id: path.basename(file, '.jsonl').slice('agent-'.length), title, type: meta.agentType || 'sub-agent',
    model: meta.model || '', toolUseId: meta.toolUseId || '', cwd: jsonString(start, 'cwd'),
    date: stat.mtimeMs, size: stat.size, file,
  };
}

let found = new Map();   // id -> where it is

export function list() {
  found = new Map();
  for (const root of roots()) {
    const files = [];
    for (const project of dirs(root)) {
      if (!project.isDirectory()) continue;
      for (const session of dirs(path.join(root, project.name))) {
        if (session.isDirectory()) walk(path.join(root, project.name, session.name, 'subagents'), files);
      }
    }
    for (const file of files) {
      try {
        const info = describe(file);
        if (info.size) found.set(info.id, info);
      } catch {}
    }
  }
  // saved copies stay, even after Claude has cleared its own
  for (const e of dirs(SAVED_DIR)) {
    const info = readJson(path.join(SAVED_DIR, e.name, 'info.json'));
    if (info) found.set(info.id, { ...info, saved: true, file: path.join(SAVED_DIR, e.name, 'transcript.jsonl') });
  }
  return [...found.values()].sort((a, b) => b.date - a.date)
    .map(({ file, ...info }) => ({ ...info, memory: memoryFile(info.id) && fs.existsSync(memoryFile(info.id)) ? memoryFile(info.id) : '', saved: !!info.saved, project: info.cwd ? path.basename(info.cwd) : '' }));
}

function get(id) {
  if (!found.has(id)) list();
  const info = found.get(id);
  if (!info) throw new Error('That sub-agent is no longer on this PC.');
  return info;
}

export const idForToolUse = toolUseId => (toolUseId && list().find(a => a.toolUseId === toolUseId)?.id) || null;

// a custom agent type has its own instructions in an agents folder
function definition(info) {
  if (info.definition !== undefined) return info.definition;
  if (!/^[\w .-]+$/.test(info.type)) return '';
  for (const base of [info.cwd && path.join(info.cwd, '.claude'), claudeHome()]) {
    if (!base) continue;
    try { return fs.readFileSync(path.join(base, 'agents', `${info.type}.md`), 'utf8').replace(/^---[\s\S]*?\n---\s*/, '').slice(0, 20000); } catch {}
  }
  return '';
}

export function save(id) {
  const info = get(id);
  if (info.saved) return;
  const dir = path.join(SAVED_DIR, info.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(info.file, path.join(dir, 'transcript.jsonl'));
  const { file, saved, ...keep } = info;
  fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify({ ...keep, definition: definition(info), savedAt: Date.now() }));
  found.delete(id);
}

export function unsave(id) {
  if (!/^[\w-]+$/.test(id)) return;
  fs.rmSync(path.join(SAVED_DIR, id), { recursive: true, force: true });
  found.delete(id);
}

// Only what was said and done (the rest carries the sub-agent's own system prompt and tool list, which Claude
// would go on using), and cleaned: no thinking (its signatures belong to the old
// run), and no tool call left without its answer.
function conversation(file) {
  const all = lines(file).filter(l => l.uuid && ['user', 'assistant'].includes(l.type));
  const blocks = l => (Array.isArray(l.message?.content) ? l.message.content : []);
  // the report it handed back becomes something it simply said, so it doesn't keep reaching for that tool
  const handed = new Set();
  for (const l of all) {
    if (!Array.isArray(l.message?.content)) continue;
    l.message.content = l.message.content.flatMap(b => {
      if (b.type === 'tool_result' && handed.has(b.tool_use_id)) return [];
      if (b.type !== 'tool_use' || b.name !== 'SubagentHandback') return [b];
      handed.add(b.id);
      return b.input?.message ? [{ type: 'text', text: String(b.input.message) }] : [];
    });
  }
  const asked = new Set(), answered = new Set();
  for (const l of all) for (const b of blocks(l)) {
    if (b.type === 'tool_use') asked.add(b.id);
    if (b.type === 'tool_result') answered.add(b.tool_use_id);
  }
  const keep = b => !['thinking', 'redacted_thinking'].includes(b.type)
    && !(b.type === 'tool_use' && !answered.has(b.id)) && !(b.type === 'tool_result' && !asked.has(b.tool_use_id));
  return all.flatMap(l => {
    if (!Array.isArray(l.message?.content)) return [l];
    if (!l.message.content.length) return [];
    const content = l.message.content.filter(keep);
    return content.length ? [{ ...l, message: { ...l.message, content } }] : [];
  });
}

// What the chat shows of it.
function chatItems(list_, model) {
  const items = [], tools = new Map();
  for (const l of list_) {
    if (l.isMeta || (l.type !== 'user' && l.type !== 'assistant')) continue;
    const content = l.message?.content;
    if (typeof content === 'string') {
      if (content.trim()) items.push(l.type === 'user' ? { type: 'user', text: content, model } : { type: 'assistant', text: content, by: 'sub' });
      continue;
    }
    for (const b of content || []) {
      if (b.type === 'text' && b.text.trim() && !b.text.startsWith('<system-reminder>')) {
        items.push(l.type === 'user' ? { type: 'user', text: b.text, model } : { type: 'assistant', text: b.text, by: 'sub' });
      } else if (b.type === 'tool_use') {
        const item = { type: 'tool', id: b.id, name: b.name, input: b.input, status: 'done', by: 'sub' };
        tools.set(b.id, item);
        items.push(item);
      } else if (b.type === 'tool_result' && tools.has(b.tool_use_id)) {
        const item = tools.get(b.tool_use_id);
        item.result = textOf(b.content).slice(0, 4000);
        if (b.is_error) item.status = 'error';
      }
    }
  }
  return items;
}

// Everything a chat needs to carry one on: what to show, what to tell the AI, and the conversation that
// writeSession() turns into a session Claude resumes.
export function prepare(id, model) {
  const info = get(id);
  const list_ = conversation(info.file);
  if (!list_.length) throw new Error(`"${info.title}" has nothing saved to carry on from.`);
  const own = definition(info);
  return {
    title: info.title.slice(0, 60),
    // (Claude shortens very long folder names in a way of its own, so those get a fresh folder)
    cwd: info.cwd && info.cwd.length <= 200 && fs.existsSync(info.cwd) ? info.cwd : null,
    persona: [
      'The first message above was your task, given by the AI that started you. You are no longer a sub-agent: you talk to the user directly, so answer in ordinary replies (there is nothing to hand back to). Files may have changed since that work, so look again before relying on it.',
      own && `Instructions of the "${info.type}" agent:\n${own}`,
    ].filter(Boolean).join('\n\n'),
    items: chatItems(list_, model).slice(-MAX_ITEMS),
    lines: list_,
  };
}

// Writes a conversation as a new session, the way Claude names project folders, and returns its id.
export function writeSession(list_, cwd) {
  const sessionId = crypto.randomUUID();
  let previous = null;
  const out = list_.map(line => {
    const { agentId, ...l } = line;
    const uuid = crypto.randomUUID();
    const made = JSON.stringify({ ...l, uuid, parentUuid: previous, sessionId, cwd, isSidechain: false });
    previous = uuid;
    return made;
  });
  const dir = path.join(claudeHome(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), out.join('\n') + '\n');
  return sessionId;
}

// ---------- an agent's own memory: a file that outlives its chats and Claude's clean-ups ----------

const MEMORY_DIR = path.join(DATA_DIR, 'agent-memory');   // inside the folder the AIs may already write to
const LOG_HEAD = '## Session log';
export const memoryFile = id => (/^[\w-]+$/.test(id || '') ? path.join(MEMORY_DIR, `${id}.md`) : null);

function readMemory(id, name) {
  const file = memoryFile(id);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(MEMORY_DIR, { recursive: true });
    fs.writeFileSync(file, `# Memory of ${name}\n\n## Notes\n\n${LOG_HEAD}\n`);
  }
  return fs.readFileSync(file, 'utf8');
}

// what goes into its instructions every turn
export function memoryNote(id, name) {
  const text = readMemory(id, name);
  const shown = text.length <= 9000 ? text : `${text.slice(0, 4000)}\n[…]\n${text.slice(-5000)}`;
  return `Your own lasting memory is the file ${memoryFile(id)}. It is what you still have if this chat is deleted or your session is cleared. When something worth keeping happens (what you made and where it is, what the user likes, what was decided, what is left to do), add a short line under "## Notes". This file is where "remember this" goes. Dinos ASW adds the session log itself. Never put passwords or keys in it.\n<your-memory>\n${shown}\n</your-memory>`;
}

// the app's own record of each exchange, so nothing depends on the AI remembering to write
export function logTurn(id, name, asked, reply) {
  if (!memoryFile(id) || !reply.trim()) return;
  const clip = (t, n) => { const one = t.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n)}…` : one; };
  let text = readMemory(id, name);
  text += `${text.endsWith('\n') ? '' : '\n'}- ${new Date().toISOString().slice(0, 10)} · user: ${clip(asked, 200)} · you: ${clip(reply, 400)}\n`;
  // the oldest log lines make room
  while (text.length > 60000) {
    const at = text.indexOf('\n- ', text.indexOf(LOG_HEAD));
    const end = text.indexOf('\n', at + 1);
    if (at < 0 || end < 0) break;
    text = text.slice(0, at) + text.slice(end);
  }
  fs.writeFileSync(memoryFile(id), text);
}

// Sessions made before the line above still carry that system prompt: take it out, keeping the chain whole.
export function dropSubagentPrompt(cwd, sessionId) {
  if (cwd.length > 200) return;
  for (const root of roots()) {
    const file = path.join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
    if (!fs.existsSync(file)) continue;
    const gone = new Map();   // uuid of a dropped line -> its parent
    const kept = lines(file).filter(l => {
      if (l.type !== 'attachment' || l.attachment?.type !== 'prompt_snapshot') return true;
      gone.set(l.uuid, l.parentUuid);
      return false;
    });
    for (const l of kept) while (gone.has(l.parentUuid)) l.parentUuid = gone.get(l.parentUuid);
    fs.writeFileSync(file, kept.map(l => JSON.stringify(l)).join('\n') + '\n');
  }
}

// is the session Claude would resume still there? (Claude clears old ones)
export function hasSession(cwd, sessionId) {
  if (cwd.length > 200) return true;
  return roots().some(root => fs.existsSync(path.join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`)));
}
