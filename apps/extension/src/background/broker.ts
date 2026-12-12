import {
  applyPreferencesPatch,
  createDefaultCategoryModes,
  isLocalAdsOnly,
  ProviderCredentialSchema,
  ReplyMessageSchema,
  RequestIdSchema,
  type AuthorizedRequest,
  type BrowserPorts,
  type Clock,
  type MessageSender,
  type ProviderId,
  type PublicStatus,
  type ReplyMessage,
  type RequestMessage,
  type SettingsSnapshot,
} from '@clearedin/contracts';
import { createStorage } from '@clearedin/storage';
import { createActivity } from './activity';
import { authorizeRequest } from '../messaging/authorization';
import {
  createLiveInference,
  errorCode,
  estimateRequestCost,
  type LiveProviders,
} from './live-inference';

type RestoreReason =
  'paused' | 'consent_withdrawn' | 'provider_changed' | 'data_cleared';
type TrustedRequest = Exclude<AuthorizedRequest, { surface: 'rejected' }>;
type Mutation = Exclude<
  RequestMessage,
  {
    type:
      | 'GET_PUBLIC_STATUS'
      | 'GET_SETTINGS'
      | 'EXPORT_DIAGNOSTICS'
      | 'TEST_PROVIDER_CONNECTION'
      | 'CLASSIFY_POST'
      | 'RECORD_ACTIVITY'
      | 'CANCEL_SUBSCRIPTION';
  }
>;

