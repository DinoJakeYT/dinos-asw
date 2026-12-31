// Desktop control and voice inside the app: the windows the user controls them with, and what joins the
// session (session.mjs) and the microphone (voice.mjs) to chats. main.mjs only calls in here.
import { app, BrowserWindow, ipcMain, screen, globalShortcut } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startBridge } from './bridge.mjs';
import { createSession, sessionNote } from './session.mjs';
import { createVoice } from './voice.mjs';
import { createSimBridge } from './sim.mjs';
import { support, destination } from './providers.mjs';
import { APP_DIR, PROVIDERS, parseModel, engineFor, settings, saveSettings } from '../config.mjs';
import { modelCaps } from '../vision.mjs';

export const STOP_KEYS = 'Control+Alt+Q';
const UI = path.join(APP_DIR, 'renderer', 'desktop');
const PRELOAD = fileURLToPath(new URL('../../preload-bar.cjs', import.meta.url));
// a pretend desktop instead of the real one, for trying things out: nothing on the PC is moved
const SIMULATED = () => process.env.DINOS_DESKTOP_SIMULATED === '1';

let host = null;      // { window(), sendToChat, interrupt(chatId), stopChat(chatId), isRunning(chatId), emit(channel, data) }
let desktop = null;   // { session, bridge, renderer, chatId, model, note }
let voice = null;
let target = null;    // { chatId, model, team, permission }: where spoken words go
let bar = null;       // Raptor's badge at the top of the screen: talk or type, allow, stop
let cursor = null;    // Raptor's own pointer
let cursorAt = null;
let reply = { text: '', chatId: null };
let typing = false;
let hideSaid = null;
const overlays = new Map();   // one drawing window per display, holding Raptor's notes
let starting = false;

const micState = () => (voice ? voice.state : 'off');
let micLast = '';

export function status() {
  return {
    desktop: desktop ? { ...desktop.session.info(), chatId: desktop.chatId, simulated: SIMULATED() } : null,
    mic: micState(), heard: micLast, stopKeys: 'Ctrl+Alt+Q', reply: reply.text,
  };
}

function changed() {
  const s = status();
  host?.emit('desktop:state', s);
  drawBar(s);
  const on = (desktop && desktop.session.state !== 'stopped') || micState() !== 'off';
  if (on && !globalShortcut.isRegistered(STOP_KEYS)) globalShortcut.register(STOP_KEYS, () => stopEverything('Stopped with Ctrl+Alt+Q'));
  if (!on && globalShortcut.isRegistered(STOP_KEYS)) globalShortcut.unregister(STOP_KEYS);
}

// ---------- the badge: always on top, takes the keyboard only while typed in, left out of screenshots ----------

function drawBar(s) {
  const wanted = (s.desktop && s.desktop.state !== 'stopped') || s.mic !== 'off';
  if (!wanted) {
    bar?.destroy();
    bar = null;
    cursor?.destroy();
    cursor = cursorAt = null;
    reply = { text: '', chatId: null };
    return;
  }
  // Raptor's pointer is on screen the whole time it is on, resting wherever it last acted
  if (s.desktop && s.desktop.state !== 'stopped') showPointer();
  else { cursor?.destroy(); cursor = cursorAt = null; }
  if (!bar || bar.isDestroyed()) {
    const area = screen.getPrimaryDisplay().workArea;
    bar = new BrowserWindow({
      width: 200, height: 90, x: area.x + Math.round((area.width - 200) / 2), y: area.y + 4, frame: false, transparent: true, resizable: false, focusable: false,
      skipTaskbar: true, show: false, hasShadow: false, webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true },
    });
    bar.setAlwaysOnTop(true, 'screen-saver');
    bar.setContentProtection(true);
    bar.on('moved', ignoreBar);
    // losing the keyboard for a moment (Raptor taking its turn) isn't the user leaving the box
    bar.on('blur', () => setTimeout(() => { if (bar && !bar.isDestroyed() && !bar.isFocused()) setTyping(false); }, 4000));
    bar.on('closed', () => { bar = null; });
    bar.loadFile(path.join(UI, 'bar.html'));
    bar.once('ready-to-show', () => { bar?.showInactive(); ignoreBar(); bar?.webContents.send('bar:state', status()); });
  } else {
    bar.webContents.send('bar:state', s);
  }
}

// only as big as what it shows (so it covers nothing else), growing evenly to both sides and downwards
function setSize(width, height) {
  if (!bar || bar.isDestroyed()) return;
  const w = Math.min(420, Math.max(80, Math.ceil(Number(width) || 0)));
  const h = Math.min(420, Math.max(60, Math.ceil(Number(height) || 0)));
  const b = bar.getBounds();
  if (b.width === w && b.height === h) return;
  bar.setBounds({ x: b.x + Math.round((b.width - w) / 2), y: b.y, width: w, height: h });
  ignoreBar();
}

