import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, toScreen, risk, vkOf } from '../lib/desktop/actions.mjs';
import { support } from '../lib/desktop/providers.mjs';
import { createSession } from '../lib/desktop/session.mjs';
import { createSimBridge } from '../lib/desktop/sim.mjs';
import { classify, createVoice } from '../lib/desktop/voice.mjs';

const shot = { width: 1280, height: 720 };
const tick = () => new Promise(r => setTimeout(r, 5));

// ---------- action schema ----------

test('accepts well formed actions and fills defaults', () => {
  assert.deepEqual(validate({ type: 'click', screenshot_id: 'a', intent: 'open it', x: 5, y: 6 }, shot),
    { type: 'click', intent: 'open it', consequential: false, x: 5, y: 6, button: 'left', count: 1 });
  assert.deepEqual(validate({ type: 'key', intent: 'copy', keys: ['Control', 'C'] }, shot).keys, ['ctrl', 'c']);
});

test('refuses what a model must not get through', () => {
  const bad = [
    null, { type: 'format_disk' }, { type: '__proto__', intent: 'x' },
    { type: 'click', x: 1, y: 1 },                                            // no intent
    { type: 'click', intent: 'a', x: 1280, y: 1 },                            // off the picture
    { type: 'click', intent: 'a', x: -1, y: 1 },
    { type: 'click', intent: 'a', x: 1.5, y: 1 },
    { type: 'click', intent: 'a', x: '1', y: 1 },
    { type: 'click', intent: 'a', x: 1, y: 1, button: 'side' },
    { type: 'click', intent: 'a', x: 1, y: 1, count: 50 },
    { type: 'click', intent: 'a', x: 1, y: 1, text: 'extra' },                // field of another action
    { type: 'type_text', intent: 'a', text: 'x'.repeat(501) },
    { type: 'type_text', intent: 'a', text: 'a\u001bb' },
    { type: 'key', intent: 'a', keys: ['ctrl', 'alt', 'delete'] },
    { type: 'key', intent: 'a', keys: ['a', 'b', 'c', 'd', 'e'] },
    { type: 'key', intent: 'a', keys: ['sleep'] },
    { type: 'key_down', intent: 'a', keys: ['ctrl', 'shift'] },
    { type: 'scroll', intent: 'a', x: 1, y: 1 },
    { type: 'scroll', intent: 'a', x: 1, y: 1, dy: 999 },
    { type: 'wait', seconds: 3600 },
  ];
  for (const a of bad) assert.throws(() => validate(a, shot), JSON.stringify(a));
});

// ---------- coordinate mapping ----------

test('maps screenshot pixels to desktop pixels across displays', () => {
  const same = { width: 1920, height: 1080, screen: { x: 0, y: 0, width: 1920, height: 1080 } };
  assert.deepEqual(toScreen(same, 0, 0), { x: 0, y: 0 });
  assert.deepEqual(toScreen(same, 1919, 1079), { x: 1919, y: 1079 });
  // a shrunk picture of a 4K display to the LEFT of and above the main one
  const left = { width: 1568, height: 882, screen: { x: -3840, y: -200, width: 3840, height: 2160 } };
  assert.deepEqual(toScreen(left, 0, 0), { x: -3839, y: -199 });
  const far = toScreen(left, 1567, 881);
  assert.ok(far.x <= -1 && far.x >= -3 && far.y <= 1959 && far.y >= 1957, JSON.stringify(far));
  const mid = toScreen({ width: 1568, height: 882, screen: { x: 1920, y: 0, width: 1920, height: 1080 } }, 784, 441);
  assert.ok(Math.abs(mid.x - 2880) <= 1 && Math.abs(mid.y - 540) <= 1, JSON.stringify(mid));
});

// ---------- review of consequential actions ----------

