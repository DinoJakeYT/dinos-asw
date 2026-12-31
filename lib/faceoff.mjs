// Model face-off: several AIs get the same request, each in its own copy of the project. "Keep this one"
// brings that copy's changes (and only its changes) back into the project.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.vs']);
const MAX_FILES = 20000;
const MAX_BYTES = 1024 ** 3;

// every file in a project: relative path -> a fingerprint of what's in it
export function manifest(dir) {
  const out = {};
  let count = 0, bytes = 0;
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p, r); }
      else if (e.isFile()) {
        bytes += fs.statSync(p).size;
        if (++count > MAX_FILES || bytes > MAX_BYTES) throw new Error('This project is too big for a face-off (over 20,000 files or 1 GB).');
        out[r] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');
      }
    }
  };
  walk(dir, '');
  return out;
}

export function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: src => src === from || !(SKIP.has(path.basename(src)) && fs.statSync(src).isDirectory()) });
}

export function changes(base, dir) {
  const now = manifest(dir);
  return {
    added: Object.keys(now).filter(f => !(f in base)),
    changed: Object.keys(now).filter(f => f in base && base[f] !== now[f]),
    removed: Object.keys(base).filter(f => !(f in now)),
  };
}

export const describe = c => [
  c.added.length && `${c.added.length} new`,
  c.changed.length && `${c.changed.length} changed`,
  c.removed.length && `${c.removed.length} removed`,
].filter(Boolean).join(', ') || 'no files changed';

// what `from` changed since the copy was made, done to `into`
export function apply(base, from, into) {
  const c = changes(base, from);
  for (const rel of [...c.added, ...c.changed]) {
    const to = path.join(into, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(from, rel), to);
  }
  for (const rel of c.removed) fs.rmSync(path.join(into, rel), { force: true });
  return c;
}