export function createBroker(input: {
  browser: BrowserPorts;
  clock: Clock;
  timeZone: string;
  extension: {
    id: string;
    optionsUrl: string;
    popupUrl: string;
    version: string;
  };
  live?: LiveProviders;
}) {
  const storage = createStorage(input);
  const activity = createActivity(input.browser);
  const live =
    input.live &&
    createLiveInference(input.live, storage, input.browser, input.clock);
  let tail: Promise<unknown> = Promise.resolve();
  // Session statistics must never hold up Pause or permission revocation.
  // Reset joins both queues so an older write cannot recreate cleared counts.
  let activityTail: Promise<unknown> = Promise.resolve();
  function serializeActivity<T>(task: () => Promise<T>) {
    const result = activityTail.then(task);
    activityTail = result.catch(() => undefined);
    return result;
  }

  function serialize<T>(task: () => Promise<T>) {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  }
  async function publicStatus(): Promise<PublicStatus> {
    const status = await storage.public.readStatus();
    if (!status.error && !status.consentGranted && isLocalAdsOnly(status))
      return status;
    if (!live)
      return {
        ...status,
        enabled: false,
        state: 'unavailable',
        credentialConfigured: false,
        error: status.error ?? {
          code: 'unsupported_provider',
          retryable: false,
        },
      };
    if (status.error) return { ...status, enabled: false };
    if (!status.provider)
      return { ...status, enabled: false, state: 'needs_setup' };
    try {
      live.configuration(status.provider, status.model);
      if (!(await input.browser.hasProviderPermission(status.provider)))
        throw new Error('permission_denied');
      if (!status.credentialConfigured) throw new Error('credential_required');
      if (live.rejected(status.provider)) throw new Error('invalid_credential');
      if (status.consentGranted) {
        const settings = await storage.public.readSettings();
        if (
          !live.validConsent(
            live.configuration(status.provider, status.model),
            settings.consent,
          )
        )
          return {
            ...status,
            consentGranted: false,
            enabled: false,
            state: 'needs_setup',
            error: { code: 'consent_required', retryable: false },
          };
        if (
          settings.enabled &&
          settings.estimatedCostCap &&
          estimateRequestCost() === null
        ) {
          return {
            ...status,
            state: 'limited',
            error: { code: 'estimated_cost_limit', retryable: false },
          };
        }
      }
      return status;
    } catch (cause) {
      return {
        ...status,
        enabled: false,
        state: 'needs_setup',
        error: { code: errorCode(cause), retryable: false },
      };
    }
  }

  async function broadcast(
    requestId: string,
    snapshot: SettingsSnapshot,
    restore?: RestoreReason,
    preferencesChanged = false,
  ) {
    const base = { protocolVersion: 1 as const, requestId };
    const localStillActive =
      snapshot.settings.enabled && isLocalAdsOnly(snapshot.settings);
    if (restore && !(restore === 'provider_changed' && localStillActive))
      await input.browser
        .broadcast({
          ...base,
          type: 'RESTORE_ALL',
          enablementGeneration: snapshot.enablementGeneration,
          reason: restore,
        })
        .catch(() => undefined);
    await publicStatus()
      .then((status) =>
        input.browser.broadcast({
          ...base,
          type: 'STATUS_CHANGED',
          status,
          ...(preferencesChanged && { preferencesChanged: true }),
        }),
      )
      .catch(() => undefined);
  }

  async function mutate(request: Mutation) {
    if (request.type === 'CLEAR_DATA') {
      live?.reset({ credentialChanged: true });
      const snapshot = await serializeActivity(() => storage.clearAll());
      await broadcast(request.requestId, snapshot, 'data_cleared');
      return snapshot;
    }
    if (request.type === 'DISCONNECT_PROVIDER') {
      live?.reset({ credentialChanged: true });
      const snapshot = await storage.disconnect(request.provider);
      await broadcast(request.requestId, snapshot, 'provider_changed');
      return snapshot;
    }
    const { settings, enablementGeneration: generation } =
      await storage.settings.read();
    let snapshot: SettingsSnapshot;
    let restore: RestoreReason | undefined;
    switch (request.type) {
      case 'ENABLE_LOCAL_ADS': {
        live?.reset();
        snapshot = await storage.settings.write(
          {
            ...settings,
            enabled: true,
            consent: null,
            categoryModes: {
              ...createDefaultCategoryModes(),
              sponsored: 'hide',
            },
          },
          generation,
        );
        if (settings.consent?.status === 'granted')
          restore = 'consent_withdrawn';
        break;
      }
      case 'SET_PROVIDER': {
        if (!live) throw new Error('unsupported_provider');
        live.configuration(request.provider, request.model);
        if (
          settings.provider === request.provider &&
          settings.model === request.model
        )
          return { settings, enablementGeneration: generation };
        live.reset({ credentialChanged: true });
        const previous = settings.provider
          ? await storage.disconnect(settings.provider, generation)
          : { settings, enablementGeneration: generation };
        snapshot = await storage.settings.write(
          {
            ...previous.settings,
            consent: null,
            provider: request.provider,
            model: request.model,
          },
          previous.enablementGeneration,
        );
        restore = 'provider_changed';
        break;
      }
      case 'SET_CREDENTIAL': {
        if (!live) throw new Error('unsupported_provider');
        if (settings.provider !== request.provider)
          throw new Error('unsupported_provider');
        if (!ProviderCredentialSchema.safeParse(request.credential).success)
          throw new Error('invalid_credential');
        live.configuration(request.provider, settings.model);
        if (!(await input.browser.hasProviderPermission(request.provider)))
          throw new Error('permission_denied');
        live.reset({ credentialChanged: true });
        // A key belongs to a provider account. Its retention conditions can differ.
        // Stop remote filtering and withdraw consent before replacing its secret.
        snapshot = await storage.settings.write(
          {
            ...settings,
            enabled: settings.enabled && isLocalAdsOnly(settings),
            consent: null,
          },
          generation,
        );
        try {
          await storage.credentials.set(
            request.provider,
            request.credential,
            snapshot.enablementGeneration,
          );
        } finally {
          await broadcast(request.requestId, snapshot, 'provider_changed');
        }
        return snapshot;
      }
      case 'SET_PREFERENCES': {
        const next = applyPreferencesPatch(settings, request.preferences);
        if (!live && !isLocalAdsOnly(next)) next.enabled = false;
        snapshot = await storage.settings.write(next, generation);
        if (snapshot.enablementGeneration !== generation)
          live?.reset({ preserveCache: !isLocalAdsOnly(next) });
        if (settings.enabled && !next.enabled) restore = 'paused';
        else if (settings.consent?.status === 'granted' && !next.consent)
          restore = 'consent_withdrawn';
        break;
      }
      case 'SET_CONSENT': {
        if (request.consent.status === 'granted') {
          if (isLocalAdsOnly(settings)) throw new Error('cancelled');
          if (!live) throw new Error('unsupported_provider');
          const config = live.configuration(settings.provider, settings.model);
          if (!live.validConsent(config, request.consent))
            throw new Error('consent_required');
          await live.requireEnabledSetup({
            ...settings,
            consent: request.consent,
          });
        } else restore = 'consent_withdrawn';
        live?.reset();
        snapshot = await storage.settings.write(
          { ...settings, enabled: false, consent: request.consent },
          generation,
        );
        break;
      }
      case 'SET_ENABLED':
        // A stale popup or setup page cannot opt into a different mode.
        // Older clients without a mode may only resume local filtering.
        if (
          request.enabled &&
          (request.expectedLocalAds ?? true) !== isLocalAdsOnly(settings)
        )
          throw new Error('cancelled');
        if (request.enabled && isLocalAdsOnly(settings)) {
          live?.reset();
          snapshot = await storage.settings.write(
            { ...settings, enabled: true, consent: null },
            generation,
          );
          if (settings.consent?.status === 'granted')
            restore = 'consent_withdrawn';
        } else if (request.enabled) {
          if (!live) throw new Error('unsupported_provider');
          await live.requireEnabledSetup(settings);
          snapshot = await storage.settings.write(
            { ...settings, enabled: true },
            generation,
          );
        } else {
          live?.reset();
          snapshot = await storage.settings.invalidate(generation);
          restore = 'paused';
        }
        break;
    }
    await broadcast(
      request.requestId,
      snapshot,
      restore,
      request.type === 'SET_PREFERENCES' || request.type === 'ENABLE_LOCAL_ADS',
    );
    return snapshot;
  }

  async function handle(authorized: TrustedRequest): Promise<ReplyMessage> {
    const { request, sender } = authorized;
    const base = { protocolVersion: 1 as const, requestId: request.requestId };
    const owner = (id: string) =>
      JSON.stringify([sender.tabId, sender.frameId, id]);
    try {
      switch (request.type) {
        case 'GET_PUBLIC_STATUS': {
          const status = await publicStatus();
          return {
            ...base,
            type: 'PUBLIC_STATUS',
            status,
          };
        }
        case 'RECORD_ACTIVITY': {
          const { settings, enablementGeneration } =
            await storage.settings.read();
          if (
            !settings.enabled ||
            request.enablementGeneration !== enablementGeneration ||
            settings.categoryModes[request.category] !== 'hide'
          )
            throw new Error('cancelled');
          await activity.record(request.category, request.event);
          return { ...base, type: 'ACK', enablementGeneration };
        }
        case 'GET_SETTINGS':
          return {
            ...base,
            type: 'SETTINGS',
            settings: await storage.public.readSettings(),
          };
        case 'EXPORT_DIAGNOSTICS':
          return {
            ...base,
            type: 'DIAGNOSTICS',
            diagnostics: {
              schemaVersion: 1,
              extensionVersion: input.extension.version,
              browserFamily: input.browser.capabilities.family,
              events: [...storage.diagnostics.read()],
            },
          };
        case 'CANCEL_SUBSCRIPTION':
          live?.cancel(owner(request.classificationRequestId));
          return {
            ...base,
            type: 'ACK',
            enablementGeneration: (await storage.settings.read())
              .enablementGeneration,
          };
        case 'CLASSIFY_POST': {
          if (!live) throw new Error('unsupported_provider');
          const result = await live.classify(
            owner(request.requestId),
            request.requestId,
            request.post,
            request.enablementGeneration,
          );
          return {
            ...base,
            type: 'CLASSIFICATION_RESULT',
            result,
            identity: request.post.identity,
            enablementGeneration: request.enablementGeneration,
          };
        }
        case 'TEST_PROVIDER_CONNECTION': {
          if (!live) throw new Error('unsupported_provider');
          const config = await live.test();
          return {
            ...base,
            type: 'PROVIDER_TEST_RESULT',
            provider: config.provider,
            model: config.model,
            outcome: 'passed',
            error: null,
          };
        }
        default:
          return {
            ...base,
            type: 'ACK',
            enablementGeneration: (await mutate(request)).enablementGeneration,
          };
      }
    } catch (cause) {
      const code = errorCode(cause);
      if (
        code === 'invalid_credential' &&
        live &&
        (request.type === 'CLASSIFY_POST' ||
          request.type === 'TEST_PROVIDER_CONNECTION')
      ) {
        // Serialize with key replacement. An aborted old call cannot pause a
        // new account. Persist Pause so a worker restart cannot resume retries.
        await serialize(async () => {
          const snapshot = await storage.settings.read();
          if (
            !snapshot.settings.enabled ||
            isLocalAdsOnly(snapshot.settings) ||
            !live.rejected(snapshot.settings.provider)
          )
            return;
          live.reset();
          const paused = await storage.settings.invalidate(
            snapshot.enablementGeneration,
          );
          await broadcast(request.requestId, paused, 'paused');
        }).catch(() => undefined);
      }
      return {
        ...base,
        type: 'ERROR',
        error: { code, retryable: false },
      };
    }
  }

  return {
    async handle(raw: unknown, sender: MessageSender): Promise<ReplyMessage> {
      const authorized = authorizeRequest(raw, sender, input.extension);
      if (authorized.surface === 'rejected') {
        // A valid public request can still come from a forbidden surface. Keep its ID for correlation.
        const id =
          raw && typeof raw === 'object' && 'requestId' in raw
            ? raw.requestId
            : null;
        return ReplyMessageSchema.parse({
          protocolVersion: 1,
          requestId: RequestIdSchema.safeParse(id).data ?? 'rejected',
          type: 'ERROR',
          error: authorized.error,
        });
      }
      // Mutations are ordered across tabs, but a slow network request never blocks pause, revoke, or reset.
      const kind = authorized.request.type;
      const result =
        kind === 'RECORD_ACTIVITY'
          ? tail.then(() => serializeActivity(() => handle(authorized)))
          : kind === 'CLASSIFY_POST' ||
              kind === 'TEST_PROVIDER_CONNECTION' ||
              kind === 'CANCEL_SUBSCRIPTION'
            ? tail.then(() => handle(authorized))
            : serialize(() => handle(authorized));
      const reply = await result;
      // Read optional metrics after releasing the mutation queue. A slow
      // session store must not hold up Pause in another tab.
      if (reply.type === 'PUBLIC_STATUS' && authorized.surface !== 'content') {
        return ReplyMessageSchema.parse({
          ...reply,
          status: await activity.attach(reply.status),
        });
      }
      return ReplyMessageSchema.parse(reply);
    },
    permissionRemoved(provider: ProviderId) {
      return serialize(async () => {
        const snapshot = await storage.settings.read();
        if (snapshot.settings.provider !== provider) return;
        live?.reset({ credentialChanged: true });
        const cleared = await storage.disconnect(
          provider,
          snapshot.enablementGeneration,
        );
        await broadcast('permission-removed', cleared, 'provider_changed');
      });
    },
  };
}