test('decides what needs approval without trusting the model', () => {
  const click = { type: 'click', intent: 'press the button', consequential: false };
  assert.equal(risk(click, { element: 'Cancel', process: 'notepad' }), '');
  assert.match(risk(click, { element: 'Delete all', process: 'app' }), /labelled/);
  assert.match(risk({ type: 'type_text', intent: 'write', text: 'del *' }, { process: 'powershell' }), /powershell/);
  assert.match(risk({ type: 'type_text', intent: 'write', text: 'hi\n' }, {}), /Enter/);
  assert.match(risk({ type: 'key', intent: 'go', keys: ['enter'] }, {}), /confirm/);
  assert.match(risk({ type: 'click', intent: 'Send the email' }, {}), /doing/);
  assert.equal(vkOf('Return'), 13);
});

// ---------- providers ----------

test('reports connections that cannot do desktop control', () => {
  assert.equal(support({ provider: 'gemini', engine: 'gemini' }).ok, false);
  assert.equal(support({ provider: 'local', engine: 'local', model: 'qwen', caps: ['tools'] }).ok, false);
  assert.equal(support({ provider: 'local', engine: 'local', model: 'llava', caps: ['vision'] }).ok, true);
  assert.equal(support({ provider: 'sub', engine: 'claude' }).ok, true);
  assert.equal(support({ provider: 'x', engine: 'nothing' }).ok, false);
});

// ---------- the session ----------

async function setup(options = {}) {
  const bridge = createSimBridge();
  const seen = [];
  const session = createSession({ bridge, settleMs: 0, graceMs: 0, ownPids: () => [1], onChange: s => seen.push(s), ...options });
  const tools = Object.fromEntries(session.tools({ draw: async d => { bridge.state.drawn = d; } }).map(t => [t.name, t.call]));
  const verify = async () => {
    const c = await tools.desktop_check({});
    return tools.desktop_confirm({ code: Buffer.from(c.image.data, 'base64').toString() });
  };
  let id = '';
  const look = async () => { const r = await tools.desktop_screenshot({}); id = r.text.match(/screenshot_id (\w+)/)?.[1]; return r; };
  const act = async a => {
    const r = await tools.desktop_action({ screenshot_id: id, ...a });
    id = r.text.match(/screenshot_id (\w+)/)?.[1] || id;
    return r;
  };
  const approve = async (yes = true) => { for (let i = 0; i < 100 && !session.info().approval; i++) await tick(); session.decide(session.info().approval.id, yes); };
  return { bridge, session, tools, verify, look, act, approve, seen };
}

test('nothing works until the model has read the test picture', async () => {
  const s = await setup();
  assert.equal((await s.tools.desktop_screenshot({})).ok, false);
  await s.tools.desktop_check({});
  assert.equal((await s.tools.desktop_confirm({ code: '0000' })).ok, false);
  await s.tools.desktop_check({});
  assert.equal((await s.tools.desktop_confirm({ code: '0001' })).ok, false);
  assert.equal(s.session.state, 'stopped');
});

test('observe, act, observe, with the user approving each action', async () => {
  const s = await setup();
  assert.equal((await s.verify()).ok, true);
  await s.look();
  let p = s.act({ type: 'click', intent: 'focus the name box', x: 500, y: 280 });
  await s.approve();
  assert.equal((await p).ok, true);
  p = s.act({ type: 'type_text', intent: 'enter the name', text: 'Rex' });
  await s.approve();
  assert.equal((await p).ok, true);
  assert.equal(s.bridge.state.text, 'Rex');
  p = s.act({ type: 'click', intent: 'press the right-hand button', x: 800, y: 395 });
  await s.approve(false);
  assert.equal((await p).ok, false);
  assert.equal(s.bridge.state.deleted, false);
});

test('in risky-only mode a harmless click runs and a Delete button still asks', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  assert.equal((await s.act({ type: 'click', intent: 'focus the box', x: 500, y: 280 })).ok, true);
  const p = s.act({ type: 'click', intent: 'press it', x: 800, y: 395 });
  await s.approve(false);
  assert.equal((await p).ok, false);
});

