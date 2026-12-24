// Updating a copy that runs from the source code (git clone + npm start). Only when the user asks:
// it looks at what's new on GitHub, then fast-forwards to it. It never stashes, resets or merges,
// so the user's own changes to the source are never lost.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const run = (cmd, args, cwd, timeout) => new Promise((resolve, reject) => {
  execFile(cmd, args, { cwd, timeout, windowsHide: true, maxBuffer: 1 << 24, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, out, errOut) => {
    if (!err) return resolve(out.trim());
    reject(new Error(err.code === 'ENOENT' ? `${cmd} isn't installed.` : (errOut || out || err.message).trim()));
  });
});
const git = (dir, ...args) => run('git', args, dir, 120000);

export const isClone = dir => fs.existsSync(path.join(dir, '.git'));

// { count, changes: [first line of each new commit, newest first] }
export async function look(dir) {
  await git(dir, 'fetch', '--quiet');
  let count;
  try { count = Number(await git(dir, 'rev-list', '--count', 'HEAD..@{u}')); }
  catch { throw new Error('This copy isn\'t on a branch that follows GitHub. Switch to main (git switch main) and try again.'); }
  const changes = count ? (await git(dir, 'log', '--format=%s', '-n', '15', 'HEAD..@{u}')).split('\n') : [];
  return { count, changes };
}

const libraries = dir => {
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return { list: JSON.stringify([p.dependencies, p.devDependencies]), electron: p.devDependencies?.electron };
};

const npmInstall = dir => {
  // --no-save: rewriting package-lock.json would get in the way of the next update
  const args = ['install', '--no-save', '--no-audit', '--no-fund'];
  return process.platform === 'win32' ? run('cmd.exe', ['/d', '/c', 'npm', ...args], dir, 600000) : run('npm', args, dir, 600000);
};

// Takes the new code. Returns { todo } when there's something left that only works with the app closed.
export async function pull(dir, install = npmInstall) {
  const before = libraries(dir);
  try {
    await git(dir, 'merge', '--ff-only', '--quiet', '@{u}');
  } catch (err) {
    if (/overwritten by merge/i.test(err.message)) throw new Error('You\'ve changed files that the update changes too, so nothing was touched. Commit or undo your changes, then try again.');
    if (/not possible to fast-forward|diverg/i.test(err.message)) throw new Error('Your copy has commits of its own, so nothing was touched. Update it with git (for example: git pull --rebase).');
    throw err;
  }
  const after = libraries(dir);
  if (after.list === before.list) return {};
  const todo = 'The code is updated, but its libraries need updating too: close Dinos ASW, run "npm install" in its folder, then start it again.';
  if (after.electron !== before.electron) return { todo };   // Electron can't be replaced while it's running
  try { await install(dir); return {}; } catch { return { todo }; }
}
