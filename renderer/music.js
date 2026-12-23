// The Music Studio: a panel beside the chat that shows the project's .song files as the AI writes them,
// plays them with a built-in synthesizer and saves them as .wav.

const studio = {
  open: false, library: false, sel: null, selTracks: new Set(), check: null, composing: false, needsChat: false, polled: 0, data: null, file: null, key: '', timer: 0, seen: new Set(), autoOpened: new Set(),
  audio: null, playing: false, loop: true, startBeat: 0, startTime: 0, nextBeat: 0, pump: 0, raf: 0,
};

const TRACK_COLORS = ['#14b8a6', '#f59e0b', '#8b5cf6', '#ef4444', '#3b82f6', '#22c55e', '#ec4899', '#a3a3a3'];
const trackColor = (song, name) => TRACK_COLORS[Math.max(0, song.tracks.findIndex(t => t.name === name)) % TRACK_COLORS.length];

// ---------- synthesizer ----------

// type, attack, decay, sustain, release, filter (Hz), a second oscillator (ratio, level)
const PRESETS = {
  piano: ['triangle', 0.005, 0.6, 0.25, 0.3, 4200, [2, 0.25]],
  epiano: ['sine', 0.008, 0.8, 0.3, 0.4, 3000, [2, 0.35]],
  bass: ['sawtooth', 0.008, 0.25, 0.6, 0.1, 620],
  sub: ['sine', 0.01, 0.2, 0.9, 0.12, 900],
  lead: ['sawtooth', 0.01, 0.2, 0.6, 0.15, 2800, [1.005, 0.6]],
  square: ['square', 0.008, 0.15, 0.55, 0.12, 2400],
  saw: ['sawtooth', 0.01, 0.2, 0.6, 0.15, 3600],
  pad: ['sawtooth', 0.25, 0.6, 0.7, 0.7, 1400, [1.008, 0.8]],
  strings: ['sawtooth', 0.18, 0.4, 0.8, 0.45, 2400, [2.003, 0.4]],
  pluck: ['triangle', 0.003, 0.25, 0.05, 0.15, 3200, [3, 0.15]],
  bell: ['sine', 0.003, 1.2, 0.05, 0.9, 7000, [2.76, 0.4]],
  organ: ['sine', 0.02, 0.05, 1, 0.1, 5000, [2, 0.6]],
  flute: ['sine', 0.08, 0.2, 0.85, 0.2, 3500, [2, 0.12]],
  chip: ['square', 0.001, 0.05, 0.7, 0.03, 8000],
};

const noiseBuffers = new WeakMap();
function noise(ac) {
  let buf = noiseBuffers.get(ac);
  if (buf) return buf;
  buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const data = buf.getChannelData(0);
  let seed = 1;   // the same noise every time, so an export sounds like the playback
  for (let i = 0; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = seed / 1073741823 - 1; }
  noiseBuffers.set(ac, buf);
  return buf;
}

function envelope(ac, out, at, peak, attack, decay, sustain, hold, release) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.setTargetAtTime(peak * sustain, at + attack, decay / 3);
  g.gain.setTargetAtTime(0, at + Math.max(hold, attack), release / 4);
  g.connect(out);
  return g;
}

function playDrum(ac, out, drum, at, vol) {
  const tone = (from, to, len, level, type = 'sine') => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(level * vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + len);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + len + 0.02);
  };
  const hiss = (type, freq, len, level) => {
    const s = ac.createBufferSource();
    const f = ac.createBiquadFilter();
    const g = ac.createGain();
    s.buffer = noise(ac);
    f.type = type;
    f.frequency.value = freq;
    g.gain.setValueAtTime(level * vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + len);
    s.connect(f).connect(g).connect(out);
    s.start(at);
    s.stop(at + len + 0.02);
  };
  if (drum === 'kick') tone(150, 42, 0.28, 1);
  else if (drum === 'snare') { tone(220, 130, 0.12, 0.45, 'triangle'); hiss('highpass', 1200, 0.18, 0.55); }
  else if (drum === 'clap') for (const d of [0, 0.012, 0.026]) { const t = at; at = t + d; hiss('bandpass', 1500, 0.12, 0.5); at = t; }
  else if (drum === 'hat') hiss('highpass', 7500, 0.05, 0.3);
  else if (drum === 'openhat') hiss('highpass', 7000, 0.3, 0.28);
  else if (drum === 'tom') tone(190, 90, 0.3, 0.7);
  else if (drum === 'ride') { hiss('highpass', 5500, 0.5, 0.16); tone(900, 880, 0.4, 0.06, 'square'); }
  else if (drum === 'crash') hiss('highpass', 3500, 1.3, 0.32);
}

