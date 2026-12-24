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
// A "voice:" line with a "lyrics:" line under it is sung: one syllable per note, "-" between the
// syllables of a word, "_" to hold the last one.
//
// Drum lines are steps of a 16th note each; other lines are NOTE:beats. A line shorter than its section repeats.
// Optional: time, swing, kit, per-track sound settings (reverb, echo, tone, drive, pan, octave), per-section
// transpose and volume, accents (!), soft notes (?), slides (C2~G2) and fractions of a beat (1/3).
import fs from 'node:fs';
import path from 'node:path';

export const DRUMS = ['kick', 'snare', 'clap', 'snap', 'rim', 'hat', 'openhat', 'shaker', 'tambourine', 'tom', 'lowtom', 'hightom', 'conga', 'bongo', 'cowbell', 'block', 'ride', 'crash', 'boom', 'timpani'];
export const INSTRUMENTS = [
  'piano', 'epiano', 'organ', 'accordion', 'harp', 'marimba', 'musicbox', 'bell', 'glass',
  'guitar', 'distguitar', 'pluck', 'pizzicato',
  'bass', 'sub', '808', 'synthbass', 'reese', 'wobble',
  'lead', 'square', 'saw', 'supersaw', 'chip', 'stab', 'theremin',
  'pad', 'darkpad', 'dreampad', 'strings', 'choir', 'drone',
  'brass', 'flute', 'whistle',
];
export const KITS = ['acoustic', '808', 'lofi', 'rock', 'soft', 'chip', 'industrial'];
// per-track sound settings: name -> [lowest, highest]
const SETTINGS = { volume: [0, 100], reverb: [0, 100], echo: [0, 100], tone: [0, 100], drive: [0, 100], pan: [-100, 100], octave: [-3, 3] };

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
  // the longest name wins: "distguitar" is not just a "guitar", "darkpad" not just a "pad"
  return INSTRUMENTS.filter(i => track.includes(i)).sort((a, b) => b.length - a.length)[0] || (/bass/.test(track) ? 'bass' : /chord|key/.test(track) ? 'epiano' : /melody|solo|vocal|arp/.test(track) ? 'lead' : 'piano');
}

const SUNG = /^(voice|vocals?|singer)$/;

