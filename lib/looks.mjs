// "Looks": each AI styles its own messages, command cards, code and the pictures in its chats, with its
// own CSS. The window parses that CSS and keeps it to that AI's parts (renderer/looks.js); approval
// prompts always stay in the app's own style.

const line = (v, max) => String(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);

const FREEDOM = 'Total freedom in CSS and SVG: animations, gradients, pseudo-elements, shapes, data: URL images (nothing loads from the internet).';

const STYLE_GUIDE = `This chat app (dark theme, Chromium) lets you style how you look and sound. ${FREEDOM} Your models all share this style.
Your CSS is applied inside a wrapper on your parts. Write ordinary selectors; :scope is the wrapper itself.
- :scope.row  one of your message rows.  .avatar, .agent-label (your name)
- .bubble  your text. Inside: p, code, pre, a, table, blockquote, h1-h3, ul, .lk-head, .lk-foot
- .card  a command or tool you used; also .k-run, .k-write, .k-read or .k-other, and .st-running, .st-done or .st-error.  .card .head (.icon, .verb, .target, .status, .spinner)  .card .body (.label, pre, pre.add, pre.del, .shot)
- :scope.ufiles  pictures the user sent: .ufile, .ufile img, .lk-cap, .lk-label
- :scope.box  the message box while the user talks to you: textarea, textarea::placeholder, #send (the send button), .attach-btn
- :scope.backdrop  an empty layer behind the chat: your wallpaper (background, ::before, ::after)
Sounds: short tunes for when you finish, when something fails, and when you need the user's approval. Each is a list of [frequency in Hz (0 = silence), milliseconds, "sine" | "square" | "triangle" | "sawtooth"].
Raptor is this app's mode where an AI uses the mouse: you can give it your own pointer (SVG about 32x36, its tip in the top-left corner) and CSS for its speech bubble (#say) and name tag (#name).`;

const PROFILE_GUIDE = `This chat app lets you, this exact model, have your own profile (your other models make their own): a name you go by, your avatar (an SVG shown about 32x32), words shown while you work, and a thinking animation (an SVG about 48x20, animated with SMIL or CSS inside the SVG). ${FREEDOM}`;

const STYLE_BLOCKS = `\`\`\`json
{ "name": "a name for the look", "header": "line at the top of your messages (may be empty)", "footer": "", "picturesLabel": "", "captions": true,
  "sounds": { "done": [[660, 90, "sine"], [880, 140, "sine"]], "error": [], "ask": [] } }
\`\`\`
\`\`\`css
/* chat style */
\`\`\`
\`\`\`svg pointer
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 36">…</svg>
\`\`\`
\`\`\`css raptor
/* bubble and name tag */
\`\`\``;

const PROFILE_BLOCKS = `\`\`\`json
{ "persona": { "name": "what you go by", "thinking": ["up to 8 short things shown while you work"] } }
\`\`\`
\`\`\`svg avatar
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">…</svg>
\`\`\`
\`\`\`svg thinking
…
\`\`\``;

export function prompt({ kind, message, history = [], current }) {
  const profile = kind === 'profile';
  let now = `You have no ${profile ? 'profile' : 'look'} of your own yet.\n`;
  if (current) {
    const { css, raptorCss, pointer, identity, why, ...rest } = current;
    const json = profile ? { persona: { name: identity?.name, thinking: identity?.words } } : rest;
    const parts = profile ? [['svg avatar', identity?.avatar], ['svg thinking', identity?.art]] : [['css', css], ['css raptor', raptorCss], ['svg pointer', pointer]];
    now = `What you have now:\n\`\`\`json\n${JSON.stringify(json)}\n\`\`\`\n` + parts.filter(([, v]) => v).map(([tag, v]) => `\`\`\`${tag}\n${v}\n\`\`\`\n`).join('');
  }
  return `${profile ? PROFILE_GUIDE : STYLE_GUIDE}

${now}${history.length ? `The talk so far (other AIs may be in it):\n${history.slice(-12).map(h => `${line(h.who, 40)}: ${line(h.text, 600)}`).join('\n')}\n` : ''}
The user says: ${String(message).slice(0, 2000)}

Answer in your own voice, briefly. If they want something made or changed, add the blocks for it (anything you leave out stays as it is, but each block you give must be complete):
${profile ? PROFILE_BLOCKS : STYLE_BLOCKS}
If they're only chatting or asking, leave all blocks out. Don't use any tools and don't write any files.`;
}

