import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shellQuote, outputName } from '../lib/shell.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dinos-test-'));

test('plain names stay bare, others are quoted', () => {
  assert.equal(shellQuote('src/main.cpp'), 'src/main.cpp');
  assert.equal(shellQuote('-o.cpp'), './-o.cpp');
  assert.equal(shellQuote('a b.js'), "'a b.js'");
  assert.equal(shellQuote("it's.py"), "'it'\\''s.py'");
  assert.equal(shellQuote("it's.py", 'powershell'), "'it''s.py'");
  assert.equal(shellQuote('a\u2019;b.py', 'powershell'), "'a\u2019\u2019;b.py'");
});

test('bash gets hostile names as one word and runs nothing in them', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const names = ['$(touch x).js', '`touch x`.js', 'a;touch x;b.cpp', "it's.py", "';touch x;'.py", '-o.cpp', 'two words.cpp', 'new\ntouch x.cpp', '*', '~', 'a&touch x', '|touch x', '>x'];
  try {
    for (const name of names) {
      const out = execFileSync('bash', ['-c', `printf '%s\\0' ${shellQuote(name)}`], { cwd: dir, encoding: 'utf8' });
      assert.equal(out, `${name.startsWith('-') ? './' : ''}${name}\0`);
    }
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('program names', () => {
  const dir = tmp();
  try {
    assert.equal(outputName(dir, 'game.exe', { windows: true }), 'game.exe');
    assert.equal(outputName(dir, 'game.exe', { windows: false }), 'game');
    assert.equal(outputName(dir, 'main.cpp', { windows: false }), 'main.cpp-app');
    fs.mkdirSync(path.join(dir, 'game'));
    fs.mkdirSync(path.join(dir, 'game-app'));
    assert.equal(outputName(dir, 'game.exe', { windows: false }), 'game-app2');
    assert.equal(outputName(dir, 'game.exe', { windows: true }), 'game.exe');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