function playNote(ac, out, track, note, at, seconds) {
  const vol = (track.volume / 100) * note.vel;
  if (vol <= 0) return;
  if (track.drum) return playDrum(ac, out, track.drum, at, vol);
  const [type, attack, decay, sustain, release, cutoff, second] = PRESETS[track.instrument] || PRESETS.piano;
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const hold = Math.max(0.03, seconds * 0.95);
  const g = envelope(ac, out, at, vol * 0.22, attack, decay, sustain, hold, release);
  filter.connect(g);
  const freq = 440 * 2 ** ((note.midi - 69) / 12);
  for (const [ratio, level] of [[1, 1], ...(second ? [second] : [])]) {
    const o = ac.createOscillator();
    const l = ac.createGain();
    o.type = type;
    o.frequency.value = freq * ratio;
    l.gain.value = level;
    o.connect(l).connect(filter);
    o.start(at);
    o.stop(at + hold + release + 0.05);
  }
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

// ---------- playback ----------

// in the Music tab songs come from every chat, so the chat is part of a song's key
const songKey = s => (s.chat ? `${s.chat}/${s.name}` : s.name);
const studioEntry = () => studio.data?.songs.find(s => songKey(s) === studio.file) || null;
const studioSong = () => studioEntry()?.song || null;
const beatSeconds = song => 60 / song.tempo;

function currentBeat() {
  const song = studioSong();
  if (!studio.playing || !song) return studio.startBeat;
  const beat = studio.startBeat + (studio.audio.currentTime - studio.startTime) / beatSeconds(song);
  return studio.loop && song.beats ? beat % song.beats : Math.min(beat, song.beats);
}

// Schedules a little ahead, so a song the AI changes while it plays is heard from the next beat on.
function pumpAudio() {
  const song = studioSong();
  if (!studio.playing || !song?.beats) return stopSong();
  const spb = beatSeconds(song);
  const ahead = studio.startBeat + (studio.audio.currentTime + 0.35 - studio.startTime) / spb;
  const byName = Object.fromEntries(song.tracks.map(t => [t.name, t]));
  const end = studio.loop ? ahead : Math.min(ahead, song.beats);
  while (studio.nextBeat < end) {
    const lap = Math.floor(studio.nextBeat / song.beats);
    const from = studio.nextBeat - lap * song.beats;
    const to = Math.min(song.beats, from + (end - studio.nextBeat));
    for (const n of song.notes) {
      if (n.t < from - 1e-9 || n.t >= to - 1e-9) continue;
      const at = studio.startTime + (lap * song.beats + n.t - studio.startBeat) * spb;
      playNote(studio.audio, studio.out, byName[n.track], n, Math.max(at, studio.audio.currentTime), n.d * spb);
    }
    if (to - from < 1e-9) break;
    studio.nextBeat += to - from;
  }
  if (!studio.loop && studio.audio.currentTime > studio.startTime + (song.beats - studio.startBeat) * spb + 1) {
    stopSong();
    studio.startBeat = 0;
    drawRoll();
  }
}

function playSong(from = studio.startBeat) {
  const song = studioSong();
  if (!song?.beats) return;
  stopSong();
  studio.audio = new AudioContext();
  studio.out = master(studio.audio);
  studio.playing = true;
  studio.startBeat = studio.nextBeat = from >= song.beats ? 0 : from;
  studio.startTime = studio.audio.currentTime + 0.08;
  pumpAudio();
  studio.pump = setInterval(pumpAudio, 80);
  const frame = () => {
    if (!studio.playing) return;
    drawRoll();
    studio.raf = requestAnimationFrame(frame);
  };
  frame();
  $('studioPlay').textContent = 'Pause';
}

function stopSong() {
  if (!studio.playing) return;
  studio.startBeat = currentBeat();
  studio.playing = false;
  clearInterval(studio.pump);
  cancelAnimationFrame(studio.raf);
  studio.audio.close();
  $('studioPlay').textContent = 'Play';
}

// ---------- saving as audio ----------

async function renderWav(song) {
  const spb = beatSeconds(song);
  const rate = 44100;
  const ac = new OfflineAudioContext(2, Math.ceil((song.beats * spb + 2) * rate), rate);
  const out = master(ac);
  const byName = Object.fromEntries(song.tracks.map(t => [t.name, t]));
  for (const n of song.notes) playNote(ac, out, byName[n.track], n, n.t * spb, n.d * spb);
  const audio = await ac.startRendering();
  const frames = audio.length;
  const bytes = new DataView(new ArrayBuffer(44 + frames * 4));
  const text = (at, s) => { for (let i = 0; i < s.length; i++) bytes.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); bytes.setUint32(4, 36 + frames * 4, true); text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 2, true);
  bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 4, true); bytes.setUint16(32, 4, true); bytes.setUint16(34, 16, true);
  text(36, 'data'); bytes.setUint32(40, frames * 4, true);
  const channels = [audio.getChannelData(0), audio.getChannelData(1)];
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < 2; c++) bytes.setInt16(44 + i * 4 + c * 2, Math.max(-1, Math.min(1, channels[c][i])) * 32767, true);
  }
  return new Uint8Array(bytes.buffer);
}

