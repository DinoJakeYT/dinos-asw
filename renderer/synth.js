// The Music Studio's built-in synthesizer: instruments, drum kits and per-track effects.
// Used both for playing and for saving a .wav, so the two sound the same.

// wave, a/d/s/r: the loudness envelope; cut: low-pass filter in Hz; q: how much it rings.
// osc: extra oscillators as [pitch ratio, level, wave, detune in cents].
// sweep: the filter starts this many times higher and closes; vib: [times a second, cents];
// from: the pitch starts this many semitones away; wob: filter wobbles per beat;
// air: breath noise; drive, reverb, echo: built-in amounts (0-100).
const SYNTHS = {
  piano: { wave: 'triangle', a: 0.005, d: 0.6, s: 0.25, r: 0.3, cut: 4200, osc: [[2, 0.25], [3, 0.08, 'sine']], sweep: 2 },
  epiano: { wave: 'sine', a: 0.008, d: 0.8, s: 0.3, r: 0.4, cut: 3000, osc: [[2, 0.35], [1, 0.5, 'sine', 6]] },
  organ: { wave: 'sine', a: 0.02, d: 0.05, s: 1, r: 0.1, cut: 5000, osc: [[2, 0.6], [3, 0.3], [0.5, 0.5]], vib: [6, 6] },
  accordion: { wave: 'square', a: 0.06, d: 0.1, s: 0.9, r: 0.15, cut: 2600, osc: [[1, 0.8, 'square', 14], [2, 0.3, 'sawtooth']], gain: 0.7 },
  harp: { wave: 'triangle', a: 0.003, d: 1.1, s: 0.02, r: 0.8, cut: 3800, osc: [[2, 0.2, 'sine']], sweep: 2, reverb: 30 },
  marimba: { wave: 'sine', a: 0.002, d: 0.35, s: 0.01, r: 0.25, cut: 6000, osc: [[4, 0.25, 'sine'], [10, 0.04, 'sine']], gain: 1.3 },
  musicbox: { wave: 'sine', a: 0.001, d: 0.9, s: 0.02, r: 0.7, cut: 9000, osc: [[4, 0.3], [2.01, 0.2]], reverb: 35 },
  bell: { wave: 'sine', a: 0.003, d: 1.2, s: 0.05, r: 0.9, cut: 7000, osc: [[2.76, 0.4], [5.4, 0.12]] },
  glass: { wave: 'sine', a: 0.05, d: 1.5, s: 0.3, r: 1.2, cut: 9000, osc: [[2.32, 0.3], [4.25, 0.15], [1, 0.6, 'sine', 8]], reverb: 55 },
  guitar: { wave: 'sawtooth', a: 0.003, d: 0.9, s: 0.08, r: 0.25, cut: 1500, osc: [[1, 0.5, 'triangle', 5], [2, 0.2]], sweep: 3.5 },
  distguitar: { wave: 'sawtooth', a: 0.008, d: 0.3, s: 0.85, r: 0.12, cut: 3200, q: 1.5, osc: [[1, 0.7, 'square', 9], [0.5, 0.4]], drive: 75, gain: 0.55 },
  pluck: { wave: 'triangle', a: 0.003, d: 0.25, s: 0.05, r: 0.15, cut: 3200, osc: [[3, 0.15]], sweep: 2.5 },
  pizzicato: { wave: 'triangle', a: 0.002, d: 0.14, s: 0.01, r: 0.1, cut: 1800, osc: [[2, 0.3, 'sawtooth']], sweep: 3, gain: 1.3 },
  bass: { wave: 'sawtooth', a: 0.008, d: 0.25, s: 0.6, r: 0.1, cut: 620, sweep: 2 },
  sub: { wave: 'sine', a: 0.01, d: 0.2, s: 0.9, r: 0.12, cut: 900, gain: 1.3 },
  '808': { wave: 'sine', a: 0.004, d: 1.4, s: 0.25, r: 0.2, cut: 1800, from: 12, drive: 25, gain: 1.4 },
  synthbass: { wave: 'square', a: 0.005, d: 0.18, s: 0.35, r: 0.08, cut: 700, q: 7, osc: [[0.5, 0.6]], sweep: 5 },
  reese: { wave: 'sawtooth', a: 0.02, d: 0.3, s: 0.9, r: 0.15, cut: 520, q: 2, osc: [[1, 1, 'sawtooth', 22], [1, 1, 'sawtooth', -22]], drive: 30, gain: 0.7 },
  wobble: { wave: 'sawtooth', a: 0.01, d: 0.2, s: 0.9, r: 0.1, cut: 900, q: 9, osc: [[0.5, 0.8, 'square']], wob: 2, drive: 35, gain: 0.7 },
  lead: { wave: 'sawtooth', a: 0.01, d: 0.2, s: 0.6, r: 0.15, cut: 2800, osc: [[1.005, 0.6]], vib: [5.5, 10] },
  square: { wave: 'square', a: 0.008, d: 0.15, s: 0.55, r: 0.12, cut: 2400 },
  saw: { wave: 'sawtooth', a: 0.01, d: 0.2, s: 0.6, r: 0.15, cut: 3600 },
  supersaw: { wave: 'sawtooth', a: 0.02, d: 0.3, s: 0.75, r: 0.3, cut: 5200, osc: [[1, 0.8, 'sawtooth', 16], [1, 0.8, 'sawtooth', -16], [1, 0.5, 'sawtooth', 30], [1, 0.5, 'sawtooth', -30]], gain: 0.5 },
  chip: { wave: 'square', a: 0.001, d: 0.05, s: 0.7, r: 0.03, cut: 12000, gain: 0.7 },
  stab: { wave: 'sawtooth', a: 0.003, d: 0.16, s: 0.05, r: 0.1, cut: 2200, q: 4, osc: [[1, 0.8, 'square', 12], [2, 0.3]], sweep: 4 },
  theremin: { wave: 'sine', a: 0.12, d: 0.2, s: 0.95, r: 0.3, cut: 5000, osc: [[2, 0.08]], vib: [6, 45], from: -3, reverb: 30 },
  pad: { wave: 'sawtooth', a: 0.25, d: 0.6, s: 0.7, r: 0.7, cut: 1400, osc: [[1.008, 0.8]] },
  darkpad: { wave: 'sawtooth', a: 0.8, d: 1, s: 0.8, r: 1.6, cut: 420, q: 4, osc: [[1, 0.9, 'sawtooth', -14], [0.5, 0.8, 'square'], [1.5, 0.15]], vib: [0.3, 9], reverb: 45, gain: 0.8 },
  dreampad: { wave: 'triangle', a: 0.6, d: 1, s: 0.85, r: 1.8, cut: 3200, osc: [[1, 0.8, 'triangle', 11], [2, 0.3, 'sine', -8], [3, 0.08, 'sine']], vib: [4, 7], reverb: 60 },
  strings: { wave: 'sawtooth', a: 0.18, d: 0.4, s: 0.8, r: 0.45, cut: 2400, osc: [[2.003, 0.4], [1, 0.7, 'sawtooth', 9]], vib: [5, 9], gain: 0.8 },
  choir: { wave: 'sawtooth', a: 0.35, d: 0.5, s: 0.85, r: 0.9, cut: 950, q: 5, osc: [[1, 0.8, 'sawtooth', 13], [1, 0.8, 'sawtooth', -13], [2, 0.2, 'sine']], vib: [4.5, 16], air: 0.04, reverb: 50, gain: 0.7 },
  drone: { wave: 'sawtooth', a: 1.5, d: 2, s: 0.9, r: 2.5, cut: 260, q: 6, osc: [[0.5, 1, 'sawtooth', 7], [1.5, 0.35, 'triangle'], [1.06, 0.12, 'sine']], vib: [0.15, 14], reverb: 55, gain: 0.8 },
  brass: { wave: 'sawtooth', a: 0.05, d: 0.25, s: 0.75, r: 0.14, cut: 1500, q: 1.5, osc: [[1, 0.7, 'sawtooth', 8]], sweep: 2.6, vib: [5, 7] },
  flute: { wave: 'sine', a: 0.08, d: 0.2, s: 0.85, r: 0.2, cut: 3500, osc: [[2, 0.12]], vib: [5, 14], air: 0.05 },
  whistle: { wave: 'sine', a: 0.04, d: 0.1, s: 0.95, r: 0.12, cut: 9000, vib: [6, 22], from: -1.5, air: 0.02 },
};

