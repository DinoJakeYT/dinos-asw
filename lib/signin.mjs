// Account sign-in for the subscription engines, shown in Dinos ASW's own window.
//   Claude  -> official `claude auth login` (Claude Pro/Max)
//   ChatGPT -> official `codex login` (ChatGPT Plus/Pro)
// Each CLI prints its sign-in link; we open it in a window of our own. Claude hands back a
// code on its callback page (we pass it to the CLI); Codex finishes on its own localhost callback.
import { app, BrowserWindow, shell } from 'electron';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_EXE, CODEX_EXE, ICON, cleanEnv, findAgy, accountEnv, baseOf, PROVIDERS, WIN } from './config.mjs';

const partitionFor = provider => (provider === baseOf(provider) ? 'persist:hatch-signin' : `persist:signin-${provider}`);

// Gemini -> official `agy login` (Google AI Pro/Ultra), from the Antigravity CLI installed on this PC.
// It opens your normal browser itself and finishes on its own localhost callback, so there is no window of ours.
const NOT_INSTALLED = 'The Antigravity CLI (agy) is not installed. Install it from antigravity.google, then sign in here.';

const FLOWS = {
  sub: {
    exe: CLAUDE_EXE,
    args: ['auth', 'login', '--claudeai'],
    urlRe: /https:\/\/\S+\/oauth\/authorize\?\S+/,
    env: () => ({ ...cleanEnv(), BROWSER: 'hatch-in-app-browser' }),   // no such program: the CLI prints the link instead
    codeFromUrl(u) {
      if (!u.pathname.startsWith('/oauth/code/callback')) return null;
      const code = u.searchParams.get('code');
      const state = u.searchParams.get('state');
      return code && state ? `${code}#${state}\n` : null;
    },
  },
  chatgpt: {
    exe: CODEX_EXE,
    args: ['login'],
    urlRe: /https:\/\/\S+\/oauth\/authorize\?\S+/,
    env: () => ({ ...cleanEnv(), BROWSER: 'hatch-in-app-browser' }),
    codeFromUrl: () => null,
  },
};

let active = null;   // { provider, proc, win, url, cancelled }

// Enough of the address to tell your accounts apart, not enough to read it off a screen share.
export function maskEmail(email) {
  const m = /^([^@\s]+)@[^@\s]*(\.[a-z0-9-]+)$/i.exec(String(email || '').trim());
  if (!m) return null;
  const [, user, end] = m;
  return `${user[0]}****${user.length > 2 ? user.at(-1) : ''}@***${end}`;
}