// ---------- drawing ----------

function drawRoll() {
  const canvas = $('studioRoll');
  const song = studioSong();
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const c = canvas.getContext('2d');
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, width, height);
  if (!song?.beats) return;
  const style = getComputedStyle(document.body);
  const muted = style.getPropertyValue('--muted');
  const line = style.getPropertyValue('--border');
  const x = beat => (beat / song.beats) * width;

  const melodic = song.notes.filter(n => n.midi !== undefined);
  const drums = song.tracks.filter(t => t.drum && song.notes.some(n => n.track === t.name));
  const top = 18;
  const drumHeight = drums.length * 11;
  const low = Math.min(...melodic.map(n => n.midi), 72) - 2;
  const high = Math.max(...melodic.map(n => n.midi), 48) + 2;
  const noteHeight = (height - top - drumHeight - 8) / (high - low + 1);

  c.strokeStyle = line;
  c.lineWidth = 1;
  const barStep = song.beats > 256 ? 16 : 4;
  c.beginPath();
  for (let b = 0; b <= song.beats; b += barStep) { c.moveTo(Math.round(x(b)) + 0.5, top); c.lineTo(Math.round(x(b)) + 0.5, height); }
  c.stroke();
  c.font = '11px "Segoe UI", sans-serif';
  c.fillStyle = muted;
  for (const s of song.sections) {
    c.fillRect(Math.round(x(s.start)), 0, 1, height);
    c.fillText(s.name, x(s.start) + 4, 12, Math.max(8, x(s.beats) - 8));
  }

  const now = performance.now();
  const beat = currentBeat();
  const paint = (n, nx, ny, w, h) => {
    const key = `${n.track} ${n.t} ${n.midi ?? ''}`;
    const fresh = studio.fresh?.has(key) && now < studio.freshUntil;
    const sounding = studio.playing && beat >= n.t && beat < n.t + n.d;
    c.fillStyle = sounding || fresh ? style.getPropertyValue('--text') : trackColor(song, n.track);
    c.globalAlpha = studio.selTracks.size && !studio.selTracks.has(n.track) ? 0.25 : 1;
    c.fillRect(nx, ny, w, h);
    c.globalAlpha = 1;
  };
  if (studio.sel) {
    c.fillStyle = style.getPropertyValue('--accent');
    c.globalAlpha = 0.22;
    c.fillRect(x(studio.sel.from), 0, x(studio.sel.to) - x(studio.sel.from), height);
    c.globalAlpha = 1;
  }
  for (const n of melodic) paint(n, x(n.t) + 0.5, top + (high - n.midi) * noteHeight, Math.max(1.5, x(n.d) - 1), Math.max(2, noteHeight - 1));
  drums.forEach((t, row) => {
    for (const n of song.notes) if (n.track === t.name) paint(n, x(n.t) + 0.5, height - drumHeight + row * 11 + 1, Math.max(1.5, x(0.25) - 1), 8);
  });

  c.fillStyle = style.getPropertyValue('--warn');
  c.fillRect(x(beat), 0, 2, height);
}

