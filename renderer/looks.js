// Looks: each AI's own CSS for its messages, command cards, code and the pictures in its chats.
const lookFor = provider => state.settings.looks?.[familyOf(provider)] || null;

// ---------- each model's own name, face and thinking ----------

const identityKey = (provider, model) => `${familyOf(provider)}/${model || ''}`;
const identityFor = (provider, model) => state.settings.identities?.[identityKey(provider, model)] || null;
// which model wrote an item (older ones don't say: then the chat's)
const writtenBy = it => {
  const chosen = splitModel(it.agentModel || state.chat?.model);
  const provider = it.by || chosen.provider;
  return [provider, it.using ?? (familyOf(chosen.provider) === familyOf(provider) ? chosen.model : '')];
};
// a drawing is only ever shown as a picture, so nothing in it can run
const picture = (svgText, cls) => `<img class="${cls}" alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}">`;
const faceSvg = (provider, model, identity = identityFor(provider, model)) => (identity?.avatar ? picture(identity.avatar, 'av') : avatarSvg(familyOf(provider)));

// the thinking indicator: the model's own drawing and words, or the three dots
function thinkingBubble(identity) {
  if (!identity?.art && !identity?.words?.length) return '<div class="bubble typing"><i></i><i></i><i></i></div>';
  const word = identity.words[Math.floor(Date.now() / 4000) % (identity.words.length || 1)] || '';
  return `<div class="bubble typing own">${identity.art ? picture(identity.art, 'lk-art') : '<i></i><i></i><i></i>'}<span>${esc(word)}</span></div>`;
}

// ---------- the room: message box and wallpaper follow the chat's AI ----------

function dressRoom(provider) {
  for (const [node, fixed] of [[document.querySelector('#composer .box'), false], [$('lookBg'), true]]) {
    node.classList.remove(...[...node.classList].filter(c => c.startsWith('lk-')));
    if (!lookFor(provider)) continue;
    if (fixed) node.classList.add(`lk-${familyOf(provider)}`, 'backdrop');   // its position is pinned in styles.css
    else { mark(node, `lk-${familyOf(provider)}`); node.classList.add('box'); }
  }
}

// ---------- sounds ----------

let speakers = null;
function playTune(notes) {
  if (!notes?.length || localStorage.getItem('lookSounds') === 'off') return;
  speakers ||= new AudioContext();
  speakers.resume();
  let at = speakers.currentTime + 0.02;
  for (const [hz, ms, wave] of notes) {
    const long = ms / 1000;
    if (hz) {
      const tone = speakers.createOscillator(), loud = speakers.createGain();
      tone.type = wave;
      tone.frequency.value = hz;
      loud.gain.setValueAtTime(0.0001, at);
      loud.gain.exponentialRampToValueAtTime(0.08, at + 0.012);
      loud.gain.exponentialRampToValueAtTime(0.0001, at + long);
      tone.connect(loud).connect(speakers.destination);
      tone.start(at);
      tone.stop(at + long);
    }
    at += long;
  }
}

const failedChats = new Set();   // so a turn that failed doesn't also play "done"
function soundFor(ev) {
  const chat = state.chats.find(c => c.id === ev.chatId) || (ev.chatId === state.chatId ? state.chat : null);
  if (!chat) return;
  const sounds = lookFor(splitModel(chat.model).provider)?.sounds;
  if (ev.kind === 'item-add' && ev.item?.type === 'error') { failedChats.add(ev.chatId); playTune(sounds?.error); }
  else if (ev.kind === 'item-update' && ev.patch?.perm?.status === 'pending') playTune(sounds?.ask);
  else if (ev.kind === 'status' && !ev.running && !failedChats.delete(ev.chatId)) playTune(sounds?.done);
  else if (ev.kind === 'status' && ev.running) failedChats.delete(ev.chatId);
}

// The AI's CSS, parsed by the browser and written back out inside @scope, so nothing in it can reach
// past that AI's own parts (and never into an approval prompt).
function compileLook(css, scope) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const inside = [], outside = [];
  for (const rule of sheet.cssRules) {
    (rule instanceof CSSKeyframesRule || rule instanceof CSSFontFaceRule || rule instanceof CSSPropertyRule ? outside : inside).push(rule.cssText);
  }
  return `${outside.join('\n')}\n@scope (.${scope}) to (.ask) {\n${inside.join('\n')}\n}`;
}

function applyLookStyles() {
  let style = $('lookStyles');
  if (!style) document.head.appendChild(style = Object.assign(document.createElement('style'), { id: 'lookStyles' }));
  style.textContent = Object.entries(state.settings.looks || {}).map(([family, look]) => compileLook(look.css || '', `lk-${family}`)).join('\n');
}