// Drum kits. pitch and len scale the drums, noise scales the hiss, cut dulls the whole kit.
const KIT_SOUNDS = {
  acoustic: { pitch: 1, len: 1, noise: 1 },
  808: { pitch: 0.8, len: 1.9, noise: 0.8, kickLen: 2.2 },
  lofi: { pitch: 0.9, len: 0.85, noise: 0.8, cut: 3400 },
  rock: { pitch: 1.1, len: 1.15, noise: 1.35, drive: 25 },
  soft: { pitch: 0.95, len: 0.9, noise: 0.55, cut: 5000, gain: 0.65 },
  chip: { pitch: 1.3, len: 0.6, noise: 0.9, wave: 'square' },
  industrial: { pitch: 0.85, len: 1.1, noise: 1.3, drive: 70, gain: 0.7, wave: 'square' },
};

const audioCache = new WeakMap();   // per AudioContext: noise, the reverb and each track's output
function cacheOf(ac) {
  let c = audioCache.get(ac);
  if (!c) audioCache.set(ac, c = { buses: new Map(), curves: new Map() });
  return c;
}

function random(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 1073741823 - 1;
}

function noise(ac) {
  const c = cacheOf(ac);
  if (c.noise) return c.noise;
  c.noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const data = c.noise.getChannelData(0);
  const next = random(1);   // the same noise every time, so an export sounds like the playback
  for (let i = 0; i < data.length; i++) data[i] = next();
  return c.noise;
}

