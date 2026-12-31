// Paths, settings, encrypted API keys and the list of AI providers.
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

app.setName('Dinos ASW');

// The app used to be called Hatch: move its data (chats, settings, saved keys) over on first start.
// If the folder can't be moved (the old app is still open), keep using it where it is.
const OLD_DATA = path.join(app.getPath('appData'), 'Hatch');
const NEW_DATA = path.join(app.getPath('appData'), 'Dinos ASW');
if (!fs.existsSync(path.join(NEW_DATA, 'settings.json')) && fs.existsSync(path.join(OLD_DATA, 'settings.json'))) {
  try {
    if (fs.existsSync(NEW_DATA)) fs.rmdirSync(NEW_DATA);   // only succeeds when it's empty
    fs.renameSync(OLD_DATA, NEW_DATA);
  } catch {
    app.setPath('userData', OLD_DATA);
  }
}
export const DATA_DIR = app.getPath('userData');
export const CHATS_DIR = path.join(DATA_DIR, 'chats');
// existing projects stay where they are: chats and AI sessions point at these paths
const OLD_PROJECTS = path.join(app.getPath('documents'), 'Hatch Projects');
export const PROJECTS_DIR = fs.existsSync(OLD_PROJECTS) ? OLD_PROJECTS : path.join(app.getPath('documents'), 'Dinos ASW Projects');
export const WIN = process.platform === 'win32';
export const ICON = path.join(APP_DIR, 'assets', WIN ? 'hatch.ico' : 'logo-256.png');
const exeName = name => (WIN ? `${name}.exe` : name);

