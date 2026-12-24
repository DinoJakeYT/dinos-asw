// Updates: the installed Dinos ASW checks GitHub Releases for a newer version, downloads it in the
// background, and installs it when the user restarts (or the next time Dinos ASW closes).
// A copy running from source (git clone, npm start) only updates when the user presses the button.
import { app } from 'electron';
import updaterPkg from 'electron-updater';
import { APP_DIR } from './config.mjs';
import * as source from './source-update.mjs';

const { autoUpdater } = updaterPkg;
const CHECK_EVERY = 4 * 3600e3;

// on Linux only the AppImage can replace itself
const canUpdate = app.isPackaged && (process.platform !== 'linux' || !!process.env.APPIMAGE);
const fromSource = !app.isPackaged && source.isClone(APP_DIR);
// 'manual': nothing here can replace itself (a ZIP of the source, or the Linux .tar.gz)
let status = { state: canUpdate || fromSource ? 'idle' : 'manual', source: fromSource };
let notify = () => {};

function set(next) {
  status = { ...next, source: fromSource, at: Date.now() };
  notify(status);
}

export const getStatus = () => status;

export function start(onChange) {
  notify = onChange;
  if (!canUpdate) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => set({ state: 'latest' }));
  autoUpdater.on('update-available', info => set({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', p => set({ state: 'downloading', version: status.version, percent: Math.floor(p.percent) }));
  autoUpdater.on('update-downloaded', info => set({ state: 'ready', version: info.version }));
  autoUpdater.on('error', err => set({ state: 'error', message: String(err?.message || err).split('\n')[0] }));
  setTimeout(check, 10000);   // not right at startup, so it doesn't slow Dinos ASW down
  setInterval(check, CHECK_EVERY);
}

const firstLine = err => String(err?.message || err).split('\n')[0];

async function checkSource() {
  if (['checking', 'updating', 'restart'].includes(status.state)) return status;
  set({ state: 'checking' });
  try {
    const found = await source.look(APP_DIR);
    set(found.count ? { state: 'ready', ...found } : { state: 'latest' });
  } catch (err) {
    set({ state: 'error', message: firstLine(err) });
  }
  return status;
}

async function updateSource() {
  set({ state: 'updating' });
  try {
    const { todo } = await source.pull(APP_DIR);
    if (todo) return set({ state: 'restart', message: todo });
    app.relaunch();
    app.quit();
  } catch (err) {
    set({ state: 'error', message: firstLine(err) });
  }
}

export function check() {
  if (fromSource) return checkSource();
  if (!canUpdate) return Promise.resolve(status);
  if (['checking', 'downloading', 'ready'].includes(status.state)) return Promise.resolve(status);
  return autoUpdater.checkForUpdates().then(() => status, err => {
    set({ state: 'error', message: String(err?.message || err).split('\n')[0] });
    return status;
  });
}

// Closes Dinos ASW, runs the new installer quietly, and opens the new version.
export function install() {
  if (status.state !== 'ready') return;
  if (fromSource) updateSource();
  else autoUpdater.quitAndInstall(true, true);
}