// "lit-tle dra-gon _" -> one entry per note: a word on its first note, "+" for its other syllables
function syllables(line) {
  const out = [];
  for (const word of line.split(/[\s|]+/)) {
    if (word === '_') { out.push('+~'); continue; }
    const parts = word.split('-').map(p => p.replace(/’/g, "'").replace(/[^\p{L}']/gu, '')).filter(Boolean);
    if (parts.length) out.push(parts.join(''), ...parts.slice(1).map(() => '+'));
  }
  return out;
}

export function parseSong(text) {
  const errors = [];
  const fail = (line, message) => { if (errors.length < 12) errors.push(`Line ${line}: ${message}`); };
  const song = { title: '', tempo: 100, bar: 4, swing: 0, kit: 'acoustic', tracks: [], notes: [], sections: [], beats: 0, errors };
  const forAll = {};
  const tracks = new Map();
  const sections = new Map();
  let order = null;
  let section = null;

  const track = name => {
    let t = tracks.get(name);
    if (!t) {
      const drum = DRUMS.find(d => name === d || name.replace(/\d+$/, '') === d) || null;
      tracks.set(name, t = { name, drum, instrument: drum ? 'drums' : defaultInstrument(name) });
    }
    return t;
  };
  const open = (name, bars) => {
    let s = sections.get(name);
    if (!s) sections.set(name, s = { name, bars, transpose: 0, volume: 100, lines: new Map(), lyrics: [] });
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
    else if ((m = /^(?:tempo|bpm)\s*[:=]\s*(\d+(?:\.\d+)?)/i.exec(line))) song.tempo = Math.min(300, Math.max(30, Number(m[1])));
    else if ((m = /^time\s*[:=]\s*(\d+)\s*\/\s*(\d+)$/i.exec(line))) {
      const bar = Number(m[1]) * 4 / Number(m[2]);
      if ([4, 8, 16].includes(Number(m[2])) && bar >= 1 && bar <= 8) song.bar = bar;
      else fail(n, 'write the time like 4/4, 3/4, 6/8, 5/4 or 7/8.');
    } else if ((m = /^swing\s*[:=]\s*(\d+)/i.exec(line))) song.swing = Math.min(100, Number(m[1]));
    else if ((m = /^kit\s*[:=]\s*([\w-]+)$/i.exec(line))) {
      if (KITS.includes(m[1].toLowerCase())) song.kit = m[1].toLowerCase();
      else fail(n, `there's no drum kit "${m[1]}". Use one of: ${KITS.join(', ')}.`);
    }
    else if ((m = /^instrument\s+([\w-]+)\s*[:=]\s*([\w-]+)$/i.exec(line))) {
      const inst = m[2].toLowerCase();
      if (!INSTRUMENTS.includes(inst)) fail(n, `there's no instrument "${inst}". Use one of: ${INSTRUMENTS.join(', ')}.`);
      else track(m[1].toLowerCase()).instrument = inst;
    } else if ((m = /^(volume|reverb|echo|tone|drive|pan|octave)\s+([\w-]+)\s*[:=]\s*(left|right|center|[+-]?\d+)$/i.exec(line))) {
      const setting = m[1].toLowerCase();
      const [low, high] = SETTINGS[setting];
      const word = { left: -60, right: 60, center: 0 }[m[3].toLowerCase()];
      const value = Math.min(high, Math.max(low, word ?? Number(m[3])));
      if (m[2].toLowerCase() === 'all') forAll[setting] = value;
      else track(m[2].toLowerCase())[setting] = value;
    } else if ((m = /^section\s+([\w-]+)((?:\s+(?:bars|transpose|volume)\s*[:=]\s*[+-]?\d+)*)\s*:?$/i.exec(line))) {
      const option = key => Number(new RegExp(`${key}\\s*[:=]\\s*([+-]?\\d+)`, 'i').exec(m[2])?.[1] ?? NaN);
      section = open(m[1].toLowerCase(), Math.min(64, option('bars') || 0));
      if (!Number.isNaN(option('transpose'))) section.transpose = Math.min(24, Math.max(-24, option('transpose')));
      if (!Number.isNaN(option('volume'))) section.volume = Math.min(100, Math.max(0, option('volume')));
    }
    else if ((m = /^(?:play|order|arrangement)\s*[:=]\s*(.+)$/i.exec(line))) order = { line: n, names: m[1].toLowerCase().split(/[\s,>|]+/).filter(Boolean) };
    else if ((m = /^(?:lyrics|words)\s*:\s*(.*)$/i.exec(line))) {
      section ||= open('main', 0);
      section.lyrics.push(...syllables(m[1]));
    }
    else if ((m = /^([\w-]+)\s*:\s*(.*)$/.exec(line))) {
      const t = track(m[1].toLowerCase());
      section ||= open('main', 0);
      let l = section.lines.get(t.name);
      if (!l) section.lines.set(t.name, l = { events: [], beats: 0 });
      if (t.drum) {
        for (const c of m[2].replace(/[\s|]/g, '')) {
          if (c === 'x' || c === 'X' || c === 'o') l.events.push({ t: l.beats, d: 0.25, vel: c === 'X' ? 1 : c === 'o' ? 0.35 : 0.75 });
          else if (c !== '.' && c !== '-') { fail(n, `drum lines use x (hit), X (hard hit), o (soft hit) and . (rest), not "${c}".`); break; }
          l.beats += 0.25;
        }
      } else {
        for (const token of m[2].split(/[\s|]+/).filter(Boolean)) {
          const mark = /[!?]+$/.exec(token)?.[0][0];
          const [what, len] = token.replace(/[!?]+/g, '').split(':');
          const [top, bottom] = String(len ?? 1).split('/');
          const d = Number(top) / (bottom === undefined ? 1 : Number(bottom));
          if (!(d > 0 && d <= 64)) { fail(n, `"${token}" needs a length in beats above 0, like C4:1.`); continue; }
          if (what !== '-' && what.toLowerCase() !== 'r') {
            for (const name of what.split('+')) {
              const [start, end] = name.split('~');   // C2~G2 slides from one to the other
              const midi = midiOf(start);
              const to = end === undefined ? null : midiOf(end);
              if (midi === null || (end !== undefined && to === null)) fail(n, `"${name}" isn't a note. Write notes like C4, F#3 or Bb2, with beats after a colon (C4:0.5), and - for a rest.`);
              else l.events.push({ t: l.beats, d, midi, ...(to === null ? {} : { to }), vel: mark === '!' ? 1 : mark === '?' ? 0.45 : 0.8 });
            }
          }
          l.beats += d;
        }
      }
      if (l.beats > MAX_BEATS) { fail(n, 'this line is too long.'); l.beats = MAX_BEATS; }
    } else fail(n, `can't read "${line.slice(0, 60)}".`);
  });

  const names = order ? order.names : [...sections.keys()];
  // the voice sings once there are words for it; without any it stays an ordinary instrument
  const singer = [...sections.values()].some(s => s.lyrics.length) ? [...tracks.values()].find(t => SUNG.test(t.name)) : null;
  if (singer) singer.instrument = 'voice', singer.sung = true;
  else if ([...sections.values()].some(s => s.lyrics.length)) errors.push('There are lyrics but no "voice:" line with their notes.');
  if (singer) {
    for (const s of sections.values()) {
      const line = s.lines.get(singer.name);
      if (!line) continue;
      // one voice: of a chord it sings the top note
      line.events = line.events.filter(e => !line.events.some(o => o.t === e.t && o.midi > e.midi));
      if (!s.lyrics.length) errors.push(`Section ${s.name}: the voice has notes but no "lyrics:" line.`);
      else if (s.lyrics.length !== line.events.length) errors.push(`Section ${s.name}: the voice line has ${line.events.length} notes but the lyrics have ${s.lyrics.length} syllables. They must match.`);
    }
  }
  for (const name of names) {
    const s = sections.get(name);
    if (!s) { fail(order.line, `"play" names a section "${name}" that isn't in the song.`); continue; }
    const longest = Math.max(0, ...[...s.lines.values()].map(l => l.beats));
    const beats = s.bars ? s.bars * song.bar : Math.ceil(longest / song.bar - 1e-9) * song.bar;
    if (!beats) continue;
    if (song.beats + beats > MAX_BEATS) { fail(order?.line || 1, 'the song is too long.'); break; }
    for (const [trackName, l] of s.lines) {
      if (!l.beats) continue;
      const t = tracks.get(trackName);
      const shift = s.transpose + 12 * (t.octave || 0);
      const pitch = midi => Math.min(127, Math.max(0, midi + shift));
      let sung = 0;
      for (let at = 0; at < beats - 1e-9 && song.notes.length < MAX_NOTES; at += l.beats) {
        for (const e of l.events) {
          if (at + e.t >= beats - 1e-9) break;
          // swing: the off-beats come a little late
          const late = song.swing && Math.abs(((at + e.t) % 1) - 0.5) < 0.01 ? song.swing / 100 * 0.17 : 0;
          song.notes.push({
            ...(t.sung ? { lyric: s.lyrics.length ? s.lyrics[sung++ % s.lyrics.length] : 'la' } : {}),
            ...e, t: song.beats + at + e.t + late, d: Math.min(e.d, beats - at - e.t), track: trackName, vel: e.vel * s.volume / 100,
            ...(e.midi === undefined ? {} : { midi: pitch(e.midi) }), ...(e.to === undefined ? {} : { to: pitch(e.to) }),
          });
        }
      }
    }
    song.sections.push({ name, start: song.beats, beats });
    song.beats += beats;
  }
  song.tracks = [...tracks.values()].map(t => ({ ...forAll, ...t, volume: t.volume ?? forAll.volume ?? 80 }));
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

Format (this shows the layout only: never reuse its notes, key, tempo or drum pattern):
title: Night Drive
tempo: 92
kit: lofi
swing: 20
instrument lead = theremin
reverb lead = 60
tone pad = 30

section intro bars=2 volume=60
pad:   C3+D#3+G3:8
section verse bars=4
kick:  x... ..x. x... ....
snare: .... x... .... x..o
bass:  C2:1 C2:1! G2:1 A#1~C2:1
lead:  G4:0.5 A#4:0.5 C5:1 -:2 | D#5:1/3 D5:1/3 C5:1/3? C5:3

play: intro verse verse

Notes
- Every track that isn't a drum uses NOTE:beats (C4:1, F#3:0.5, Bb2:2), - for a rest, + for chords (C4+E4+G4:4). Any octave from C0 to C8: go low (C1-C2) for heavy or dark, high (C5-C7) for sparkle.
- ! after a note accents it, ? makes it soft, C2~G2 slides, 1/3 or 2/3 makes triplets.
- A line shorter than its section repeats to fill it.
- Drum tracks are named ${DRUMS.join(', ')}. Each character is a 16th note: x hit, X hard hit, o soft hit, . rest. A 4/4 bar is 16 characters.

Singing (only when the user asks for vocals or lyrics; otherwise leave the song instrumental)
- Add to each section that is sung:
voice:  -:2 C4:0.5 D4:0.5 E4:1 | D4:0.5 C4:0.5 G4:2
lyrics: lit-tle dra-gon in the night
- One syllable per note, rests don't count: "-" splits a word over several notes, "_" holds the last syllable on the next note. Count them: notes and syllables must match exactly.
- The words are really sung by CHiAKi, a natural singing voice (not a choir or synth sound). Don't give the voice track an "instrument" line. Keep it between C3 and G5, mostly C4-D5, one note at a time, notes of 0.5 beats or longer, with rests to breathe between phrases. Write English words only.
- To add vocals to a song that exists, add these lines to its sections and leave the rest as it is. Set "volume voice = 0-100" and "reverb voice = 0-100" like any track.

Sound
- Instruments: ${INSTRUMENTS.join(', ')}. A track named after one uses it; otherwise "instrument name = preset".
- kit: ${KITS.join(', ')}.
- Per track (or "all"): "volume name = 0-100", "reverb name = 0-100" (space), "echo name = 0-100", "tone name = 0-100" (0 muffled and dark, 100 bright), "drive name = 0-100" (distortion), "pan name = -100 to 100", "octave name = -3 to 3".
- time: 3/4, 6/8, 5/4 or 7/8 (default 4/4). swing: 0-100. tempo: 30-300. "section name bars=4 transpose=2 volume=60" changes key or loudness for that section.

Make every song its own. Decide the mood first, then pick key, tempo, register, instruments, kit and rhythm to match. Don't default to A minor or C major, to 4/4 at 90-120, or to piano, pad and a plain kick-snare beat. If the project already has songs, choose differently from them.
- Dark, horror: minor, phrygian (E F G A B C D) or diminished; low drone, darkpad, choir, reese; tone 20-35, reverb high; slow, sparse drums (boom, timpani) or none; half steps and tritones (C to F#).
- Aggressive, metal, boss fight: 140-200; distguitar with drive, rock or industrial kit, low power chords (E2+B2+E3), fast 16th kicks.
- Trap, hip hop: 130-150 with a half-time clap, 808 with slides, rolling hats, kit 808.
- Happy, bright: major or lydian, 110-140, marimba, pluck, whistle, brass, high register, swing.
- Epic, cinematic: strings, brass, choir, timpani, crash; build up section by section; transpose=2 for the last chorus.
- Calm, dreamy: 60-85 or 3/4; dreampad, harp, glass, musicbox; soft kit; lots of reverb and echo.
- Chiptune: chip and square, kit chip, fast arpeggios in 0.25 beats.
- Electronic: supersaw, stab, wobble, four-on-the-floor kick with openhat off-beats. Latin or funk: conga, bongo, cowbell, syncopated bass. Spooky waltz: 3/4, accordion, pizzicato, theremin.
Chords must fit the key; keep bass notes on chord roots, leave rests in the melody, and give the sections real contrast (instruments that drop out and come in, a different rhythm in the chorus, a bridge).

There is no program to run: never use a command to build, play or check a song. The user presses Play in the Music Studio.`;
