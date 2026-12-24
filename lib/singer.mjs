// Singing: CHiAKi (a DiffSinger voice) run by its creator's own command line tool, OpenUtau.Cli.
// Neither is part of the app. The user downloads them once from the creator's release, and they
// run on this PC, so lyrics never leave it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const CREDIT = 'Vocal: CHiAKi (DiffSinger)';
export const VOICE_VERSION = '1.8.3';
export const TERMS_URL = 'https://chiaki.ch/en/character/chiaki';

const RELEASE = 'https://github.com/chiakich/OpenUtau-chiaki/releases/download/v1.4.0/';
const PACKAGES = {
  'win32 x64': { file: 'OpenUtau-Chiaki-win-x64-Portable.zip', size: 622303203, sha256: 'e8599a54a44076b5ed879c0a8c410739bd8d69477363a2ffa3d5bb3c3a791c03' },
  'linux x64': { file: 'OpenUtau-Chiaki-cli-linux-x64.tar.gz', size: 570537964, sha256: 'cd8a89a7447ec4097170bf980ca96b4adccf3215c8e1e1298888cbd9f1cde3c8' },
};
const PHONEMIZER = 'OpenUtau.Core.DiffSinger.DiffSingerEnglishPhonemizer';
const TICKS = 480;       // per beat
const LEAD_BEATS = 4;    // OpenUtau starts a new project's notes one 4/4 bar in

const exe = process.platform === 'win32' ? 'OpenUtau.Cli.exe' : 'OpenUtau.Cli';
let root = '';
let installing = null;   // { done, total, step } while the download runs
const jobs = new Map();  // song hash -> the render in progress

export const setSingerDir = dir => { root = dir; };
const pack = () => PACKAGES[`${process.platform} ${process.arch}`] || null;

function find(dir, depth = 0) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  if (entries.some(e => e.name === exe) && fs.existsSync(path.join(dir, 'Singers', 'Chiaki', 'character.yaml'))) return dir;
  if (depth > 2) return null;
  for (const e of entries) {
    const found = e.isDirectory() && find(path.join(dir, e.name), depth + 1);
    if (found) return found;
  }
  return null;
}

// Ready only once the whole archive was unpacked: a half-unpacked one has no marker.
const installed = () => (fs.existsSync(path.join(root, 'ready')) ? find(path.join(root, 'app')) : null);

export function singerStatus() {
  return {
    supported: !!pack(),
    installed: !!installed(),
    installing,
    size: Math.round((pack()?.size || 0) / 1e6),
    credit: CREDIT, version: VOICE_VERSION, terms: TERMS_URL,
  };
}

const run = (file, args, options = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
    if (!err) return resolve(stdout);
    // the tool ends its stderr with one JSON line saying what went wrong
    let message = String(stderr).trim().split('\n').pop() || err.message;
    try { message = JSON.parse(message).error.message; } catch {}
    reject(new Error(message.slice(0, 300)));
  });
});

async function download(info, to) {
  const res = await fetch(RELEASE + info.file);
  if (!res.ok) throw new Error(`The download failed (${res.status}).`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(to);
  const failed = new Promise((_, reject) => out.on('error', reject));
  failed.catch(() => {});
  for await (const chunk of res.body) {
    hash.update(chunk);
    installing.done += chunk.length;
    if (!out.write(chunk)) await Promise.race([new Promise(r => out.once('drain', r)), failed]);
  }
  await Promise.race([new Promise(r => out.end(r)), failed]);
  if (hash.digest('hex') !== info.sha256) throw new Error('The download was damaged or changed. Nothing was installed.');
}

export async function installSinger() {
  const info = pack();
  if (!info) return { error: 'Singing is only available on 64-bit Windows and Linux.' };
  if (installing) return { error: 'The singer is already downloading.' };
  if (installed()) return {};
  installing = { done: 0, total: info.size, step: 'Downloading' };
  const archive = path.join(root, info.file);
  try {
    fs.rmSync(path.join(root, 'app'), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'app'), { recursive: true });
    await download(info, archive);
    installing.step = 'Unpacking';
    // Windows 10's own tar reads zip files; a tar from Git or elsewhere on PATH would not
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    await run(tar, ['-xf', archive, '-C', path.join(root, 'app')]);
    const dir = find(path.join(root, 'app'));
    if (!dir) throw new Error('The download did not contain the singer.');
    if (process.platform !== 'win32') fs.chmodSync(path.join(dir, exe), 0o755);
    fs.writeFileSync(path.join(root, 'ready'), VOICE_VERSION);
    return {};
  } catch (err) {
    return { error: err.message };
  } finally {
    fs.rmSync(archive, { force: true });
    installing = null;
  }
}