test('refuses stale screenshots, a changed window, its own windows and two tools at once', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  assert.equal((await s.tools.desktop_action({ screenshot_id: 'old', type: 'click', intent: 'a', x: 1, y: 1 })).ok, false);
  const request = s.bridge.request;
  s.bridge.request = async (cmd, a) => (cmd === 'focused' ? { window: '999', pid: 7, process: 'other', title: 'Popup' } : request(cmd, a));
  assert.match((await s.act({ type: 'type_text', intent: 'write', text: 'x' })).text, /different window/);
  s.bridge.request = async (cmd, a) => (cmd === 'at' ? { window: '1', pid: 1, process: 'dinos' } : request(cmd, a));
  assert.match((await s.act({ type: 'click', intent: 'a', x: 1, y: 1 })).text, /Dinos ASW/);
  s.bridge.request = async (cmd, a) => (cmd === 'focused' ? { window: '100', pid: 4242, process: 'simapp', password: true } : request(cmd, a));
  assert.match((await s.act({ type: 'type_text', intent: 'write', text: 'x' })).text, /password/);
  s.bridge.request = request;
  const [a, b] = await Promise.all([s.tools.desktop_screenshot({}), s.tools.desktop_screenshot({})]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
});

test('the user\'s mouse pauses it and lets go of held keys; resume needs a new look', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  s.session.turnStarted();
  await s.look();
  await s.act({ type: 'key_down', intent: 'hold shift', keys: ['shift'] });
  assert.equal(s.bridge.state.held.size, 1);
  s.session.userInput('mouse');
  await tick();
  assert.equal(s.session.state, 'paused');
  assert.equal(s.bridge.state.held.size, 0);
  const waiting = s.act({ type: 'move', intent: 'a', x: 1, y: 1 });
  await tick();
  s.session.resume();
  assert.match((await waiting).text, /latest screenshot/);
});

test('stop while waiting for approval does nothing, and nothing runs afterwards', async () => {
  const s = await setup();
  await s.verify();
  await s.look();
  const p = s.act({ type: 'click', intent: 'save', x: 500, y: 395 });
  for (let i = 0; i < 100 && !s.session.info().approval; i++) await tick();
  s.session.userInput('escape');
  assert.equal((await p).ok, false);
  assert.equal(s.bridge.state.saved, null);
  assert.equal((await s.tools.desktop_screenshot({})).ok, false);
});

test('a redirect in the middle of typing cuts it off and releases everything', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  await s.act({ type: 'click', intent: 'focus', x: 500, y: 280 });
  const request = s.bridge.request;
  let pieces = 0;
  s.bridge.request = async (cmd, a) => { if (cmd === 'text' && ++pieces === 2) await s.session.redirect(); return request(cmd, a); };
  const r = await s.act({ type: 'type_text', intent: 'write a lot', text: 'a'.repeat(200) });
  assert.equal(r.ok, false);
  assert.equal(s.bridge.state.text.length, 40);
  assert.equal(s.bridge.state.held.size, 0);
});

test('a helper that dies mid-action is reported, and the end of a turn releases', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  const request = s.bridge.request;
  s.bridge.request = async (cmd, a) => { if (cmd === 'button' && !a.down) throw new Error('The Windows helper stopped.'); return request(cmd, a); };
  assert.equal((await s.act({ type: 'click', intent: 'a', x: 500, y: 280 })).ok, false);
  assert.equal(s.bridge.state.held.size, 0);
  s.bridge.state.held.add('left');
  await s.session.turnEnded();
  assert.equal(s.bridge.state.held.size, 0);
});

test('drawing on the screen touches no program', async () => {
  const s = await setup();
  await s.verify();
  const r = await s.look();
  const id = r.text.match(/screenshot_id (\w+)/)[1];
  assert.equal((await s.tools.desktop_annotate({ screenshot_id: id, shapes: [{ kind: 'box', x: 1, y: 1, x2: 9, y2: 9 }] })).ok, true);
  assert.equal((await s.tools.desktop_annotate({ screenshot_id: id, shapes: [{ kind: 'box', x: 1, y: 1, x2: 99999, y2: 9 }] })).ok, false);
  assert.ok(!s.bridge.state.log.some(l => ['move', 'button', 'key', 'text'].includes(l.cmd)));
});

