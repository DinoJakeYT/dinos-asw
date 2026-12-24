// Dinos ASW: a desktop chat app where each chat can use a different AI (Claude, ChatGPT,
// Gemini, OpenRouter, a custom endpoint or local Ollama models) and shows the AI's
// work as it builds things in the chat's own project folder.
import {
  APP_DIR, CHATS_DIR, PROJECTS_DIR, ICON, NODE_EXE, PERMISSIONS,
  settings, saveSettings, setKey, keyHint, parseModel, engineFor, migrateFromClaude2, PROVIDERS,
  ACCOUNT_BASES, baseOf, accountDir, syncAccounts, WIN, which,
} from './lib/config.mjs';
import { app, BrowserWindow, ipcMain, shell, dialog, Menu, powerSaveBlocker, Notification, nativeTheme } from 'electron';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import * as usage from './lib/usage.mjs';
import * as memory from './lib/memory.mjs';
import * as signin from './lib/signin.mjs';
import * as toolchain from './lib/toolchain.mjs';
import * as guides from './lib/guides.mjs';
import * as skills from './lib/skills.mjs';
import * as libs from './lib/libs.mjs';
import * as overnight from './lib/overnight.mjs';
import * as teams from './lib/teams.mjs';
import * as plugins from './lib/plugins.mjs';
import * as agents from './lib/agents.mjs';
import * as attach from './lib/attach.mjs';
import { parseSong, songFiles, SONG_GUIDE } from './lib/song.mjs';
import { installSinger, setSingerDir, sing, singerStatus, TERMS_URL } from './lib/singer.mjs';
import * as checkpoints from './lib/checkpoints.mjs';
import * as localModels from './lib/models.mjs';
import * as updater from './lib/updater.mjs';
import * as remote from './lib/remote.mjs';
import * as claudeEngine from './engines/claude.mjs';
import * as codexEngine from './engines/codex.mjs';
import * as geminiEngine from './engines/gemini.mjs';
import * as agyEngine from './engines/agy.mjs';
import * as localEngine from './engines/local.mjs';

const ENGINES = { claude: claudeEngine, codex: codexEngine, gemini: geminiEngine, agy: agyEngine, local: localEngine };
const NO_HATCH_TOOLS = ['gemini'];   // the Gemini CLI can't be given Dinos ASW's own tools (delegate, propose_skill, create_team)
const MAX_RESULT_CHARS = 8000;

// The installed app's id must match its installer's shortcuts for notifications: keep it the same as
// build.appId in package.json (the installer leaves the "build" part out of the copy it installs).
const PKG = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const APP_ID = app.isPackaged ? 'com.dinojakeyt.hatch' : 'Dinos ASW';
if (WIN) app.setAppUserModelId(APP_ID);
// many Linux desktops don't tell apps they're dark, which left the app in its light colors there
if (process.platform === 'linux') nativeTheme.themeSource = 'dark';
if (!app.requestSingleInstanceLock()) app.quit();
migrateFromClaude2();

// screenshots older than a week aren't needed any more
try {
  const dir = path.join(app.getPath('userData'), 'previews');
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (Date.now() - fs.statSync(p).mtimeMs > 7 * 86400e3) fs.rmSync(p, { force: true });
  }
} catch {}

let win = null;
const chats = new Map();          // id -> chat (loaded lazily)
const runs = new Map();           // chatId -> { abort }
const pendingPerms = new Map();   // reqId -> { chatId, resolve, idx }

// ---------- storage ----------

const chatFile = id => path.join(CHATS_DIR, `${id}.json`);

function loadChat(id) {
  if (chats.has(id)) return chats.get(id);
  try {
    const chat = JSON.parse(fs.readFileSync(chatFile(id), 'utf8'));
    chat.sessions ||= {};
    agents.endTurn(chat);
    chat.permission ||= settings.defaultPermission;
    // nothing is running right after loading: Dinos ASW was closed mid-step last time
    for (const it of chat.items) {
      if (it.type === 'tool' && it.status === 'running') it.status = 'stopped';
      if (it.perm?.status === 'pending') it.perm.status = 'denied';
    }
    if (chat.overnight && ['running', 'finishing'].includes(chat.overnight.status)) chat.overnight.status = 'stopped';
    for (const it of chat.items) if (it.queued) delete it.queued;   // messages that were waiting when Dinos ASW closed
    chat.inbox = [];
    chats.set(id, chat);
    return chat;
  } catch {
    return null;
  }
}

function saveChat(chat, touch = true) {
  if (touch) chat.updatedAt = Date.now();
  const tmp = chatFile(chat.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(chat));
  fs.renameSync(tmp, chatFile(chat.id));
}

const saveTimers = new Map();
function saveSoon(chat) {
  if (saveTimers.has(chat.id)) return;
  saveTimers.set(chat.id, setTimeout(() => { saveTimers.delete(chat.id); saveChat(chat); }, 1000));
}

