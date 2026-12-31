// Starts the Windows helper (bridge.ps1) and talks to it. One process per use: desktop control and the
// microphone each have their own, so stopping one can't disturb the other.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const SCRIPT = fileURLToPath(new URL('./bridge.ps1', import.meta.url));

export function startBridge({ dryRun = false, onEvent = () => {}, onExit = () => {}, timeoutMs = 10000 } = {}) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Desktop control and voice work on Windows only for now.'));
  const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...(dryRun ? ['-DryRun'] : [])],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let next = 0, closing = false, stderr = '';
  let ready, failed;
  const started = new Promise((resolve, reject) => { ready = resolve; failed = reject; });
  const startTimer = setTimeout(() => { failed(new Error('The Windows helper did not start in time.')); proc.kill(); }, 30000);
  proc.stderr.on('data', d => { stderr = (stderr + d).slice(-600); });
  proc.stdin.on('error', () => {});

  const bridge = {
    dryRun,
    request(cmd, args = {}) {
      return new Promise((resolve, reject) => {
        if (proc.exitCode !== null || closing) return reject(new Error('The Windows helper is not running.'));
        const id = ++next;
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`The Windows helper took too long (${cmd}).`)); }, timeoutMs);
        waiting.set(id, { resolve, reject, timer });
        proc.stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
      });
    },
    // closing stdin makes the helper release anything held and exit by itself
    close() {
      if (closing) return;
      closing = true;
      proc.stdin.end();
      const kill = setTimeout(() => proc.kill(), 3000);
      proc.once('exit', () => clearTimeout(kill));
    },
  };

  readline.createInterface({ input: proc.stdout }).on('line', line => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.event === 'ready') { clearTimeout(startTimer); ready(bridge); return; }
    if (m.event) return onEvent(m);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    clearTimeout(w.timer);
    if (m.ok) w.resolve(m); else w.reject(new Error(m.error));
  });
  proc.on('error', err => failed(err));
  proc.on('exit', () => {
    clearTimeout(startTimer);
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error('The Windows helper stopped.')); }
    waiting.clear();
    failed(new Error(`The Windows helper stopped while starting. ${stderr.trim()}`));
    if (!closing) onExit(stderr.trim());
  });
  return started;
}