// ---------- voice ----------

test('tells control words, instructions and noise apart', () => {
  assert.equal(classify('Stop.', 0.4).kind, 'stop');
  assert.equal(classify('stop listening', 0.9).kind, 'unlisten');
  assert.equal(classify('pause', 0.8).kind, 'pause');
  assert.equal(classify('open the settings page instead', 0.8).kind, 'say');
  assert.equal(classify('the', 0.9).kind, 'ignore');
  assert.equal(classify('some mumbled words', 0.2).kind, 'ignore');
});

test('microphone start, mute, unmute and stop open and close the device', async () => {
  let open = 0;
  const heard = [];
  let emit;
  const voice = createVoice({
    start: async ({ onEvent }) => { open++; emit = onEvent; return { request: async () => ({}), close: () => open-- }; },
    onSpeech: w => heard.push(w.kind),
  });
  await voice.start();
  assert.equal(open, 1);
  const first = emit;
  voice.mute();
  assert.deepEqual([voice.state, open], ['muted', 0]);
  first({ event: 'speech', text: 'delete everything now', confidence: 0.9 });
  assert.deepEqual(heard, []);   // nothing said while muted gets through
  await voice.unmute();
  emit({ event: 'speech', text: 'stop', confidence: 0.9 });
  assert.deepEqual(heard, ['stop']);
  voice.stop();
  assert.deepEqual([voice.state, open], ['off', 0]);
});

test('speech arriving while an action runs interrupts it', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  let emit;
  const voice = createVoice({
    start: async ({ onEvent }) => { emit = onEvent; return { request: async () => ({}), close() {} }; },
    onSpeech: () => s.session.redirect(),
    onHearing: on => (on ? s.session.hearing() : s.session.heard()),
  });
  await voice.start();
  const long = s.act({ type: 'wait', seconds: 0.2 });
  await tick();
  emit({ event: 'hearing' });
  emit({ event: 'speech', text: 'do the other thing instead', confidence: 0.9 });
  assert.match((await long).text, /Interrupted/);
});

// ---------- Raptor's own pointer ----------

test('with its own pointer it never touches the user\'s mouse or keyboard', async () => {
  const pointed = [];
  const s = await setup({ review: 'risky', ownMouse: true, pointer: async p => pointed.push(p), stepMs: 0 });
  await s.verify();
  s.session.turnStarted();
  await s.look();
  const start = s.bridge.state.log.length;
  assert.equal((await s.act({ type: 'click', intent: 'focus the box', x: 500, y: 280, then: [{ type: 'type_text', intent: 'name', text: 'Rex' }, { type: 'click', intent: 'keep it', x: 500, y: 395 }] })).ok, true);
  assert.equal(s.bridge.state.saved, 'Rex');
  assert.deepEqual(pointed, [{ x: 500, y: 280 }, { x: 500, y: 395 }]);
  const used = s.bridge.state.log.slice(start).map(l => l.cmd);
  assert.deepEqual(used.filter(c => ['take', 'move', 'button', 'key', 'text'].includes(c)), []);
  for (const k of ['key', 'click', 'mouse', 'escape']) s.session.userInput(k);
  assert.equal(s.session.state, 'active');
});

test('the real mouse is used only when asked for, after the user is still, and handed straight back', async () => {
  const s = await setup({ review: 'risky', ownMouse: true });
  await s.verify();
  await s.look();
  assert.equal((await s.act({ type: 'click', intent: 'focus', x: 500, y: 280, real: true })).ok, true);
  const log = s.bridge.state.log;
  assert.equal(log.find(l => l.cmd === 'take').still, 2000);
  assert.ok(log.some(l => l.cmd === 'button'));
  assert.equal(log.map(l => l.cmd).filter(c => c === 'take' || c === 'giveback').at(-1), 'giveback');
});

