// Music Studio songs: a small text format (.song) that even small local models can write.
//
//   title: Night Drive
//   tempo: 92
//   instrument lead = square
//
//   section verse bars=4
//   kick:  x... ..x. x... ....
//   snare: .... x... .... x...
//   bass:  C2:1 C2:1 G2:1 A#1:1
//   lead:  E4:0.5 G4:0.5 A4:1 -:2
//   pad:   C3+E3+G3:4
//
//   play: verse verse
//
// Drum lines are steps of a 16th note each; other lines are NOTE:beats. A line shorter than its section repeats.
import fs from 'node:fs';
import path from 'node:path';

export const DRUMS = ['kick', 'snare', 'clap', 'hat', 'openhat', 'tom', 'ride', 'crash'];
export const INSTRUMENTS = ['piano', 'epiano', 'bass', 'sub', 'lead', 'square', 'saw', 'pad', 'strings', 'pluck', 'bell', 'organ', 'flute', 'chip'];

const MAX_BEATS = 2400;
const MAX_NOTES = 20000;
const MAX_FILE = 200000;
const SEMITONE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

export function midiOf(name) {
  const m = /^([a-g])([#b]?)(-?\d)$/i.exec(name);
  if (!m) return null;
  return 12 * (Number(m[3]) + 1) + SEMITONE[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

function defaultInstrument(track) {
  return INSTRUMENTS.find(i => track.includes(i)) || (/bass/.test(track) ? 'bass' : /chord|key/.test(track) ? 'epiano' : /melody|solo|vocal|arp/.test(track) ? 'lead' : 'piano');
}

export function parseSong(text) {
  const errors = [];
  const fail = (line, message) => { if (errors.length < 12) errors.push(`Line ${line}: ${message}`); };
  const song = { title: '', tempo: 100, tracks: [], notes: [], sections: [], beats: 0, errors };
  const tracks = new Map();
  const sections = new Map();
  let order = null;
  let section = null;

  const track = name => {
    let t = tracks.get(name);
    if (!t) {
      const drum = DRUMS.find(d => name === d || name.replace(/\d+$/, '') === d) || null;
      tracks.set(name, t = { name, drum, instrument: drum ? 'drums' : defaultInstrument(name), volume: 80 });
    }
    return t;
  };
  const open = (name, bars) => {
    let s = sections.get(name);
    if (!s) sections.set(name, s = { name, bars, lines: new Map() });
    else if (bars) s.bars = bars;
    return s;
  };

  String(text || '').slice(0, MAX_FILE).split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1;
    // "#" starts a comment only on its own or after a space, so F#4 stays a note
    const line = raw.replace(/(^|\s)#(\s.*)?$/, '').trim();
    if (!line || /^```/.test(line) || /^end$/i.test(line)) return;
    let m;
    if ((m = /^title\s*[:=]\s*(.+)$/i.exec(line))) song.title = m[1].slice(0, 80);
    else if ((m = /^(?:tempo|bpm)\s*[:=]\s*(\d+(?:\.\d+)?)/i.exec(line))) song.tempo = Math.min(240, Math.max(40, Number(m[1])));
    else if ((m = /^instrument\s+([\w-]+)\s*[:=]\s*([\w-]+)$/i.exec(line))) {
      const inst = m[2].toLowerCase();
      if (!INSTRUMENTS.includes(inst)) fail(n, `there's no instrument "${inst}". Use one of: ${INSTRUMENTS.join(', ')}.`);
      else track(m[1].toLowerCase()).instrument = inst;
    } else if ((m = /^volume\s+([\w-]+)\s*[:=]\s*(\d+)/i.exec(line))) track(m[1].toLowerCase()).volume = Math.min(100, Number(m[2]));
    else if ((m = /^section\s+([\w-]+)(?:\s+bars\s*[:=]\s*(\d+))?\s*:?$/i.exec(line))) section = open(m[1].toLowerCase(), m[2] ? Math.min(64, Number(m[2])) : 0);
    else if ((m = /^(?:play|order|arrangement)\s*[:=]\s*(.+)$/i.exec(line))) order = { line: n, names: m[1].toLowerCase().split(/[\s,>|]+/).filter(Boolean) };
    else if ((m = /^([\w-]+)\s*:\s*(.*)$/.exec(line))) {
      const t = track(m[1].toLowerCase());
      section ||= open('main', 0);
      let l = section.lines.get(t.name);
      if (!l) section.lines.set(t.name, l = { events: [], beats: 0 });
      if (t.drum) {
        for (const c of m[2].replace(/[\s|]/g, '')) {
          if (c === 'x' || c === 'X') l.events.push({ t: l.beats, d: 0.25, vel: c === 'X' ? 1 : 0.75 });
          else if (c !== '.' && c !== '-') { fail(n, `drum lines use x (hit), X (hard hit) and . (rest), not "${c}".`); break; }
          l.beats += 0.25;
        }
      } else {
        for (const token of m[2].split(/[\s|]+/).filter(Boolean)) {
          const [what, len] = token.split(':');
          const d = len === undefined ? 1 : Number(len);
          if (!(d > 0 && d <= 64)) { fail(n, `"${token}" needs a length in beats above 0, like C4:1.`); continue; }
          if (what !== '-' && what.toLowerCase() !== 'r') {
            for (const name of what.split('+')) {
              const midi = midiOf(name);
              if (midi === null) fail(n, `"${name}" isn't a note. Write notes like C4, F#3 or Bb2, with beats after a colon (C4:0.5), and - for a rest.`);
              else l.events.push({ t: l.beats, d, midi, vel: 0.8 });
            }
          }
          l.beats += d;
        }
      }
      if (l.beats > MAX_BEATS) { fail(n, 'this line is too long.'); l.beats = MAX_BEATS; }
    } else fail(n, `can't read "${line.slice(0, 60)}".`);
  });

  const names = order ? order.names : [...sections.keys()];
  for (const name of names) {
    const s = sections.get(name);
    if (!s) { fail(order.line, `"play" names a section "${name}" that isn't in the song.`); continue; }
    const longest = Math.max(0, ...[...s.lines.values()].map(l => l.beats));
    const beats = s.bars ? s.bars * 4 : Math.ceil(longest / 4 - 1e-9) * 4;
    if (!beats) continue;
    if (song.beats + beats > MAX_BEATS) { fail(order?.line || 1, 'the song is too long.'); break; }
    for (const [trackName, l] of s.lines) {
      if (!l.beats) continue;
      for (let at = 0; at < beats - 1e-9 && song.notes.length < MAX_NOTES; at += l.beats) {
        for (const e of l.events) {
          if (at + e.t >= beats - 1e-9) break;
          song.notes.push({ ...e, t: song.beats + at + e.t, d: Math.min(e.d, beats - at - e.t), track: trackName });
        }
      }
    }
    song.sections.push({ name, start: song.beats, beats });
    song.beats += beats;
  }
  song.tracks = [...tracks.values()];
  song.notes.sort((a, b) => a.t - b.t);
  if (!song.notes.length && !errors.length) errors.push('The song has no notes yet.');
  return song;
}

// The .song files in a project folder (and one level of subfolders), newest first.
export function songFiles(dir) {
  const out = [];
  const look = sub => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, sub), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!sub && !e.name.startsWith('.') && e.name !== 'node_modules') look(rel); }
      else if (/\.song$/i.test(e.name)) {
        try { out.push({ name: rel, mtime: fs.statSync(path.join(dir, rel)).mtimeMs }); } catch {}
      }
    }
  };
  look('');
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 20);
}

