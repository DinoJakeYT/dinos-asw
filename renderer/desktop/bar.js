// Raptor's badge: always on screen while it is on. Click it to talk or type, answer what it asks, or stop it.
// What it says shows beside its pointer; here only when there is no pointer (voice without desktop control).
const $ = id => document.getElementById(id);
let approval = null, shownAt = 0, paused = false, mic = 'off', on = false, open = false;

const fit = () => window.bar.size($('all').offsetWidth, $('all').offsetHeight);
const show = want => { open = want; $('talk').hidden = !want; fit(); };

window.bar.onState(s => {
  const d = s.desktop && s.desktop.state !== 'stopped' ? s.desktop : null;
  on = !!d;
  paused = d?.state === 'paused';
  mic = s.mic;
  const next = d?.approval || null;
  if (next?.id !== approval?.id) shownAt = Date.now();
  approval = next;
  const resting = !!d && /^(Ready|Waiting for your next instruction)$/.test(d.status);
  const word = approval ? 'Needs your OK' : paused ? 'Paused' : d && !resting ? 'Working' : mic === 'listening' ? 'Listening' : mic === 'muted' ? 'Muted' : 'Ready';
  // what the microphone just heard, so a wrong hearing is seen at once
  $('status').textContent = `${d?.simulated ? 'SIMULATED · ' : ''}${s.heard && mic !== 'off' ? `“${s.heard}”` : word}`;
  $('status').title = d ? (paused ? d.why : d.status) : s.heard;
  document.body.className = [word === 'Working' ? 'working' : '', paused ? 'paused' : '', mic === 'listening' ? 'listening' : ''].join(' ').trim();
  $('pause').hidden = !d;
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  $('mic').hidden = mic === 'off';
  $('mic').classList.toggle('on', mic === 'listening');
  $('ask').hidden = !approval;
  $('askText').textContent = approval ? approval.summary : '';
  // set as text, never as markup: these are the model's words
  $('reply').textContent = d ? '' : s.reply || '';
  $('replyCard').hidden = !$('reply').textContent;
  fit();
});

async function type() {
  show(true);
  await window.bar.typing(true);
  $('say').focus();
}
function done() {
  $('say').value = '';
  $('say').blur();
  window.bar.typing(false);
  show(false);
}
$('blob').onclick = () => (open ? done() : type());
$('say').addEventListener('mousedown', type);
$('say').addEventListener('keydown', e => {
  if (e.key === 'Enter' && $('say').value.trim()) { window.bar.say($('say').value); done(); }
  if (e.key === 'Escape') done();
});
const stop = () => window.bar.control(on ? 'stop' : 'stopListening');
$('pause').onclick = () => window.bar.control(paused ? 'resume' : 'pause');
$('mic').onclick = () => window.bar.control(mic === 'muted' ? 'unmute' : 'mute');
$('stop').onclick = stop;
$('stopTag').onclick = stop;
// a button that has only just appeared under the pointer doesn't count as an answer
$('allow').onclick = () => { if (approval && Date.now() - shownAt > 600) window.bar.control('allow', approval.id); };
$('deny').onclick = () => { if (approval) window.bar.control('deny', approval.id); };
