import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BroadcastMessage,
  OptionsClient,
  OptionsRequest,
  ReplyFor,
} from '@clearedin/contracts';
import {
  createDemoSession,
  createOptionsController,
  createPopupController,
  createUnavailableClient,
  OptionsSurface,
  PopupSurface,
  UNAVAILABLE_ENVIRONMENT,
} from '../src';

let root: Root;
let document: Document;
let window: Window & typeof globalThis;
let restoreForm: () => void;
beforeEach(() => {
  const dom = parseHTML('<html><body><div id="root"></div></body></html>');
  document = dom.document as unknown as Document;
  window = dom.window as unknown as Window & typeof globalThis;
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // linkedom omits native form reset; use its password-input behavior in these tests.
  const formPrototype = Object.getPrototypeOf(
    document.createElement('form'),
  ) as object;
  const oldReset = Object.getOwnPropertyDescriptor(formPrototype, 'reset');
  Object.defineProperty(formPrototype, 'reset', {
    configurable: true,
    writable: true,
    value(this: HTMLFormElement) {
      for (const input of this.querySelectorAll<HTMLInputElement>(
        'input[name="credential"]',
      ))
        input.value = '';
    },
  });
  restoreForm = () => {
    if (oldReset) Object.defineProperty(formPrototype, 'reset', oldReset);
    else Reflect.deleteProperty(formPrototype, 'reset');
  };
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  restoreForm();
  vi.unstubAllGlobals();
});

function button(label: string): HTMLButtonElement {
  const result = Array.from(document.querySelectorAll('button')).find(
    (node) => node.textContent === label,
  );
  if (!result) throw new Error(`Missing synthetic test button: ${label}`);
  return result;
}
async function click(label: string) {
  await act(async () => button(label).click());
}