// Its own space: whatever the CSS does (position: fixed included) stays in and just around that row.
function mark(node, scope) {
  node.classList.add(scope);
  node.style.setProperty('contain', 'layout', 'important');
  node.style.setProperty('clip-path', 'inset(-40px)', 'important');
}

const part = (cls, text) => { const n = el(`<div class="${cls}"></div>`); n.textContent = text; return n; };

// the first words of an AI's turn get its header, even when it used tools before saying anything
function firstWords(i) {
  const items = state.chat.items;
  for (let j = i - 1; j >= 0; j--) {
    if (items[j].type === 'user') return true;
    if (items[j].type === 'assistant' && items[j].text.trim()) return items[j].by !== items[i].by || items[j].agent !== items[i].agent;
  }
  return true;
}

// an AI's message bubble
function dressBubble(row, bubble, provider, first, look = lookFor(provider), scope = `lk-${familyOf(provider)}`) {
  if (!look) return;
  mark(row, scope);
  if (first && look.header) bubble.prepend(part('lk-head', look.header));
  if (look.footer) bubble.append(part('lk-foot', look.footer));
}

// a command or tool card's row; one that's asking for permission keeps the app's own style
function dressTool(row, provider) {
  if (lookFor(provider) && !row.querySelector('.card.perm')) mark(row, `lk-${familyOf(provider)}`);
}

// pictures: ones the user sent (its .ufiles box), and ones waiting in the message box
function dressPictures(box, provider, files, look = lookFor(provider), scope = `lk-${familyOf(provider)}`) {
  box.classList.remove(...[...box.classList].filter(c => c.startsWith('lk-')));
  if (!look) return;
  mark(box, scope);
  if (!files) return;
  if (look.captions) [...box.children].forEach((tile, i) => tile.append(part('lk-cap', files[i]?.name || '')));
  if (look.picturesLabel) box.prepend(part('lk-label', look.picturesLabel));
}

// ---------- the Studio page: pick an AI on the left, see it in the middle, talk to it on the right.
// Profile is one model's name, avatar and thinking indicator; Look is the style its AI's models share ----------

const LOOK_NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', openrouter: 'OpenRouter', custom: 'Custom', local: 'Local models' };
let lookModels = [], previews = 0;

const modelName = key => {
  const [family, ...rest] = key.split('/');
  const model = rest.join('/');
  return `${LOOK_NAMES[family] || family}${model ? ` ${CLAUDE_MODELS.find(([m]) => m === model)?.[1] || model}` : ' (Default)'}`;
};
const familyOfModel = value => familyOf(splitModel(value).provider);
const keyOfModel = value => identityKey(splitModel(value).provider, splitModel(value).model);

// everything a style changes, on sample messages
function lookPreview(design, family) {
  const scope = `lk-preview-${++previews}`;
  const box = el(`
    <div class="lk-preview">
      <style></style>
      <div class="lk-stage">
        <div class="backdrop"></div>
        <div class="ucol"><div class="ufiles"><span class="ufile"><i class="lk-swatch"></i></span><span class="ufile"><i class="lk-swatch two"></i></span></div></div>
        <div class="row ai first" data-s="text"><div class="avatar">${avatarSvg(family)}</div><div class="bubble"><p>Here's how my messages look. Code looks like <code>score += 10</code>, and a block:</p><pre><code>for (int i = 0; i &lt; 3; i++) hatch();</code></pre></div></div>
        <div class="row ai" data-s="done"><div class="avatar-space"></div></div>
        <div class="row ai" data-s="running"><div class="avatar-space"></div></div>
        <div class="box"><textarea rows="1" placeholder="Message me…" tabindex="-1"></textarea><button id="send" tabindex="-1">&#8593;</button></div>
      </div>
      <div class="lk-raptor" hidden><iframe sandbox=""></iframe></div>
      <div class="line lk-tunes"></div>
    </div>`);
  box.querySelector('style').textContent = compileLook(design.css || '', scope);
  box.querySelector('[data-s=done]').append(toolCard({ type: 'tool', name: 'PowerShell', status: 'done', input: { command: 'cl /O2 game.cpp' }, result: 'game.cpp\nBuild succeeded.' }, true, -1));
  box.querySelector('[data-s=running]').append(toolCard({ type: 'tool', name: 'Write', status: 'running', input: { file_path: 'player.cpp', content: 'void Player::jump() {\n  if (grounded) velocity.y = 9;\n}' } }, false, -1));
  dressPictures(box.querySelector('.ufiles'), null, [{ name: 'screenshot.png' }, { name: 'sketch.png' }], design, scope);
  dressBubble(box.querySelector('[data-s=text]'), box.querySelector('.bubble'), null, true, design, scope);
  for (const row of box.querySelectorAll('.row')) mark(row, scope);
  mark(box.querySelector('.box'), scope);
  box.querySelector('.box').classList.add('box');
  box.querySelector('.backdrop').classList.add(scope);
  if (design.pointer || design.raptorCss) {
    box.querySelector('.lk-raptor').hidden = false;
    box.querySelector('iframe').srcdoc = `<style>html{background:#0d1117}body{margin:0;overflow:hidden;padding:10px;font:600 14px "Segoe UI",sans-serif;color:#fff;display:flex;gap:6px;align-items:flex-start}.me{width:32px;height:36px;flex:none}#name{font-size:11px;color:#111;background:#f59e0b;border-radius:999px;padding:0 8px;margin-top:24px}#say{background:#172033;border-radius:14px;padding:9px 14px}</style><style>${(design.raptorCss || '').replace(/<\//g, '<\\/')}</style>${design.pointer ? picture(design.pointer, 'me') : ''}<span id="name">Raptor</span><div id="say">Raptor's bubble looks like this.</div>`;
  }
  for (const [kind, label] of [['done', 'Finished'], ['error', 'Failed'], ['ask', 'Needs you']]) {
    if (!design.sounds?.[kind]?.length) continue;
    const play = el(`<button class="btn">&#9834; ${label}</button>`);
    play.addEventListener('click', () => playTune(design.sounds[kind]));
    box.querySelector('.lk-tunes').append(play);
  }
  return box;
}

