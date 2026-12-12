import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { checkKeyless } from './feed-soak.mjs';

const loopback = '127.0.0.1';

// Accept only the feed authority and always dial the local fixture. Neither
// the requested hostname nor the requested port can select a destination.
export async function startFirefoxFeedProxy(fixturePort, providerOrigins) {
  const providers = new Set(
    providerOrigins.map((origin) => new URL(origin).hostname),
  );
  assert(providers.size > 0, 'Expected at least one optional provider origin');
  const sockets = new Set();
  let providerAttempts = 0;
  function countDenied(hostname) {
    if (providers.has(hostname.toLowerCase())) ++providerAttempts;
  }
  const server = createServer((request, response) => {
    countDenied((request.headers.host ?? '').split(':')[0]);
    response.writeHead(403).end();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('connect', (request, socket, head) => {
    if (request.url !== 'www.linkedin.com:443') {
      countDenied(request.url.split(':')[0]);
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const local = createConnection(
      { host: loopback, port: fixturePort },
      () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) local.write(head);
        local.pipe(socket);
        socket.pipe(local);
      },
    );
    local.on('error', () => socket.destroy());
    socket.on('error', () => local.destroy());
    socket.once('close', () => local.destroy());
    local.once('close', () => socket.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, loopback, resolve);
  });
  const port = server.address().port;
  const prefs = {
    'network.proxy.type': 1,
    'network.proxy.http': loopback,
    'network.proxy.http_port': port,
    'network.proxy.ssl': loopback,
    'network.proxy.ssl_port': port,
    'network.proxy.no_proxies_on': '',
    'network.proxy.failover_direct': false,
    'network.dns.forceResolve': loopback,
    'network.dns.disablePrefetch': true,
    'network.trr.mode': 5,
    'network.http.http3.enable': false,
    'network.prefetch-next': false,
    'network.captive-portal-service.enabled': false,
    'network.connectivity-service.enabled': false,
  };
  return {
    port,
    async verify(evaluate) {
      // Fail closed before navigating anywhere if browser policy overrode
      // the disposable profile's isolation settings.
      const isolated =
        await evaluate(`return Object.entries(${JSON.stringify(prefs)}).every(([name,value])=>{
        const read = typeof value==='boolean'?'getBoolPref':typeof value==='number'?'getIntPref':'getStringPref';
        return Services.prefs[read](name)===value;
      });`);
      assert(
        isolated,
        'Firefox must use the disposable loopback proxy settings',
      );
    },
    preferences: Object.entries(prefs).map(
      ([name, value]) => `user_pref("${name}", ${JSON.stringify(value)});`,
    ),
    providerAttempts: () => providerAttempts,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// Adapt Marionette tabs to the same keyless exercise as Chrome. The options
// page sends the real messages and the feed only reads and activates DOM.
export async function runFirefoxAds({
  send,
  navigate,
  evaluate,
  until,
  baseUrl,
  fixture,
  proxy,
}) {
  const { value: optionsHandle } = await send('WebDriver:GetWindowHandle');
  const switchTo = (handle) => send('WebDriver:SwitchToWindow', { handle });
  await navigate(`${baseUrl}options.html`);
  const options = {
    async evaluate(expression) {
      await switchTo(optionsHandle);
      return evaluate(`return ${expression};`, null);
    },
  };
  async function message(request) {
    const reply = await options.evaluate(
      `browser.runtime.sendMessage({... ${JSON.stringify(request)}, requestId:crypto.randomUUID(), protocolVersion:1})`,
    );
    assert(
      reply && reply.type !== 'ERROR',
      `${request.type}: ${reply?.error?.code}`,
    );
    return reply;
  }
  async function page(url) {
    const { handle } = await send('WebDriver:NewWindow', { type: 'tab' });
    const activate = () => switchTo(handle);
    await activate();
    await navigate(url);
    assert.equal(
      fixture.counters().feedLoads,
      1,
      'The feed must be served by the loopback fixture',
    );
    return {
      activate,
      async evaluate(expression) {
        await activate();
        return evaluate(`return ${expression};`);
      },
      async close() {
        await activate();
        await send('WebDriver:CloseWindow');
        await switchTo(optionsHandle);
      },
    };
  }
  await until(
    () =>
      options.evaluate(
        "Boolean(document.querySelector('#enable-local-ads:enabled'))",
      ),
    'fresh packaged settings',
  );
  const keyless = await checkKeyless({
    page,
    until,
    options,
    message,
    fixture,
  });
  const { requests, unexpectedRequests, feedLoads } = fixture.counters();
  assert.equal(requests, 0);
  assert.equal(unexpectedRequests, 0);
  assert.equal(
    proxy.providerAttempts(),
    0,
    'Provider traffic attempted in Ads only',
  );
  return {
    ...keyless,
    transport: 'loopback only',
    feedLoads,
    unexpectedRequests,
    providerAttempts: proxy.providerAttempts(),
  };
}
