import test from 'node:test';
import assert from 'node:assert';
import { parse, clean } from '../lib/looks.mjs';

test('an answer is split into what was said and what was made', () => {
  const r = parse('Here you go!\n```json\n{"name":"Term","persona":{"name":"Pip","thinking":["hmm"]},"sounds":{"done":[[660,90,"sine"],[880,99999,"evil"]]}}\n```\n```css\n.card { color: lime; }\n```\n```svg avatar\n<svg viewBox="0 0 2 2"/>\n```\n```css raptor\n#say { color: red; }\n```');
  assert.equal(r.say, 'Here you go!');
  assert.match(r.design.css, /lime/);
  assert.match(r.design.raptorCss, /#say/);
  assert.equal(r.design.identity.name, 'Pip');
  assert.match(r.design.identity.avatar, /^<svg xmlns=/);
  assert.deepEqual(r.design.sounds.done, [[660, 90, 'sine'], [880, 2000, 'sine']]);
  assert.equal(parse('I like green.').design, null);
});

test('a small change keeps everything that was not given again', () => {
  const current = clean({ name: 'Old', header: 'hi', css: '.a{}', sounds: { done: [[440, 100, 'sine']] }, identity: { name: 'Pip', words: ['x'] } });
  const { design } = parse('Done.\n```json\n{"header":"yo"}\n```', current);
  assert.equal(design.header, 'yo');
  assert.equal(design.css, '.a{}');
  assert.equal(design.identity.name, 'Pip');
  assert.equal(design.sounds.done.length, 1);
});

test('looks saved as settings by the first version still work', () => {
  const d = clean({ name: 'Old', message: { background: '#101010', text: '#ffffff', accent: '#ff0000', border: '#000000', borderWidth: 1, radius: 8, font: 'serif', bar: 'left', header: 'hi', footer: '' }, picture: { layout: 'polaroid', size: 'small', radius: 4, border: '#eeeeee', borderWidth: 6, label: 'x', caption: true } });
  assert.match(d.css, /\.bubble \{ background: #101010/);
  assert.equal(d.header, 'hi');
});