// a model's name, avatar and thinking indicator
function profilePreview(identity, key) {
  const [family] = key.split('/');
  const box = el(`
    <div class="lk-preview">
      <div class="row ai first"><div class="avatar">${identity?.avatar ? picture(identity.avatar, 'av') : avatarSvg(family)}</div><div class="stack"><div class="agent-label"></div><div class="bubble">Hi, this is me.</div></div></div>
      <div class="row ai"><div class="avatar-space"></div>${thinkingBubble(identity)}</div>
      <p class="hint"></p>
    </div>`);
  box.querySelector('.agent-label').textContent = identity?.name ? `${identity.name} · ${modelName(key)}` : modelName(key);
  box.querySelector('.hint').textContent = identity?.words?.length ? `While working: ${identity.words.join(' · ')}` : '';
  return box;
}

function applyLooks({ looks, identities }) {
  state.settings.looks = looks;
  state.settings.identities = identities;
  applyLookStyles();
  drawStudio();
  renderChat();
  renderList();
}

let studioAi = '', studioTab = 'profile';   // the model picked (its key, "family/model") and what's being changed
const studioDrafts = {};   // key -> offered, not in use yet
const studioTalks = {};    // key -> { log, history, busy }. A look's key is just the family.

// the models that are ready, one per key, plus any with a saved profile that isn't ready now
function studioAis() {
  const ais = new Map();
  for (const m of lookModels) if (!ais.has(keyOfModel(m.value))) ais.set(keyOfModel(m.value), m);
  for (const key of Object.keys(state.settings.identities || {})) if (!ais.has(key)) ais.set(key, { value: '', label: modelName(key) });
  return ais;
}
const studioKey = () => (studioTab === 'look' ? studioAi.split('/')[0] : studioAi);
const studioSaved = key => (key.includes('/')
  ? state.settings.identities?.[key] && { identity: state.settings.identities[key] }
  : state.settings.looks?.[key]) || null;
const studioTalk = key => (studioTalks[key] ||= { log: el('<div class="st-talk"></div>'), history: [], busy: false });