function setTyping(on) {
  typing = !!on;
  if (!bar || bar.isDestroyed()) return;
  bar.setFocusable(typing);
  if (typing) bar.focus();
}

// clicks on the badge are the user running the session, not interrupting it
function ignoreBar() {
  if (!desktop?.bridge || !bar || bar.isDestroyed()) return;
  const b = bar.getBounds();
  const r = screen.dipToScreenRect ? screen.dipToScreenRect(bar, b) : b;
  desktop.bridge.request('ignore', { rects: [r] }).catch(() => {});
}

// what Raptor writes in its chat also shows beside its pointer, over whatever the user has open
export function said(chatId, text) {
  if (!bar || chatId !== (desktop?.chatId || target?.chatId)) return;
  reply = { chatId, text: String(text).slice(-600) };
  bar.webContents.send('bar:state', status());
  speak();
}

// ---------- Raptor's own pointer: stays on screen, glides to where it is about to act, speaks from there ----------

const POINTER = { width: 340, height: 190 };

// the window hangs off the pointer's tip toward the middle of the screen, so the bubble is never cut off
function placePointer(at) {
  if (!cursor || cursor.isDestroyed()) return;
  const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) });
  const left = at.x + POINTER.width > workArea.x + workArea.width;
  const up = at.y + POINTER.height > workArea.y + workArea.height;
  cursor.setBounds({ x: Math.round(left ? at.x - POINTER.width : at.x), y: Math.round(up ? at.y - POINTER.height : at.y), ...POINTER });
  cursor.webContents.executeJavaScript(`document.body.className = '${[left && 'left', up && 'up'].filter(Boolean).join(' ')}'`).catch(() => {});
}