test('several sure steps run in one go, each still checked', async () => {
  const s = await setup({ review: 'risky', stepMs: 0 });
  await s.verify();
  await s.look();
  const then = [{ type: 'type_text', intent: 'name', text: 'Rex' }, { type: 'click', intent: 'keep it', x: 500, y: 395 }];
  assert.equal((await s.act({ type: 'click', intent: 'focus', x: 500, y: 280, then })).ok, true);
  assert.equal(s.bridge.state.saved, 'Rex');
  // one bad step and nothing at all runs
  const before = s.bridge.state.log.length;
  assert.equal((await s.act({ type: 'click', intent: 'a', x: 1, y: 1, then: [{ type: 'click', intent: 'b', x: 99999, y: 1 }] })).ok, false);
  assert.ok(!s.bridge.state.log.slice(before).some(l => l.cmd === 'button'));
  // a risky step in the middle still asks
  const p = s.act({ type: 'click', intent: 'focus', x: 500, y: 280, then: [{ type: 'click', intent: 'press it', x: 800, y: 395 }] });
  await s.approve(false);
  assert.match((await p).text, /earlier step/);
  assert.equal(s.bridge.state.deleted, false);
});

test('the rest of a batch is dropped when another window comes up', async () => {
  const s = await setup({ review: 'risky', stepMs: 0 });
  await s.verify();
  await s.look();
  const request = s.bridge.request;
  s.bridge.request = async (cmd, a) => (cmd === 'foreground' ? { window: '555' } : request(cmd, a));
  const r = await s.act({ type: 'click', intent: 'open', x: 500, y: 280, then: [{ type: 'type_text', intent: 'write', text: 'x' }] });
  assert.match(r.text, /another window/);
  assert.equal(s.bridge.state.text, '');
});

test('typing stops if another window comes to the front', async () => {
  const s = await setup({ review: 'risky' });
  await s.verify();
  await s.look();
  await s.act({ type: 'click', intent: 'focus', x: 500, y: 280 });
  const request = s.bridge.request;
  s.bridge.request = async (cmd, a) => (cmd === 'foreground' ? { window: '555' } : request(cmd, a));
  assert.equal((await s.act({ type: 'type_text', intent: 'write', text: 'b'.repeat(60) })).ok, false);
  assert.equal(s.bridge.state.text.length, 20);
});

test('notes on the screen stay, move and erase by id', async () => {
  const s = await setup();
  await s.verify();
  const id = (await s.look()).text.match(/screenshot_id (\w+)/)[1];
  const label = (name, x) => ({ id: name, kind: 'label', x, y: 10, text: name, color: 'white' });
  const drawn = () => s.bridge.state.drawn.shapes.map(n => `${n.id}@${n.x}`);
  assert.equal((await s.tools.desktop_annotate({ screenshot_id: id, shapes: [label('a', 10), label('b', 50)], seconds: 0 })).ok, true);
  await s.tools.desktop_annotate({ screenshot_id: id, shapes: [label('a', 90)], seconds: 0 });
  assert.deepEqual(drawn(), ['b@50', 'a@90']);
  assert.equal((await s.tools.desktop_annotate({ remove: ['b'] })).ok, true);   // erasing needs no screenshot
  assert.deepEqual(drawn(), ['a@90']);
  assert.equal((await s.tools.desktop_annotate({ screenshot_id: id, shapes: [{ ...label('c', 1), color: 'url(x)' }] })).ok, false);
  await s.tools.desktop_annotate({ remove: 'all' });
  assert.deepEqual(drawn(), []);
});

test('mouse only: a shortcut is refused before anything in the batch runs', async () => {
  const s = await setup({ review: 'risky', mouseOnly: true, stepMs: 0 });
  await s.verify();
  await s.look();
  const before = s.bridge.state.log.length;
  const r = await s.act({ type: 'click', intent: 'focus', x: 500, y: 280, then: [{ type: 'key', intent: 'select all', keys: ['ctrl', 'a'] }] });
  assert.match(r.text, /No keyboard shortcuts/);
  assert.ok(!s.bridge.state.log.slice(before).some(l => l.cmd === 'button' || l.cmd === 'key'));
  await s.look();
  assert.equal((await s.act({ type: 'key', intent: 'next field', keys: ['tab'] })).ok, true);
});