describe('rendered extension surfaces (synthetic DOM)', () => {
  it('restores focus after the local control is replaced unless the user moved on', async () => {
    const session = createDemoSession();
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    // Model browser blur when the clicked control becomes disabled. The real
    // toolbar and keyboard transitions are also covered by the Chromium audit.
    let focused: Element = button('Hide ads without a key');
    Object.defineProperty(document, 'activeElement', {
      configurable: true,
      get: () => focused,
    });
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    await click('Hide ads without a key');
    focused = document.body;
    const pause = button('Pause filtering');
    const restored = vi.spyOn(pause, 'focus');
    frames.shift()!(0);
    expect(restored).toHaveBeenCalledOnce();
    focused = pause;
    await click('Pause filtering');
    focused = button('Job hunt');
    const resume = vi.spyOn(button('Resume ad filtering'), 'focus');
    frames.shift()!(0);
    expect(resume).not.toHaveBeenCalled();
  });

  it('can start, pause and resume local filtering in both surfaces without a key, host permission or a test', async () => {
    const session = createDemoSession();
    const send = vi.spyOn(session.client, 'send');
    const permission = vi.spyOn(session.environment, 'requestPermission');
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    expect(document.getElementById('local-effects')?.textContent).toContain(
      'withdraws provider consent',
    );
    await click('Hide ads without a key');
    expect(controller.getSnapshot().settings).toMatchObject({
      enabled: true,
      provider: null,
      consent: null,
      categoryModes: { sponsored: 'hide' },
    });
    expect(document.getElementById('activity-title')?.textContent).toContain(
      'Filtering ads only',
    );
    await click('Pause filtering');
    await click('Resume ad filtering');
    const popup = createPopupController(session.client);
    await act(async () =>
      root.render(
        createElement(PopupSurface, {
          controller: popup,
          openSettings: vi.fn(),
        }),
      ),
    );
    await click('Pause filtering');
    expect(document.body.textContent).toContain('Ad filtering is paused');
    expect(button('Resume filtering').disabled).toBe(false);
    await click('Resume filtering');
    expect(popup.getSnapshot().status?.enabled).toBe(true);
    expect(permission).not.toHaveBeenCalled();
    expect([
      ...new Set(send.mock.calls.map(([request]) => request.type)),
    ]).toEqual([
      'GET_SETTINGS',
      'GET_PUBLIC_STATUS',
      'ENABLE_LOCAL_ADS',
      'SET_ENABLED',
    ]);
  });

  it('previews each preset without writing, preserves local mode on discard and pauses when saving remote rules', async () => {
    const session = createDemoSession();
    const send = vi.spyOn(session.client, 'send');
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    await click('Hide ads without a key');
    send.mockClear();
    for (const [name, category] of [
      ['Job hunt', 'Job postings'],
      ['Technical learning', 'Technical blogs and projects'],
      ['Networking', 'Referrals'],
      ['Quiet feed', 'Ads'],
    ] as const) {
      await click(name);
      expect(button(name).getAttribute('aria-pressed')).toBe('true');
      expect(document.querySelector('.ci-rule-preview')?.textContent).toContain(
        category,
      );
      expect(document.querySelector('.ci-rule-preview')?.textContent).toContain(
        'Saving pauses local filtering',
      );
      expect(button('Pause filtering').disabled).toBe(false);
      await click('Discard');
      expect(button('Save rules and limits').disabled).toBe(true);
    }
    expect(send).not.toHaveBeenCalled();
    const saveStatus = document.querySelector(
      '#save-preferences [role="status"]',
    );
    await click('Job hunt');
    expect(document.querySelector('#save-preferences [role="status"]')).toBe(
      saveStatus,
    );
    const select = document.querySelector<HTMLSelectElement>(
      '.ci-category select',
    )!;
    Object.defineProperty(select, 'value', {
      configurable: true,
      value: 'show',
    });
    await act(async () =>
      select.dispatchEvent(new window.Event('change', { bubbles: true })),
    );
    expect(button('Job hunt').getAttribute('aria-pressed')).toBe('false');
    await act(async () =>
      select
        .closest('form')!
        .dispatchEvent(
          new window.Event('submit', { bubbles: true, cancelable: true }),
        ),
    );
    expect(controller.getSnapshot().settings).toMatchObject({
      enabled: false,
      consent: null,
      categoryModes: {
        job_posting: 'show',
        referral: 'always_show',
        engagement_bait: 'hide',
        sponsored: 'hide',
      },
    });
    expect(send.mock.calls.map(([request]) => request.type)).toEqual([
      'SET_PREFERENCES',
      'GET_SETTINGS',
      'GET_PUBLIC_STATUS',
    ]);
    expect(saveStatus?.textContent).toBe('Rules and limits saved.');
    await click('Networking');
    expect(button('Hide ads without a key').disabled).toBe(true);
  });

  it('disables provider tests when an estimated cost cap is saved and allows keyless ads', async () => {
    const session = createDemoSession();
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    await act(async () => {
      await controller.selectProvider('openai', 'SYNTHETIC-UI-ONLY');
      await controller.requestPermission();
      await controller.testConnection();
      await controller.consent(true);
      await controller.setPreferences({
        estimatedCostCap: { amount: 5, currency: 'USD' },
        dailyRequestLimit: 10,
        categoryModes: { job_posting: 'hide' },
      });
    });
    expect(button('Run synthetic connection test').disabled).toBe(true);
    expect(document.body.textContent).toContain(
      'The saved cost cap blocks all provider requests',
    );
    await click('Hide ads without a key');
    expect(controller.getSnapshot().settings).toMatchObject({
      enabled: true,
      provider: 'openai',
      consent: null,
      categoryModes: { job_posting: 'show', sponsored: 'hide' },
      dailyRequestLimit: 10,
      estimatedCostCap: { amount: 5, currency: 'USD' },
    });
    expect(controller.getSnapshot().test).toBe('idle');
  });
  it('labels all category controls, masks credentials, and requires an explicit consent checkbox', async () => {
    const session = createDemoSession();
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    expect(
      document.querySelector('[aria-label="Synthetic demo"]')?.textContent,
    ).toContain('Never enter a real key');
    const categories = document.querySelectorAll('.ci-category select');
    expect(categories).toHaveLength(12);
    for (const select of categories) {
      expect(select.getAttribute('aria-describedby')).toBeTruthy();
      expect(
        document.querySelector(`label[for="${select.id}"]`)?.textContent,
      ).toBeTruthy();
      expect(select.querySelector('option')?.getAttribute('value')).toBe(
        'show',
      );
    }
    const credential = document.querySelector<HTMLInputElement>(
      '[name="credential"]',
    )!;
    expect(credential.type).toBe('password');
    expect(credential.disabled).toBe(true);
    expect(credential.getAttribute('value') ?? '').toBe('');
    expect(button('Record consent').disabled).toBe(true);
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(
      document.querySelector<HTMLInputElement>('input[type="checkbox"]')!
        .checked,
    ).not.toBe(true);
  });

  it('offers native labeled provider/model forms and a separate permission gesture', async () => {
    const session = createDemoSession();
    const requests: OptionsRequest[] = [];
    const client: OptionsClient = {
      ...session.client,
      async send(request) {
        requests.push(request);
        return session.client.send(request);
      },
    };
    const controller = createOptionsController(client, session.environment);
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    const select = document.querySelector<HTMLSelectElement>('select')!;
    // linkedom has a getter-only select.value; supply the native event's selected value.
    Object.defineProperty(select, 'value', {
      configurable: true,
      value: 'openai',
    });
    await act(async () =>
      select.dispatchEvent(new window.Event('change', { bubbles: true })),
    );
    expect(button('Save provider and model').disabled).toBe(false);
    const providerForm = select.closest('form')!;
    await act(async () =>
      providerForm.dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }),
      ),
    );
    expect(requests).toContainEqual(
      expect.objectContaining({
        type: 'SET_PROVIDER',
        provider: 'openai',
        model: 'SYNTHETIC-UI-ONLY',
      }),
    );
    expect(controller.getSnapshot().permission).toBe(false);
    await click('Grant provider host access');
    expect(controller.getSnapshot().permission).toBe(true);
    await click('Run synthetic connection test');
    expect(document.body.textContent).toContain(
      'UI simulation passed; no live connection tested.',
    );
    expect(button('Record consent').disabled).toBe(true);
    expect(requests.some((request) => request.type === 'SET_CONSENT')).toBe(
      false,
    );
  });

  it('keeps local drafts and saves only edited fields after a same-generation update', async () => {
    const session = createDemoSession();
    const send = vi.spyOn(session.client, 'send');
    let notify: (message: BroadcastMessage) => void = () => {};
    const controller = createOptionsController(
      {
        ...session.client,
        subscribe(listener) {
          notify = listener;
          return () => {};
        },
      },
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    const saveLabel = 'Save rules and limits';
    expect(button(saveLabel).disabled).toBe(true);
    const select = document.querySelector<HTMLSelectElement>(
      '.ci-category select',
    )!;
    Object.defineProperty(select, 'value', {
      configurable: true,
      value: 'hide',
    });
    const edit = () =>
      act(async () =>
        select.dispatchEvent(new window.Event('change', { bubbles: true })),
      );
    await edit();
    await act(async () => controller.refresh());
    expect(button(saveLabel).disabled).toBe(false);
    await session.client.send({
      protocolVersion: 1,
      requestId: 'another-tab',
      type: 'SET_PREFERENCES',
      preferences: {
        categoryModes: { promotion: 'always_show' },
        dailyRequestLimit: 42,
      },
    });
    const publicReply = await session.client.send({
      protocolVersion: 1,
      requestId: 'other-tab-status',
      type: 'GET_PUBLIC_STATUS',
    });
    if (publicReply.type !== 'PUBLIC_STATUS')
      throw Error('Missing test status');
    expect(publicReply.status.enablementGeneration).toBe(
      controller.getSnapshot().status?.enablementGeneration,
    );
    await act(async () =>
      notify({
        protocolVersion: 1,
        requestId: 'another-tab',
        type: 'STATUS_CHANGED',
        status: publicReply.status,
      }),
    );
    expect(controller.getSnapshot().settings).toMatchObject({
      dailyRequestLimit: 42,
      categoryModes: { promotion: 'always_show' },
    });
    expect(button(saveLabel).disabled).toBe(false);
    await act(async () =>
      select
        .closest('form')!
        .dispatchEvent(
          new window.Event('submit', { bubbles: true, cancelable: true }),
        ),
    );
    expect(controller.getSnapshot().settings?.dailyRequestLimit).toBe(42);
    expect(controller.getSnapshot().settings?.categoryModes).toMatchObject({
      promotion: 'always_show',
      job_posting: 'hide',
    });
    const lastSave = send.mock.calls
      .filter(([request]) => request.type === 'SET_PREFERENCES')
      .at(-1)?.[0];
    if (lastSave?.type !== 'SET_PREFERENCES')
      throw Error('Missing preferences save');
    expect(lastSave.preferences).toEqual({
      categoryModes: { job_posting: 'hide' },
    });
    expect(button(saveLabel).disabled).toBe(true);
    expect(
      button(saveLabel).closest('.ci-save')?.querySelector('[role="status"]')
        ?.textContent,
    ).toBe('Rules and limits saved.');
    Object.defineProperty(select, 'value', {
      configurable: true,
      value: 'always_show',
    });
    await edit();
    expect(button(saveLabel).disabled).toBe(false);
    await act(async () => {
      await controller.clearData();
    });
    expect(button(saveLabel).disabled).toBe(true);
  });

  it('lets the user retry loading settings and keeps data recovery reachable', async () => {
    const session = createDemoSession();
    const send = vi.spyOn(session.client, 'send');
    send.mockRejectedValueOnce(new Error('Temporary transport failure'));
    const controller = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    expect(button('Clear all data').disabled).toBe(true);
    expect(document.querySelector('.ci-category')).toBeNull();
    await click('Reload settings');
    expect(document.querySelectorAll('.ci-category')).toHaveLength(12);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      '.ci-settings-nav a',
    )) {
      expect(
        document.getElementById(link.getAttribute('href')!.slice(1)),
      ).not.toBeNull();
    }
  });

  it('clears a masked credential before dispatch and never renders echoed transport errors', async () => {
    const session = createDemoSession();
    await session.client.send({
      protocolVersion: 1,
      requestId: 'setup',
      type: 'SET_PROVIDER',
      provider: 'openai',
      model: 'SYNTHETIC-UI-ONLY',
    });
    await session.environment.requestPermission('openai');
    let sent = false;
    const client: OptionsClient = {
      ...session.client,
      async send(request) {
        if (request.type === 'SET_CREDENTIAL') {
          sent = true;
          expect(credential.value).toBe('');
          expect(request.credential).toBe('SYNTHETIC-TEST-SECRET');
          throw new Error(`Untrusted error echoes ${request.credential}`);
        }
        return session.client.send(request);
      },
    };
    const controller = createOptionsController(client, {
      ...session.environment,
      mode: 'connected',
      credentialEntry: true,
    });
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    const credential = document.querySelector<HTMLInputElement>(
      '[name="credential"]',
    )!;
    expect(credential.disabled).toBe(false);
    const form = credential.closest('form')!;
    // These native form APIs are absent from linkedom; model only their browser behavior.
    Object.defineProperty(form, 'elements', {
      value: { namedItem: () => credential },
    });
    form.reset = () => {
      credential.value = '';
    };
    credential.value = 'SYNTHETIC-TEST-SECRET';
    await act(async () =>
      form.dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }),
      ),
    );
    expect(sent).toBe(true);
    expect(document.body.textContent).not.toContain('SYNTHETIC-TEST-SECRET');
    expect(JSON.stringify(controller.getSnapshot())).not.toContain(
      'SYNTHETIC-TEST-SECRET',
    );
    expect(credential.value).toBe('');
    expect(credential.getAttribute('value') ?? '').toBe('');
  });

  it('saves a live Ads rule and ties consent to the saved recipient', async () => {
    const session = createDemoSession();
    const controller = createOptionsController(session.client, {
      ...session.environment,
      mode: 'connected',
      credentialEntry: true,
      providers: session.environment.providers.map((provider) => ({
        ...provider,
        label: provider.id,
        retentionUrl: 'https://example.test/privacy',
      })),
    });
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    expect(document.querySelectorAll('.ci-category')).toHaveLength(12);
    expect(document.body.textContent).toContain(
      'Ad text stays in your browser.',
    );
    const adsLabel = Array.from(
      document.querySelectorAll<HTMLLabelElement>('.ci-category label'),
    ).find((label) => label.textContent === 'Ads')!;
    const ads = document.getElementById(
      adsLabel.getAttribute('for')!,
    ) as HTMLSelectElement;
    expect(ads.value).toBe('show');
    Object.defineProperty(ads, 'value', { configurable: true, value: 'hide' });
    await act(async () =>
      ads.dispatchEvent(new window.Event('change', { bubbles: true })),
    );
    await act(async () =>
      ads
        .closest('form')!
        .dispatchEvent(
          new window.Event('submit', { bubbles: true, cancelable: true }),
        ),
    );
    expect(controller.getSnapshot().settings?.categoryModes.sponsored).toBe(
      'hide',
    );
    expect(document.body.textContent).toContain(
      'Classification thresholds are experimental',
    );
    expect(button('Enable filtering').disabled).toBe(true);

    await act(async () => {
      await controller.selectProvider('openai', 'SYNTHETIC-UI-ONLY');
      await controller.requestPermission();
      await controller.testConnection();
    });
    expect(button('Record consent').disabled).toBe(true);
    const provider = document.querySelector<HTMLSelectElement>(
      '#provider-title + p + form select',
    )!;
    Object.defineProperty(provider, 'value', {
      configurable: true,
      value: 'anthropic',
    });
    await act(async () =>
      provider.dispatchEvent(new window.Event('change', { bubbles: true })),
    );
    expect(document.querySelector('#consent-title + p')?.textContent).toContain(
      'openai receives',
    );
    expect(button('Record consent').disabled).toBe(true);
    expect(button('Enable filtering').disabled).toBe(true);
  });

  it('resumes with saved consent after settings reopen without another connection test', async () => {
    const session = createDemoSession();
    const send = vi.spyOn(session.client, 'send');
    const setup = createOptionsController(session.client, session.environment);
    await setup.start();
    await setup.selectProvider('openai', 'SYNTHETIC-UI-ONLY');
    await setup.requestPermission();
    await setup.testConnection();
    await setup.consent(true);
    await setup.setPreferences({
      categoryModes: { technical_content: 'hide' },
    });
    await setup.setEnabled(true);
    await setup.setEnabled(false);
    setup.dispose();
    send.mockClear();

    const reopened = createOptionsController(
      session.client,
      session.environment,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller: reopened })),
    );
    const enable = button('Enable filtering');
    expect(reopened.getSnapshot().test).toBe('idle');
    expect(enable.disabled).toBe(false);
    const select = document.querySelector<HTMLSelectElement>(
      '.ci-category select',
    )!;
    Object.defineProperty(select, 'value', {
      configurable: true,
      value: 'hide',
    });
    await act(async () =>
      select.dispatchEvent(new window.Event('change', { bubbles: true })),
    );
    expect(enable.disabled).toBe(true);
    expect(button('Run synthetic connection test').disabled).toBe(true);
    expect(button('Withdraw consent').disabled).toBe(false);
    await click('Discard');
    expect(enable.disabled).toBe(false);
    await click('Enable filtering');
    expect(document.getElementById('activity-title')?.textContent).toContain(
      'Filtering is active',
    );
    expect(reopened.getSnapshot().status?.enabled).toBe(true);
    expect(
      send.mock.calls.some(
        ([request]) => request.type === 'TEST_PROVIDER_CONNECTION',
      ),
    ).toBe(false);
  });

  it('keeps the unavailable popup honest and opens settings without offering credentials', async () => {
    const openSettings = vi.fn();
    const controller = createPopupController(createUnavailableClient());
    await act(async () =>
      root.render(
        createElement(PopupSurface, {
          controller,
          openSettings,
          mode: 'unavailable',
        }),
      ),
    );
    expect(document.body.textContent).toContain(
      'live filtering and provider connections are unavailable',
    );
    expect(document.querySelector('input')).toBeNull();
    await click('Open settings');
    expect(openSettings).toHaveBeenCalledOnce();
  });

  it('recovers from a failed popup status read and identifies missing setup', async () => {
    const session = createDemoSession();
    vi.spyOn(session.client, 'send').mockRejectedValueOnce(
      new Error('Temporary transport failure'),
    );
    const controller = createPopupController(session.client);
    await act(async () =>
      root.render(
        createElement(PopupSurface, { controller, openSettings: vi.fn() }),
      ),
    );
    await click('Reload status');
    expect(document.querySelector('h2')?.textContent).toBe('Setup needed');
    expect(button('Set up feed filtering').disabled).toBe(false);
    expect(document.querySelector('.ci-popup .ci-stats')).toBeNull();
    expect(document.body.textContent).not.toContain('Reload the LinkedIn');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('explains cost-cap recovery and keeps pause available on both surfaces', async () => {
    const session = createDemoSession();
    const setup = createOptionsController(session.client, session.environment);
    await setup.start();
    await setup.selectProvider('openai', 'SYNTHETIC-UI-ONLY');
    await setup.requestPermission();
    await setup.testConnection();
    await setup.consent(true);
    await setup.setEnabled(true);
    setup.dispose();

    const client: OptionsClient = {
      ...session.client,
      async send<R extends OptionsRequest>(request: R): Promise<ReplyFor<R>> {
        const reply = await session.client.send(request);
        if (reply.type !== 'PUBLIC_STATUS' || !reply.status.enabled)
          return reply;
        return {
          ...reply,
          status: {
            ...reply.status,
            state: 'limited',
            error: { code: 'estimated_cost_limit', retryable: false },
          },
        } as ReplyFor<R>;
      },
    };
    const options = createOptionsController(client, session.environment);
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller: options })),
    );
    const activity = document.getElementById('activity-title')!.parentElement!;
    expect(activity.textContent).toContain(
      'Estimated cost cap blocking requests',
    );
    expect(activity.querySelector('a[href="#limits-title"]')?.textContent).toBe(
      'Usage limits',
    );
    expect(button('Pause filtering').disabled).toBe(false);

    const popup = createPopupController(client);
    await act(async () =>
      root.render(
        createElement(PopupSurface, {
          controller: popup,
          openSettings: vi.fn(),
        }),
      ),
    );
    expect(document.body.textContent).toContain(
      'clear the estimated daily cost cap',
    );
    expect(document.body.textContent).toContain(
      'Reload the LinkedIn home feed',
    );
    expect(button('Pause filtering').disabled).toBe(false);
    await click('Pause filtering');
    expect(popup.getSnapshot().status?.enabled).toBe(false);
  });

  it('keeps provider and credential actions unavailable when the runtime cannot connect', async () => {
    const controller = createOptionsController(
      createUnavailableClient(),
      UNAVAILABLE_ENVIRONMENT,
    );
    await act(async () =>
      root.render(createElement(OptionsSurface, { controller })),
    );
    expect(button('Save provider and model').disabled).toBe(true);
    expect(button('Grant provider host access').disabled).toBe(true);
    expect(button('Save session credential').disabled).toBe(true);
    expect(document.body.textContent).toContain(
      'Provider connections and live filtering are unavailable.',
    );
  });
});
