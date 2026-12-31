// Voice input: what was said -> what to do. The sound is handled by Windows' own speech recogniser in the
// bridge; only the words it recognised reach the AI.

const CONTROL = [
  ['unlisten', /^(stop listening)$/],
  ['mute', /^(mute|mute yourself)$/],
  ['stop', /^(stop|stop stop|stop it|stop everything|cancel|cancel that|abort)$/],
  ['pause', /^(pause|wait|hold on)$/],
  ['resume', /^(resume|continue|carry on)$/],
];

// confidence: 0..1 from the recogniser. Stopping is cheap to get wrong, starting work is not.
export function classify(text, confidence) {
  const said = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!said) return { kind: 'ignore' };
  for (const [kind, re] of CONTROL) {
    if (re.test(said) && confidence >= (kind === 'resume' ? 0.6 : 0.3)) return { kind };
  }
  // background noise comes out as short, unsure words
  if (confidence < 0.45 || said.split(' ').length < 2) return { kind: 'ignore', unsure: true, text: said };
  return { kind: 'say', text: String(text).trim() };
}

// The microphone: off -> listening <-> muted. Muting lets go of the device altogether.
export function createVoice({ start, wav = '', onSpeech, onHearing = () => {}, onChange = () => {} }) {
  let bridge = null;
  let state = 'off';
  let last = '';
  let generation = 0;
  const changed = () => onChange({ mic: state, last });

  async function open() {
    const mine = ++generation;
    const b = await start({
      onEvent: e => {
        if (mine !== generation) return;   // words from before a mute or stop are dropped
        if (e.event === 'hearing') onHearing(true);
        else if (e.event === 'unheard') { onHearing(false); last = '(couldn\'t make that out)'; changed(); }
        else if (e.event === 'speech') {
          const what = classify(e.text, e.confidence);
          onHearing(false);
          last = what.kind === 'ignore' ? '(couldn\'t make that out)' : e.text;
          changed();
          if (what.kind !== 'ignore') onSpeech(what);
        } else if (e.event === 'listenEnded' && !wav) voice.stop(e.error || 'The microphone stopped');
      },
      onExit: () => { if (mine === generation) voice.stop('The voice helper stopped'); },
    });
    if (mine !== generation) return void b.close();   // muted or stopped while it was starting
    bridge = b;
    await b.request('listen', { wav });
  }
  function close() {
    generation++;
    bridge?.close();   // ends the helper, which lets go of the microphone
    bridge = null;
  }

  const voice = {
    get state() { return state; },
    async start() {
      if (state !== 'off') return;
      state = 'listening';
      last = '';
      changed();
      try { await open(); } catch (err) { voice.stop(); throw err; }
    },
    mute() {
      if (state !== 'listening') return;
      state = 'muted';
      close();
      onHearing(false);
      changed();
    },
    async unmute() {
      if (state !== 'muted') return;
      state = 'listening';
      changed();
      try { await open(); } catch (err) { voice.stop(); throw err; }
    },
    stop(reason = '') {
      if (state === 'off') return;
      state = 'off';
      last = reason;
      close();
      onHearing(false);
      changed();
    },
  };
  return voice;
}
