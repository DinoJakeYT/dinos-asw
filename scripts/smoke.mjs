// Starts the app from source in a throwaway folder and checks the basics work on this system.
// Used by the Linux workflow (under xvfb); run with: npx electron scripts/smoke.mjs
import { app, BrowserWindow } from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dinos-smoke-'));
// started from a script, Electron has no app version of its own, which the updater needs
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
app.getVersion = () => version;
app.setPath('appData', TMP);
app.setPath('userData', path.join(TMP, 'Dinos ASW'));
app.setPath('documents', TMP);
for (const k of ['show', 'focus', 'showInactive']) BrowserWindow.prototype[k] = () => {};

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) failed++; };
const load = f => import(pathToFileURL(path.join(ROOT, f)).href);
setTimeout(() => { console.log('FAIL timed out'); app.exit(1); }, 90000);

const errors = [];
app.once('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  win.webContents.once('did-finish-load', () => setTimeout(async () => {
    try {
      const js = c => win.webContents.executeJavaScript(c, true);
      check('window loads', (await js('document.title')) === 'Dinos ASW' && !errors.length, errors.join('; '));
      const config = await load('lib/config.mjs');
      for (const [name, exe] of [['Claude', config.CLAUDE_EXE], ['Codex', config.CODEX_EXE]]) {
        let version = '';
        try { version = execFileSync(exe, ['--version'], { encoding: 'utf8', timeout: 30000 }).trim(); } catch (err) { version = err.message; }
        check(`${name} program runs`, /\d+\.\d+/.test(version), version.slice(0, 80));
      }
      check('Node.js found', !!config.NODE_EXE, config.NODE_EXE || '');
      const dir = path.join(TMP, 'project');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'main.py'), 'print(1)\n');
      fs.writeFileSync(path.join(dir, 'main.cpp'), '#include <cstdio>\nint main() { puts("hi"); }\n');
      const built = await (await load('engines/local.mjs')).verifyProject(dir);
      check('Python and C++ build check', built?.ok, `${built?.output || ''} ${fs.readdirSync(dir).join(' ')}`);
      check('program has no .exe name', !fs.readdirSync(dir).some(f => f.endsWith('.exe')));
      fs.writeFileSync(path.join(dir, 'page.html'), '<body style="margin:0;background:#222"><div style="width:600px;height:300px;background:#0f0"></div><div style="width:600px;height:200px;background:#f80"></div><h1 style="color:#4af;font-size:90px;background:#fff">PAGE</h1>');
      const shot = await (await load('lib/preview.mjs')).capture(path.join(dir, 'page.html'), path.join(TMP, 'shots'));
      check('web page preview', !shot.blank, shot.colors);
    } catch (err) {
      check('smoke test', false, err.stack);
    }
    app.exit(failed ? 1 : 0);
  }, 3000));
});
await load('main.mjs');
