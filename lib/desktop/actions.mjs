// What an AI may ask of the desktop, and the checks on it. Everything here is plain code that doesn't
// trust the model: unknown fields, wrong types, points off the picture and unlisted keys are refused.

export const MAX_TEXT = 500;
export const MAX_SCROLL = 20;
export const BUTTONS = ['left', 'right', 'middle'];

const KEYS = {
  enter: 0x0D, tab: 0x09, escape: 0x1B, space: 0x20, backspace: 0x08, delete: 0x2E, insert: 0x2D,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ctrl: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  ...Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map(c => [c, c.toUpperCase().charCodeAt(0)])),
  ...Object.fromEntries([...'0123456789'].map(c => [c, c.charCodeAt(0)])),
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, 0x70 + i])),
  '-': 0xBD, '=': 0xBB, '[': 0xDB, ']': 0xDD, ';': 0xBA, "'": 0xDE, ',': 0xBC, '.': 0xBE, '/': 0xBF, '\\': 0xDC, '`': 0xC0,
};
const ALIASES = { control: 'ctrl', return: 'enter', esc: 'escape', del: 'delete', windows: 'win', meta: 'win', cmd: 'win', pgup: 'pageup', pgdn: 'pagedown', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' };

export const keyName = k => {
  const n = String(k).trim().toLowerCase();
  return ALIASES[n] || n;
};
export const vkOf = k => KEYS[keyName(k)];

// Each action's arguments. p = a point on the latest screenshot.
export const ACTIONS = {
  move: { x: 'x', y: 'y' },
  click: { x: 'x', y: 'y', button: 'button?', count: 'count?' },
  drag: { x: 'x', y: 'y', to_x: 'x', to_y: 'y', button: 'button?' },
  scroll: { x: 'x', y: 'y', dx: 'scroll?', dy: 'scroll?' },
  type_text: { text: 'text' },
  key: { keys: 'keys' },
  key_down: { keys: 'key1' },
  key_up: { keys: 'key1' },
  release_all: {},
  wait: { seconds: 'seconds' },
};
const COMMON = ['type', 'screenshot_id', 'intent', 'consequential', 'real'];

export class Refused extends Error {}
const no = message => { throw new Refused(message); };
const whole = (v, name, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : no(`"${name}" must be a whole number from ${min} to ${max}.`));

// Checks an action against the picture it was chosen from ({ width, height }) and returns a clean copy.
export function validate(input, shot) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) no('An action must be an object.');
  const spec = Object.hasOwn(ACTIONS, input.type) ? ACTIONS[input.type] : no(`Unknown action "${input.type}". Use one of: ${Object.keys(ACTIONS).join(', ')}.`);
  for (const k of Object.keys(input)) {
    if (!COMMON.includes(k) && !(k in spec) && input[k] !== undefined) no(`"${k}" doesn't belong in a ${input.type} action.`);
  }
  const intent = typeof input.intent === 'string' ? input.intent.trim().slice(0, 200) : '';
  if (!intent && input.type !== 'release_all' && input.type !== 'wait') no('Say in "intent" what this action is meant to do.');
  const out = { type: input.type, intent, consequential: input.consequential === true, ...(input.real === true ? { real: true } : {}) };
  for (const [name, kind] of Object.entries(spec)) {
    const v = input[name];
    const optional = kind.endsWith('?');
    if (v === undefined || v === null) {
      if (!optional) no(`A ${input.type} action needs "${name}".`);
      continue;
    }
    switch (kind.replace('?', '')) {
      case 'x': out[name] = whole(v, name, 0, shot.width - 1); break;
      case 'y': out[name] = whole(v, name, 0, shot.height - 1); break;
      case 'button': out[name] = BUTTONS.includes(v) ? v : no('"button" must be left, right or middle.'); break;
      case 'count': out[name] = whole(v, name, 1, 3); break;
      case 'scroll': out[name] = whole(v, name, -MAX_SCROLL, MAX_SCROLL); break;
      case 'seconds': out[name] = typeof v === 'number' && v >= 0.1 && v <= 10 ? v : no('"seconds" must be from 0.1 to 10.'); break;
      case 'text':
        if (typeof v !== 'string' || !v.length || v.length > MAX_TEXT) no(`"text" must be 1 to ${MAX_TEXT} characters. Type longer text in parts.`);
        // eslint-disable-next-line no-control-regex
        if (/[\x00-\x08\x0B-\x1F\x7F]/.test(v)) no('"text" may not hold control characters.');
        out.text = v;
        break;
      case 'keys':
      case 'key1': {
        const list = (Array.isArray(v) ? v : [v]).map(keyName);
        const max = kind === 'key1' ? 1 : 4;
        if (!list.length || list.length > max) no(`"keys" takes ${max === 1 ? 'one key' : 'one to four keys pressed together'}.`);
        for (const k of list) if (!Object.hasOwn(KEYS, k)) no(`Unknown key "${k}".`);
        if (new Set(list).size !== list.length) no('The same key is listed twice.');
        if (list.includes('ctrl') && list.includes('alt') && list.includes('delete')) no('Ctrl+Alt+Delete is not available.');
        out.keys = list;
        break;
      }
    }
  }
  if (out.type === 'click') { out.button ||= 'left'; out.count ||= 1; }
  if (out.type === 'drag') out.button ||= 'left';
  if (out.type === 'scroll' && !out.dx && !out.dy) no('A scroll needs "dy" (down is positive) or "dx".');
  return out;
}