function renderStudio() {
  const data = studio.data;
  const songs = data?.songs || [];
  const select = $('studioSong');
  select.innerHTML = '';
  const list = $('studioList');
  list.innerHTML = '';
  for (const s of songs) {
    const label = s.song.title ? `${s.song.title} (${s.name})` : s.name;
    if (!studio.library) { select.add(new Option(label, songKey(s), false, songKey(s) === studio.file)); continue; }
    const row = el('<button class="st-song"><b></b><span></span></button>');
    row.classList.toggle('on', songKey(s) === studio.file);
    row.querySelector('b').textContent = s.song.title || s.name;
    row.querySelector('span').textContent = `${s.name} · ${s.title}`;
    row.addEventListener('click', () => pickSong(songKey(s)));
    list.appendChild(row);
  }
  const song = studioSong();
  select.hidden = !songs.length || studio.library;
  list.hidden = !songs.length || !studio.library;
  $('studioOpenChat').hidden = !studio.library;
  $('studioNew').hidden = !studio.library;
  $('studioEmpty').hidden = !!song;
  $('studioMain').hidden = !song;
  if (!song) { renderSelection(); return stopSong(); }
  const seconds = Math.round(song.beats * beatSeconds(song));
  $('studioInfo').textContent = `${Math.round(song.tempo)} BPM · ${song.tracks.length} track${song.tracks.length === 1 ? '' : 's'} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}${studioEntry().writing ? ' · the AI is writing…' : ''}`;
  const tracks = $('studioTracks');
  tracks.innerHTML = '';
  for (const t of song.tracks) {
    const row = el('<button class="st-track" title="Pick this instrument to change only it"><i></i><b></b><span></span></button>');
    row.classList.toggle('on', studio.selTracks.has(t.name));
    row.addEventListener('click', () => {
      if (!studio.selTracks.delete(t.name)) studio.selTracks.add(t.name);
      renderStudio();
    });
    row.querySelector('i').style.background = trackColor(song, t.name);
    row.querySelector('b').textContent = t.name;
    const count = song.notes.filter(n => n.track === t.name).length;
    row.querySelector('span').textContent = `${t.drum ? 'drums' : t.instrument} · ${count} note${count === 1 ? '' : 's'}`;
    tracks.appendChild(row);
  }
  $('studioErrors').textContent = song.errors.join('\n');
  $('studioPlay').disabled = $('studioExport').disabled = !song.beats;
  renderSelection();
  drawRoll();
}

// A .song the AI is writing right now shows before it's saved.
function liveSong() {
  if (!state.running) return null;
  const item = [...(state.chat?.items || [])].reverse().find(i => i?.type === 'tool' && i.name === 'Write' && i.status === 'running' && /\.song$/i.test(i.input?.file_path || ''));
  return item?.input?.content ? { name: baseName(item.input.file_path), text: item.input.content } : null;
}

