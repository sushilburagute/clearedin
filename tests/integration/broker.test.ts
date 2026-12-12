import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultSettings,
  type MessageSender,
} from '@clearedin/contracts';
import { createStorageBrowserFixture } from '@clearedin/test-fixtures/storage';
import { SETTINGS_KEY, USAGE_KEY } from '@clearedin/storage';
import { createBroker } from '../../apps/extension/src/background/broker';
import { createMessageClient } from '../../apps/extension/src/messaging/client';

const extension = {
  id: 'test',
  optionsUrl: 'chrome-extension://test/options.html',
  popupUrl: 'chrome-extension://test/popup.html',
  version: '0.1.0',
};
const options: MessageSender = {
  extensionId: 'test',
  url: extension.optionsUrl,
  tabId: 1,
  frameId: 0,
};
const content: MessageSender = {
  ...options,
  url: 'https://www.linkedin.com/feed/',
};
const request = (type: string, fields = {}) => ({
  protocolVersion: 1,
  requestId: 'test-request',
  type,
  ...fields,
});
function setup() {
  const fixture = createStorageBrowserFixture();
  const make = () =>
    createBroker({
      browser: fixture.ports,
      clock: fixture.clock,
      timeZone: 'UTC',
      extension,
    });
  return { fixture, broker: make(), make };
}