function drawStudio() {
  if ($('looksPage').hidden) return;
  const ais = studioAis();
  if (!ais.has(studioAi)) studioAi = ais.keys().next().value || '';
  const list = $('stAis');
  list.innerHTML = '';
  let group = '';
  for (const [key, m] of ais) {
    const [family, ...model] = key.split('/');
    if (family !== group) list.append(el(`<div class="st-group">${esc(LOOK_NAMES[family] || family)}</div>`));
    group = family;
    const identity = state.settings.identities?.[key];
    const row = el(`<button class="st-ai">${identity?.avatar ? picture(identity.avatar, 'av') : avatarSvg(family)}<span></span></button>`);
    const short = m.label.replace(/^(Claude|ChatGPT|Local) (?=.)/, '');   // the group heading already says which AI
    row.querySelector('span').textContent = identity?.name ? `${identity.name} · ${short}` : short;
    row.title = m.label;
    row.classList.toggle('on', key === studioAi);
    row.addEventListener('click', () => { studioAi = key; drawStudio(); });
    list.append(row);
  }

  const key = studioKey(), family = studioAi.split('/')[0];
  const ai = ais.get(studioAi);
  const draft = studioDrafts[key], saved = studioSaved(key);
  const shown = draft || saved;
  document.querySelectorAll('.st-tab').forEach(t => t.classList.toggle('on', t.dataset.tab === studioTab));
  $('stName').textContent = ai?.label || 'No AI is ready';
  $('stNote').textContent = !ai ? 'Sign in under Settings → Accounts, or add a local model.'
    : (studioTab === 'profile' ? "This model's own name, avatar and thinking indicator. Its real name is always shown beside the one it picks."
      : `Shared by every ${LOOK_NAMES[family] || family} model. Approval prompts always keep the normal style.`)
      + (draft ? ' Showing a new one: not in use yet.' : saved ? '' : ' Nothing of its own yet.');
  $('stPreview').replaceChildren(...(!ai ? [] : [studioTab === 'profile' ? profilePreview(shown?.identity, studioAi) : lookPreview({ css: '', ...shown }, family)]));
  $('stUse').hidden = $('stDiscard').hidden = !draft;
  $('stReset').hidden = !!draft || !saved;
  $('stSounds').hidden = studioTab !== 'look';

  const talk = key ? studioTalk(key) : null;
  $('stLog').replaceChildren(...(talk ? [talk.log] : []));
  $('stSend').disabled = $('stDesign').disabled = !ai?.value || talk.busy;
  $('stInput').placeholder = ai ? `Tell ${ai.label} what you'd like…` : '';
}

function studioSay(talk, who, text) {
  const msg = el('<div class="lk-msg"><b></b><div></div></div>');
  msg.classList.toggle('mine', who === 'You');
  msg.querySelector('b').textContent = who;
  msg.querySelector('div').textContent = text.replace(/\*\*/g, '');   // shown as plain text
  talk.log.append(msg);
  msg.scrollIntoView({ block: 'nearest' });
  return msg;
}

async function studioSend(message) {
  const m = studioAis().get(studioAi), key = studioKey(), profile = studioTab === 'profile';
  if (!message || !m?.value) return;
  const talk = studioTalk(key);
  if (talk.busy) return;
  talk.busy = true;
  $('stInput').value = '';
  const history = [...talk.history];
  talk.history.push({ who: 'You', text: message });
  studioSay(talk, 'You', message);
  const waiting = studioSay(talk, m.label, 'Thinking… (this can take a minute, and uses a little usage)');
  drawStudio();
  const r = await api.chatLook(m.value, { kind: profile ? 'profile' : 'look', message, history, current: studioDrafts[key] || studioSaved(key) });
  waiting.remove();
  talk.busy = false;
  if (r.error) studioSay(talk, m.label, `Couldn't answer: ${r.error}`);
  else {
    if (r.design) studioDrafts[key] = r.design;
    const said = r.say || (r.design ? 'Here it is.' : '(nothing)');
    talk.history.push({ who: m.label, text: said });
    studioSay(talk, m.label, said);
  }
  drawStudio();
}

async function loadStudioPage() {
  $('lookSounds').checked = localStorage.getItem('lookSounds') !== 'off';
  // start on the model the open chat uses
  studioAi ||= keyOfModel(currentModel());
  drawStudio();
  lookModels = await api.faceoffModels();
  drawStudio();
}

document.querySelectorAll('.st-tab').forEach(t => t.addEventListener('click', () => { studioTab = t.dataset.tab; drawStudio(); }));
$('stUse').addEventListener('click', async () => {
  const key = studioKey();
  const result = await api.saveLook(key, studioDrafts[key]);
  delete studioDrafts[key];
  applyLooks(result);
});
$('stDiscard').addEventListener('click', () => { delete studioDrafts[studioKey()]; drawStudio(); });
$('stReset').addEventListener('click', async () => { applyLooks(await api.saveLook(studioKey(), null)); });
$('stSend').addEventListener('click', () => studioSend($('stInput').value.trim()));
$('stInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); studioSend($('stInput').value.trim()); } });
$('stDesign').addEventListener('click', () => studioSend($('stInput').value.trim() || (studioTab === 'profile'
  ? 'Make your own profile: the name you go by, your avatar, and your thinking animation and words.'
  : 'Design your own style the way you want it: messages, commands, code, pictures, the message box, wallpaper, sounds and your Raptor pointer.')));
$('lookSounds').addEventListener('change', () => localStorage.setItem('lookSounds', $('lookSounds').checked ? 'on' : 'off'));
