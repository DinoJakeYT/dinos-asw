// The real Windows helper in dry-run: it tracks what it would press but sends no input, and opens no window.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startBridge } from '../lib/desktop/bridge.mjs';
import { classify } from '../lib/desktop/voice.mjs';

const skip = process.platform !== 'win32' && 'Windows only';

test('displays, pictures, and release of everything held', { skip }, async () => {
  const b = await startBridge({ dryRun: true });
  try {
    const { displays } = await b.request('displays');
    assert.ok(displays.length >= 1 && displays.every(d => d.width > 0 && d.scale >= 1));
    const picture = await b.request('render', { width: 200, height: 100, shapes: [{ x: 0, y: 0, w: 200, h: 100, fill: '#000000', text: '42', size: 30, color: '#ffffff' }] });
    assert.equal(picture.mime, 'image/jpeg');
    assert.ok(picture.data.length > 500);
    await b.request('key', { vk: 16, down: true });
    await b.request('button', { button: 'left', down: true });
    assert.equal((await b.request('held')).keys, 2);
    assert.equal((await b.request('release')).released, 2);
    await assert.rejects(b.request('button', { button: 'fourth', down: true }));
    await assert.rejects(b.request('move', { x: 10 ** 7, y: 0 }));
    await b.request('watch', { on: true });
    await b.request('watch', { on: false });
  } finally {
    b.close();
  }
});

// Windows speaks a sentence into a file and the recogniser reads it back: no microphone, no sound.
test('speech recognition hears a command from a recording', { skip }, async t => {
  const wav = path.join(os.tmpdir(), `dinos-asw-test-${process.pid}.wav`);
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${wav}'); $s.Speak('stop listening'); $s.Dispose()`], { windowsHide: true });
    let done;
    const events = [];
    const ended = new Promise(r => { done = r; });
    const b = await startBridge({ dryRun: true, onEvent: e => { events.push(e); if (e.event === 'listenEnded') done(); } });
    try {
      await b.request('listen', { wav });
      await Promise.race([ended, new Promise(r => setTimeout(r, 15000))]);
      const said = events.find(e => e.event === 'speech');
      assert.ok(said, `nothing recognised: ${JSON.stringify(events)}`);
      t.diagnostic(`heard "${said.text}" (${said.confidence})`);
      assert.equal(classify(said.text, said.confidence).kind, 'unlisten');
    } finally {
      b.close();
      await new Promise(r => setTimeout(r, 1500));
    }
  } finally {
    fs.rmSync(wav, { force: true, maxRetries: 10, retryDelay: 300 });
  }
});
