import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as faceoff from '../lib/faceoff.mjs';
import { nextModel, LIMIT_HIT } from '../lib/handoff.mjs';
import { checkSteps, findProgram } from '../lib/playtest.mjs';

test('face-off brings back only what a copy changed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'faceoff-'));
  const project = path.join(root, 'project'), copy = path.join(root, 'copy');
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  for (const [f, t] of [['src/a.txt', 'a'], ['b.txt', 'b'], ['c.txt', 'c']]) fs.writeFileSync(path.join(project, f), t);
  const base = faceoff.manifest(project);
  faceoff.copy(project, copy);
  fs.writeFileSync(path.join(copy, 'src/a.txt'), 'A');
  fs.writeFileSync(path.join(copy, 'new.txt'), 'n');
  fs.rmSync(path.join(copy, 'b.txt'));
  fs.writeFileSync(path.join(project, 'c.txt'), 'the user changed this meanwhile');
  assert.equal(faceoff.describe(faceoff.apply(base, copy, project)), '1 new, 1 changed, 1 removed');
  assert.equal(fs.readFileSync(path.join(project, 'src/a.txt'), 'utf8'), 'A');
  assert.ok(!fs.existsSync(path.join(project, 'b.txt')));
  assert.equal(fs.readFileSync(path.join(project, 'c.txt'), 'utf8'), 'the user changed this meanwhile');
  fs.rmSync(root, { recursive: true, force: true });
});

test('carry-on picks another signed-in AI, never a paid key', () => {
  const accounts = [{ id: 'sub_ab12', base: 'sub' }];
  const signedIn = { sub: true, sub_ab12: true, chatgpt: true };
  assert.equal(nextModel({ from: 'sub:opus', signedIn, accounts }), 'sub_ab12:opus');
  assert.equal(nextModel({ from: 'sub:opus', signedIn, accounts, blocked: { sub_ab12: 1 } }), 'chatgpt:');
  assert.equal(nextModel({ from: 'chatgpt:', signedIn, accounts, tried: ['sub', 'sub_ab12'] }), null);
  assert.equal(nextModel({ from: 'local:qwen', signedIn, accounts }), null);
  for (const m of ["You've hit your usage limit", 'Claude AI usage limit reached|123', '429 Too Many Requests']) assert.ok(LIMIT_HIT.test(m), m);
  for (const m of ['context length exceeded', 'The operation timed out', 'ENOENT']) assert.ok(!LIMIT_HIT.test(m), m);
});

test('playtest actions are checked before anything is played', () => {
  const shot = { width: 100, height: 50, screen: { x: 10, y: 20, width: 200, height: 100 } };
  assert.deepEqual(checkSteps([{ type: 'click', x: 50, y: 25 }], shot)[0].args, { x: 110, y: 70, button: 'left', count: 1 });
  assert.throws(() => checkSteps([{ type: 'click', x: 100, y: 0 }], shot));
  assert.throws(() => checkSteps([{ type: 'press', keys: ['win'] }], shot));
  assert.throws(() => checkSteps([], shot));
  assert.throws(() => findProgram(os.tmpdir(), '../game.exe'));
  assert.throws(() => findProgram(os.tmpdir(), 'C:/Windows/System32/cmd.exe'));
});
