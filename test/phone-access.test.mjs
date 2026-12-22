import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import { connectionAllowed, guardServer, phonePermission } from '../lib/phone-access.mjs';

test('this PC and Tailscale are always allowed', () => {
  for (const a of ['127.0.0.1', '127.5.5.5', '::1', '::ffff:127.0.0.1', '100.64.0.1', '100.127.255.254', '::ffff:100.100.1.1']) {
    assert.ok(connectionAllowed(a, false), a);
  }
});

test('other addresses need the home network to be on', () => {
  for (const a of ['192.168.1.5', '10.0.0.2', '100.63.0.1', '100.128.0.1', '::ffff:192.168.1.5', 'fe80::1', '', undefined]) {
    assert.ok(!connectionAllowed(a, false), String(a));
    assert.ok(connectionAllowed(a, true), String(a));
  }
});

const lan = Object.values(os.networkInterfaces()).flat()
  .find(a => a.family === 'IPv4' && !a.internal && !connectionAllowed(a.address, false))?.address;

test('a server drops connections to the home network address', { skip: !lan && 'no home network address here' }, async () => {
  let home = false;
  const server = http.createServer((_req, res) => res.end('hi'));
  guardServer(server, () => home);
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  const get = host => new Promise((resolve, reject) => {
    http.get({ host, port: server.address().port, agent: false, timeout: 3000 }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); })
      .on('error', reject);
  });
  try {
    assert.equal(await get('127.0.0.1'), 200);
    await assert.rejects(get(lan));
    home = true;
    assert.equal(await get(lan), 200);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a phone never gets full access', () => {
  assert.equal(phonePermission('full', 'ask', 'edits'), 'always');
  assert.equal(phonePermission(undefined, 'full', 'edits'), 'always');
  assert.equal(phonePermission(undefined, undefined, 'full'), 'always');
  assert.equal(phonePermission('readonly', 'full', 'full'), 'readonly');
  assert.equal(phonePermission('root', 'ask', 'edits'), 'ask');
  assert.equal(phonePermission(undefined, undefined, 'edits'), 'edits');
  assert.equal(phonePermission(undefined, undefined, undefined), 'ask');
});