function reverbInput(ac, out) {
  const c = cacheOf(ac);
  if (c.reverb) return c.reverb;
  const length = Math.round(ac.sampleRate * 2.8);
  const impulse = ac.createBuffer(2, length, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    const next = random(7 + ch);
    for (let i = 0; i < length; i++) data[i] = next() * (1 - i / length) ** 3;
  }
  c.reverb = ac.createConvolver();
  c.reverb.buffer = impulse;
  c.reverb.connect(out);
  return c.reverb;
}

function shaper(ac, amount) {
  const c = cacheOf(ac);
  let curve = c.curves.get(amount);
  if (!curve) {
    const k = 1 + (amount / 100) ** 2 * 40;
    curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(k * (i / 511.5 - 1)) / Math.tanh(k) * (1 - amount / 250);
    c.curves.set(amount, curve);
  }
  const node = ac.createWaveShaper();
  node.curve = curve;
  return node;
}

const toneHz = tone => 180 * 2 ** (tone / 100 * 7);   // 0: muffled, 100: wide open

// Where a track's sound goes: its tone filter and pan, plus what it sends to the reverb and echo.
function busFor(ac, out, song, track, preset, kit) {
  const reverb = track.reverb ?? preset?.reverb ?? 0;
  const echo = track.echo ?? preset?.echo ?? 0;
  const cut = track.tone !== undefined && track.drum ? toneHz(track.tone) : kit?.cut;
  const key = [track.name, reverb, echo, track.pan || 0, cut || 0, song.tempo].join(' ');
  const { buses } = cacheOf(ac);
  let input = buses.get(key);
  if (input) return input;
  input = ac.createGain();
  let end = input;
  const chain = node => { end.connect(node); end = node; };
  if (cut) {
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cut;
    chain(f);
  }
  if (track.pan) {
    const p = ac.createStereoPanner();
    p.pan.value = track.pan / 100;
    chain(p);
  }
  end.connect(out);
  const send = (to, level) => {
    const g = ac.createGain();
    g.gain.value = level;
    end.connect(g).connect(to);
  };
  if (reverb) send(reverbInput(ac, out), reverb / 100 * 0.9);
  if (echo) {
    const delay = ac.createDelay(4);
    delay.delayTime.value = Math.min(4, 45 / song.tempo);   // three quarters of a beat
    const back = ac.createGain();
    back.gain.value = 0.25 + echo / 100 * 0.4;
    delay.connect(back).connect(delay);
    delay.connect(out);
    send(delay, echo / 100 * 0.7);
  }
  buses.set(key, input);
  return input;
}

