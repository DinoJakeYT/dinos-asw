// The models a ChatGPT sign-in can use, as Codex itself last heard them from OpenAI (models_cache.json).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAIN = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// home: that account's Codex folder. One that has no list of its own yet borrows the main one.
export function list(home) {
  for (const dir of [home, MAIN()].filter(Boolean)) {
    try {
      const models = JSON.parse(read(path.join(dir, 'models_cache.json'))).models
        .filter(m => m.visibility === 'list').map(m => ({ id: m.slug, name: m.display_name || m.slug }));
      if (models.length) return models;
    } catch {}
  }
  return [];
}

// What "Default" should send. Normally nothing, so Codex's own settings decide; but when those name a
// model this sign-in doesn't have (every message would fail), the first one it does have.
export function fallback(home, models = list(home)) {
  const top = read(path.join(home || MAIN(), 'config.toml')).split(/^\s*\[/m)[0];
  const set = /^\s*model\s*=\s*"([^"]*)"/m.exec(top)?.[1];
  return set && models.length && !models.some(m => m.id === set) ? models[0].id : '';
}