// ChatGPT's sign-in file holds a token that names the account
function codexEmail(env) {
  try {
    const auth = JSON.parse(fs.readFileSync(path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json'), 'utf8'));
    return JSON.parse(Buffer.from(auth.tokens.id_token.split('.')[1], 'base64url').toString('utf8')).email;
  } catch { return null; }
}

export function status(provider) {
  return new Promise(resolve => {
    const env = { ...cleanEnv(), ...accountEnv(provider) };
    if (baseOf(provider) === 'sub') {
      if (!fs.existsSync(CLAUDE_EXE)) return resolve({ signedIn: false, missing: 'Claude Code is not installed' });
      execFile(CLAUDE_EXE, ['auth', 'status'], { windowsHide: true, timeout: 20000, env }, (_e, out) => {
        try {
          const s = JSON.parse(out);
          resolve({ signedIn: !!s.loggedIn, plan: s.subscriptionType || null, email: s.loggedIn ? maskEmail(s.email) : null });
        } catch { resolve({ signedIn: false }); }
      });
    } else if (baseOf(provider) === 'chatgpt') {
      execFile(CODEX_EXE, ['login', 'status'], { windowsHide: true, timeout: 20000, env }, (err, out, errOut) => {
        const text = `${out}\n${errOut}`;
        const signedIn = !err && /logged in/i.test(text) && /chatgpt/i.test(text);
        resolve({ signedIn, detail: text.trim(), email: signedIn ? maskEmail(codexEmail(env)) : null });
      });
    } else if (provider === 'agy') {
      const exe = findAgy();
      if (!exe) return resolve({ signedIn: false, missing: NOT_INSTALLED });
      // exits 0 when signed in, 1 when not
      execFile(exe, ['login', '--status'], { windowsHide: true, timeout: 20000, env: cleanEnv() }, (err, out, errOut) => {
        const email = /signed in as (\S+@\S+)/i.exec(`${out}\n${errOut}`)?.[1];
        resolve({ signedIn: !err, email: err ? null : maskEmail(email) });
      });
    } else resolve({ signedIn: false });
  });
}

export function signOut(provider) {
  const [exe, args] = baseOf(provider) === 'sub' ? [CLAUDE_EXE, ['auth', 'logout']]
    : provider === 'agy' ? [findAgy(), ['logout']] : [CODEX_EXE, ['logout']];
  if (!exe) return Promise.resolve();
  return new Promise(resolve => execFile(exe, args, { windowsHide: true, timeout: 20000, env: { ...cleanEnv(), ...accountEnv(provider) } }, () => resolve()));
}

// Moves the sign-in to the user's normal browser; the CLI keeps waiting for it.
export function openInBrowser() {
  if (!active?.url) return;
  active.external = true;
  shell.openExternal(active.url);
  if (active.win && !active.win.isDestroyed()) active.win.close();
}

export function cancel() {
  if (!active) return;
  active.cancelled = true;
  active.proc.kill();
}

// onDone({ provider, ok, message })
export function signIn(provider, parent, onDone) {
  if (active) { active.win?.focus(); return; }
  if (provider === 'agy') return signInAgy(onDone);
  const flow = FLOWS[baseOf(provider)];
  if (!flow || !fs.existsSync(flow.exe)) {
    onDone({ provider, ok: false, message: 'This sign-in is not available on this PC.' });
    return;
  }
  const proc = spawn(flow.exe, flow.args, { env: { ...flow.env(), ...accountEnv(provider) }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const cur = active = { provider, proc, win: null, url: null, cancelled: false };

  let out = '';
  const onData = d => {
    out += d;
    const m = !cur.win && out.match(flow.urlRe);
    if (m) {
      cur.url = m[0];
      cur.win = openWindow(cur, flow, parent);
    }
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('exit', code => {
    active = null;
    if (cur.win && !cur.win.isDestroyed()) cur.win.close();
    const ok = code === 0;
    const message = ok ? '' : cur.cancelled ? 'Sign-in was cancelled.'
      : out.split('\n').map(s => s.trim()).filter(s => s && !/^https?:/.test(s) && !/paste code|browser/i.test(s)).slice(-2).join(' ') || 'Sign-in failed.';
    onDone({ provider, ok, message });
  });
}

function signInAgy(onDone) {
  const exe = findAgy();
  if (!exe) { onDone({ provider: 'agy', ok: false, message: NOT_INSTALLED }); return; }
  const proc = spawn(exe, ['login'], { env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const cur = active = { provider: 'agy', proc, win: null, url: null, cancelled: false };
  let out = '';
  proc.stdout.on('data', d => { out += d; });
  proc.stderr.on('data', d => { out += d; });
  proc.on('error', err => { out += err.message; });
  proc.on('exit', code => {
    active = null;
    const ok = code === 0;
    const message = ok ? '' : cur.cancelled ? 'Sign-in was cancelled.'
      : out.split('\n').map(s => s.trim()).filter(Boolean).slice(-2).join(' ') || 'Sign-in failed.';
    onDone({ provider: 'agy', ok, message });
  });
}

function openWindow(cur, flow, parent) {
  const w = new BrowserWindow({
    parent,
    width: 520,
    height: 780,
    title: `Sign in to ${PROVIDERS[cur.provider]?.label || 'your account'}`,
    icon: ICON,
    autoHideMenuBar: true,
    // each account has its own cookies, so a second account isn't silently signed in as the first
    webPreferences: { partition: partitionFor(cur.provider), sandbox: true, contextIsolation: true },
  });
  w.setMenu(null);
  // a plain Chrome user agent, so sign-in pages treat it like a normal browser
  w.webContents.setUserAgent(app.userAgentFallback.replace(/\s(Electron|hatch)\/\S+/gi, ''));

  let sent = false;
  const check = target => {
    if (sent) return;
    let u;
    try { u = new URL(target); } catch { return; }
    const code = flow.codeFromUrl(u);
    if (code) { sent = true; cur.proc.stdin.write(code); }
  };
  w.webContents.on('will-redirect', (_e, u) => check(u));
  w.webContents.on('will-navigate', (_e, u) => check(u));
  w.webContents.on('did-navigate', (_e, u) => check(u));
  w.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: { parent: w, autoHideMenuBar: true, webPreferences: { partition: partitionFor(cur.provider) } },
  }));
  w.on('closed', () => {
    if (active === cur && !cur.external) { cur.cancelled = true; cur.proc.kill(); }
  });
  w.loadURL(cur.url);
  return w;
}

// Installs Google's Antigravity CLI with Google's own installer (a script that downloads agy.exe and
// checks its hash). PATH and shell aliases are left alone: Dinos ASW finds it in its default folder.
export async function installAgy() {
  const file = path.join(os.tmpdir(), `agy-install-${Date.now()}.${WIN ? 'ps1' : 'sh'}`);
  try {
    const res = await fetch(`https://antigravity.google/cli/install.${WIN ? 'ps1' : 'sh'}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) return { ok: false, message: `Couldn't download the installer (${res.status}).` };
    fs.writeFileSync(file, await res.text());
  } catch (err) {
    return { ok: false, message: `Couldn't reach antigravity.google: ${err.message}` };
  }
  const out = await new Promise(resolve => execFile(WIN ? 'powershell.exe' : 'bash',
    WIN ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, '--skip-path', '--skip-aliases'] : [file],
    { windowsHide: true, timeout: 5 * 60 * 1000, env: cleanEnv() }, (err, stdout, stderr) => resolve({ err, text: `${stdout}\n${stderr}` })));
  fs.rmSync(file, { force: true });
  if (findAgy()) return { ok: true, message: '' };
  return { ok: false, message: out.text.split('\n').map(s => s.trim()).filter(Boolean).slice(-2).join(' ') || 'The install failed.' };
}