async function refreshStudio() {
  if (!studio.open) return;
  // the tab reads every chat's folder, so it looks less often while nothing is being written
  if (studio.library && !state.running && studio.key && Date.now() - studio.polled < 3000) return;
  studio.polled = Date.now();
  const source = () => (studio.library ? `*${state.chatId}` : state.chatId);
  const id = source();
  const live = liveSong();
  const data = studio.library ? await api.music('*', live, state.chatId) : id ? await api.music(id, live) : { songs: [] };
  if (!studio.open || id !== source()) return;
  checkRebuild(data);
  const key = JSON.stringify(data);
  if (key === studio.key) return;
  const before = studioSong();
  studio.key = key;
  studio.data = data;
  if (studio.needsChat) {   // just arrived on the tab: show a song and the chat it belongs to
    studio.needsChat = false;
    const pick = data.songs.find(s => s.chat === state.chatId) || data.songs[0];
    if (!pick) return newSong();
    studio.file = songKey(pick);
    if (pick.chat !== state.chatId) openChat(pick.chat, { inMusic: true });
  }
  if (studio.composing) {   // a new song: nothing is selected until this chat makes one
    const mine = data.songs.find(s => s.chat === state.chatId);
    studio.file = mine ? songKey(mine) : null;
    if (mine) studio.composing = false;
  } else if (!studioEntry()) studio.file = data.songs[0] ? songKey(data.songs[0]) : null;
  const writing = data.songs.find(s => s.writing);
  if (writing) { studio.file = songKey(writing); studio.composing = false; }
  // notes that weren't there a moment ago light up
  const song = studioSong();
  if (before && song) {
    const old = new Set(before.notes.map(n => `${n.track} ${n.t} ${n.midi ?? ''}`));
    studio.fresh = new Set(song.notes.map(n => `${n.track} ${n.t} ${n.midi ?? ''}`).filter(k => !old.has(k)));
    studio.freshUntil = performance.now() + 900;
    setTimeout(drawRoll, 950);
  }
  renderStudio();
}

function showStudio(on) {
  studio.open = on;
  $('studio').hidden = !on;
  document.body.classList.toggle('studio-open', on && !studio.library);
  $('musicBtn').classList.toggle('active', on);
  clearInterval(studio.timer);
  if (!on) return stopSong();
  studio.key = '';
  studio.timer = setInterval(refreshStudio, 700);
  refreshStudio();
}

// another chat: its songs, from the start
function studioChatChanged() {
  if (studio.library) { studio.key = ''; return renderScope(); }   // the tab keeps its songs; only the chat beside it changed
  stopSong();
  Object.assign(studio, { data: null, file: null, key: '', startBeat: 0, fresh: null });
  clearSelection();
  if (studio.open) { renderStudio(); refreshStudio(); }
}

// opens by itself the first time an AI starts writing a song in a chat
function studioSaw(item) {
  if (item?.type !== 'tool' || !/^(Write|Edit)$/.test(item.name) || item.status !== 'running' || !/\.song$/i.test(item.input?.file_path || '')) return;
  if (!studio.open && !document.body.classList.contains('paged') && !studio.autoOpened.has(state.chatId)) {
    studio.autoOpened.add(state.chatId);
    showStudio(true);
  }
}

$('musicBtn').addEventListener('click', () => { closePopover(); showStudio(!studio.open); });
$('studioClose').addEventListener('click', () => showStudio(false));
$('studioPlay').addEventListener('click', () => (studio.playing ? (stopSong(), drawRoll()) : playSong()));
$('studioStop').addEventListener('click', () => { stopSong(); studio.startBeat = 0; drawRoll(); });
$('studioLoop').addEventListener('change', () => { studio.loop = $('studioLoop').checked; if (studio.playing) playSong(currentBeat()); });
function pickSong(key) {
  stopSong();
  studio.file = key;
  studio.startBeat = 0;
  studio.composing = false;
  studio.check = null;
  $('studioStatus').textContent = '';
  clearSelection();
  renderStudio();
  const chat = studioEntry()?.chat;
  if (studio.library && chat && chat !== state.chatId) openChat(chat, { inMusic: true });
}