function listChats() {
  const out = [];
  for (const f of fs.readdirSync(CHATS_DIR)) {
    if (!f.endsWith('.json')) continue;
    const c = loadChat(f.slice(0, -5));
    if (c) out.push({ id: c.id, title: c.title, updatedAt: c.updatedAt, running: runs.has(c.id), overnight: !!runs.get(c.id)?.overnight, groupId: c.groupId || null, hidden: !!c.hidden, model: c.model });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

function makeTitle(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 48 ? t.slice(0, 47) + '…' : t || 'New chat';
}

function makeProjectDir(title, id) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'chat';
  const dir = path.join(PROJECTS_DIR, `${slug}-${id.slice(0, 4)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ---------- events to the window ----------

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  if (channel === 'chat:event') remote.broadcast(channel, payload);   // phones see the chats live too
}
const emit = (chatId, ev) => send('chat:event', { chatId, ...ev });

// ---------- desktop notifications ----------
// Only while the window isn't the one being used, and never for turns a helper or overnight run makes.
function notify(chat, title, body = chat.title) {
  if (settings.notifications === false || !Notification.isSupported() || (win && !win.isDestroyed() && win.isFocused())) return;
  const n = new Notification({ title, body: String(body).slice(0, 180), icon: ICON });
  n.on('click', () => {
    if (win?.isMinimized()) win.restore();
    win?.show();
    win?.focus();
    send('open-chat', chat.id);
  });
  n.show();
}

// ---------- live activity: who is working on what right now (the bar above the message box) ----------

const activity = new Map();         // chatId -> Map(agent -> { agent, model, status, since, statusSince })
const activityTimers = new Map();
const activityList = chatId => [...(activity.get(chatId)?.values() || [])];

function setActivity(chatId, agent, model, status) {
  let list = activity.get(chatId);
  if (!list) activity.set(chatId, list = new Map());
  const cur = list.get(agent);
  if (status == null) {
    if (!cur) return;
    list.delete(agent);
  } else if (cur?.status === status) {
    return;
  } else {
    list.set(agent, { agent, model, status, since: cur?.since || Date.now(), statusSince: Date.now() });
  }
  if (activityTimers.has(chatId)) return;
  activityTimers.set(chatId, setTimeout(() => {
    activityTimers.delete(chatId);
    emit(chatId, { kind: 'activity', list: activityList(chatId) });
  }, 150));
}

function clearActivity(chatId) {
  activity.delete(chatId);
  emit(chatId, { kind: 'activity', list: [] });
}

function resultText(content) {
  let text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(c => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : '')).join('\n')
      : '';
  if (text.length > MAX_RESULT_CHARS) text = text.slice(0, MAX_RESULT_CHARS) + '\n… (trimmed)';
  return text;
}

// Earlier messages, for when a chat switches to an AI that hasn't seen it yet.
function carryOver(chat) {
  const lines = [];
  let total = 0;
  for (let i = chat.items.length - 1; i >= 0 && total < 6000; i--) {
    const it = chat.items[i];
    if (it.type !== 'user' && it.type !== 'assistant') continue;
    const said = it.text.length > 700 ? it.text.slice(0, 700) + '…' : it.text;
    const t = [said, attach.names(it.files)].filter(Boolean).join(' ');
    lines.unshift(`${it.type === 'user' ? 'User' : 'Assistant'}: ${t}`);
    total += t.length;
  }
  return lines.join('\n\n');
}

// Claude-family providers share Claude sessions; other endpoints get their own.
function sessionKey(provider) {
  const engine = engineFor(provider);
  if (engine === 'local') return 'hatch-local';
  if (PROVIDERS[provider].base) return `${engine}:${provider}`;   // each account has its own sessions
  if (engine !== 'claude') return engine;
  return provider === 'sub' || provider === 'api' ? 'claude' : provider;
}

// ---------- running a turn ----------

const ABOUT_MUSIC = /\b(music|song|songs|melody|beat|beats|soundtrack|tune|jingle|chiptune|lo-?fi)\b|\.song\b/i;
const musicNote = (chat, text) => (ABOUT_MUSIC.test([text, ...chat.items.filter(i => i.type === 'user').slice(-3).map(i => i.text)].join('\n')) || chat.music || songFiles(chat.cwd).length
  ? `\n\n${SONG_GUIDE}` : '');

function pushItem(chat, item) {
  chat.items.push(item);
  emit(chat.id, { kind: 'item-add', index: chat.items.length - 1, item });
  saveSoon(chat);
  return chat.items.length - 1;
}

// Something to tell the AI along with the user's next message (an undo, a decided skill proposal...).
function noteForAI(chat, text) {
  chat.pendingNote = chat.pendingNote ? `${chat.pendingNote} ${text}` : text;
  saveSoon(chat);
}

function patchItem(chat, index, patch) {
  if (!chat.items[index]) return;
  Object.assign(chat.items[index], patch);
  emit(chat.id, { kind: 'item-update', index, patch });
  saveSoon(chat);
}

// ---------- messages sent while the AI works ----------
// They wait in the chat's inbox. Claude gets them after its next step (a hook), Dinos ASW's local agent at
// its next round, and anything still waiting when the turn ends starts the next turn.

function takeInbox(chat) {
  const list = chat.inbox || [];
  chat.inbox = [];
  for (const m of list) patchItem(chat, m.idx, { queued: 'seen' });
  return list.map(m => m.text);
}

const steerNote = texts => [
  `The user sent ${texts.length === 1 ? 'a new message' : 'new messages'} while you were working:`,
  ...texts.map(t => `<message>\n${t}\n</message>`),
  `Take ${texts.length === 1 ? 'it' : 'them'} into account from now on: if it changes the plan, adjust what you're doing; if it's a question, answer it briefly in your next reply. Don't drop the work you're in the middle of unless the user asks you to.`,
].join('\n');

const limit = (permission, noFull) => (noFull && permission === 'full' ? 'edits' : permission);

// the agent map changes often while agents work, so the window hears about it a few times a second at most
const agentTimers = new Map();
function agentsChanged(chat) {
  saveSoon(chat);
  if (agentTimers.has(chat.id)) return;
  agentTimers.set(chat.id, setTimeout(() => {
    agentTimers.delete(chat.id);
    emit(chat.id, { kind: 'agents', agents: chat.agents, leadTokens: chat.leadTokens || 0 });
  }, 300));
}

// Claude's own sub-agents and background tasks, as its engine reports them.
function noteTask(chat, m, { itemIndex, owner, stop }) {
  if (m.subtype === 'task_started') {
    if (m.ambient || m.skip_transcript) return;
    const kind = m.task_type === 'local_bash' || m.task_type === 'monitor' ? 'task' : 'agent';
    // a command Claude is simply waiting on isn't something to watch
    if (kind === 'task' && !m.is_backgrounded) return;
    agents.add(chat, {
      id: m.task_id, kind, title: m.description, detail: kind === 'task' ? 'shell' : m.subagent_type || 'sub-agent',
      toolUseId: m.tool_use_id, itemIndex, parent: m.parent_task_id || owner || null,
    }, stop);
  } else {
    const node = agents.find(chat, m.task_id);
    if (!node) return;
    const patch = {};
    if (m.usage) patch.tokens = m.usage.total_tokens;
    const status = m.subtype === 'task_updated' ? m.patch?.status : m.status;
    if (status === 'completed') patch.status = 'done';
    else if (status === 'failed') patch.status = 'error';
    else if (status === 'stopped' || status === 'killed') patch.status = 'stopped';
    agents.set(chat, node.id, patch);
  }
  agentsChanged(chat);
}

// session: a turn something else runs ({ abort, overnight?, helper? }): an overnight session or a
// team helper doing a task for the lead. No user bubble, the caller owns the running state, and
// errors are thrown back to it. userIdx: the user's message this turn answers, when it's already shown.
async function runTurn(chat, text, session = null, { userIdx = -1, files = [] } = {}) {
  // a message a plugin sent runs read-only, whatever the chat allows
  const fromPlugin = !session && chat.pluginText === text;
  if (!session) delete chat.pluginText;
  const phoneTurn = !session && chat.phoneText === text;
  if (!session) delete chat.phoneText;
  const helper = session?.helper || null;
  const team = helper ? null : teams.teamFor(chat);
  if (team) chat.model = team.lead;
  const { provider, model } = parseModel(helper ? helper.model : chat.model);
  const engineName = engineFor(provider);
  const engine = ENGINES[engineName];
  if (!session) plugins.emit('turn-start', { chatId: chat.id, title: chat.title, text });
  // helpers keep their own conversation per chat, apart from the lead's
  const key = helper ? `team:${helper.name}:${sessionKey(provider)}` : sessionKey(provider);
  const history = helper || chat.sessions[key] ? '' : carryOver(chat);
  const label = helper ? { agent: helper.name, agentModel: helper.model } : team ? { agent: 'Lead', agentModel: team.lead } : null;
  const leads = team && !fromPlugin && !NO_HATCH_TOOLS.includes(engineName);   // helpers would run with the chat's own permissions   // Gemini can't be given the delegate tool
  const start = chat.items.length;
  const who = label?.agent || '';                  // whose line this is in the activity bar
  const activityNow = status => setActivity(chat.id, who, helper ? helper.model : chat.model, status);
  activityNow('Starting');

  const addItem = item => {
    if (item.type === 'assistant' || item.type === 'tool') item.by = provider;
    if (label && item.type !== 'user') Object.assign(item, label);
    const index = pushItem(chat, item);
    if (session?.node && item.type !== 'user') {
      session.node.items.push(index);
      agentsChanged(chat);
    }
    return index;
  };
  const updateItem = (index, patch) => {
    Object.assign(chat.items[index], patch);
    emit(chat.id, { kind: 'item-update', index, patch });
    saveSoon(chat);
  };
  const findTool = id => {
    for (let i = chat.items.length - 1; i >= 0; i--) if (chat.items[i].type === 'tool' && chat.items[i].id === id) return i;
    return -1;
  };

  if (!session) {
    if (userIdx < 0) userIdx = addItem({ type: 'user', text, model: chat.model, ...(files.length ? { files } : {}) });
    saveChat(chat);
  }

  const blocked = usage.budgetBlock(provider);
  if (blocked) {
    addItem({ type: 'error', text: blocked });
    activityNow(null);
    saveChat(chat);
    return;
  }

  const abort = session ? session.abort : new AbortController();
  if (!session) {
    runs.set(chat.id, { abort, noFull: phoneTurn });
    emit(chat.id, { kind: 'status', running: true });
  }
  let reported = false;
  await toolchain.ready;   // leads are told what this PC can build with

  // Undo: save the project as it is, before the AI touches it
  if (!session) {
    activityNow('Saving a checkpoint (for Undo)');
    const cp = await checkpoints.save(chat.id, chat.cwd, `Before: ${text}`).catch(() => null);
    if (cp) updateItem(userIdx, { checkpoint: cp });
  }
  const attached = attach.note(chat.cwd, files);
  // something the AI should know first, like the user having undone its last changes
  const aside = !session && chat.pendingNote ? `(${chat.pendingNote})\n\n` : '';
  if (aside) chat.pendingNote = null;

  // A cloud lead hands out tasks in the background and keeps working; a local lead waits for the
  // report, since it would only compete with its helpers for the GPU.
  const background = provider !== 'local';
  const parent = { abort, overnight: !!session?.overnight, background };
  const canPropose = !helper && !NO_HATCH_TOOLS.includes(engineName);   // Gemini can't be given Dinos ASW's tools
  const readyModels = canPropose && engineName !== 'local' ? (await phoneModels()).filter(m => !m.team) : [];
  const ctx = {
    chat, provider, model,
    overnight: !!session?.overnight,
    helper: !!helper,
    noEdits: helper?.canEdit === false,   // a reviewer: may read, build and run, but not change files
    fromPlugin,
    // helpers work under the lead's run, so the phone's limit covers them too
    permission: fromPlugin ? 'readonly' : limit(PERMISSIONS.includes(chat.permission) ? chat.permission : settings.defaultPermission, runs.get(chat.id)?.noFull),
    text: history ? `Earlier in this chat (possibly with a different AI):\n${history}\n\nNew message from the user:\n${aside}${text}${attached}` : `${aside}${text}${attached}`,
    images: attach.pictures(files),   // for engines that can be handed pictures directly
    instructions: memory.buildInstructions({ local: provider === 'local', engine: engineName }) + (leads ? teams.leadNote(team, engineName, background) : '')
      + (canPropose ? skills.proposeNote(engineName) : '') + (readyModels.length ? teams.createTeamNote(readyModels) : '')
      + (provider === 'local' && engineName === 'local' ? '' : musicNote(chat, text)),
    // where the local engine keeps its conversation and plan
    store: helper ? ((chat.helperState ||= {})[helper.name] ||= {}) : chat,
    // leads can hand work to their helpers
    team: leads ? {
      helpers: team.helpers,
      background,
      delegate: (name, task) => runHelper(chat, team, name, task, parent),   // waits for the report
      start: (name, task) => startJob(chat, team, name, task, parent),       // returns at once
      wait: () => waitJobs(chat, abort.signal),
    } : null,
    activity: activityNow,
    // messages the user sent while this turn is working (helpers don't get them: the lead does)
    takeMessages: helper ? () => [] : () => takeInbox(chat),
    steerNote,
    // the lead (never a helper) can propose a new skill; the user approves or declines it in the chat
    proposeSkill: canPropose ? ({ name, description, instructions }) => {
      const desc = String(description || '').replace(/\s+/g, ' ').trim();
      const body = String(instructions || '').trim();
      if (!String(name || '').trim() || !desc || !body) return { ok: false, text: 'A skill needs a name, a one-line description of when to use it, and the instructions.' };
      if (chat.items.filter(i => i.name === 'SkillProposal' && i.status === 'pending').length >= 3) {
        return { ok: false, text: 'Three skill proposals are already waiting for the user. Don\'t propose more for now.' };
      }
      const id = skills.skillId(name);
      addItem({ type: 'tool', id: `skill-${Date.now()}`, name: 'SkillProposal', status: 'pending', input: { name: id, description: desc, body, replaces: skills.exists(id) } });
      notify(chat, 'An AI is proposing a skill');
      return { ok: true, text: `Sent the skill "${id}" to the user for approval (it shows in the chat). Carry on with your work; don't wait for the answer.` };
    } : null,
    // the lead (never a helper) can set up a team for this chat when the user asks; the user approves it in the chat
    createTeam: readyModels.length ? ({ name, helpers }) => {
      const list = Array.isArray(helpers) ? helpers.slice(0, 6) : [];
      const teamName = String(name || '').trim().replace(/["<>]/g, '').slice(0, 40) || 'Team';
      if (!list.length) return { ok: false, text: 'A team needs at least one helper: a name, a model from the list, and a role.' };
      if (chat.items.some(i => i.name === 'TeamProposal' && i.status === 'pending')) return { ok: false, text: 'A team proposal is already waiting for the user. Wait for their answer.' };
      const ok = new Set(readyModels.map(m => m.value));
      const seen = new Set();
      const out = [];
      for (const [i, h] of list.entries()) {
        const model = String(h?.model || '').trim();
        if (!ok.has(model)) return { ok: false, text: `"${model}" isn't a model Dinos ASW can use right now. Pick helper models from the list in your instructions.` };
        let n = String(h.name || '').trim().replace(/["<>]/g, '') || `Helper ${i + 1}`;
        while (seen.has(n.toLowerCase())) n += ' 2';
        seen.add(n.toLowerCase());
        out.push({ name: n, model, role: String(h.role || '').trim().slice(0, 200) });
      }
      addItem({ type: 'tool', id: `team-${Date.now()}`, name: 'TeamProposal', status: 'pending', input: { name: teamName, lead: chat.model, helpers: out } });
      notify(chat, 'An AI is proposing a team');
      return { ok: true, text: `Sent the team "${teamName}" to the user for approval (it shows in the chat). Don't start delegating yet: once they approve, this chat becomes a team chat with you as the lead, and your next turn has the delegate tool.` };
    } : null,
    sessionId: chat.sessions[key] || null,
    abort,
    signal: abort.signal,
    addItem,
    updateItem,
    findTool,
    appendText: (index, delta) => {
      chat.items[index].text += delta;
      emit(chat.id, { kind: 'item-update', index, patch: { text: chat.items[index].text } });
      saveSoon(chat);
    },
    toolResult: (id, content, isError) => {
      const idx = findTool(id);
      if (idx < 0) return;
      const denied = chat.items[idx].perm?.status === 'denied';
      updateItem(idx, { result: resultText(content), status: denied ? 'denied' : isError ? 'error' : 'done' });
    },
    askPermission: (toolName, input, toolUseId, signal) => {
      const reqId = crypto.randomUUID();
      let idx = findTool(toolUseId);
      if (idx < 0) idx = addItem({ type: 'tool', id: toolUseId, name: toolName, input, status: 'running' });
      updateItem(idx, { input, perm: { reqId, status: 'pending' } });
      notify(chat, 'Waiting for your approval');
      return new Promise(resolve => {
        pendingPerms.set(reqId, { chatId: chat.id, resolve, idx });
        signal?.addEventListener('abort', () => { if (pendingPerms.delete(reqId)) resolve(false); });
      });
    },
    setSession: id => { if (id) chat.sessions[key] = id; },
    reportUsage: t => {
      usage.recordTurn(provider, t);
      send('usage:changed');
      if (provider === 'agy') usage.refreshAgyLimits().then(() => send('usage:changed'));
      const used = (t.input || 0) + (t.output || 0);
      if (session?.node) session.node.tokens += used;
      else chat.leadTokens = (chat.leadTokens || 0) + used;
      agentsChanged(chat);
    },
    // sub-agents and background tasks (Claude's engine only: the others don't report theirs)
    task: (event, stop) => {
      const at = findTool(event.tool_use_id);
      noteTask(chat, event, { itemIndex: at, owner: session?.node?.id, stop });
    },
    taskStep: (toolUseId, id, name, input) => {
      const node = chat.agents?.find(n => n.toolUseId === toolUseId);
      if (!node) return;
      agents.step(node, id, name, input);
      agentsChanged(chat);
    },
    noteRateLimit: info => { usage.noteClaudeRateLimit(info, provider); send('usage:changed'); },
    fail: (message, { replacesLastReply } = {}) => {
      reported = true;
      if (usage.noteError(provider, message)) send('usage:changed');
      const last = chat.items.length - 1;
      if (chat.items[last]?.type === 'error' && chat.items[last].text === message) return;   // engines can report one failure twice
      if (replacesLastReply && chat.items[last]?.type === 'assistant' && chat.items[last].text.trim() === message.trim()) {
        updateItem(last, { type: 'error' });
      } else {
        addItem({ type: 'error', text: message });
      }
    },
  };

  try {
    ctx.pluginTools = NO_HATCH_TOOLS.includes(engineName) ? [] : pluginTools(chat, ctx);
    let result = await engine.run(ctx);
    // the lead finished its turn while helpers are still working: wait for them, then let it check their work
    while (ctx.team?.background && !abort.signal.aborted && jobsPending(chat)) {
      activityNow('Waiting for helpers to finish');
      const reports = await waitJobs(chat, abort.signal);
      if (abort.signal.aborted || !reports) break;
      addItem({ type: 'note', text: 'Helpers finished. The lead is checking their work.' });
      activityNow('Checking the helpers\' work');
      result = await engine.run({
        ...ctx,
        images: [],
        text: `Your helpers finished. Their reports:\n\n${reports}\n\nCheck their work (look at the files, build and run it), fix or hand out what's still wrong, then tell the user where things stand.`,
        sessionId: chat.sessions[key] || null,
      });
    }
    return result;
  } catch (err) {
    if (abort.signal.aborted) { if (!helper) addItem({ type: 'note', text: 'Stopped' }); }
    else if (session) throw err;
    else if (!reported) ctx.fail(String(err?.message || err));
  } finally {
    if (!helper) {
      for (const [reqId, p] of pendingPerms) {
        if (p.chatId === chat.id) { pendingPerms.delete(reqId); p.resolve(false); }
      }
    }
    // a helper finishing must not touch the lead's cards, which may still be running
    chat.items.forEach((it, i) => {
      if (i >= start && it.type === 'tool' && it.status === 'running' && (!helper || it.agent === helper.name)) updateItem(i, { status: 'stopped' });
    });
    activityNow(null);
    if (!session) {
      agents.endTurn(chat);
      agentsChanged(chat);
      runs.delete(chat.id);
      teamJobs.delete(chat.id);
      clearActivity(chat.id);
      emit(chat.id, { kind: 'status', running: false });
      const reply = chat.items.slice(start).filter(i => i.type === 'assistant').map(i => i.text).join('\n\n');
      plugins.emit('turn-end', { chatId: chat.id, title: chat.title, reply });
      if (!abort.signal.aborted && !chat.inbox?.length) {
        notify(chat, chat.items.slice(start).some(i => i.type === 'error') ? 'Something went wrong' : 'Finished', chat.title);
      }
      // messages that arrived too late for this turn start the next one
      if (chat.inbox?.length) {
        const queued = chat.inbox.splice(0);
        for (const m of queued) patchItem(chat, m.idx, { queued: null });
        const later = queued.map(m => m.text).join('\n\n');
        const laterFiles = queued.flatMap(m => m.files || []);
        if (queued.some(m => m.fromPhone)) chat.phoneText = later;
        setTimeout(() => runTurn(chat, later, null, { userIdx: queued[0].idx, files: laterFiles }), 0);
      }
    }
    saveChat(chat);
    if (!helper) memory.autoCompressMemory().then(r => { if (r) send('memory:changed'); }).catch(() => {});
  }
}

// ---------- teams: helpers doing tasks for the lead ----------

// Helpers work at the same time (unless the team says one at a time). A helper that's busy gets a
// copy ("Coder #2", with its own conversation) so one helper can take several tasks at once.
const MAX_COPIES = 3;
const slots = new Map();         // queue key -> { used: Set of slot numbers, waiters }
const activeHelpers = new Map(); // chatId -> Set of running helper runs

async function takeSlot(key, max) {
  const s = slots.get(key) || { used: new Set(), waiters: [] };
  slots.set(key, s);
  for (;;) {
    for (let i = 1; i <= max; i++) if (!s.used.has(i)) { s.used.add(i); return i; }
    await new Promise(r => s.waiters.push(r));
  }
}

function freeSlot(key, i) {
  const s = slots.get(key);
  s.used.delete(i);
  s.waiters.shift()?.();
  if (!s.used.size && !s.waiters.length) slots.delete(key);
}

// Small models sometimes use the helper's model name instead of its name; with one helper, any name means it.
function findHelper(team, name) {
  const want = String(name || '').trim().toLowerCase();
  return team.helpers.find(h => h.name.trim().toLowerCase() === want)
    || (want && team.helpers.find(h => h.model.toLowerCase().includes(want) || teams.modelName(h.model).toLowerCase().includes(want)))
    || (team.helpers.length === 1 ? team.helpers[0] : null);
}

// Why a task can't be handed to this helper at all ('' when it can).
function cantDelegate(team, helper, name, task) {
  if (!helper) return `There's no helper called "${name}". Your helpers: ${team.helpers.map(h => h.name).join(', ')}.`;
  if (!String(task || '').trim()) return 'The task was empty. Describe what the helper should do.';
  const why = teams.notReady(parseModel(helper.model).provider) || usage.budgetBlock(parseModel(helper.model).provider);
  return why ? `${helper.name} can't work right now: ${why} Do this part yourself or ask another helper.` : '';
}

async function runHelper(chat, team, name, task, parent) {
  const helper = findHelper(team, name);
  const why = cantDelegate(team, helper, name, task);
  if (why) return { ok: false, text: why };
  const { provider } = parseModel(helper.model);

  // Local models share one GPU: two at once (or switching between models) makes Ollama reload and
  // re-read everything, which is far slower than taking turns. Cloud AIs really work in parallel.
  const parallel = team.parallel !== false;
  const onGpu = provider === 'local';
  const key = onGpu ? 'ollama' : parallel ? `${chat.id}:${helper.name}` : chat.id;
  if (slots.get(key)?.used.size >= (onGpu || !parallel ? 1 : MAX_COPIES)) {
    setActivity(chat.id, helper.name, helper.model, onGpu ? 'Waiting for the GPU (a local model is busy)' : 'Waiting its turn');
  }
  // each helper can be stopped on its own from the agent map; stopping the chat stops them all
  const own = new AbortController();
  const stopAll = () => own.abort();
  parent.abort.signal.addEventListener('abort', stopAll);
  const node = agents.add(chat, {
    id: `helper-${crypto.randomUUID()}`, kind: 'helper', title: `${helper.name}: ${task}`, detail: helper.model,
    status: slots.get(key)?.used.size >= (onGpu || !parallel ? 1 : MAX_COPIES) ? 'waiting' : 'running', items: [], task,
  }, stopAll);
  agentsChanged(chat);
  const slot = await takeSlot(key, onGpu || !parallel ? 1 : MAX_COPIES);
  agents.set(chat, node.id, { status: 'running' });
  agentsChanged(chat);
  const me = slot === 1 ? helper : { ...helper, name: `${helper.name} #${slot}` };
  if (me !== helper) setActivity(chat.id, helper.name, helper.model, null);
  const active = activeHelpers.get(chat.id) || new Set();
  activeHelpers.set(chat.id, active);
  // while the lead or other helpers also change files, only the helper's own cards say what it changed
  const run = { overlapped: parent.background };
  active.add(run);
  if (active.size > 1) for (const r of active) r.overlapped = true;
  try {
    if (own.signal.aborted) return { ok: false, text: 'Stopped.' };
    const files = teams.snapshot(chat.cwd);
    const start = chat.items.length;
    let result = null;
    let error = '';
    try {
      result = await runTurn(chat, teams.helperPrompt(me, team, task), { abort: own, overnight: parent.overnight, helper: me, node });
    } catch (err) {
      error = String(err?.message || err);
    }
    const mine = chat.items.slice(start).filter(i => i.agent === me.name);
    const changes = run.overlapped ? teams.filesFromItems(mine, chat.cwd) : teams.changedSince(chat.cwd, files);
    const report = teams.report(me, mine, changes, result, error);
    agents.set(chat, node.id, { status: own.signal.aborted ? 'stopped' : report.ok ? 'done' : 'error' });
    const stoppedByUser = own.signal.aborted && !parent.abort.signal.aborted;
    return {
      ...report, agent: me.name, provider, model: me.model,
      ...(stoppedByUser ? { ok: false, text: `The user stopped ${me.name} from the agent map. ${report.text}` } : {}),
    };
  } finally {
    parent.abort.signal.removeEventListener('abort', stopAll);
    if (agents.running(node)) agents.set(chat, node.id, { status: own.signal.aborted ? 'stopped' : 'error' });
    agentsChanged(chat);
    active.delete(run);
    if (!active.size) activeHelpers.delete(chat.id);
    freeSlot(key, slot);
  }
}

// ---------- background jobs: a cloud lead keeps working while its helpers do their tasks ----------

const teamJobs = new Map();   // chatId -> Map(job id -> { id, name, task, promise, done, delivered, report })

function startJob(chat, team, name, task, parent) {
  const helper = findHelper(team, name);
  const why = cantDelegate(team, helper, name, task);
  if (why) return { ok: false, text: why };
  let jobs = teamJobs.get(chat.id);
  if (!jobs) teamJobs.set(chat.id, jobs = new Map());
  const job = { id: jobs.size + 1, name: helper.name, task, done: false, delivered: false, report: null };
  jobs.set(job.id, job);
  job.promise = runHelper(chat, team, helper.name, task, parent).then(r => {
    job.done = true;
    job.report = r;
    // the report shows in the chat as soon as it arrives
    pushItem(chat, {
      type: 'tool', id: `hl-report-${Date.now()}-${job.id}`, name: 'HelperReport', status: r.ok ? 'done' : 'error',
      input: { agent: r.agent || helper.name, task }, result: r.text,
      by: r.provider || parseModel(helper.model).provider, agent: r.agent || helper.name, agentModel: r.model || helper.model,
    });
    return r;
  });
  return {
    ok: true,
    text: `Job ${job.id} started: ${helper.name} is working on it now. Keep working on other parts (not the files you gave ${helper.name}). Call wait_for_helpers when you need the reports; if you finish first, Dinos ASW waits for your helpers and then gives you their reports.`,
  };
}

const jobsPending = chat => [...(teamJobs.get(chat.id)?.values() || [])].some(j => !j.delivered);

// Waits for every job that hasn't reported yet, and returns their reports.
async function waitJobs(chat, signal) {
  const open = [...(teamJobs.get(chat.id)?.values() || [])].filter(j => !j.delivered);
  if (!open.length) return '';
  await Promise.race([Promise.all(open.map(j => j.promise)), new Promise(r => signal.addEventListener('abort', r, { once: true }))]);
  const done = open.filter(j => j.done);
  for (const j of done) j.delivered = true;
  return done.map(j => `Job ${j.id} (${j.report.agent || j.name}): ${j.report.text}`).join('\n\n---\n\n');
}

// ---------- overnight work (local models) ----------

async function startOvernight(chat, { goal, until }) {
  const abort = new AbortController();
  runs.set(chat.id, { abort, overnight: true });
  emit(chat.id, { kind: 'status', running: true });
  pushItem(chat, { type: 'user', text: goal, model: chat.model });
  pushItem(chat, { type: 'note', text: `Working overnight until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Dinos ASW keeps the PC awake and saves a checkpoint after every working build.` });
  const blocker = powerSaveBlocker.start('prevent-app-suspension');
  const { model } = parseModel(chat.model);

  try {
    await overnight.run({
      chat, goal, until, model,
      signal: abort.signal,
      runSession: text => runTurn(chat, text, { abort, overnight: true }),
      verify: () => localEngine.verifyProject(chat.cwd),
      note: text => pushItem(chat, { type: 'note', text }),
      report: text => pushItem(chat, { type: 'assistant', text, by: 'local' }),
      onState: state => {
        chat.overnight = state;
        saveSoon(chat);
        emit(chat.id, { kind: 'overnight', state });
      },
    });
  } catch (err) {
    pushItem(chat, { type: 'error', text: `Overnight work stopped: ${err.message}` });
  } finally {
    powerSaveBlocker.stop(blocker);
    runs.delete(chat.id);
    saveChat(chat);
    emit(chat.id, { kind: 'status', running: false });
    notify(chat, 'Overnight work finished');
  }
}

ipcMain.handle('overnight:start', (_e, { chatId, goal, until, model, cwd }) => {
  let chat = chatId && loadChat(chatId);
  if (!chat) {
    const id = crypto.randomUUID();
    const title = makeTitle(goal);
    chat = {
      id, title, createdAt: Date.now(), updatedAt: Date.now(), cwd: cwd || makeProjectDir(title, id),
      model, permission: 'always', sessions: {}, groupId: null, hidden: false, items: [],
    };
    chats.set(id, chat);
  }
  if (runs.has(chat.id)) return { error: 'This chat is busy.' };
  if (model) chat.model = model;
  if (engineFor(parseModel(chat.model).provider) !== 'local') return { error: 'Overnight work is for local models (with Dinos ASW tools).' };
  saveChat(chat);
  startOvernight(chat, { goal, until });
  return { chatId: chat.id, chat: { ...chat, running: true } };
});

ipcMain.handle('overnight:stop', (_e, id) => { runs.get(id)?.abort.abort(); });

// ---------- IPC: chats ----------

ipcMain.handle('chats:list', () => listChats());

ipcMain.handle('chat:get', (_e, id) => {
  const chat = loadChat(id);
  return chat && { ...chat, running: runs.has(id), activity: activityList(id) };
});

ipcMain.handle('chat:send', (_e, args) => sendToChat(args));

// A message from the window or a phone: starts a turn (and a new chat when there's no chatId).
async function sendToChat({ chatId, text, model, team, cwd, permission, fromPhone = false, music = false, note, attachments }) {
  let chat = chatId && loadChat(chatId);
  let files = [];
  if (!chat) {
    const id = crypto.randomUUID();
    const title = makeTitle(text || attachments?.[0]?.name || '');
    const folder = cwd || makeProjectDir(title, id);
    try {
      files = await attach.save(folder, attachments);
    } catch (err) {
      if (!cwd) fs.rmSync(folder, { recursive: true, force: true });
      return { error: err.message };
    }
    chat = {
      id, title, createdAt: Date.now(), updatedAt: Date.now(),
      cwd: folder,
      model: model || 'sub:', team: team || null, permission: permission || settings.defaultPermission,
      sessions: {}, groupId: null, hidden: false, items: [],
    };
    chats.set(id, chat);
    saveChat(chat);
  } else {
    try {
      files = await attach.save(chat.cwd, attachments);
    } catch (err) {
      return { error: err.message };
    }
  }
  if (music) chat.music = true;   // started or continued in the Music tab: it gets the song format
  // the AI is working: the message waits for its next step
  if (runs.has(chat.id)) {
    const idx = pushItem(chat, { type: 'user', text, model: chat.model, queued: 'waiting', ...(files.length ? { files } : {}) });
    (chat.inbox ||= []).push({ text: `${text}${attach.note(chat.cwd, files)}`, idx, fromPhone, files });
    return { chatId: chat.id, queued: true };
  }
  if (model) chat.model = model;
  if (team !== undefined) chat.team = team || null;
  if (permission) chat.permission = permission;
  if (fromPhone) chat.phoneText = text;
  if (note) noteForAI(chat, String(note).slice(0, 3000));   // details the chat doesn't need to show
  runTurn(chat, text, null, { files });
  return { chatId: chat.id, chat: { ...chat, running: true } };
}

ipcMain.handle('chat:stop', (_e, id) => { runs.get(id)?.abort.abort(); });
ipcMain.handle('agents:stop', (_e, chatId, id) => {
  const chat = loadChat(chatId);
  if (!chat || !agents.stop(chat, id)) return false;
  agentsChanged(chat);
  return true;
});

ipcMain.handle('chat:set', (_e, id, patch) => {
  const chat = loadChat(id);
  if (!chat) return;
  for (const k of ['title', 'groupId', 'hidden', 'model', 'team', 'permission']) if (k in patch) chat[k] = patch[k];
  saveChat(chat, false);
});

// Deleting removes the chat; its project folder goes to the Recycle Bin only if asked.
ipcMain.handle('chat:delete', async (_e, id, { trashFolder = false } = {}) => {
  runs.get(id)?.abort.abort();
  const chat = loadChat(id);
  chats.delete(id);
  fs.rmSync(chatFile(id), { force: true });
  checkpoints.forget(id);
  if (trashFolder && chat?.cwd) {
    const rel = path.relative(PROJECTS_DIR, chat.cwd);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(chat.cwd)) await shell.trashItem(chat.cwd);
  }
});

// ---------- IPC: undo and redo ----------

ipcMain.handle('chat:undo', (_e, id, index) => undoChat(id, index));
ipcMain.handle('chat:redo', (_e, id, index) => redoChat(id, index));

async function undoChat(id, index) {
  const chat = loadChat(id);
  const it = chat?.items[index];
  if (!it?.checkpoint) return { error: 'There\'s no saved version from before this message.' };
  if (runs.has(id)) return { error: 'The AI is still working on the files. Stop it first.' };
  try {
    const r = await checkpoints.restore(id, chat.cwd, it.checkpoint);
    const short = makeTitle(it.text);
    pushItem(chat, {
      type: 'note', redo: r.redo,
      text: `Put the project back to how it was before "${short}".${r.problems.length ? ` Some files couldn't be changed (open in another program?): ${r.problems.join(', ')}` : ''}`,
    });
    chat.pendingNote = `The user undid every file change made after their message "${short}": the project files are back to how they were before it.`;
    saveChat(chat);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
}

async function redoChat(id, index) {
  const chat = loadChat(id);
  const it = chat?.items[index];
  if (!it?.redo) return { error: 'Nothing to bring back.' };
  if (runs.has(id)) return { error: 'The AI is still working on the files. Stop it first.' };
  try {
    const r = await checkpoints.restore(id, chat.cwd, it.redo);
    patchItem(chat, index, { redo: null });
    pushItem(chat, { type: 'note', text: `Brought the undone changes back.${r.problems.length ? ` Some files couldn't be changed: ${r.problems.join(', ')}` : ''}` });
    chat.pendingNote = 'The user brought back the file changes they had undone.';
    saveChat(chat);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
}

// ---------- IPC: the Music Studio ----------

// live: a song the AI is still writing, taken from its card in the chat
// every chat's songs, newest first, for the Music tab
function allSongs() {
  const found = new Map();   // by file path: chats can share a folder
  for (const { id } of listChats()) {
    const chat = loadChat(id);
    if (!chat?.cwd) continue;
    for (const f of songFiles(chat.cwd)) {
      const file = path.join(chat.cwd, f.name);
      if (!found.has(file)) found.set(file, { file, name: f.name, mtime: f.mtime, chat: id, title: chat.title });
    }
  }
  return [...found.values()].sort((a, b) => b.mtime - a.mtime).slice(0, 100).map(({ file, mtime, ...s }) => {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch {}
    return { ...s, song: parseSong(text) };
  });
}

// id '*' is the Music tab: every chat's songs, with the live one taken from the chat open beside it
ipcMain.handle('music:get', (_e, id, live, openId) => {
  const all = id === '*';
  const chat = all ? openId && loadChat(openId) : loadChat(id);
  if (!chat?.cwd) return { songs: all ? allSongs() : [] };
  const songs = all ? allSongs() : songFiles(chat.cwd).map(f => {
    let text = '';
    try { text = fs.readFileSync(path.join(chat.cwd, f.name), 'utf8'); } catch {}
    return { name: f.name, song: parseSong(text) };
  });
  if (live?.text) {
    const name = String(live.name || 'new.song');
    const song = parseSong(String(live.text).replace(/[^\n]*$/, ''));   // the last line may be half written
    song.errors.length = 0;
    const at = songs.findIndex(s => (!all || s.chat === chat.id) && (s.name === name || s.name.endsWith(`/${name}`)));
    if (at >= 0) songs[at] = { ...songs[at], song, writing: true };
    else songs.unshift({ name, song, writing: true, ...(all ? { chat: chat.id, title: chat.title } : {}) });
  }
  return { songs };
});

ipcMain.handle('music:export', (_e, id, name, bytes) => {
  const chat = loadChat(id);
  if (!chat || !songFiles(chat.cwd).some(f => f.name === name)) return { error: 'That song isn\'t in the project folder any more.' };
  const out = name.replace(/\.song$/i, '.wav');
  try {
    fs.writeFileSync(path.join(chat.cwd, out), Buffer.from(bytes));
  } catch (err) {
    return { error: err.message };
  }
  return { name: out };
});

// ---------- IPC: the singer (vocals are optional; songs without lyrics never need it) ----------

// userData is only final once the app has started, so it's read at the time of use
const singerDir = () => setSingerDir(path.join(app.getPath('userData'), 'singer'));
ipcMain.handle('singer:status', () => (singerDir(), singerStatus()));
ipcMain.handle('singer:install', () => (singerDir(), installSinger()));
ipcMain.handle('singer:terms', () => shell.openExternal(TERMS_URL));
ipcMain.handle('singer:sing', (_e, id, name) => {
  singerDir();
  const chat = loadChat(id);
  if (!chat || !songFiles(chat.cwd).some(f => f.name === name)) return { error: 'That song isn\'t saved in the project folder yet.' };
  let text = '';
  try { text = fs.readFileSync(path.join(chat.cwd, name), 'utf8'); } catch {}
  return sing(parseSong(text));
});

// ---------- IPC: playing what was built ----------

const PLAY_DIRS = ['', 'build', 'bin', 'dist', 'out', 'Release', 'Debug', 'x64/Release', 'x64/Debug'];

// Programs, web pages and Python scripts in the project, newest first.
function runnables(cwd) {
  const out = [];
  for (const sub of PLAY_DIRS) {
    let names;
    try { names = fs.readdirSync(path.join(cwd, sub)); } catch { continue; }
    for (const name of names) {
      const abs = path.join(cwd, sub, name);
      const kind = (WIN ? /\.exe$/i.test(name) : isElf(abs)) ? 'program' : !sub && /\.html?$/i.test(name) ? 'page' : !sub && /\.py$/i.test(name) ? 'python' : null;
      if (!kind) continue;
      try {
        const st = fs.statSync(abs);
        if (!st.isFile()) continue;
        // only Python files meant to be run, not every module
        if (kind === 'python' && !/^(main|game|app|run)\.py$/i.test(name) && !/__main__|import pygame|import tkinter/.test(fs.readFileSync(abs, 'utf8'))) continue;
        out.push({ name: path.join(sub, name).replace(/\\/g, '/'), kind, mtime: st.mtimeMs });
      } catch {}
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 12);
}

function isElf(abs) {
  try {
    if (/\.(so|o|a)(\.|$)/i.test(abs) || !(fs.statSync(abs).mode & 0o111)) return false;
    const buf = Buffer.alloc(4);
    const fd = fs.openSync(abs, 'r');
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    return buf.toString('latin1') === '\x7fELF';
  } catch {
    return false;
  }
}

// Linux: run it in a terminal window that stays open, or directly when there's no known terminal.
function playLinux(command, args, cwd) {
  const script = '"$0" "$@"; echo; read -r -p "Press Enter to close."';
  const found = [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['xterm', '-e']].find(([t]) => which(t));
  const [exe, rest] = found ? [found[0], [found[1], 'bash', '-c', script, command, ...args]] : [command, args];
  spawn(exe, rest, { cwd, detached: true, stdio: 'ignore' }).unref();
}

// 2 = a window program, 3 = a console program (read from the .exe's header)
function exeSubsystem(abs) {
  try {
    const buf = Buffer.alloc(1024);
    const fd = fs.openSync(abs, 'r');
    fs.readSync(fd, buf, 0, 1024, 0);
    fs.closeSync(fd);
    const pe = buf.readUInt32LE(0x3c);
    return pe + 0x5e <= buf.length ? buf.readUInt16LE(pe + 0x5c) : 3;
  } catch {
    return 3;
  }
}

ipcMain.handle('project:runnables', (_e, id) => {
  const chat = loadChat(id);
  return chat?.cwd ? runnables(chat.cwd) : [];
});

ipcMain.handle('project:play', async (_e, id, name) => {
  const chat = loadChat(id);
  const target = chat && runnables(chat.cwd).find(r => r.name === name);
  if (!target) return { error: `${name} isn't in the project folder any more.` };
  const abs = path.join(chat.cwd, target.name);
  const dir = path.dirname(abs);
  if (target.kind === 'page') {
    const err = await shell.openPath(abs);
    return err ? { error: err } : { ok: true };
  }
  // console programs get a window that stays open, so their output can be read
  const inConsole = cmd => spawn('cmd.exe', ['/d', '/s', '/c', `start "${path.basename(abs)}" /D "${dir}" cmd /k ${cmd}`],
    { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  if (!WIN) playLinux(target.kind === 'python' ? 'python3' : abs, target.kind === 'python' ? [abs] : [], dir);
  else if (target.kind === 'python') inConsole(`python "${abs}"`);
  else if (exeSubsystem(abs) === 2) spawn(abs, [], { cwd: dir, detached: true, stdio: 'ignore' }).unref();
  else inConsole(`"${abs}"`);
  return { ok: true };
});

ipcMain.handle('groups:set', (_e, groups) => {
  settings.groups = groups;
  saveSettings();
});

ipcMain.handle('perm:respond', (_e, reqId, decision) => respondPermission(reqId, decision));

function respondPermission(reqId, decision) {
  const p = pendingPerms.get(reqId);
  if (!p) return;
  pendingPerms.delete(reqId);
  const chat = loadChat(p.chatId);
  if (decision === 'always') {
    chat.permission = 'always';
    emit(chat.id, { kind: 'permission', permission: 'always' });
  }
  const allowed = decision !== 'deny';
  Object.assign(chat.items[p.idx], { perm: { reqId, status: allowed ? 'allowed' : 'denied' }, ...(allowed ? {} : { status: 'denied' }) });
  emit(chat.id, { kind: 'item-update', index: p.idx, patch: chat.items[p.idx] });
  p.resolve(allowed);
}

ipcMain.handle('folder:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// The window may open things in chat folders, projects and the app's own data. Anything else is only
// shown in its folder, never run.
ipcMain.handle('shell:open', (_e, p) => {
  const target = path.resolve(String(p || ''));
  const inside = dir => !!dir && (target === path.resolve(dir) || target.startsWith(path.resolve(dir) + path.sep));
  if ([PROJECTS_DIR, path.join(CHATS_DIR, '..', 'previews'), ...[...chats.values()].map(c => c.cwd)].some(inside)) return shell.openPath(target);
  shell.showItemInFolder(target);
  return '';
});

// ---------- IPC: connections ----------

async function ollamaModels() {
  try {
    const res = await fetch(`${settings.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
    const data = await res.json();
    return {
      ok: true,
      models: (data.models || []).map(m => ({
        name: m.name, size: m.details?.parameter_size || '',
        tools: !m.capabilities || m.capabilities.includes('tools'),
        vision: (m.capabilities || []).includes('vision'),
      })),
    };
  } catch {
    return { ok: false, models: [], error: `Can't reach Ollama at ${settings.ollamaUrl}` };
  }
}

const loginCache = { sub: null, chatgpt: null, agy: null };

async function refreshLogins() {
  const ids = ['sub', 'chatgpt', 'agy', ...(settings.accounts || []).map(a => a.id)];
  await Promise.all(ids.map(async id => { loginCache[id] = await signin.status(id); }));
}

ipcMain.handle('connections:get', async (_e, { refresh = false } = {}) => {
  if (refresh || !loginCache.sub) await refreshLogins();
  return {
    logins: loginCache,
    accounts: settings.accounts || [],
    keys: Object.fromEntries(['anthropic', 'openai', 'gemini', 'openrouter', 'custom'].map(k => [k, keyHint(k)])),
    ollama: await ollamaModels(),
    nodeOk: !!NODE_EXE,
  };
});

ipcMain.handle('auth:signin', (_e, provider) => {
  signin.signIn(provider, win, async ev => {
    loginCache[provider] = await signin.status(provider);
    send('auth:event', { ...ev, status: loginCache[provider] });
  });
});
ipcMain.handle('agy:install', async () => {
  const r = await signin.installAgy();
  loginCache.agy = await signin.status('agy');
  return { ...r, status: loginCache.agy };
});
ipcMain.handle('accounts:add', async (_e, base, name) => {
  if (!ACCOUNT_BASES.includes(base)) return { error: 'Extra accounts work with Claude and ChatGPT sign-ins.' };
  const label = String(name || '').trim().replace(/["<>:()]/g, '').slice(0, 24) || `Account ${(settings.accounts || []).filter(a => a.base === base).length + 2}`;
  const account = { id: `${base}_${crypto.randomBytes(3).toString('hex')}`, base, name: label };
  settings.accounts = [...(settings.accounts || []), account];
  saveSettings();
  syncAccounts();
  loginCache[account.id] = { signedIn: false };
  return { account, accounts: settings.accounts };
});

ipcMain.handle('accounts:remove', async (_e, id) => {
  if (!settings.accounts?.some(a => a.id === id)) return { accounts: settings.accounts || [] };
  await signin.signOut(id);
  settings.accounts = settings.accounts.filter(a => a.id !== id);
  saveSettings();
  syncAccounts();
  delete loginCache[id];
  try { fs.rmSync(accountDir(id), { recursive: true, force: true }); } catch {}
  return { accounts: settings.accounts };
});

ipcMain.handle('auth:browser', () => signin.openInBrowser());
ipcMain.handle('auth:cancel', () => signin.cancel());
ipcMain.handle('auth:signout', async (_e, provider) => {
  await signin.signOut(provider);
  loginCache[provider] = await signin.status(provider);
  return loginCache[provider];
});

ipcMain.handle('keys:set', (_e, name, value) => { setKey(name, value); return keyHint(name); });

let openRouterCache = { at: 0, models: [] };
ipcMain.handle('openrouter:models', async () => {
  if (Date.now() - openRouterCache.at < 6 * 3600e3 && openRouterCache.models.length) return openRouterCache.models;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(10000) });
    const data = (await res.json()).data || [];
    openRouterCache = {
      at: Date.now(),
      models: data.filter(m => (m.supported_parameters || []).includes('tools')).map(m => ({ id: m.id, name: m.name })),
    };
  } catch {}
  return openRouterCache.models;
});

// ---------- IPC: settings, usage, memory ----------

const EDITABLE = ['ollamaUrl', 'localEngine', 'localContext', 'localThinking', 'visionModel', 'custom', 'extraModels', 'favorites', 'defaultPermission', 'budgets', 'stopAtBudget', 'showUsageMeter', 'memory', 'teams', 'notifications'];

ipcMain.handle('settings:get', () => {
  const out = Object.fromEntries(EDITABLE.map(k => [k, settings[k]]));
  out.groups = settings.groups;
  out.paths = { projects: PROJECTS_DIR, ...memory.FILES };
  return out;
});

ipcMain.handle('settings:set', (_e, patch) => {
  for (const k of EDITABLE) if (k in patch) settings[k] = patch[k];
  if ('ollamaUrl' in patch) settings.ollamaUrl = (patch.ollamaUrl || '').trim().replace(/\/+$/, '') || 'http://localhost:11434';
  saveSettings();
});

ipcMain.handle('usage:get', (_e, opts) => usage.getUsage(opts));

ipcMain.handle('memory:get', () => ({ instructions: memory.readFile('instructions'), memory: memory.readFile('memory'), files: memory.FILES }));
ipcMain.handle('memory:set', (_e, kind, text) => memory.writeFile(kind, text));
ipcMain.handle('memory:compress', (_e, kind, model) => memory.compress(kind, model));
ipcMain.handle('memory:saveCompressed', (_e, kind, text) => memory.saveWithBackup(kind, text));
ipcMain.handle('memory:open', (_e, kind) => shell.openPath(memory.FILES[kind]));

ipcMain.handle('guides:list', () => guides.list());
ipcMain.handle('guides:get', (_e, name) => guides.read(name));
ipcMain.handle('guides:set', (_e, name, text) => guides.write(name, text));
ipcMain.handle('guides:open', () => shell.openPath(guides.GUIDES_DIR));
// ---------- IPC: skills and libraries ----------

ipcMain.handle('skills:list', () => skills.list().map(({ dir, ...s }) => s));
ipcMain.handle('skills:find', (_e, url) => skills.findOnGitHub(url));
ipcMain.handle('skills:install', (_e, repo, picks) => skills.installFromGitHub(repo, picks));
ipcMain.handle('skills:importFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Pick a skill folder (or a folder of skills)', properties: ['openDirectory'] });
  return r.canceled ? null : skills.importFolder(r.filePaths[0]);
});
ipcMain.handle('skills:setEnabled', (_e, name, on) => skills.setEnabled(name, on));
ipcMain.handle('skills:remove', (_e, name) => skills.remove(name));
ipcMain.handle('skills:get', (_e, name) => skills.read(name));
ipcMain.handle('skills:save', (_e, data) => {
  try {
    return { name: skills.save(data) };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('skills:decide', (_e, chatId, index, decision, edited) => decideSkill(chatId, index, decision, edited));

// An AI's skill proposal in a chat: approve it (maybe after editing it) or decline it.
function decideSkill(chatId, index, decision, edited) {
  const chat = loadChat(chatId);
  const it = chat?.items[index];
  if (it?.name !== 'SkillProposal' || it.status !== 'pending') return { error: 'That proposal was already decided.' };
  if (decision === 'decline') {
    patchItem(chat, index, { status: 'denied', result: 'You declined this skill.' });
    noteForAI(chat, `The user declined your proposed skill "${it.input.name}".`);
    return { ok: true };
  }
  try {
    const data = edited || it.input;
    const name = skills.save({ name: data.name, description: data.description, body: data.body, source: `Proposed by ${it.agent && it.agent !== 'Lead' ? it.agent : PROVIDERS[it.by]?.label || 'an AI'} in "${chat.title}"` });
    patchItem(chat, index, { status: 'done', input: { ...it.input, ...data, name }, result: `Saved as the skill "${name}". Every AI can use it in new chats.` });
    noteForAI(chat, `The user approved your proposed skill "${name}"${edited ? ' (after editing it)' : ''}. It's available in new chats.`);
    return { ok: true, name };
  } catch (err) {
    return { error: err.message };
  }
}
ipcMain.handle('skills:open', () => shell.openPath(skills.SKILLS_DIR));

ipcMain.handle('plugins:list', () => plugins.list());
ipcMain.handle('plugins:set', (_e, id, on) => plugins.setEnabled(String(id), !!on));
ipcMain.handle('plugins:reload', () => plugins.reload());
ipcMain.handle('plugins:examples', () => plugins.addExamples());
ipcMain.handle('plugins:open', () => shell.openPath(plugins.PLUGINS_DIR));
ipcMain.handle('plugins:setting', (_e, id, key, value) => plugins.setSetting(String(id), String(key), value));

// Plugins an AI wrote in this chat's project folder (the folder itself, or one inside it).
function pluginDrafts(chat) {
  if (!chat?.cwd) return [];
  let subs = [];
  try { subs = fs.readdirSync(chat.cwd, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch {}
  return ['', ...subs].filter(d => fs.existsSync(path.join(chat.cwd, d, 'plugin.json'))).slice(0, 10)
    .map(d => ({ folder: d, name: d || path.basename(chat.cwd) }));
}
ipcMain.handle('plugins:docs', () => path.join(APP_DIR, 'docs', 'PLUGINS.md'));
ipcMain.handle('plugins:drafts', (_e, chatId) => pluginDrafts(chatId && loadChat(chatId)));
ipcMain.handle('plugins:install', async (_e, chatId, folder) => {
  let from = null;
  if (typeof folder === 'string') {
    const chat = loadChat(chatId);
    if (pluginDrafts(chat).some(d => d.folder === folder)) from = path.join(chat.cwd, folder);
  } else {
    const r = await dialog.showOpenDialog(win, { title: 'Pick a plugin folder (it has a plugin.json)', properties: ['openDirectory'] });
    if (!r.canceled) from = r.filePaths[0];
  }
  if (!from) return { plugins: plugins.list() };
  try {
    const r = await plugins.install(from);
    return { ...r, plugins: plugins.list() };
  } catch (err) {
    return { error: err.message, plugins: plugins.list() };
  }
});

// Plugin tools for one turn. Claude asks permission through its own check; for Codex and Gemini, which
// run Dinos ASW's tools without asking, "approve" does the asking.
function pluginTools(chat, ctx) {
  const readOnlyTurn = ctx.permission === 'readonly' || ctx.noEdits;
  return plugins.tools().filter(t => t.readOnly || !readOnlyTurn).map(t => ({
    ...t,
    approve: async args => t.readOnly || ctx.permission === 'always' || ctx.permission === 'full'
      || ctx.askPermission(t.name, args, `plugin-${crypto.randomUUID()}`, ctx.signal),
    call: async args => {
      try {
        const out = await t.run(args || {}, { chatId: chat.id, cwd: chat.cwd });
        return { ok: true, text: typeof out === 'string' ? out : JSON.stringify(out ?? 'Done.') };
      } catch (err) {
        return { ok: false, text: String(err?.message || err) };
      }
    },
  }));
}

async function sendFromPlugin({ text, chatId } = {}) {
  const message = String(text || '').trim();
  if (!message) throw new Error('A message needs some text.');
  const chat = chatId && loadChat(chatId);
  if (chatId && !chat) throw new Error('There is no chat with that id.');
  // while an AI works, a message would join its turn with the chat's own permissions: wait instead
  if (chat && runs.has(chat.id)) throw new Error('That chat is busy. Try again when it has finished.');
  if (chat) chat.pluginText = message;
  const r = await sendToChat({ chatId: chat?.id || null, text: message, permission: chat ? undefined : 'readonly' });
  return { chatId: r.chatId };
}

// An AI's team proposal in a chat: approve it (this chat becomes a team chat, the AI leads) or decline it.
ipcMain.handle('teams:decide', (_e, chatId, index, decision) => {
  const chat = loadChat(chatId);
  const it = chat?.items[index];
  if (it?.name !== 'TeamProposal' || it.status !== 'pending') return { error: 'That proposal was already decided.' };
  if (decision === 'decline') {
    patchItem(chat, index, { status: 'denied', result: 'You declined this team.' });
    noteForAI(chat, `The user declined your proposed team "${it.input.name}". Carry on by yourself.`);
    return { ok: true };
  }
  const team = { id: crypto.randomUUID(), name: it.input.name, lead: it.input.lead, helpers: it.input.helpers };
  (settings.teams ||= []).push(team);
  saveSettings();
  chat.team = team.id;
  chat.model = team.lead;
  patchItem(chat, index, { status: 'done', result: `Team "${team.name}" created. This chat now uses it, with the lead AI handing work to ${team.helpers.map(h => h.name).join(', ')}.` });
  noteForAI(chat, `The user approved your team "${team.name}". This chat is now a team chat and you are the lead: you have the delegate tool and your helpers are ${team.helpers.map(h => h.name).join(', ')}. Carry on with what the user asked, handing the hands-on work to them.`);
  emit(chat.id, { kind: 'team', team, model: team.lead });
  return { ok: true, team };
});

ipcMain.handle('libs:status', () => ({ raylib: libs.raylib() }));
ipcMain.handle('libs:installRaylib', async () => {
  const r = await libs.installRaylib(msg => send('libs:progress', msg));
  return { raylib: r };
});

// ---------- IPC: local model manager ----------

ipcMain.handle('models:list', () => localModels.list());
ipcMain.handle('models:pull', async (_e, name) => {
  const model = String(name || '').trim();
  if (!/^[\w.\-/:]+$/.test(model)) return { error: 'That doesn\'t look like a model name (like qwen2.5-coder:14b).' };
  try {
    await localModels.pull(model, p => send('models:progress', { name: model, ...p }));
    send('models:progress', { name: model, done: true });
    return { ok: true };
  } catch (err) {
    send('models:progress', { name: model, error: err.message });
    return { error: err.message };
  }
});
ipcMain.handle('models:cancelPull', (_e, name) => localModels.cancelPull(name));
ipcMain.handle('models:delete', async (_e, name) => {
  try {
    await localModels.remove(name);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('toolchain:get', async (_e, { refresh = false } = {}) => {
  await (refresh ? toolchain.refresh() : toolchain.ready);
  return toolchain.describe();
});

// ---------- window ----------

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 820,
    minHeight: 560,
    title: 'Dinos ASW',
    icon: ICON,
    backgroundColor: '#14181a',
    show: false,
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  // so a pinned taskbar button relaunches Dinos ASW instead of bare Electron (when running from source)
  if (WIN) win.setAppDetails({
    appId: APP_ID,
    appIconPath: ICON,
    relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${APP_DIR}"`,
    relaunchDisplayName: 'Dinos ASW',
  });
  win.once('ready-to-show', () => win.show());
  // closing the window would end overnight work, so check first
  win.on('close', e => {
    if (![...runs.values()].some(r => r.overnight)) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Keep working', 'Stop and close'], defaultId: 0, cancelId: 0,
      title: 'Overnight work is running', message: 'Dinos ASW is working overnight. Closing it stops the work.',
      detail: 'You can minimize Dinos ASW instead; it keeps working in the background.',
    });
    if (choice === 0) e.preventDefault();
  });
  win.loadFile(path.join(APP_DIR, 'renderer', 'index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') {
      win.webContents.toggleDevTools();
    }
  });
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// ---------- phone access (lib/remote.mjs serves the phone; this is what it can see and do) ----------

const CLAUDE_CHOICES = [['', 'Default'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];

// What a new chat on the phone can use: teams, then every AI that's ready.
async function phoneModels() {
  if (!loginCache.sub) await refreshLogins();
  const out = (settings.teams || []).map(t => ({ value: t.lead, team: t.id, label: `Team: ${t.name}` }));
  if (loginCache.sub?.signedIn) out.push(...CLAUDE_CHOICES.map(([m, l]) => ({ value: `sub:${m}`, label: `Claude ${l}` })));
  if (keyHint('anthropic')) out.push(...CLAUDE_CHOICES.slice(1).map(([m, l]) => ({ value: `api:${m}`, label: `Claude API ${l}` })));
  if (loginCache.chatgpt?.signedIn) out.push({ value: 'chatgpt:', label: 'ChatGPT' });
  for (const a of settings.accounts || []) {
    if (!loginCache[a.id]?.signedIn) continue;
    if (a.base === 'sub') out.push(...CLAUDE_CHOICES.map(([m, l]) => ({ value: `${a.id}:${m}`, label: `Claude (${a.name}) ${l}` })));
    else out.push({ value: `${a.id}:`, label: `ChatGPT (${a.name})` });
  }
  if (keyHint('openai')) out.push({ value: 'openai:', label: 'OpenAI' });
  if (loginCache.agy?.signedIn) out.push({ value: 'agy:', label: 'Gemini (subscription)' });
  if (keyHint('gemini') && NODE_EXE) out.push({ value: 'gemini:', label: 'Gemini' });
  if (keyHint('openrouter')) out.push(...(settings.favorites?.openrouter || []).map(id => ({ value: `openrouter:${id}`, label: `OpenRouter ${id}` })));
  for (const m of (await ollamaModels()).models) if (m.tools) out.push({ value: `local:${m.name}`, label: `Local ${m.name.replace(/:latest$/, '')}` });
  return out;
}

// Long file contents and outputs are cut down for the phone's screen (and its data plan).
function forPhone(item) {
  const cut = (s, n) => (typeof s === 'string' && s.length > n ? `${s.slice(0, n)}\n… (more on the PC)` : s);
  const tail = (s, n) => (typeof s === 'string' && s.length > n ? `…\n${s.slice(-n)}` : s);
  const out = { ...item, result: cut(item.result, 3000), text: cut(item.text, 20000) };
  if (item.files) out.files = item.files.map(f => ({ name: f.name, kind: f.kind }));   // fetched by number, no PC paths
  if (item.input) out.input = { ...item.input, content: tail(item.input.content, 3000), old_string: cut(item.input.old_string, 1500), new_string: cut(item.input.new_string, 1500), body: cut(item.input.body, 6000) };
  return out;
}

const phoneApi = {
  state: async () => ({
    version: app.getVersion(),
    // hidden folders and what's in them stay off the phone too
    folders: (settings.groups || []).filter(g => !g.hidden).map(g => ({ id: g.id, name: g.name })),
    chats: listChats().filter(c => !c.hidden && !(settings.groups || []).some(g => g.hidden && g.id === c.groupId)).slice(0, 80),
    models: await phoneModels(),
    defaultPermission: settings.defaultPermission,
  }),
  // an attached file (n), or the picture or video a tool step worked on; only from the chat's own folder
  media: (id, index, n) => {
    const chat = loadChat(id);
    const it = chat?.items[index];
    const named = n === null ? it?.type === 'tool' && it.input?.file_path : it?.files?.[n]?.file;
    if (!named) return null;
    try {
      const file = fs.realpathSync(path.resolve(chat.cwd, named));
      return file.startsWith(fs.realpathSync(chat.cwd) + path.sep) ? file : null;
    } catch { return null; }
  },
  chat: id => {
    const chat = loadChat(id);
    if (!chat) return { error: 'That chat is gone.' };
    const offset = Math.max(0, chat.items.length - 150);   // the latest part of a long chat
    return {
      id: chat.id, title: chat.title, model: chat.model, team: teams.teamFor(chat)?.name || null, permission: chat.permission,
      folder: path.basename(chat.cwd), running: runs.has(id), activity: activityList(id), offset, items: chat.items.slice(offset).map(forPhone),
    };
  },
  actions: {
    send: async b => {
      const text = String(b.text || '').trim();
      if (!text) return { error: 'Type a message first.' };
      // a phone can never give an AI full access: not for a new chat, and not by writing to a full one
      const wanted = PERMISSIONS.includes(b.permission) ? b.permission : settings.defaultPermission;
      const busy = b.chatId && runs.get(b.chatId);
      if (busy && !busy.noFull && loadChat(b.chatId)?.permission === 'full') return { error: 'This chat is working with full access, which a phone can\'t add to. Wait until it finishes.' };
      const r = await sendToChat({ chatId: b.chatId || null, text, model: b.model || undefined, team: b.chatId ? undefined : b.team || null, permission: b.permission || !b.chatId ? limit(wanted, true) : undefined, fromPhone: true });
      return { chatId: r.chatId, queued: !!r.queued };
    },
    stop: b => { runs.get(b.chatId)?.abort.abort(); },
    // "always allow" would widen the chat for good: from a phone it allows this one step
    perm: b => respondPermission(b.reqId, ['allow', 'always'].includes(b.decision) ? 'allow' : 'deny'),
    skill: b => decideSkill(b.chatId, Number(b.index), b.decision === 'approve' ? 'approve' : 'decline'),
    undo: b => undoChat(b.chatId, Number(b.index)),
    redo: b => redoChat(b.chatId, Number(b.index)),
  },
};

ipcMain.handle('remote:get', () => remote.status());
ipcMain.handle('remote:set', (_e, patch) => { remote.configure(patch); return remote.status(); });
ipcMain.handle('remote:reset', () => { remote.resetKey(); return remote.status(); });

// ---------- version and updates ----------

ipcMain.handle('app:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, homepage: PKG.homepage }));
ipcMain.handle('update:get', () => updater.getStatus());
ipcMain.handle('update:check', () => updater.check());
// restarting stops whatever the AIs are doing, so the window asks first
ipcMain.handle('update:install', () => updater.install());

app.whenReady().then(() => {
  createWindow();
  updater.start(status => send('update:status', status));
  remote.init(phoneApi, () => send('remote:changed'));
  usage.refreshAgyLimits().then(() => send('usage:changed'));
  plugins.init({
    sendMessage: sendFromPlugin,
    changed: () => send('plugins:changed'),
    listChats: () => listChats().map(c => ({ id: c.id, title: c.title, model: c.model, updatedAt: c.updatedAt })),
  });
});
app.on('window-all-closed', () => app.quit());