// A point on the screenshot -> the physical pixel on the desktop. The screenshot may be smaller than the
// display, and displays may sit left of or above the main one (negative coordinates).
export function toScreen(shot, x, y) {
  const s = shot.screen;
  const map = (v, from, to) => Math.min(to - 1, Math.max(0, Math.floor((v + 0.5) * to / from)));
  return { x: s.x + map(x, shot.width, s.width), y: s.y + map(y, shot.height, s.height) };
}

// ---------- which actions the user must approve, whatever the model claims ----------

const RISKY_WORDS = /\b(send|submit|post|publish|reply|share|delete|remove|erase|format|uninstall|buy|purchase|pay|order|checkout|transfer|confirm|accept|agree|install|allow|sign ?out|log ?out|shut ?down|restart|reset|overwrite|discard)\b/i;
// programs where a few keystrokes can do anything at all, or that hold secrets
const RISKY_PROCESS = /^(cmd|powershell|pwsh|windowsterminal|conhost|wsl|bash|regedit|mmc|taskmgr|systemsettings|control|keepass\w*|1password|bitwarden|lastpass|consent)$/i;

// Why this action needs the user's OK even when they only review risky ones ('' = it doesn't).
// target: what the bridge found under the pointer, or what has the keyboard.
export function risk(action, target = {}) {
  if (action.consequential) return 'the AI says it has consequences';
  if (RISKY_WORDS.test(action.intent)) return 'what it says it is doing';
  if (action.type === 'release_all' || action.type === 'wait' || action.type === 'move' || action.type === 'scroll') return '';
  if (RISKY_PROCESS.test(target.process || '')) return `it acts in ${target.process}`;
  if ((action.type === 'click' || action.type === 'drag') && RISKY_WORDS.test(target.element || '')) return `the control is labelled "${target.element}"`;
  if (action.type === 'type_text' && action.text.includes('\n')) return 'it presses Enter';
  if (action.type === 'key' || action.type === 'key_down') {
    if (action.keys.some(k => k === 'enter' || k === 'delete' || k === 'win')) return 'that key can confirm, delete or open system things';
    if (action.keys.includes('alt') && action.keys.includes('f4')) return 'it closes a window';
    if (action.keys.includes('ctrl') && action.keys.some(k => k === 'w' || k === 's')) return 'it can close or overwrite work';
  }
  return '';
}