function newSong() {
  stopSong();
  Object.assign(studio, { composing: true, file: null, check: null, startBeat: 0 });
  $('studioStatus').textContent = '';
  clearSelection();
  newChat({ inMusic: true });
  renderStudio();
}
$('studioNew').addEventListener('click', newSong);

// ---------- picking a part to rebuild ----------

const barsOf = sel => `bar${sel.to - sel.from > 4 ? 's' : ''} ${sel.from / 4 + 1}${sel.to - sel.from > 4 ? `–${sel.to / 4}` : ''}`;
const sectionsIn = (song, sel) => song.sections.map((s, i) => ({ ...s, at: i + 1 })).filter(s => s.start < sel.to && s.start + s.beats > sel.from);

// What the selection means, in words for the chat and in detail for the AI. Null: the whole song.
function studioScope() {
  const entry = studioEntry();
  const song = entry?.song;
  const { sel } = studio;
  const tracks = [...studio.selTracks].filter(n => song?.tracks.some(t => t.name === n));
  if (!studio.open || !song || (!sel && !tracks.length) || (entry.chat && entry.chat !== state.chatId)) return null;
  const parts = sel ? sectionsIn(song, sel) : [];
  const where = sel ? `${barsOf(sel)} (${[...new Set(parts.map(p => p.name))].join(', ')})` : 'the whole length';
  const who = tracks.length ? `the ${tracks.join(' and ')} track${tracks.length > 1 ? 's' : ''}` : 'all tracks';
  const label = `${where} of ${entry.name}, ${who}`;
  const note = [
    `This message is about one part of the song in the file ${entry.name}. Edit that file; don't write a new song.`,
    `Change ONLY ${who} in ${sel ? `${barsOf(sel)} (beats ${sel.from} to ${sel.to} from the start)` : 'the song'}. Every other note, the tempo and the instruments must stay exactly as they are.`,
    sel ? `The order is "play: ${song.sections.map(s => s.name).join(' ')}". The selected bars are in ${parts.map(p => `position ${p.at} of that list ("${p.name}", which is bars ${p.start / 4 + 1} to ${(p.start + p.beats) / 4})`).join(' and ')}.` : '',
    sel ? 'A section sounds the same everywhere "play:" names it. If a section you need to change also plays outside the selected bars, copy it under a new name (for example chorus2), change only the copy, and put the new name at that position in "play:".' : '',
  ].filter(Boolean).join(' ');
  return { label, note, key: studio.file, sel, tracks: new Set(tracks), outside: outsideNotes(song, sel, new Set(tracks)), all: noteKeys(song.notes) };
}

const noteKeys = notes => notes.map(n => `${n.track} ${n.t} ${n.d} ${n.midi ?? ''}`).sort().join('|');
const outsideNotes = (song, sel, tracks) => noteKeys(song.notes.filter(n => (sel && (n.t < sel.from || n.t >= sel.to)) || (tracks.size && !tracks.has(n.track))));

function studioSent(scope) {
  studio.check = { ...scope, chat: state.chatId, at: Date.now() };
  $('studioStatus').textContent = `Rebuilding ${scope.label}…`;
  clearSelection();
}

// after the AI is done, say whether it really left the rest alone
function checkRebuild(data) {
  const check = studio.check;
  if (!check || state.running || Date.now() - check.at < 3000 || check.chat !== state.chatId) return;
  const song = data.songs.find(s => songKey(s) === check.key)?.song;
  if (!song) return;
  studio.check = null;
  const before = check.outside ? check.outside.split('|') : [];
  const after = new Set(outsideNotes(song, check.sel, check.tracks).split('|').filter(Boolean));
  const lost = before.filter(k => !after.delete(k)).length;
  $('studioStatus').textContent = noteKeys(song.notes) === check.all ? 'Nothing in the song changed.'
    : lost || after.size ? `Heads up: notes outside your selection changed too (${lost} removed or moved, ${after.size} added). "Undo" on your message in the chat takes it back.`
      : 'Rebuilt that part. Everything outside it is unchanged.';
}