// Problems in any song in the folder, worded for the AI that wrote them ('' when they're all fine).
export function songProblems(dir) {
  return songFiles(dir).map(f => {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, f.name), 'utf8'); } catch {}
    const { errors } = parseSong(text);
    return errors.length ? `${f.name}:\n${errors.join('\n')}` : '';
  }).filter(Boolean).join('\n\n');
}

// How to write a song, for every AI (local models get it as their music guide).
export const SONG_GUIDE = `To make music, write a file ending in .song in the project folder. Dinos ASW's Music Studio plays it and shows it as you write. Don't write audio files or code for it, and don't open it.

Format (an example of the layout only: compose your own notes, chords, key, tempo and drum pattern to fit what was asked):
title: Night Drive
tempo: 92
instrument lead = square

section intro bars=2
kick:  x... .... x... ....
bass:  C2:4 G1:4

section verse bars=4
kick:  x... ..x. x... ....
snare: .... x... .... x...
hat:   x.x. x.x. x.x. x.x.
bass:  C2:1 C2:1 G2:1 A#1:1
pad:   C3+D#3+G3:4 G#2+C3+D#3:4
lead:  G4:0.5 A#4:0.5 C5:1 -:2 | D#5:1 D5:1 C5:2

play: intro verse verse

Rules:
- Drum tracks are named ${DRUMS.join(', ')}. Each character is a 16th note: x hit, X hard hit, . rest. One bar is 16 characters.
- Every other track uses NOTE:beats (C4:1, F#3:0.5, Bb2:2), - for a rest (-:1), + for chords (C4+E4+G4:4). One bar is 4 beats.
- A line shorter than its section repeats to fill it, so a one-bar drum beat is enough.
- Instruments: ${INSTRUMENTS.join(', ')}. A track named after one uses it; otherwise set it with "instrument name = preset". "volume name = 0-100" balances tracks.
- There is no program to run: never use a command to build, play or check a song. The user presses Play in the Music Studio.
- Chords must fit the key. G major: G3+B3+D4, C3+E3+G3, D3+F#3+A3, E3+G3+B3. A minor: A2+C3+E3, F2+A2+C3, C3+E3+G3, G2+B2+D3.
- Make it sound like a song: pick one key, keep bass notes on the chord roots, leave rests in the melody, and vary the sections (intro, verse, chorus, outro).`;
