import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackUrl } from '../lib/local-url.mjs';

test('addresses on this PC', () => {
  for (const u of ['http://localhost:3000/a', 'https://LOCALHOST/', 'http://app.localhost/', 'http://127.0.0.1/', 'http://127.9.8.7:80', 'http://[::1]:8080/']) {
    assert.ok(isLoopbackUrl(u), u);
  }
});

test('addresses elsewhere', () => {
  for (const u of ['http://example.com/?q=secret', 'http://127.0.0.1.example.com/', 'http://localhost.example.com/', 'http://localhost@example.com/',
    'http://192.168.1.2/', 'http://0.0.0.0/', 'http://[::2]/', 'http://evillocalhost/', 'not a url']) {
    assert.ok(!isLoopbackUrl(u), u);
  }
});
