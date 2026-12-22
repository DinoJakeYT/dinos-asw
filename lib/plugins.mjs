// Plugins: folders in <data>/plugins that connect Dinos ASW to other applications. Each one has a
// plugin.json and a JavaScript module; the module gets a small API (tools for the AIs, chat events,
// sending messages). Plugins are ordinary programs with full access to this PC, so none runs until
// the user turns it on. See docs/PLUGINS.md.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_DIR, DATA_DIR, settings, saveSettings } from './config.mjs';

export const PLUGINS_DIR = path.join(DATA_DIR, 'plugins');
const EXAMPLES = path.join(APP_DIR, 'templates', 'plugins');

const loaded = new Map();   // id -> { tools, listeners, unload, error }
let host = null;            // what the app lets plugins do, given by main.mjs

function manifest(id) {
  const dir = path.join(PLUGINS_DIR, id);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  const main = path.resolve(dir, m.main || 'index.mjs');
  if (!main.startsWith(dir + path.sep)) throw new Error('"main" must be a file inside the plugin folder.');
  return { ...m, dir, file: main };
}

export function list() {
  let ids = [];
  try { ids = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch {}
  return ids.map(id => {
    let m = {};
    let error = '';
    try { m = manifest(id); } catch (err) { error = `plugin.json: ${err.message}`; }
    const live = loaded.get(id);
    return {
      id, name: m.name || id, description: m.description || '', version: m.version || '',
      enabled: !!settings.plugins[id], tools: live ? live.tools.map(t => t.name) : [], error: live?.error || error,
    };
  });
}

async function load(id) {
  const state = { tools: [], listeners: {}, cleanups: [], error: '' };
  loaded.set(id, state);
  try {
    if (!/^[\w-]+$/.test(id)) throw new Error('The folder name may only use letters, numbers, - and _.');
    const m = manifest(id);
    const storage = path.join(DATA_DIR, 'plugin-data', id);
    fs.mkdirSync(storage, { recursive: true });
    const api = {
      id,
      storageDir: storage,
      log: (...args) => console.log(`[plugin ${id}]`, ...args),
      registerTool({ name, description, parameters = {}, readOnly = false, run }) {
        if (!/^[\w-]+$/.test(name || '') || typeof run !== 'function') throw new Error('A tool needs a name (letters, numbers, - and _) and a run function.');
        const full = `plugin_${id}_${name}`.slice(0, 60);
        state.tools.push({ name: full, description: String(description || name), parameters, readOnly: !!readOnly, run });
      },
      on(event, fn) { (state.listeners[event] ||= []).push(fn); },
      onUnload(fn) { state.cleanups.push(fn); },
      sendMessage: args => host.sendMessage(args),
      listChats: () => host.listChats(),
    };
    // the query string makes "Reload" pick up edits to the main file
    const mod = await import(`${pathToFileURL(m.file).href}?v=${fs.statSync(m.file).mtimeMs}`);
    if (typeof mod.default !== 'function') throw new Error('The module must "export default" a function.');
    await mod.default(api);
  } catch (err) {
    state.error = String(err?.message || err);
    state.tools = [];
    console.error(`[plugin ${id}]`, err);
  }
}

async function unload(id) {
  const state = loaded.get(id);
  loaded.delete(id);
  for (const fn of state?.cleanups || []) {
    try { await fn(); } catch (err) { console.error(`[plugin ${id}]`, err); }
  }
}

export async function reload() {
  for (const id of [...loaded.keys()]) await unload(id);
  for (const p of list()) if (p.enabled) await load(p.id);
  return list();
}

export async function init(appHost) {
  host = appHost;
  fs.mkdirSync(PLUGINS_DIR, { recursive: true });
  await reload();
}

export async function setEnabled(id, on) {
  if (!list().some(p => p.id === id)) return list();
  if (on) settings.plugins[id] = true;
  else delete settings.plugins[id];
  saveSettings();
  await unload(id);
  if (on) await load(id);
  return list();
}

// Copies the example plugins that ship with the app into the plugins folder (never over existing ones).
export function addExamples() {
  for (const name of fs.readdirSync(EXAMPLES)) {
    const to = path.join(PLUGINS_DIR, name);
    if (!fs.existsSync(to)) fs.cpSync(path.join(EXAMPLES, name), to, { recursive: true });
  }
  return list();
}

export const tools = () => [...loaded.values()].flatMap(p => p.tools);

export function emit(event, data) {
  for (const [id, p] of loaded) {
    for (const fn of p.listeners[event] || []) {
      Promise.resolve().then(() => fn(data)).catch(err => console.error(`[plugin ${id}]`, err));
    }
  }
}
