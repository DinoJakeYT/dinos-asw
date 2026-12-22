// Command-line preview, so every AI engine (Claude, ChatGPT, Gemini...) can see what it built.
//   "<Dinos ASW>\node_modules\electron\dist\electron.exe" "<Dinos ASW>\tools\preview.mjs" <file-or-url>
// The installed app runs it as: "<Dinos ASW>" --preview <file-or-url>  (see start.mjs)
// Prints the screenshot's path (plus any page errors); the AI then opens that PNG with its own image viewer.
import { app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture } from '../lib/preview.mjs';

const flag = process.argv.indexOf('--preview');

// inside the installed app: a throwaway profile, so it never shares the running app's
let profile = null;
if (flag >= 0) {
  // Chromium can still write a few files after the clean-up below: remove what earlier previews left
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      const p = path.join(os.tmpdir(), f);
      if (/^dinos-preview-\w{6}$/.test(f) && Date.now() - fs.statSync(p).mtimeMs > 10 * 60e3) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch {}
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dinos-preview-'));
  app.setPath('userData', profile);
}
const cleanUp = () => {
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch {}
};
app.on('quit', cleanUp);
process.on('exit', cleanUp);
app.on('window-all-closed', () => {});   // quitting is done below, with the right exit code

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const target = flag >= 0 ? process.argv[flag + 1] : process.argv.slice(2).find(a => !a.startsWith('--'));
  let failed = false;
  const outDir = path.join(app.getPath('appData'), 'Dinos ASW', 'previews');
  try {
    if (!target) throw new Error('Usage: preview.mjs <file.html | image | program.exe | http://url>');
    const r = await capture(/^https?:\/\//i.test(target) ? target : path.resolve(target), outDir);
    console.log(`Screenshot saved: ${r.image}`);
    if (r.colors) console.log(`Size ${r.size.width}x${r.size.height}, main colors: ${r.colors}`);
    if (r.blank) console.log('Note: the screenshot is almost one solid color, so nothing may be drawn.');
    if (r.errors.length) console.log(`Page errors:\n${r.errors.join('\n')}`);
  } catch (err) {
    console.error(`Preview failed: ${err.message}`);
    failed = true;
  }
  if (!failed) return app.quit();
  cleanUp();
  app.exit(1);   // app.quit() would end with exit code 0
});