function playDrum(ac, out, drum, at, vol, kit) {
  const hit = (node, when, len, level) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(level * vol * (kit.gain || 1), when);
    g.gain.exponentialRampToValueAtTime(0.001, when + len);
    if (kit.drive) {
      const d = shaper(ac, kit.drive);
      node.connect(d).connect(g);
    } else node.connect(g);
    g.connect(out);
  };
  const tone = (from, to, len, level, type = 'sine', when = at) => {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from * kit.pitch, when);
    o.frequency.exponentialRampToValueAtTime(to * kit.pitch, when + len);
    hit(o, when, len, level);
    o.start(when);
    o.stop(when + len + 0.02);
  };
  const hiss = (type, freq, len, level, when = at, q = 1) => {
    const s = ac.createBufferSource();
    const f = ac.createBiquadFilter();
    s.buffer = noise(ac);
    s.loop = true;
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    s.connect(f);
    hit(f, when, len * kit.len, level * kit.noise);
    s.start(when);
    s.stop(when + len * kit.len + 0.02);
  };
  const len = seconds => seconds * kit.len;
  const body = kit.wave || 'triangle';
  switch (drum) {
    case 'kick': tone(150, 42, 0.28 * (kit.kickLen || kit.len), 1); break;
    case 'snare': tone(220, 130, len(0.12), 0.45, body); hiss('highpass', 1200, 0.18, 0.55); break;
    case 'clap': for (const d of [0, 0.012, 0.026]) hiss('bandpass', 1500, 0.12, 0.5, at + d); break;
    case 'snap': hiss('bandpass', 2600, 0.06, 0.9, at, 3); break;
    case 'rim': tone(1700, 1500, 0.035, 0.35, 'square'); hiss('bandpass', 3500, 0.03, 0.4, at, 4); break;
    case 'hat': hiss('highpass', 7500, 0.05, 0.3); break;
    case 'openhat': hiss('highpass', 7000, 0.3, 0.28); break;
    case 'shaker': hiss('bandpass', 6000, 0.09, 0.35, at + 0.015, 2); break;
    case 'tambourine': hiss('highpass', 8500, 0.18, 0.3); hiss('highpass', 9000, 0.06, 0.25, at + 0.03); break;
    case 'tom': tone(190, 90, len(0.3), 0.7); break;
    case 'lowtom': tone(120, 60, len(0.4), 0.8); break;
    case 'hightom': tone(300, 160, len(0.22), 0.6); break;
    case 'conga': tone(330, 290, len(0.18), 0.55); break;
    case 'bongo': tone(480, 420, len(0.12), 0.5); break;
    case 'cowbell': tone(560, 550, len(0.25), 0.18, 'square'); tone(845, 835, len(0.25), 0.14, 'square'); break;
    case 'block': tone(1100, 950, 0.07, 0.4); break;
    case 'ride': hiss('highpass', 5500, 0.5, 0.16); tone(900, 880, 0.4, 0.06, 'square'); break;
    case 'crash': hiss('highpass', 3500, 1.3, 0.32); break;
    case 'boom': tone(90, 28, 1.6, 1); hiss('lowpass', 220, 1.1, 0.7); break;
    case 'timpani': tone(110, 96, 1.1, 0.9); tone(166, 150, 0.6, 0.25); hiss('lowpass', 500, 0.12, 0.4); break;
  }
}