function clearSelection() {
  studio.sel = null;
  studio.selTracks.clear();
  renderSelection();
}

function renderSelection() {
  const song = studioSong();
  const any = !!song && (!!studio.sel || !!studio.selTracks.size);
  const what = any ? [studio.sel ? `${barsOf(studio.sel)} (${[...new Set(sectionsIn(song, studio.sel).map(p => p.name))].join(', ')})` : 'Whole song', studio.selTracks.size ? [...studio.selTracks].join(', ') : 'all instruments'].join(' · ') : '';
  $('studioSelText').textContent = any ? `Selected: ${what}` : 'Don\'t like a part? Drag across it above, or click an instrument below.';
  $('studioRebuild').hidden = $('studioSelClear').hidden = !any;
  $('studioRebuild').disabled = state.running;
  renderScope();
}

function renderScope() {
  const chip = $('scopeChip');
  const scope = studioScope();
  chip.hidden = !scope;
  if (scope) chip.querySelector('span').textContent = `Changing only ${scope.label}`;
}

$('studioRebuild').addEventListener('click', () => {
  els.input.value = els.input.value.trim() || "I don't like this part. Rebuild it with something better.";
  autosize();
  sendMessage();
});
$('studioSelClear').addEventListener('click', () => { clearSelection(); renderStudio(); });
$('scopeChip').querySelector('button').addEventListener('click', () => { clearSelection(); renderStudio(); });
$('studioSong').addEventListener('change', () => pickSong($('studioSong').value));
$('studioOpenChat').addEventListener('click', () => { const chat = studioEntry()?.chat; if (chat) openChat(chat); });
// a click moves the play position, a drag picks whole bars
let dragFrom = null;
let dragged = false;
const beatAt = e => {
  const box = $('studioRoll').getBoundingClientRect();
  return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (studioSong()?.beats || 0);
};
$('studioRoll').addEventListener('pointerdown', e => {
  if (!studioSong()?.beats || e.button) return;
  dragFrom = { x: e.clientX, beat: beatAt(e) };
  dragged = false;
  $('studioRoll').setPointerCapture(e.pointerId);
});
$('studioRoll').addEventListener('pointermove', e => {
  if (!dragFrom || (!dragged && Math.abs(e.clientX - dragFrom.x) < 5)) return;
  dragged = true;
  const [a, b] = [dragFrom.beat, beatAt(e)].sort((p, q) => p - q);
  const from = Math.floor(a / 4) * 4;
  studio.sel = { from, to: Math.min(studioSong().beats, Math.max(from + 4, Math.ceil(b / 4) * 4)) };
  renderSelection();
  drawRoll();
});
$('studioRoll').addEventListener('pointerup', e => {
  if (!dragFrom) return;
  dragFrom = null;
  const beat = dragged ? studio.sel.from : Math.floor(beatAt(e));   // after picking a part, Play starts there
  if (studio.playing) playSong(beat);
  else { studio.startBeat = beat; drawRoll(); }
});
$('studioExport').addEventListener('click', async () => {
  const song = studioSong();
  if (!song?.beats) return;
  $('studioStatus').textContent = 'Saving…';
  try {
    const { chat = state.chatId, name } = studioEntry();
    const r = await api.saveWav(chat, name, await renderWav(song));
    $('studioStatus').textContent = r.error || `Saved ${r.name} in the project folder.`;
  } catch (err) {
    $('studioStatus').textContent = err.message;
  }
});
$('studioExample').addEventListener('click', () => {
  if (studio.library && !studio.composing) newSong();
  els.input.value = 'Make me a chill lo-fi song with drums, bass, chords and a melody.';
  autosize();
  els.input.focus();
});
window.addEventListener('resize', () => { if (studio.open) drawRoll(); });
