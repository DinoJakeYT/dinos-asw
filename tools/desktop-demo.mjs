// A safe walk through desktop control: `npm run demo:desktop`. A scripted stand-in for the AI uses a pretend
// app, so no real mouse, keyboard, screen or AI account is touched. It goes through the same session,
// checks, approvals and interruption as the real thing.
import { createSession } from '../lib/desktop/session.mjs';
import { createSimBridge } from '../lib/desktop/sim.mjs';

const bridge = createSimBridge();
const session = createSession({
  bridge, settleMs: 0, graceMs: 0, review: 'risky',
  onChange: s => { if (s.approval) { console.log(`   APPROVAL NEEDED: ${s.approval.summary}\n   demo user: Don't`); setTimeout(() => session.decide(s.approval.id, false), 10); } },
});
const tools = Object.fromEntries(session.tools().map(t => [t.name, t.call]));
let id = '';
const use = async (name, args = {}) => {
  const r = await tools[name](name === 'desktop_action' ? { screenshot_id: id, ...args } : args);
  id = r.text.match(/screenshot_id (\w+)/)?.[1] || id;
  console.log(`> ${name} ${args.type || ''}\n   ${r.ok ? 'ok' : 'REFUSED'}: ${r.text.split('. ')[0]}`);
  return r;
};

console.log('Task: "save the name Rex" (simulated desktop)\n');
const check = await use('desktop_check');
await use('desktop_confirm', { code: Buffer.from(check.image.data, 'base64').toString() });
session.turnStarted();
await use('desktop_screenshot');
await use('desktop_action', { type: 'click', intent: 'focus the name box', x: 500, y: 280 });
await use('desktop_action', { type: 'type_text', intent: 'enter the name', text: 'Rex' });
await use('desktop_action', { type: 'click', intent: 'save the name', x: 480, y: 395 });
console.log(`   the pretend app saved: ${JSON.stringify(bridge.state.saved)}\n`);
console.log('The model now tries the red button:');
await use('desktop_action', { type: 'click', intent: 'tidy up', x: 800, y: 395 });
console.log('\nThe user grabs the mouse while a key is held:');
await use('desktop_action', { type: 'key_down', intent: 'hold shift', keys: ['shift'] });
session.userInput('mouse');
await new Promise(r => setTimeout(r, 10));
console.log(`   state: ${session.state}, keys still held: ${bridge.state.held.size}`);
await session.stop('Demo over');
console.log(`\nStopped. Saved: ${bridge.state.saved}, deleted anything: ${bridge.state.deleted}.`);
bridge.close();