function showPointer() {
  if (cursor && !cursor.isDestroyed()) return;
  const { workArea } = screen.getPrimaryDisplay();
  cursorAt = { x: workArea.x + Math.round(workArea.width / 2), y: workArea.y + Math.round(workArea.height / 3) };
  const win = new BrowserWindow({
    ...POINTER, x: cursorAt.x, y: cursorAt.y, frame: false, transparent: true, focusable: false, skipTaskbar: true, show: false, hasShadow: false, resizable: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  cursor = win;
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  win.loadFile(path.join(UI, 'cursor.html')).then(() => { if (cursor === win && !win.isDestroyed()) { win.showInactive(); placePointer(cursorAt); dressPointer(); } }).catch(() => {});
}

// the pointer, bubble and name tag the model in use made for itself (Settings → Looks)
function dressPointer() {
  if (!cursor || cursor.isDestroyed()) return;
  const data = JSON.stringify(host.look?.(desktop?.model) || {});
  if (cursor.dressed === data) return;
  cursor.dressed = data;
  cursor.webContents.executeJavaScript(`(look => {
    const me = document.getElementById('me'), tag = document.getElementById('name');
    window.plain ||= me.innerHTML;
    if (look.pointer) {
      const img = new Image(32, 36);
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(look.pointer);
      me.replaceChildren(img);
    } else me.innerHTML = window.plain;
    tag.textContent = look.name || 'Raptor';
    let style = document.getElementById('look');
    if (!style) document.head.append(style = Object.assign(document.createElement('style'), { id: 'look' }));
    style.textContent = look.css || '';
  })(${data})`).catch(() => { cursor.dressed = null; });
}
export const lookChanged = () => dressPointer();

// the last thing it said, short enough to read at a glance, then out of the way
function speak() {
  if (!cursor || cursor.isDestroyed()) return;
  dressPointer();
  let text = reply.text.replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim();
  if (text.length > 150) text = `${text.slice(0, 147)}…`;
  cursor.webContents.executeJavaScript(`(say => { say.textContent = ${JSON.stringify(text)}; say.classList.toggle('on', ${!!text}); })(document.getElementById('say'))`).catch(() => {});
  clearTimeout(hideSaid);
  hideSaid = setTimeout(() => cursor && !cursor.isDestroyed() && cursor.webContents.executeJavaScript(`document.getElementById('say').classList.remove('on')`).catch(() => {}), 9000);
}

async function movePointer(point) {
  if (SIMULATED()) return;
  showPointer();
  dressPointer();
  const to = screen.screenToDipPoint ? screen.screenToDipPoint(point) : point;
  const from = cursorAt || to;
  cursorAt = to;
  for (let i = 1; i <= 14; i++) {
    const t = 1 - (1 - i / 14) ** 3;   // slows down as it arrives
    placePointer({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    await new Promise(r => setTimeout(r, 16));
  }
}

async function draw({ display, screen: area, shapes }) {
  let o = overlays.get(display);
  if (!shapes.length) {
    overlays.delete(display);
    if (o && !o.win.isDestroyed()) o.win.destroy();
    return;
  }
  if (!o || o.win.isDestroyed()) {
    const dip = screen.screenToDipRect ? screen.screenToDipRect(null, area) : area;
    const win = new BrowserWindow({
      ...dip, frame: false, transparent: true, focusable: false, skipTaskbar: true, show: false, hasShadow: false, resizable: false,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setContentProtection(true);
    o = { win, loaded: win.loadFile(path.join(UI, 'overlay.html')) };
    overlays.set(display, o);
  }
  o.data = JSON.stringify({ shapes, width: area.width, height: area.height });
  await o.loaded;
  if (o.win.isDestroyed()) return;
  await o.win.webContents.executeJavaScript(`render(${o.data})`);
  o.win.showInactive();
}
const clearOverlays = () => { for (const { win } of overlays.values()) if (!win.isDestroyed()) win.destroy(); overlays.clear(); };

// ---------- desktop control ----------

async function describeModel(value) {
  const { provider, model } = parseModel(value);
  const engine = engineFor(provider);
  const caps = provider === 'local' ? await modelCaps(model) : null;
  const label = PROVIDERS[provider].label;
  return { provider, model, engine, label, ...support({ provider, engine, model, caps }), ...destination({ provider, engine, label }) };
}

async function startDesktop({ chatId = null, model, review = 'all', consent = false } = {}) {
  if (process.platform !== 'win32') return { error: 'Desktop control works on Windows only for now.' };
  if (consent !== true) return { error: 'Desktop control has to be switched on by you, after reading what it sends.' };
  if (starting || (desktop && desktop.session.state !== 'stopped')) return { error: 'Desktop control is already on.' };
  const info = await describeModel(model);
  if (!info.ok) return { error: info.reason };
  starting = true;
  try {
    const current = { chatId, model, renderer: null, bridge: null, session: null };
    const onExit = () => current.session?.stop('The Windows helper stopped');
    const onEvent = e => {
      if (e.event !== 'user') return;
      if (typing) return;   // typing into the bubble is talking to it, not getting in its way
      current.session?.userInput(e.kind);
    };
    if (SIMULATED()) {
      current.renderer = await startBridge({ dryRun: true });
      current.bridge = createSimBridge({ render: (width, height, shapes) => current.renderer.request('render', { width, height, shapes }) });
    } else {
      current.bridge = await startBridge({ onEvent, onExit, timeoutMs: 15000 });
    }
    current.session = createSession({
      bridge: current.bridge, review,
      ownMouse: true, mouseOnly: true, pointer: point => movePointer(point).catch(() => {}),
      ownPids: () => [process.pid, ...app.getAppMetrics().map(m => m.pid)],
      onChange: s => {
        if (s.state === 'stopped') {
          clearOverlays();
          current.bridge.close();
          current.renderer?.close();
          host.emit('desktop:ended', { why: s.why });
        }
        if (desktop === current) changed();
      },
    });
    desktop = current;
    settings.desktopReview = review;
    saveSettings();
    changed();
    return { ok: true, note: info.note };
  } catch (err) {
    return { error: err.message };
  } finally {
    starting = false;
  }
}

export async function stopEverything(reason = 'Stopped') {
  voice?.stop(reason);
  const chatId = desktop?.chatId || target?.chatId;
  if (desktop) await desktop.session.stop(reason);
  if (chatId) host?.stopChat(chatId);
  changed();
}

// ---------- what main.mjs calls around a turn ----------

// The desktop tools for this turn ([] unless this chat has desktop control), and what the AI is told.
export function forTurn({ chatId, modelValue, allowed, signal }) {
  const none = { tools: [], note: '' };
  if (!desktop || desktop.session.state === 'stopped' || !allowed) return none;
  // one of Raptor's chats at a time: it moves to another once the last one has stopped working
  if (desktop.chatId && desktop.chatId !== chatId && host.isRunning(desktop.chatId)) return none;
  desktop.chatId = chatId;
  if (modelValue !== desktop.model) {
    // another model hasn't been agreed to: the notice named where screenshots go
    desktop.session.stop('The model changed. Switch desktop control on again for the new one');
    return none;
  }
  const current = desktop;
  current.session.turnStarted();
  const tools = current.session.tools({ draw: SIMULATED() ? null : draw });
  // a turn that was stopped or replaced may still be winding down: it gets nothing more done
  const live = t => ({ ...t, selfApproving: true, call: args => (signal?.aborted ? { ok: false, text: 'This turn was stopped.' } : t.call(args)) });
  return { tools: tools.map(live), note: sessionNote };
}

export async function turnEnded(chatId) {
  if (desktop?.chatId !== chatId) return;
  await desktop.session.turnEnded();
}
export const chatStopped = chatId => { if (desktop?.chatId === chatId) desktop.session.redirect(); };

// ---------- voice ----------

async function heard(what) {
  const s = desktop?.session;
  if (what.kind === 'mute') voice.mute();
  else if (what.kind === 'unlisten') voice.stop('You said "stop listening"');
  else if (what.kind === 'pause') s?.pause('You said "pause"');
  else if (what.kind === 'resume') s?.resume();
  else if (what.kind === 'stop') {
    const chatId = desktop?.chatId || target?.chatId;
    await s?.stop('You said "stop"');
    if (chatId) host.stopChat(chatId);
  } else if (what.kind === 'say') {
    // a new instruction. Claude and local models read it at their next step, so what they are doing carries on;
    // the others have to be restarted, so they let go of everything first
    const chatId = (s && s.state !== 'stopped' && desktop.chatId) || target?.chatId || null;
    if (s && s.state !== 'stopped' && !(chatId && host.steers(chatId))) await s.redirect();
    const raptor = !!target?.desktop || (!!s && s.state !== 'stopped');
    reply = { chatId, text: '' };
    const r = await host.sendToChat({ chatId, text: what.text, ...(chatId ? {} : { model: target?.model || desktop?.model, team: target?.team, permission: target?.permission, desktop: raptor }) });
    if (r?.error) { micLast = r.error; return changed(); }
    if (target) target.chatId ||= r.chatId;
    if (desktop) desktop.chatId ||= r.chatId;
    if (r.queued && !host.steers(r.chatId)) host.interrupt(r.chatId);
    if (!chatId) host.emit('desktop:chat', { chatId: r.chatId });
  }
}

async function voiceCommand(action, args = {}) {
  voice ||= createVoice({
    wav: SIMULATED() ? process.env.DINOS_VOICE_WAV || '' : '',
    start: options => startBridge(options),
    onSpeech: what => heard(what).catch(err => { micLast = err.message; changed(); }),
    onHearing: on => (on ? desktop?.session.hearing() : desktop?.session.heard()),
    onChange: v => { micLast = v.last; changed(); },
  });
  try {
    if (action === 'start') { target = args; await voice.start(); }
    else if (action === 'mute') voice.mute();
    else if (action === 'unmute') await voice.unmute();
    else if (action === 'stop') voice.stop();
  } catch (err) {
    micLast = err.message;
    changed();
    return { error: err.message };
  }
  return { ok: true };
}

// ---------- IPC ----------

export function init(appHost) {
  host = appHost;
  ipcMain.handle('desktop:status', () => ({ ...status(), review: settings.desktopReview || 'all' }));
  ipcMain.handle('desktop:info', (_e, model) => describeModel(model));
  ipcMain.handle('desktop:start', (_e, args) => startDesktop(args));
  ipcMain.handle('desktop:voice', (_e, action, args) => voiceCommand(action, args));
  ipcMain.handle('desktop:target', (_e, t) => { target = t; });
  // from the bubble
  ipcMain.handle('desktop:say', (_e, text) => {
    const said = String(text || '').trim().slice(0, 2000);
    return said ? heard({ kind: 'say', text: said }) : null;
  });
  ipcMain.handle('desktop:typing', (_e, on) => setTyping(on));
  ipcMain.handle('desktop:size', (_e, w, h) => setSize(w, h));
  // from the app window and from the control bar
  ipcMain.handle('desktop:control', async (_e, action, id) => {
    const s = desktop?.session;
    if (action === 'pause') s?.pause('You paused it');
    else if (action === 'resume') s?.resume();
    else if (action === 'stop') {
      const chatId = desktop?.chatId;
      await s?.stop('You stopped it');
      if (chatId) host.stopChat(chatId);
    } else if (action === 'allow' || action === 'deny') s?.decide(id, action === 'allow');
    else if (['mute', 'unmute', 'stopListening'].includes(action)) await voiceCommand(action === 'stopListening' ? 'stop' : action);
    changed();
  });
  app.on('will-quit', () => {
    voice?.stop();
    desktop?.session.stop('Dinos ASW closed');
    desktop?.bridge.close();   // closing the pipe releases anything held
    globalShortcut.unregisterAll();
  });
}
