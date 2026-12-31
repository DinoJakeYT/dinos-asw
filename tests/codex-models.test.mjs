import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { list, fallback } from '../lib/codex-models.mjs';

test('a configured model the sign-in lacks is replaced, any other is left to Codex', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-'));
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'hidden', visibility: 'hide' }, { slug: 'a', display_name: 'A', visibility: 'list' }, { slug: 'b', visibility: 'list' }] }));
  assert.deepEqual(list(home), [{ id: 'a', name: 'A' }, { id: 'b', name: 'b' }]);
  fs.writeFileSync(path.join(home, 'config.toml'), 'model = "gone"\n');
  assert.equal(fallback(home), 'a');
  fs.writeFileSync(path.join(home, 'config.toml'), 'model = "b"\n');
  assert.equal(fallback(home), '');
  fs.writeFileSync(path.join(home, 'config.toml'), '[profiles.x]\nmodel = "gone"\n');
  assert.equal(fallback(home), '');
  fs.rmSync(home, { recursive: true, force: true });
});
