import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import test from 'node:test';
import { startFirefoxFeedProxy } from '../../experiments/browser-feasibility/firefox-feed.mjs';

async function request(port, message) {
  const socket = createConnection({ host: '127.0.0.1', port });
  socket.setTimeout(5000, () =>
    socket.destroy(new Error('Loopback fixture timed out')),
  );
  try {
    await once(socket, 'connect');
    socket.write(message);
    let response = '';
    for await (const chunk of socket) response += chunk;
    return response;
  } finally {
    socket.destroy();
  }
}

test('Firefox feed fixture only permits the synthetic feed connection and counts denied provider attempts', async (t) => {
  let connections = 0;
  const fixture = createServer((socket) => {
    ++connections;
    socket.once('data', (chunk) => socket.end(chunk));
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const proxy = await startFirefoxFeedProxy(fixture.address().port, [
    'https://api.example.invalid/*',
  ]);
  t.after(async () => {
    await proxy.close();
    await new Promise((resolve) => fixture.close(resolve));
  });
  const tunnel = (host) =>
    request(
      proxy.port,
      `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\nfixture`,
    );
  for (const host of [
    'www.linkedin.com:444',
    'www.linkedin.com.invalid:443',
    '127.0.0.1:443',
    'api.example.invalid:443',
  ]) {
    assert.match(await tunnel(host), /^HTTP\/1.1 403 /);
  }
  assert.match(
    await request(
      proxy.port,
      'GET http://api.example.invalid/ HTTP/1.1\r\nHost: api.example.invalid\r\nConnection: close\r\n\r\n',
    ),
    /^HTTP\/1.1 403 /,
  );
  assert.equal(connections, 0);
  assert.equal(proxy.providerAttempts(), 2);
  assert.match(
    await tunnel('www.linkedin.com:443'),
    /^HTTP\/1.1 200 [^\r]+\r\n\r\nfixture$/,
  );
  assert.equal(connections, 1);
  await assert.rejects(
    proxy.verify(async () => false),
    /must use the disposable loopback proxy/,
  );
});