describe('production settings broker (injected browser ports)', () => {
  it('does not hold Pause behind an optional activity read', async () => {
    const { broker, fixture } = setup();
    await broker.handle(request('ENABLE_LOCAL_ADS'), options);
    const area = fixture.ports.trustedSessionStorage!;
    const read = area.get.bind(area);
    let release!: () => void;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    let started!: () => void;
    const blocked = new Promise<void>((done) => {
      started = done;
    });
    vi.spyOn(area, 'get').mockImplementation(async (key) => {
      if (key === 'clearedin.sessionActivity') {
        started();
        await pending;
      }
      return read(key);
    });
    const status = broker.handle(request('GET_PUBLIC_STATUS'), options);
    await blocked;
    expect(
      (await broker.handle(request('SET_ENABLED', { enabled: false }), options))
        .type,
    ).toBe('ACK');
    release();
    await status;
  });
  it('pauses while an activity write is blocked and clears pending counts on reset', async () => {
    const { broker, fixture } = setup();
    await broker.handle(request('ENABLE_LOCAL_ADS'), options);
    const area = fixture.ports.trustedSessionStorage!;
    const write = area.set.bind(area);
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    }
    const blocked = deferred();
    const release = deferred();
    vi.spyOn(area, 'set').mockImplementationOnce(async (key, value) => {
      blocked.resolve();
      await release.promise;
      await write(key, value);
    });
    const recorded = broker.handle(
      request('RECORD_ACTIVITY', {
        enablementGeneration: 1,
        category: 'sponsored',
        event: 'collapse',
      }),
      content,
    );
    await blocked.promise;
    expect(
      (await broker.handle(request('SET_ENABLED', { enabled: false }), options))
        .type,
    ).toBe('ACK');
    const reset = broker.handle(request('CLEAR_DATA'), options);
    release.resolve();
    await Promise.all([recorded, reset]);
    expect(fixture.snapshot().session).toEqual({});
  });
  it('serializes session counters, rejects stale or extra fields and keeps totals off feed tabs', async () => {
    const { broker, make, fixture } = setup();
    await broker.handle(request('ENABLE_LOCAL_ADS'), options);
    const event = (override = {}) =>
      request('RECORD_ACTIVITY', {
        enablementGeneration: 1,
        category: 'sponsored',
        event: 'collapse',
        ...override,
      });
    for (const invalid of [
      { enablementGeneration: 0 },
      { category: 'engagement_bait' },
      { text: 'private' },
      { event: 'unknown' },
    ]) {
      expect((await broker.handle(event(invalid), content)).type).toBe('ERROR');
    }
    expect((await broker.handle(event(), options)).type).toBe('ERROR');
    await Promise.all(
      [event(), event(), event({ event: 'mistake' })].map((message, index) =>
        broker.handle({ ...message, requestId: 'activity-' + index }, content),
      ),
    );
    const next = make();
    const counts = { sponsored: { collapses: 2, mistakes: 1 } };
    expect(fixture.snapshot().session).toEqual({
      'clearedin.sessionActivity': counts,
    });
    expect(
      await next.handle(request('GET_PUBLIC_STATUS'), options),
    ).toMatchObject({
      status: { sessionHiddenCount: 2, sessionActivity: counts },
    });
    expect(
      await next.handle(request('GET_PUBLIC_STATUS'), content),
    ).not.toHaveProperty('status.sessionActivity');
    await next.handle(request('CLEAR_DATA'), options);
    expect((await next.handle(event(), content)).type).toBe('ERROR');
    expect(fixture.snapshot().session).toEqual({});
  });
  it('explicitly enables local ads without a provider and resumes from the popup after a worker restart', async () => {
    const { broker, make, fixture } = setup();
    const popup = { ...options, url: extension.popupUrl, tabId: null };
    const permission = vi.spyOn(fixture.ports, 'hasProviderPermission');
    expect(
      await broker.handle(request('ENABLE_LOCAL_ADS'), popup),
    ).toMatchObject({ type: 'ERROR' });
    expect(
      await broker.handle(
        request('ENABLE_LOCAL_ADS', { enabled: true }),
        options,
      ),
    ).toMatchObject({ type: 'ERROR' });
    expect(
      await broker.handle(request('ENABLE_LOCAL_ADS'), options),
    ).toMatchObject({ type: 'ACK', enablementGeneration: 1 });
    const status = {
      enabled: true,
      state: 'ready',
      provider: null,
      credentialConfigured: false,
      consentGranted: false,
      dailyRequestsUsed: 0,
      error: null,
      categoryModes: { sponsored: 'hide' },
    };
    expect(
      await broker.handle(request('GET_PUBLIC_STATUS'), content),
    ).toMatchObject({ status });
    const next = make();
    expect(
      await next.handle(request('GET_PUBLIC_STATUS'), popup),
    ).toMatchObject({ status });
    await next.handle(request('SET_ENABLED', { enabled: false }), popup);
    expect(fixture.snapshot().broadcasts.at(-2)).toMatchObject({
      type: 'RESTORE_ALL',
      reason: 'paused',
    });
    expect(
      await next.handle(request('GET_PUBLIC_STATUS'), popup),
    ).toMatchObject({ status: { enabled: false, state: 'disabled' } });
    expect(
      await next.handle(request('SET_ENABLED', { enabled: true }), popup),
    ).toMatchObject({ type: 'ACK', enablementGeneration: 3 });
    expect(
      await next.handle(request('GET_PUBLIC_STATUS'), popup),
    ).toMatchObject({ status });
    expect(permission).not.toHaveBeenCalled();
    expect(fixture.snapshot().session).toEqual({});
  });
  it('persists preferences across background recreation and resets them', async () => {
    const { broker, make } = setup();
    const { categoryModes, dailyRequestLimit, estimatedCostCap, languages } =
      createDefaultSettings();
    const saved = await broker.handle(
      request('SET_PREFERENCES', {
        preferences: {
          categoryModes: { ...categoryModes, engagement_bait: 'hide' },
          dailyRequestLimit,
          estimatedCostCap,
          languages,
        },
      }),
      options,
    );
    expect(saved.type).toBe('ACK');
    const next = make();
    const result = await next.handle(request('GET_SETTINGS'), options);
    expect(
      result.type === 'SETTINGS' &&
        result.settings.categoryModes.engagement_bait,
    ).toBe('hide');
    expect((await next.handle(request('CLEAR_DATA'), options)).type).toBe(
      'ACK',
    );
    const cleared = await next.handle(request('GET_SETTINGS'), options);
    expect(cleared.type === 'SETTINGS' && cleared.settings).toEqual(
      createDefaultSettings(),
    );
  });

  it('merges concurrently saved preference patches from different options tabs', async () => {
    const { broker, fixture } = setup();
    const cap = { amount: 5, currency: 'USD' };
    const replies = await Promise.all([
      broker.handle(
        request('SET_PREFERENCES', {
          preferences: {
            categoryModes: { engagement_bait: 'hide' },
            estimatedCostCap: cap,
          },
        }),
        options,
      ),
      broker.handle(
        request('SET_PREFERENCES', {
          preferences: {
            categoryModes: { technical_content: 'always_show' },
            dailyRequestLimit: 20,
          },
        }),
        { ...options, tabId: 2 },
      ),
    ]);
    expect(replies.map(({ type }) => type)).toEqual(['ACK', 'ACK']);
    expect(await broker.handle(request('GET_SETTINGS'), options)).toMatchObject(
      {
        type: 'SETTINGS',
        settings: {
          categoryModes: {
            engagement_bait: 'hide',
            technical_content: 'always_show',
          },
          dailyRequestLimit: 20,
          estimatedCostCap: cap,
        },
      },
    );
    expect(
      await broker.handle(
        request('SET_PREFERENCES', {
          preferences: { estimatedCostCap: null },
        }),
        options,
      ),
    ).toMatchObject({ type: 'ACK' });
    expect(fixture.snapshot().broadcasts.at(-1)).toMatchObject({
      type: 'STATUS_CHANGED',
      preferencesChanged: true,
    });
    expect(await broker.handle(request('GET_SETTINGS'), options)).toMatchObject(
      {
        type: 'SETTINGS',
        settings: { dailyRequestLimit: 20, estimatedCostCap: null },
      },
    );
  });

  it.each([
    'SET_CREDENTIAL',
    'ENABLE_LOCAL_ADS',
    'GET_SETTINGS',
    'CLEAR_DATA',
    'EXPORT_DIAGNOSTICS',
    'TEST_PROVIDER_CONNECTION',
  ])('rejects content privilege escalation: %s', async (type) => {
    const { broker } = setup();
    const reply = await broker.handle(
      request(
        type,
        type === 'SET_CREDENTIAL'
          ? { provider: 'openai', credential: 'synthetic-secret' }
          : {},
      ),
      content,
    );
    expect(reply.type).toBe('ERROR');
  });

  it.each([
    { ...options, extensionId: 'other' },
    { ...options, frameId: 1 },
    { ...options, url: `${extension.optionsUrl}/evil` },
    { ...content, url: 'https://www.linkedin.com/messaging/' },
    { ...content, url: 'https://www.linkedin.com.evil.test/feed/' },
    { ...content, frameId: null },
  ])('rejects untrusted browser metadata %#', async (sender) => {
    const { broker } = setup();
    expect(
      (await broker.handle(request('GET_PUBLIC_STATUS'), sender)).type,
    ).toBe('ERROR');
  });

  it('never stores credentials or enables an unverified provider', async () => {
    const { broker, fixture } = setup();
    for (const message of [
      request('SET_CREDENTIAL', {
        provider: 'openai',
        credential: 'synthetic-secret',
      }),
      request('SET_ENABLED', { enabled: true, expectedLocalAds: false }),
      request('SET_PROVIDER', { provider: 'openai', model: 'any' }),
    ]) {
      expect(await broker.handle(message, options)).toMatchObject({
        type: 'ERROR',
        error: { code: 'unsupported_provider' },
      });
    }
    expect(JSON.stringify(fixture.snapshot())).not.toContain(
      'synthetic-secret',
    );
    expect(fixture.snapshot().session).toEqual({});
  });

  it('serializes concurrent clears and status notifications without lost generations', async () => {
    const { broker, fixture } = setup();
    const replies = await Promise.all(
      Array.from({ length: 5 }, () =>
        broker.handle(request('CLEAR_DATA'), options),
      ),
    );
    expect(
      replies.map(
        (reply) => reply.type === 'ACK' && reply.enablementGeneration,
      ),
    ).toEqual([1, 2, 3, 4, 5]);
    expect(fixture.snapshot().broadcasts).toHaveLength(10);
  });

  it('reports incompatible settings and preserves their generation on explicit reset', async () => {
    const { broker, fixture } = setup();
    await fixture.ports.localStorage.set(SETTINGS_KEY, {
      schemaVersion: 2,
      enablementGeneration: 7,
    });
    expect(
      await broker.handle(request('GET_PUBLIC_STATUS'), options),
    ).toMatchObject({
      type: 'PUBLIC_STATUS',
      status: { error: { code: 'unsupported_schema' }, enabled: false },
    });
    expect(await broker.handle(request('CLEAR_DATA'), options)).toMatchObject({
      type: 'ACK',
      enablementGeneration: 8,
    });
  });

  it('recovers from a corrupt ledger and malformed generation via the options command', async () => {
    const { broker, fixture } = setup();
    await fixture.ports.localStorage.set(USAGE_KEY, { schemaVersion: 2 });
    expect(
      await broker.handle(request('GET_PUBLIC_STATUS'), options),
    ).toMatchObject({
      type: 'ERROR',
      error: { code: 'unsupported_schema' },
    });
    await fixture.ports.localStorage.set(SETTINGS_KEY, {
      enablementGeneration: 'damaged',
    });
    expect(await broker.handle(request('CLEAR_DATA'), options)).toMatchObject({
      type: 'ACK',
      enablementGeneration: 1,
    });
    expect(await broker.handle(request('GET_SETTINGS'), options)).toMatchObject(
      {
        type: 'SETTINGS',
        settings: createDefaultSettings(),
      },
    );
    expect(
      await broker.handle(request('GET_PUBLIC_STATUS'), options),
    ).toMatchObject({
      type: 'PUBLIC_STATUS',
      status: { dailyRequestsUsed: 0, enabled: false },
    });
  });

  it('can clear data in the same worker after a transient storage failure', async () => {
    const { broker, fixture } = setup();
    vi.spyOn(fixture.ports.localStorage, 'set').mockRejectedValueOnce(
      new Error('write failed'),
    );
    expect(
      await broker.handle(request('GET_PUBLIC_STATUS'), options),
    ).toMatchObject({
      type: 'ERROR',
      error: { code: 'storage_unavailable' },
    });
    expect(await broker.handle(request('CLEAR_DATA'), options)).toMatchObject({
      type: 'ACK',
      enablementGeneration: 1,
    });
  });

  it('rejects schema extras instead of accepting payload sender claims', async () => {
    const { broker } = setup();
    expect(
      (
        await broker.handle(
          request('GET_PUBLIC_STATUS', { surface: 'options' }),
          content,
        )
      ).type,
    ).toBe('ERROR');
  });
});

describe('validated UI transport', () => {
  it('round-trips real broker status and never exposes private state', async () => {
    const { broker } = setup();
    const client = createMessageClient({
      sendMessage: (message) => broker.handle(message, options),
      subscribe: () => () => {},
    });
    expect(
      await client.send({
        protocolVersion: 1,
        requestId: 'ui',
        type: 'GET_PUBLIC_STATUS',
      }),
    ).toMatchObject({
      type: 'PUBLIC_STATUS',
      status: {
        state: 'unavailable',
        credentialConfigured: false,
        enabled: false,
      },
    });
  });
  it('rejects miscorrelated and wrong-type replies', async () => {
    for (const requestId of ['wrong', 'ui']) {
      const client = createMessageClient({
        async sendMessage() {
          return {
            protocolVersion: 1,
            requestId,
            type: 'ACK',
            enablementGeneration: 0,
          };
        },
        subscribe: () => () => {},
      });
      await expect(
        client.send({
          protocolVersion: 1,
          requestId: 'ui',
          type: 'GET_PUBLIC_STATUS',
        }),
      ).rejects.toThrow('invalid_response');
    }
  });
});