// The voice part of a song as the tool reads it: notes and rests, in ticks.
export function voiceScore(song) {
  const notes = [];
  let at = 0;
  const sung = song.notes.filter(n => n.lyric !== undefined);
  sung.forEach((n, i) => {
    const start = Math.max(at, Math.round(n.t * TICKS));
    const end = Math.min(Math.round((n.t + n.d) * TICKS), i + 1 < sung.length ? Math.round(sung[i + 1].t * TICKS) : Infinity);
    if (end <= start) return;
    if (start > at) notes.push({ rest: start - at });
    notes.push([n.lyric, noteName(n.midi), end - start]);
    at = end;
  });
  return notes.length ? { bpm: song.tempo, phonemizer: PHONEMIZER, notes } : null;
}

// the voice's usable range; anything outside moves by whole octaves so the tune is kept
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(midi) {
  while (midi < 48) midi += 12;   // C3
  while (midi > 79) midi -= 12;   // G5
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

// The sung audio for a song, as a .wav file's bytes. Where beat 0 falls in it is `offset` seconds.
export async function sing(song) {
  const dir = installed();
  if (!dir) return { error: 'Get the singer first.' };
  const score = voiceScore(song);
  if (!score) return { error: 'This song has no voice part.' };
  const id = crypto.createHash('sha256').update(VOICE_VERSION + JSON.stringify(score)).digest('hex').slice(0, 24);
  const cache = path.join(root, 'cache');
  const wav = path.join(cache, `${id}.wav`);
  try {
    if (!fs.existsSync(wav)) {
      if (!jobs.has(id)) jobs.set(id, render(dir, score, cache, id, wav).finally(() => jobs.delete(id)));
      await jobs.get(id);
    }
    return { bytes: fs.readFileSync(wav), offset: LEAD_BEATS * 60 / song.tempo, id };
  } catch (err) {
    return { error: `The singer couldn't sing this: ${err.message}` };
  }
}

async function render(dir, score, cache, id, wav) {
  fs.mkdirSync(cache, { recursive: true });
  const cli = path.join(dir, exe);
  const voice = path.join(dir, 'Singers', 'Chiaki');
  const json = path.join(cache, `${id}.json`);
  const ustx = path.join(cache, `${id}.ustx`);
  const part = path.join(cache, `${id}.part.wav`);
  try {
    fs.writeFileSync(json, JSON.stringify({ ...score, singer: voice }));
    await run(cli, ['ustx', json, '--out', ustx, '--prefs', 'default']);
    // the processor, not the graphics card: DirectML fails on some cards with this voice
    await run(cli, ['render', ustx, '--singer', voice, '--out', part, '--runner', 'cpu', '--load-pitch', 'untuned',
      '--seed', '1', '--allow-errors', '--prefs', 'default'], { timeout: 15 * 60 * 1000 });
    fs.renameSync(part, wav);
  } finally {
    for (const file of [json, ustx, part]) fs.rmSync(file, { force: true });
  }
  // keep the newest twenty
  const old = fs.readdirSync(cache).filter(f => f.endsWith('.wav'))
    .map(f => ({ f, at: fs.statSync(path.join(cache, f)).mtimeMs })).sort((a, b) => b.at - a.at).slice(20);
  for (const { f } of old) fs.rmSync(path.join(cache, f), { force: true });
}
