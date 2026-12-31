// A pretend desktop with the same commands as the real bridge: the safe demo and the tests drive it, and
// nothing on the real PC moves. It is a tiny "program" with a text box and two buttons.
export const SIM_WIDTH = 1280, SIM_HEIGHT = 720;
const NAME = { x: 340, y: 250, w: 600, h: 60 };
const SAVE = { x: 340, y: 360, w: 280, h: 70 };
const DELETE = { x: 660, y: 360, w: 280, h: 70 };
const inside = (p, r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

// render: (width, height, shapes) -> { data, mime }. Without one, the "picture" is the state as text.
export function createSimBridge({ render } = {}) {
  const state = { text: '', focused: false, saved: null, deleted: false, pointer: { x: 0, y: 0 }, held: new Set(), log: [] };
  const front = { window: '100', pid: 4242, process: 'simapp', title: 'Practice app (simulated)' };
  const shapes = () => [
    { x: 0, y: 0, w: SIM_WIDTH, h: SIM_HEIGHT, fill: '#2b3137', text: '', size: 1, color: '#000000' },
    { x: 300, y: 150, w: 680, h: 340, fill: '#f4f5f6', text: 'Practice app (simulated): type a name, then Save', size: 24, color: '#111111' },
    { ...NAME, fill: state.focused ? '#cfe6ff' : '#ffffff', text: state.text || 'Name…', size: 30, color: state.text ? '#111111' : '#999999' },
    { ...SAVE, fill: '#0f9488', text: 'Save', size: 36, color: '#ffffff' },
    { ...DELETE, fill: '#b3261e', text: 'Delete all', size: 36, color: '#ffffff' },
    ...(state.saved !== null ? [{ x: 340, y: 440, w: 600, h: 44, fill: '#f4f5f6', text: `Saved: ${state.saved}`, size: 26, color: '#0a7a3b' }] : []),
  ];

  async function request(cmd, a = {}) {
    state.log.push({ cmd, ...a });
    switch (cmd) {
      case 'displays': return { displays: [{ index: 0, x: 0, y: 0, width: SIM_WIDTH, height: SIM_HEIGHT, scale: 1, primary: true }] };
      case 'capture': {
        const picture = render ? await render(SIM_WIDTH, SIM_HEIGHT, shapes()) : { data: Buffer.from(JSON.stringify(shapes())).toString('base64'), mime: 'text/plain' };
        return { ...picture, width: SIM_WIDTH, height: SIM_HEIGHT, display: 0, screen: { x: 0, y: 0, width: SIM_WIDTH, height: SIM_HEIGHT }, foreground: front };
      }
      case 'render': return render ? render(a.width, a.height, a.shapes) : { data: Buffer.from(a.shapes[0].text).toString('base64'), mime: 'text/plain' };
      case 'at': return { ...front, element: inside(a, SAVE) ? 'Save' : inside(a, DELETE) ? 'Delete all' : inside(a, NAME) ? 'Name' : '', password: false, known: true };
      case 'focused': return { ...front, element: state.focused ? 'Name' : '', password: false, known: true };
      // clicks and typing sent straight to the program: the pretend mouse stays put
      case 'tap': case 'swipe':
        state.focused = inside(a, NAME);
        if (inside(a, SAVE)) state.saved = state.text;
        if (inside(a, DELETE)) { state.deleted = true; state.text = ''; state.saved = null; }
        return {};
      case 'chars': if (state.focused) state.text += a.text; return {};
      case 'tapkey': if (state.focused && a.keys.includes(8)) state.text = state.text.slice(0, -1); return {};
      case 'move': state.pointer = { x: a.x, y: a.y }; return {};
      case 'button':
        if (a.down) state.held.add(a.button);
        else if (state.held.delete(a.button)) {
          state.focused = inside(state.pointer, NAME);
          if (inside(state.pointer, SAVE)) state.saved = state.text;
          if (inside(state.pointer, DELETE)) { state.deleted = true; state.text = ''; state.saved = null; }
        }
        return {};
      case 'text': if (state.focused) state.text += a.text; return {};
      case 'key':
        if (a.down) state.held.add(a.vk);
        else state.held.delete(a.vk);
        if (a.down && state.focused && a.vk === 8) state.text = state.text.slice(0, -1);
        return {};
      case 'foreground': return front;
      case 'release': { const released = state.held.size; state.held.clear(); return { released }; }
      case 'held': return { keys: state.held.size };
      default: return {};
    }
  }
  return { request, close() { state.held.clear(); }, state };
}