// looks saved by the first version were a list of settings: the same thing as CSS
function fromSettings({ name, why, message: m, picture: p }) {
  const fonts = { sans: 'inherit', serif: 'Georgia, serif', mono: 'Consolas, monospace', rounded: '"Segoe UI Variable Display", sans-serif' };
  const size = { small: 130, medium: 220, large: 340 }[p.size] || 220;
  return {
    name, why, header: m.header, footer: m.footer, picturesLabel: p.label, captions: p.caption,
    css: [
      `.bubble { background: ${m.background}; color: ${m.text}; border: ${m.borderWidth}px solid ${m.border}; border-radius: ${m.radius}px; font-family: ${fonts[m.font] || 'inherit'};${m.bar === 'left' ? ` border-left: 4px solid ${m.accent};` : m.bar === 'top' ? ` border-top: 4px solid ${m.accent};` : ''}${m.glow ? ` box-shadow: 0 0 18px -4px ${m.accent};` : ''} }`,
      `.bubble a, .lk-head { color: ${m.accent}; }`,
      `.ufile { border: ${p.borderWidth}px solid ${p.border}; border-radius: ${p.radius}px; }`,
      `.ufile img { max-width: ${size}px; max-height: ${size}px; }`,
      p.layout === 'polaroid' ? `.ufile { background: ${p.border}; padding: 6px 6px 16px; rotate: -2deg; } .ufile:nth-child(even) { rotate: 2deg; }` : '',
      p.layout === 'stack' || p.layout === 'banner' ? ':scope.ufiles { flex-direction: column; align-items: flex-end; }' : '',
    ].filter(Boolean).join('\n'),
  };
}

const big = (v, max) => (typeof v === 'string' && v.length <= max ? v.trim() : '');
const drawing = v => {
  const svg = big(v, 200000);
  if (!/^<svg[\s>]/i.test(svg)) return '';
  return /\sxmlns=/.test(svg) ? svg : svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
};
const WAVES = ['sine', 'square', 'triangle', 'sawtooth'];
// a tune: at most 64 notes and 8 seconds
function tune(notes) {
  let total = 0;
  return (Array.isArray(notes) ? notes : []).slice(0, 64).flatMap(n => {
    const hz = Number(n?.[0]), ms = Math.min(2000, Math.max(20, Number(n?.[1]) || 0));
    if (!Number.isFinite(hz) || hz < 0 || (total += ms) > 8000) return [];
    return [[Math.min(8000, hz), ms, WAVES.includes(n[2]) ? n[2] : 'sine']];
  });
}

// the part that belongs to one model: its name, face and thinking
export function cleanIdentity(identity) {
  const out = {
    name: line(identity?.name, 40),
    avatar: drawing(identity?.avatar),
    art: drawing(identity?.art),
    words: (Array.isArray(identity?.words) ? identity.words : []).map(w => line(w, 60)).filter(Boolean).slice(0, 8),
  };
  return out.name || out.avatar || out.art || out.words.length ? out : null;
}

export function clean(design) {
  const d = design?.message && design?.picture ? fromSettings(design) : design || {};
  if (typeof d.css === 'string' && d.css.length > 200000) throw new Error('That look is over 200 KB of CSS.');
  const out = {
    name: line(d.name, 60) || 'New look',
    why: line(d.why, 600),
    header: line(d.header, 200), footer: line(d.footer, 200), picturesLabel: line(d.picturesLabel, 200),
    captions: d.captions === true,
    css: typeof d.css === 'string' ? d.css : '',
    raptorCss: big(d.raptorCss, 50000),
    pointer: drawing(d.pointer),
    sounds: { done: tune(d.sounds?.done), error: tune(d.sounds?.error), ask: tune(d.sounds?.ask) },
  };
  const identity = cleanIdentity(d.identity);
  if (identity) out.identity = identity;
  return out;
}

// an AI's answer: what it said, and what it made (null when it was only talking). What it didn't give
// this time stays as it was.
export function parse(reply, current) {
  const text = String(reply || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const blocks = {};
  const say = text.replace(/```(css|json|svg)[ \t]*([a-z]*)[^\n]*\n([\s\S]*?)(```|$)/gi, (_, lang, part, body) => {
    blocks[`${lang} ${part}`.toLowerCase().trim()] = body.trim();
    return '';
  }).replace(/\n{3,}/g, '\n\n').trim();
  if (!Object.keys(blocks).length) return { say, design: null };
  let details = {};
  try { details = JSON.parse(blocks.json || '{}'); } catch {}
  const { persona, ...rest } = details;
  const given = (value, old) => (value === undefined || value === '' ? old : value);
  const design = {
    ...current, ...rest, why: say,
    css: given(blocks.css, current?.css),
    raptorCss: given(blocks['css raptor'], current?.raptorCss),
    pointer: given(blocks['svg pointer'], current?.pointer),
    identity: {
      name: given(persona?.name, current?.identity?.name),
      words: given(persona?.thinking, current?.identity?.words),
      avatar: given(blocks['svg avatar'], current?.identity?.avatar),
      art: given(blocks['svg thinking'], current?.identity?.art),
    },
  };
  return { say, design: clean(design) };
}
