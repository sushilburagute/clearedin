import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultSettings,
  type ClassificationInput,
  type ClassifierAdapter,
  type MessageSender,
  type ProviderConfiguration,
} from '@clearedin/contracts';
import { createStorageBrowserFixture } from '@clearedin/test-fixtures/storage';
import { createBroker } from '../../apps/extension/src/background/broker';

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
const feed = { ...options, url: 'https://www.linkedin.com/feed/', tabId: 2 };
const config = {
  provider: 'openai',
  model: 'test-model',
  adapterVersion: '1',
  taxonomyVersion: '1',
  promptVersion: '1',
} as const satisfies ProviderConfiguration;
const consent = {
  version: '1',
  provider: config.provider,
  recipientId: 'https://api.example.test',
  dataClasses: ['post_text', 'classification_instructions'],
  timestamp: 100,
  status: 'granted',
};
const post = {
  identity: {
    postId: 'local-identity',
    contentDigest: '0'.repeat(64),
    nodeGeneration: 1,
  },
  text: 'A synthetic technical post',
  extraction: 'complete',
  localSponsored: false,
  extractorVersion: '1',
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function answer(input: ClassificationInput) {
  return {
    ...config,
    schemaVersion: 1 as const,
    requestId: input.requestId,
    sufficiency: 'sufficient' as const,
    abstention: null,
    categories: [],
  };
}
function setup() {
  const fixture = createStorageBrowserFixture();
  const classify = vi.fn<ClassifierAdapter['classify']>(async (input) =>
    answer(input),
  );
  const live = {
    configuration: () => config,
    recipientId: () => consent.recipientId,
    adapter: () => ({ id: config.provider, classify }),
  };
  const broker = createBroker({
    live,
    extension,
    clock: fixture.clock,
    browser: fixture.ports,
    timeZone: 'UTC',
  });
  let sequence = 0;
  const send = (type: string, fields = {}, sender = options) =>
    broker.handle(
      {
        protocolVersion: 1,
        requestId: `request-${++sequence}`,
        type,
        ...fields,
      },
      sender,
    );
  const setKey = () =>
    send('SET_CREDENTIAL', {
      provider: config.provider,
      credential: 'synthetic-secret',
    });
  async function configure() {
    expect(
      await send('SET_PROVIDER', {
        provider: config.provider,
        model: config.model,
      }),
    ).toMatchObject({ type: 'ACK' });
    fixture.setProviderPermission(config.provider, true);
    expect(await setKey()).toMatchObject({ type: 'ACK' });
  }
  const preferences = (({
    categoryModes,
    languages,
    estimatedCostCap,
    dailyRequestLimit,
  }) => ({
    categoryModes: { ...categoryModes, technical_content: 'hide' },
    languages,
    estimatedCostCap,
    dailyRequestLimit,
  }))(createDefaultSettings());
  async function enable() {
    await configure();
    expect(await send('TEST_PROVIDER_CONNECTION')).toMatchObject({
      type: 'PROVIDER_TEST_RESULT',
      outcome: 'passed',
    });
    expect(await send('SET_PREFERENCES', { preferences })).toMatchObject({
      type: 'ACK',
    });
    expect(await send('SET_CONSENT', { consent })).toMatchObject({
      type: 'ACK',
    });
    const enabled = await send('SET_ENABLED', { enabled: true });
    if (enabled.type !== 'ACK') throw new Error('setup failed');
    return enabled.enablementGeneration;
  }
  return {
    broker,
    fixture,
    classify,
    send,
    setKey,
    configure,
    enable,
    preferences,
  };
}

describe('live home-feed broker', () => {
  it('pauses across tabs after key rejection and resumes only after recovery', async () => {
    const h = setup();
    const enablementGeneration = await h.enable();
    h.classify.mockRejectedValueOnce(new Error('invalid_credential'));
    expect(
      await h.send('CLASSIFY_POST', { post, enablementGeneration }, feed),
    ).toMatchObject({ error: { code: 'invalid_credential' } });
    expect(h.fixture.snapshot().broadcasts.at(-2)).toMatchObject({
      type: 'RESTORE_ALL',
      reason: 'paused',
    });
    expect(h.fixture.snapshot().local['clearedin.settings']).toMatchObject({
      settings: { enabled: false },
    });
    expect(await h.send('SET_ENABLED', { enabled: true })).toMatchObject({
      error: { code: 'invalid_credential' },
    });
    await h.send('CLASSIFY_POST', { post, enablementGeneration }, feed);
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: {
        enabled: false,
        dailyRequestsUsed: 2,
        error: { code: 'invalid_credential' },
      },
    });
    expect(h.classify).toHaveBeenCalledTimes(2);
    expect(await h.send('TEST_PROVIDER_CONNECTION')).toMatchObject({
      outcome: 'passed',
    });
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { enabled: false, error: null },
    });
    expect(await h.send('SET_ENABLED', { enabled: true })).toMatchObject({
      type: 'ACK',
    });
  });
  it('ignores a late key rejection after credential replacement', async () => {
    const h = setup();
    await h.configure();
    const started = deferred<void>();
    const finish = deferred<void>();
    h.classify.mockImplementationOnce(async () => {
      started.resolve();
      await finish.promise;
      throw new Error('invalid_credential');
    });
    const pending = h.send('TEST_PROVIDER_CONNECTION');
    await started.promise;
    await h.setKey();
    finish.resolve();
    expect(await pending).toMatchObject({ error: { code: 'cancelled' } });
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { error: null },
    });
  });
  it('reports a configured cost cap that blocks unpriced requests and recovers when cleared', async () => {
    const h = setup();
    await h.enable();
    await h.send('SET_PREFERENCES', {
      preferences: {
        ...h.preferences,
        estimatedCostCap: { amount: 2, currency: 'USD' },
      },
    });
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: {
        enabled: true,
        state: 'limited',
        error: { code: 'estimated_cost_limit' },
      },
    });
    await h.send('SET_PREFERENCES', { preferences: h.preferences });
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { enabled: true, state: 'ready', error: null },
    });
  });
  it('exports only allowlisted provider failure details and clears them on reset', async () => {
    const h = setup();
    await h.configure();
    h.classify.mockRejectedValueOnce(new Error('rate_limited'));
    h.classify.mockRejectedValueOnce(
      new Error('untrusted provider response with private content'),
    );
    await h.send('TEST_PROVIDER_CONNECTION');
    await h.send('TEST_PROVIDER_CONNECTION');
    const exported = await h.send('EXPORT_DIAGNOSTICS');
    if (exported.type !== 'DIAGNOSTICS')
      throw new Error('expected diagnostics');
    expect(exported.diagnostics.events).toEqual(
      ['rate_limited', 'internal_error'].map((code) => ({
        timestamp: expect.any(Number),
        code,
        provider: config.provider,
        model: config.model,
      })),
    );
    await h.send('CLEAR_DATA');
    expect(await h.send('EXPORT_DIAGNOSTICS')).toMatchObject({
      diagnostics: { events: [] },
    });
  });
  it('requires the chosen host and matching disclosure; synthetic and feed requests share the spending limit', async () => {
    const h = setup();
    await h.send('SET_PROVIDER', {
      provider: config.provider,
      model: config.model,
    });
    expect(await h.setKey()).toMatchObject({
      error: { code: 'permission_denied' },
    });
    await h.configure();
    expect(await h.send('SET_ENABLED', { enabled: true })).toMatchObject({
      error: { code: 'consent_required' },
    });
    expect(
      await h.send('SET_CONSENT', {
        consent: { ...consent, recipientId: 'other' },
      }),
    ).toMatchObject({ error: { code: 'consent_required' } });
    expect(h.classify).not.toHaveBeenCalled();
    await h.send('SET_PREFERENCES', {
      preferences: { ...h.preferences, dailyRequestLimit: 1 },
    });
    expect(await h.send('TEST_PROVIDER_CONNECTION')).toMatchObject({
      outcome: 'passed',
    });
    expect(h.classify.mock.calls[0]![0].text).not.toBe(post.text);
    await h.send('SET_CONSENT', { consent });
    const enabled = await h.send('SET_ENABLED', { enabled: true });
    expect(enabled.type).toBe('ACK');
    const reply = await h.send(
      'CLASSIFY_POST',
      {
        post,
        enablementGeneration:
          enabled.type === 'ACK' ? enabled.enablementGeneration : 0,
      },
      feed,
    );
    expect(reply).toMatchObject({ error: { code: 'daily_limit' } });
    expect(h.classify).toHaveBeenCalledTimes(1);
    const snapshot = h.fixture.snapshot();
    expect(JSON.stringify([snapshot.local, snapshot.broadcasts])).not.toContain(
      'synthetic-secret',
    );
    expect(snapshot.session).toEqual({
      'clearedin.credential.openai': 'synthetic-secret',
    });
  });
  it('sends only minimized post input and rejects ads, non-feed pages, nonexistent generations, and removed permissions', async () => {
    const h = setup();
    const enablementGeneration = await h.enable();
    h.classify.mockClear();
    for (const [fields, sender] of [
      [{ post: { ...post, localSponsored: true }, enablementGeneration }, feed],
      [
        { post, enablementGeneration },
        { ...feed, url: 'https://www.linkedin.com/feed/update/123' },
      ],
      [{ post, enablementGeneration: enablementGeneration - 1 }, feed],
    ] as const)
      expect(await h.send('CLASSIFY_POST', fields, sender)).toMatchObject({
        type: 'ERROR',
      });
    expect(h.classify).not.toHaveBeenCalled();
    expect(
      await h.send('CLASSIFY_POST', { post, enablementGeneration }, feed),
    ).toMatchObject({
      type: 'CLASSIFICATION_RESULT',
      identity: post.identity,
    });
    expect(Object.keys(h.classify.mock.calls[0]![0]).sort()).toEqual([
      'extraction',
      'promptVersion',
      'requestId',
      'taxonomyVersion',
      'text',
    ]);
    h.fixture.setProviderPermission(config.provider, false);
    expect(
      await h.send('CLASSIFY_POST', { post, enablementGeneration }, feed),
    ).toMatchObject({ error: { code: 'permission_denied' } });
    expect(h.classify).toHaveBeenCalledTimes(1);
    await h.broker.permissionRemoved(config.provider);
    expect(h.fixture.snapshot().session).toEqual({});
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { provider: null, enabled: false, consentGranted: false },
    });
  });
  it('withdraws consent during a slow call and restores the feed before the network returns', async () => {
    const h = setup();
    const enablementGeneration = await h.enable();
    const started = deferred<AbortSignal>();
    const finish = deferred<void>();
    h.classify.mockImplementationOnce(async (input, ctx) => {
      started.resolve(ctx.signal);
      await finish.promise;
      return answer(input);
    });
    const pending = h.send(
      'CLASSIFY_POST',
      { post, enablementGeneration },
      feed,
    );
    const signal = await started.promise;
    const revoked = await h.send('SET_CONSENT', {
      consent: { ...consent, status: 'withdrawn' },
    });
    expect(revoked.type).toBe('ACK');
    expect(signal.aborted).toBe(true);
    expect(h.fixture.snapshot().broadcasts.at(-2)).toMatchObject({
      type: 'RESTORE_ALL',
      reason: 'consent_withdrawn',
    });
    expect(await pending).toMatchObject({
      type: 'ERROR',
      error: { code: 'cancelled' },
    });
    finish.resolve();
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { enabled: false, consentGranted: false },
    });
  });

  it.each([
    {
      name: 'daily request limit',
      preferences: { dailyRequestLimit: 1 },
      error: 'daily_limit',
    },
    {
      name: 'estimated cost cap',
      preferences: { estimatedCostCap: { amount: 1, currency: 'USD' } },
      error: 'estimated_cost_limit',
    },
    {
      name: 'last remote hide rule',
      preferences: { categoryModes: createDefaultSettings().categoryModes },
      error: 'not_enabled',
    },
  ])('stops pending feed work when changing the $name', async (change) => {
    const h = setup();
    const enablementGeneration = await h.enable();
    const started = deferred<AbortSignal>();
    const finish = deferred<void>();
    h.classify.mockImplementationOnce(async (input, ctx) => {
      started.resolve(ctx.signal);
      await finish.promise;
      return answer(input);
    });
    const pending = h.send(
      'CLASSIFY_POST',
      { post, enablementGeneration },
      feed,
    );
    const signal = await started.promise;
    const preferences = { ...h.preferences, ...change.preferences };
    const saved = await h.send('SET_PREFERENCES', { preferences });
    expect(saved).toMatchObject({
      type: 'ACK',
      enablementGeneration: enablementGeneration + 1,
    });
    expect(signal.aborted).toBe(true);
    expect(await pending).toMatchObject({ error: { code: 'cancelled' } });
    finish.resolve();

    expect(
      await h.send(
        'CLASSIFY_POST',
        { post, enablementGeneration: enablementGeneration + 1 },
        feed,
      ),
    ).toMatchObject({ error: { code: change.error } });
    expect(h.classify).toHaveBeenCalledTimes(2); // Connection test and one feed call.
  });

  it('reuses an already classified post after changing only its spending limits', async () => {
    const h = setup();
    const enablementGeneration = await h.enable();
    expect(
      await h.send('CLASSIFY_POST', { post, enablementGeneration }, feed),
    ).toMatchObject({ type: 'CLASSIFICATION_RESULT' });

    const saved = await h.send('SET_PREFERENCES', {
      preferences: { ...h.preferences, dailyRequestLimit: 1 },
    });
    if (saved.type !== 'ACK') throw new Error('saving preferences failed');

    expect(
      await h.send(
        'CLASSIFY_POST',
        { post, enablementGeneration: saved.enablementGeneration },
        feed,
      ),
    ).toMatchObject({ type: 'CLASSIFICATION_RESULT' });
    expect(h.classify).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending connection test on changing the key and ignores its late success', async () => {
    const h = setup();
    await h.configure();
    const started = deferred<AbortSignal>();
    const finish = deferred<void>();
    h.classify.mockImplementationOnce(async (input, ctx) => {
      started.resolve(ctx.signal);
      await finish.promise;
      return answer(input);
    });
    const test = h.send('TEST_PROVIDER_CONNECTION');
    const signal = await started.promise;
    expect(await h.setKey()).toMatchObject({ type: 'ACK' });
    expect(signal.aborted).toBe(true);
    finish.resolve();
    expect(await test).toMatchObject({
      type: 'ERROR',
      error: { code: 'cancelled' },
    });
  });

  it('rejects an invalid replacement key without changing the configured account', async () => {
    const h = setup();
    const enablementGeneration = await h.enable();
    expect(
      await h.send('SET_CREDENTIAL', {
        provider: config.provider,
        credential: ' ',
      }),
    ).toMatchObject({ error: { code: 'invalid_credential' } });
    expect(await h.send('GET_PUBLIC_STATUS')).toMatchObject({
      status: { enabled: true, consentGranted: true, enablementGeneration },
    });
    expect(h.fixture.snapshot().session).toEqual({
      'clearedin.credential.openai': 'synthetic-secret',
    });
  });

  it('withdraws the previous account consent and restores hidden posts if replacing its key fails', async () => {
    const h = setup();
    await h.enable();
    vi.spyOn(
      h.fixture.ports.trustedSessionStorage!,
      'set',
    ).mockRejectedValueOnce(new Error('synthetic write failure'));
    expect(await h.setKey()).toMatchObject({
      type: 'ERROR',
      error: { code: 'storage_unavailable' },
    });
    expect(h.fixture.snapshot().broadcasts.at(-1)).toMatchObject({
      type: 'RESTORE_ALL',
      reason: 'provider_changed',
    });
    expect(h.fixture.snapshot().local['clearedin.settings']).toMatchObject({
      settings: { enabled: false, consent: null },
    });
  });
});