function envelope(ac, at, peak, attack, decay, sustain, hold, release) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.setTargetAtTime(peak * sustain, at + attack, decay / 3);
  g.gain.setTargetAtTime(0, at + Math.max(hold, attack), release / 4);
  return g;
}

function playNote(ac, out, song, track, note, at, seconds) {
  const vol = (track.volume / 100) * note.vel;
  if (vol <= 0) return;
  if (track.drum) {
    const kit = KIT_SOUNDS[song.kit] || KIT_SOUNDS.acoustic;
    return playDrum(ac, busFor(ac, out, song, track, null, kit), track.drum, at, vol, kit);
  }
  const p = SYNTHS[track.instrument] || SYNTHS.piano;
  const hold = Math.max(0.03, seconds * 0.95);
  const stop = at + Math.max(hold, p.a) + p.r + 0.05;
  const freq = midi => 440 * 2 ** ((midi - 69) / 12);

  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = p.q ?? 0.7;
  // tone 50 is the instrument's own; 0 and 100 are three octaves darker or brighter
  const cut = Math.min(18000, p.cut * 2 ** (((track.tone ?? 50) - 50) / 17));
  filter.frequency.setValueAtTime(Math.min(18000, cut * (p.sweep || 1)), at);
  if (p.sweep) filter.frequency.setTargetAtTime(cut, at + p.a, p.d / 4);

  // oscillators that move other settings: vibrato and filter wobble
  const lfo = (rate, depth, target) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = rate;
    g.gain.value = depth;
    o.connect(g).connect(target);
    o.start(at);
    o.stop(stop);
  };
  if (p.wob) lfo(p.wob * song.tempo / 60, cut * 0.8, filter.frequency);

  const mix = ac.createGain();
  for (const [ratio, level, wave = p.wave, detune = 0] of [[1, 1], ...(p.osc || [])]) {
    const o = ac.createOscillator();
    const l = ac.createGain();
    o.type = wave;
    const target = freq(note.midi) * ratio;
    if (note.to !== undefined) {   // a slide written in the song
      o.frequency.setValueAtTime(target, at);
      o.frequency.setValueAtTime(target, at + hold * 0.35);
      o.frequency.exponentialRampToValueAtTime(freq(note.to) * ratio, at + hold * 0.9);
    } else if (p.from) {
      o.frequency.setValueAtTime(target * 2 ** (p.from / 12), at);
      o.frequency.exponentialRampToValueAtTime(target, at + 0.07);
    } else o.frequency.value = target;
    o.detune.value = detune;
    if (p.vib) lfo(p.vib[0], p.vib[1], o.detune);
    l.gain.value = level;
    o.connect(l).connect(mix);
    o.start(at);
    o.stop(stop);
  }
  if (p.air) {
    const s = ac.createBufferSource();
    const g = ac.createGain();
    s.buffer = noise(ac);
    s.loop = true;
    g.gain.value = p.air * 4;
    s.connect(g).connect(mix);
    s.start(at);
    s.stop(stop);
  }

  const drive = track.drive ?? p.drive ?? 0;
  if (drive) mix.connect(shaper(ac, drive)).connect(filter);
  else mix.connect(filter);
  // very low notes need more level to be heard as loud as the rest
  const low = note.midi < 36 ? 1.25 : 1;
  const env = envelope(ac, at, vol * 0.22 * (p.gain || 1) * low, p.a, p.d, p.s, hold, p.r);
  filter.connect(env).connect(busFor(ac, out, song, track, p));
}

// everything goes through a limiter, so a busy song doesn't crackle
function master(ac) {
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 12;
  comp.connect(ac.destination);
  const gain = ac.createGain();
  gain.gain.value = 0.5;   // headroom, so an export doesn't clip
  gain.connect(comp);
  return gain;
}