// Started from a menu, Linux apps don't get the PATH a terminal has, so tools installed with nvm and
// the like go unnoticed: take it from the user's login shell.
if (process.platform === 'linux') {
  try {
    const out = execFileSync(process.env.SHELL || '/bin/bash', ['-ilc', 'printf "__PATH__%s__END__" "$PATH"'],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const found = /__PATH__(.+)__END__/.exec(out)?.[1];
    if (found) process.env.PATH = found;
  } catch {}
}

// full path of a program on PATH, or null
export function which(name) {
  try {
    const lines = execFileSync(WIN ? 'where.exe' : 'which', [name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return (WIN ? lines.find(l => /\.exe$/i.test(l)) : lines[0]) || null;
  } catch {
    return null;
  }
}

// Claude Code: the one installed on this PC, or else the copy that comes with the Agent SDK
const SDK_CLAUDE = path.join(APP_DIR, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, exeName('claude'));
export const CLAUDE_EXE = [path.join(os.homedir(), '.local', 'bin', exeName('claude')), SDK_CLAUDE].find(p => fs.existsSync(p)) || SDK_CLAUDE;
const CODEX_TARGET = WIN ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`
  : process.platform === 'darwin' ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`
    : `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-musl`;
const BUNDLED_CODEX = path.join(APP_DIR, 'node_modules', '@openai', `codex-${process.platform}-${process.arch}`, 'vendor',
  CODEX_TARGET, 'bin', exeName('codex'));

// OpenAI only offers its newest models to a new enough Codex. The ChatGPT app on this PC keeps its own
// copy up to date, so that one is used when it's newer than the one that came with Dinos ASW.
function newestCodex() {
  const bin = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  if (!WIN || !process.env.LOCALAPPDATA || !fs.existsSync(bin)) return BUNDLED_CODEX;
  const version = exe => {
    try { return /(\d+)\.(\d+)\.(\d+)/.exec(execFileSync(exe, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true })).slice(1).map(Number); } catch { return null; }
  };
  const newer = (a, b) => a.map((n, i) => n - b[i]).find(d => d) > 0;
  let best = BUNDLED_CODEX, have = version(BUNDLED_CODEX) || [0, 0, 0];
  for (const dir of fs.readdirSync(bin)) {
    const exe = path.join(bin, dir, 'codex.exe');
    const v = fs.existsSync(exe) && version(exe);
    if (v && newer(v, have)) { best = exe; have = v; }
  }
  return best;
}
export const CODEX_EXE = newestCodex();
export const GEMINI_JS = path.join(APP_DIR, 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');

// Antigravity CLI (`agy`): Google's replacement for the Gemini CLI, signed in with a Google AI plan.
// Dinos ASW doesn't bundle it: it uses the copy installed on this PC, looked up each time so a fresh install is noticed.
export function findAgy() {
  const here = WIN
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')
    : path.join(os.homedir(), '.local', 'bin', 'agy');
  return fs.existsSync(here) ? here : which('agy');
}

// Gemini CLI needs a real Node.js (Electron's built-in one confuses its argument parser)
export const NODE_EXE = which('node');

fs.mkdirSync(CHATS_DIR, { recursive: true });

// ---------- providers ----------
// A chat's model is stored as "provider:model", e.g. "sub:opus", "chatgpt:", "local:glm-4.7-flash:latest".

export const PROVIDERS = {
  sub: { engine: 'claude', label: 'Claude', sub: 'Subscription', login: true },
  api: { engine: 'claude', label: 'Claude', sub: 'API key', key: 'anthropic' },
  chatgpt: { engine: 'codex', label: 'ChatGPT', sub: 'Sign-in', login: true },
  openai: { engine: 'codex', label: 'OpenAI', sub: 'API key', key: 'openai' },
  agy: { engine: 'agy', label: 'Gemini', sub: 'Subscription', login: true },
  gemini: { engine: 'gemini', label: 'Gemini', sub: 'API key', key: 'gemini' },
  openrouter: { engine: 'claude', label: 'OpenRouter', sub: 'API key', key: 'openrouter' },
  custom: { engine: 'claude', label: 'Custom', sub: 'API', key: 'custom' },
  local: { engine: 'local', label: 'Local', sub: 'Ollama' },
};

// Local models normally use Dinos ASW's own simple tools; big ones can use Claude Code's instead.
export function engineFor(provider) {
  if (provider === 'local' && settings.localEngine === 'claude') return 'claude';
  return PROVIDERS[provider].engine;
}

export const PERMISSIONS = ['ask', 'edits', 'always', 'full', 'readonly'];

export function parseModel(value) {
  const v = value || '';
  const i = v.indexOf(':');
  if (i < 0 || !PROVIDERS[v.slice(0, i)]) return { provider: 'sub', model: v };
  return { provider: v.slice(0, i), model: v.slice(i + 1) };
}

// ---------- settings ----------

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export const settings = {
  ollamaUrl: 'http://localhost:11434',
  localEngine: 'hatch',                       // 'hatch' (simple tools) or 'claude' (Claude Code tools)
  localContext: 32768,
  localThinking: 'auto',                      // 'auto' (think when working alone, not as a helper), 'on', 'off'
  visionModel: '',                            // local model that describes screenshots ('' = first one with vision)
  keys: {},                                 // provider key name -> encrypted base64
  custom: { name: 'Custom', baseUrl: '', models: '' },
  extraModels: { chatgpt: '', openai: '', gemini: '', agy: '' },
  accounts: [],                             // extra sign-ins of the same AI: [{ id, base: 'sub'|'chatgpt', name }]
  plugins: {},                              // plugin folder name -> true when the user has turned it on
  favorites: { openrouter: [] },
  defaultPermission: 'edits',
  groups: [],                                 // [{ id, name, collapsed, hidden }]
  remote: { enabled: false, port: 7820 },     // phone access (lib/remote.mjs); its pairing key is kept with the API keys
  teams: null,                                // [{ id, name, lead, helpers: [{ name, model, role }] }] (null = never set up)
  budgets: { anthropic: 0, openrouter: 0 },   // monthly USD, 0 = no budget
  stopAtBudget: false,
  showUsageMeter: true,
  notifications: true,                        // desktop notifications while the window isn't in use
  identities: {},                             // "family/model" -> that model's own name, avatar and thinking
  looks: {},                                  // AI family -> the design it made for its messages and pictures
  carryOn: true,                              // when an AI hits its limit, another signed-in one takes over
  pluginSettings: {},                         // plugin id -> { key: value } (secrets are kept with the API keys)
  memory: { inlineLimit: 6000, autoCompress: false, compressAt: 8000, compressModel: '' },
};

try {
  const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  for (const [k, v] of Object.entries(saved)) {
    settings[k] = v && typeof v === 'object' && !Array.isArray(v) && settings[k] && typeof settings[k] === 'object'
      ? { ...settings[k], ...v } : v;
  }
} catch {}

// ---------- extra accounts ----------
// A second (third...) subscription of the same AI is a provider of its own, "sub_ab12" or "chatgpt_cd34",
// whose CLI keeps its sign-in and sessions in its own folder.

export const ACCOUNT_BASES = ['sub', 'chatgpt'];   // the CLIs that can keep separate sign-ins
export const baseOf = provider => PROVIDERS[provider]?.base || provider;
export const accountDir = id => path.join(DATA_DIR, 'accounts', id);

export function accountEnv(provider) {
  const p = PROVIDERS[provider];
  if (!p?.base) return {};
  const dir = accountDir(provider);
  fs.mkdirSync(dir, { recursive: true });
  return p.base === 'sub' ? { CLAUDE_CONFIG_DIR: dir } : { CODEX_HOME: dir };
}

export function syncAccounts() {
  for (const k of Object.keys(PROVIDERS)) if (PROVIDERS[k].base) delete PROVIDERS[k];
  for (const a of settings.accounts || []) {
    const base = PROVIDERS[a.base];
    if (!ACCOUNT_BASES.includes(a.base) || !/^[a-z]+_[a-z0-9]+$/.test(a.id)) continue;
    PROVIDERS[a.id] = { ...base, base: a.base, label: `${base.label} (${a.name})` };
  }
}
syncAccounts();

export function saveSettings() {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

export function getKey(name) {
  const enc = settings.keys[name];
  if (!enc) return null;
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
}

export function setKey(name, value) {
  const v = (value || '').trim();
  if (v && !safeStorage.isEncryptionAvailable()) throw new Error('There is no system keyring to encrypt the key with. On Linux, install GNOME Keyring or KWallet.');
  if (v) settings.keys[name] = safeStorage.encryptString(v).toString('base64');
  else delete settings.keys[name];
  saveSettings();
}

export function keyHint(name) {
  const k = getKey(name);
  return k ? k.slice(-4) : '';
}

// Base environment for every engine: anything inherited that could silently switch
// billing (API keys, base URLs) is removed; each engine adds back only what it needs.
export function cleanEnv() {
  const env = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'hatch/1.0.0' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY',
    'CODEX_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  return env;
}

// ---------- one-time move from the old "Claude2" app ----------

export function migrateFromClaude2() {
  const oldData = path.join(app.getPath('appData'), 'Claude2');
  const oldChats = path.join(oldData, 'chats');
  const oldProjects = path.join(app.getPath('documents'), 'Claude2 Projects');
  if (!fs.existsSync(oldChats) || fs.readdirSync(CHATS_DIR).length) return;

  if (fs.existsSync(oldProjects) && !fs.existsSync(PROJECTS_DIR)) fs.renameSync(oldProjects, PROJECTS_DIR);
  for (const f of fs.readdirSync(oldChats)) {
    if (!f.endsWith('.json')) continue;
    try {
      const chat = JSON.parse(fs.readFileSync(path.join(oldChats, f), 'utf8'));
      if (chat.cwd?.startsWith(oldProjects)) chat.cwd = PROJECTS_DIR + chat.cwd.slice(oldProjects.length);
      if (chat.sessionId) { chat.sessions = { claude: chat.sessionId }; delete chat.sessionId; }
      if (chat.model && !chat.model.includes(':')) chat.model = `sub:${chat.model}`;
      chat.permission = chat.autoApprove ? 'always' : 'edits';
      delete chat.autoApprove;
      fs.writeFileSync(path.join(CHATS_DIR, f), JSON.stringify(chat));
    } catch {}
  }
  try {
    const old = JSON.parse(fs.readFileSync(path.join(oldData, 'settings.json'), 'utf8'));
    if (old.ollamaUrl) { settings.ollamaUrl = old.ollamaUrl; saveSettings(); }
  } catch {}
}
