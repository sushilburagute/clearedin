import {
  BroadcastMessageSchema,
  CATEGORY_IDS,
  isLocalAdsOnly,
  DiagnosticExportSchema,
  PreferencesPatchSchema,
  ReplyMessageSchema,
  type OptionsClient,
  type OptionsRequest,
  type PopupClient,
  type PopupRequest,
  type PublicStatus,
  type Settings,
  type DiagnosticExport,
  type ProviderId,
  type PreferencesPatch,
  type PublicError,
  type ErrorCode,
  type ConsentRecord,
  type ReplyFor,
} from '@clearedin/contracts';
import type { ProviderChoice } from './catalog';

export interface UiEnvironment {
  mode: 'unavailable' | 'demo' | 'connected';
  providers: readonly ProviderChoice[];
  credentialEntry: boolean;
  hasPermission(provider: ProviderId): Promise<boolean>;
  /** Must be invoked immediately from the permission button's user gesture. */
  requestPermission(provider: ProviderId): Promise<boolean>;
  now(): number;
}

export const ERROR_COPY: Record<ErrorCode, string> = {
  invalid_request: 'Check the settings and try again.',
  unauthorized_sender: 'This page cannot access the extension service.',
  unsupported_route: 'Filtering runs on the LinkedIn home feed.',
  not_enabled: 'Filtering is paused.',
  consent_required: 'Review the disclosure and consent before enabling.',
  credential_required: 'Enter your provider credential in settings.',
  invalid_credential:
    'The provider rejected this credential. Update the key in settings.',
  permission_denied:
    'Provider host access was not granted. Grant access in settings to continue.',
  unsupported_provider: 'This provider is not available in this build.',
  unsupported_model: 'Select an available model and test the connection again.',
  provider_unavailable:
    'The provider is unavailable or the connection is offline. Posts stay visible.',
  rate_limited:
    'The provider rate limit was reached. Posts stay visible while waiting to retry.',
  daily_limit:
    'The daily request limit was reached. Posts stay visible until the limit resets.',
  estimated_cost_limit:
    'The estimated cost cap is blocking requests because the cap was reached or a reliable estimate is unavailable.',
  queue_full: 'The request queue is full. Posts stay visible.',
  timeout:
    'The connection timed out. Posts stay visible. Try the synthetic test again.',
  cancelled: 'The operation was cancelled. Posts stay visible.',
  invalid_response:
    'The provider returned an unsupported response. Posts stay visible.',
  refused:
    'The provider declined to classify this content. Posts stay visible.',
  storage_unavailable:
    'Local extension storage is unavailable. Filtering stays disabled.',
  unsupported_schema:
    'Stored settings require a newer extension. Update or explicitly clear all data.',
  internal_error: 'The extension service is unavailable. Posts stay visible.',
};

export interface UiSnapshot {
  settings: Settings | null;
  status: PublicStatus | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string;
  test: 'idle' | 'pending' | 'passed' | 'failed';
  permission: boolean;
  diagnostics: DiagnosticExport | null;
  dataRevision: number;
}

type OptionsSection =
  | 'settings'
  | 'activity'
  | 'provider'
  | 'permission'
  | 'credential'
  | 'connection'
  | 'preferences'
  | 'consent'
  | 'disconnect'
  | 'reset'
  | 'data';

function initialOptions(): UiSnapshot & { feedbackSection: OptionsSection } {
  return { ...initial(), feedbackSection: 'settings' };
}

function initial(): UiSnapshot {
  return {
    settings: null,
    status: null,
    loading: true,
    busy: false,
    error: null,
    notice: '',
    test: 'idle',
    permission: false,
    diagnostics: null,
    dataRevision: 0,
  };
}

let sequence = 0;
function envelope() {
  return { protocolVersion: 1 as const, requestId: `ui-${++sequence}` };
}

/** Validates replies again at the UI boundary; errors never include raw transport text. */
async function send<R extends OptionsRequest>(
  client: OptionsClient,
  request: R,
): Promise<ReplyFor<R>> {
  const raw = await client.send(request);
  const result = ReplyMessageSchema.safeParse(raw);
  if (!result.success || result.data.requestId !== request.requestId)
    throw new Error(ERROR_COPY.internal_error);
  if (result.data.type === 'ERROR')
    throw new Error(ERROR_COPY[result.data.error.code]);
  const expected =
    request.type === 'GET_SETTINGS'
      ? 'SETTINGS'
      : request.type === 'GET_PUBLIC_STATUS'
        ? 'PUBLIC_STATUS'
        : request.type === 'EXPORT_DIAGNOSTICS'
          ? 'DIAGNOSTICS'
          : request.type === 'TEST_PROVIDER_CONNECTION'
            ? 'PROVIDER_TEST_RESULT'
            : 'ACK';
  if (result.data.type !== expected) throw new Error(ERROR_COPY.internal_error);
  return result.data as ReplyFor<R>;
}

function safeError(error: unknown): string {
  return error instanceof Error &&
    Object.values(ERROR_COPY).includes(error.message)
    ? error.message
    : ERROR_COPY.internal_error;
}

export function createOptionsController(
  client: OptionsClient,
  environment: UiEnvironment,
) {
  let state = initialOptions();
  const listeners = new Set<() => void>();
  let disposed = false;
  let unsubscribe: (() => void) | null = null;
  let version = 0;
  let statusRevision = 0;
  let operationEpoch = 0;
  let refreshAfterOperation = false;
  const publish = (change: Partial<typeof state>) => {
    if (disposed) return;
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const selected = () =>
    environment.providers.find(
      (provider) => provider.id === state.settings?.provider,
    );
  async function reload() {
    refreshAfterOperation = false;
    const current = ++version;
    const settingsReply = await send(client, {
      ...envelope(),
      type: 'GET_SETTINGS',
    });
    const readStatusRevision = statusRevision;
    const statusReply = await send(client, {
      ...envelope(),
      type: 'GET_PUBLIC_STATUS',
    });
    if (
      settingsReply.type !== 'SETTINGS' ||
      statusReply.type !== 'PUBLIC_STATUS'
    )
      throw new Error(ERROR_COPY.internal_error);
    const permission =
      settingsReply.settings.provider !== null &&
      (await environment.hasPermission(settingsReply.settings.provider));
    if (current === version)
      publish({
        settings: settingsReply.settings,
        status:
          readStatusRevision === statusRevision
            ? statusReply.status
            : state.status,
        permission,
      });
  }
  async function run(
    action: () => Promise<void>,
    notice: string,
    feedbackSection: OptionsSection = 'settings',
  ) {
    if (state.busy || disposed) return false;
    publish({ busy: true, error: null, notice: '', feedbackSection });
    try {
      await action();
      publish({ notice });
    } catch (error) {
      publish({ error: safeError(error) });
    } finally {
      while (refreshAfterOperation && !disposed) {
        try {
          await reload();
        } catch (error) {
          publish({ error: safeError(error), notice: '' });
        }
      }
      publish({ busy: false, loading: false });
    }
    return !disposed && state.error === null;
  }
  const mutation = async (request: OptionsRequest) => {
    await send(client, request);
    await reload();
  };
  return {
    environment,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start() {
      if (!unsubscribe)
        unsubscribe = client.subscribe((raw) => {
          const event = BroadcastMessageSchema.safeParse(raw);
          if (!event.success) return;
          const message = event.data;
          const previous = state.status;
          const incomingGeneration =
            message.type === 'STATUS_CHANGED'
              ? message.status.enablementGeneration
              : message.enablementGeneration;
          if (previous && incomingGeneration < previous.enablementGeneration)
            return;
          let invalidateTest: boolean;
          if (message.type === 'STATUS_CHANGED') {
            ++statusRevision;
            const status = preserveSessionCounts(previous, message.status);
            invalidateTest =
              !!previous &&
              (previous.provider !== status.provider ||
                previous.model !== status.model ||
                previous.credentialConfigured !== status.credentialConfigured ||
                (previous.consentGranted && !status.consentGranted) ||
                status.error?.code === 'invalid_credential' ||
                status.error?.code === 'permission_denied');
            publish({ status });
            // A cap-only edit can leave public status unchanged. Other status
            // notifications only need a reload when saved settings changed.
            if (
              previous &&
              !invalidateTest &&
              !message.preferencesChanged &&
              previous.enablementGeneration === incomingGeneration &&
              previous.dailyRequestLimit === status.dailyRequestLimit &&
              CATEGORY_IDS.every(
                (id) => previous.categoryModes[id] === status.categoryModes[id],
              )
            )
              return;
          } else {
            if (message.reason === 'data_cleared')
              publish({ dataRevision: message.enablementGeneration });
            invalidateTest = [
              'provider_changed',
              'data_cleared',
              'consent_withdrawn',
            ].includes(message.reason);
          }
          if (invalidateTest) {
            ++operationEpoch;
            publish({ test: 'idle', diagnostics: null });
          }
          ++version;
          if (state.busy) {
            refreshAfterOperation = true;
            return;
          }
          // Reload settings as well: another options page may have changed consent/configuration.
          void run(async () => {
            await reload();
          }, 'Settings updated.');
        });
      await run(reload, '');
    },
    refresh() {
      return run(reload, 'Settings reloaded.');
    },
    selectProvider(provider: ProviderId, model: string) {
      const choice = environment.providers.find((item) => item.id === provider);
      if (
        !choice?.available ||
        !choice.models.some((item) => item.id === model)
      )
        return;
      publish({ test: 'idle', permission: false, diagnostics: null });
      return run(
        () =>
          mutation({ ...envelope(), type: 'SET_PROVIDER', provider, model }),
        'Provider and model saved.',
        'provider',
      );
    },
    requestPermission() {
      const provider = selected();
      if (!provider?.available || state.busy) return;
      // Invoke before entering an async continuation, preserving the browser user gesture.
      let request: Promise<boolean>;
      try {
        request = environment.requestPermission(provider.id);
      } catch {
        publish({
          error: ERROR_COPY.permission_denied,
          notice: '',
          feedbackSection: 'permission',
        });
        return;
      }
      return run(
        async () => {
          const permission = await request;
          publish({ permission, test: 'idle' });
          if (!permission) throw new Error(ERROR_COPY.permission_denied);
          await reload();
        },
        'Provider host access granted.',
        'permission',
      );
    },
    setCredential(credential: string) {
      const provider = selected();
      if (
        !provider?.available ||
        !environment.credentialEntry ||
        environment.mode !== 'connected' ||
        !state.permission
      )
        return;
      publish({ test: 'idle' });
      // No credential is retained in snapshot, errors, logs, or diagnostic previews.
      return run(
        () =>
          mutation({
            ...envelope(),
            type: 'SET_CREDENTIAL',
            provider: provider.id,
            credential,
          }),
        'Session credential saved. Run the synthetic connection test to continue.',
        'credential',
      );
    },
    testConnection() {
      const provider = selected();
      if (
        !provider?.available ||
        !state.permission ||
        !state.status?.credentialConfigured
      )
        return;
      if (state.busy) return;
      const epoch = operationEpoch;
      const expectedProvider = state.settings?.provider;
      const expectedModel = state.settings?.model;
      publish({ test: 'pending' });
      return run(
        async () => {
          try {
            const reply = await send(client, {
              ...envelope(),
              type: 'TEST_PROVIDER_CONNECTION',
            });
            if (
              disposed ||
              epoch !== operationEpoch ||
              expectedProvider !== state.status?.provider ||
              expectedModel !== state.status?.model
            )
              throw new Error(ERROR_COPY.cancelled);
            if (
              reply.type !== 'PROVIDER_TEST_RESULT' ||
              reply.provider !== expectedProvider ||
              reply.model !== expectedModel
            )
              throw new Error(ERROR_COPY.internal_error);
            publish({ test: reply.outcome === 'passed' ? 'passed' : 'failed' });
            if (reply.error) throw new Error(ERROR_COPY[reply.error.code]);
            await reload();
          } catch (error) {
            publish({ test: epoch === operationEpoch ? 'failed' : 'idle' });
            // A failed call can still consume a reservation. Preserve the
            // original failure even if the follow-up read is unavailable.
            if (!disposed && epoch === operationEpoch)
              await reload().catch(() => undefined);
            throw error;
          }
        },
        environment.mode === 'demo'
          ? 'Synthetic UI simulation passed. No provider was contacted.'
          : 'Synthetic connection test passed. It may count toward your request limit and provider bill.',
        'connection',
      );
    },
    setPreferences(preferences: PreferencesPatch) {
      const validated = PreferencesPatchSchema.safeParse(preferences);
      if (!validated.success) {
        publish({
          error: ERROR_COPY.invalid_request,
          notice: '',
          feedbackSection: 'preferences',
        });
        return;
      }
      return run(
        () =>
          mutation({
            ...envelope(),
            type: 'SET_PREFERENCES',
            preferences: validated.data,
          }),
        'Rules and limits saved.',
        'preferences',
      );
    },
    consent(granted: boolean) {
      const provider = selected();
      const previous = state.settings?.consent;
      if (
        granted &&
        (!provider?.available ||
          (!provider.retentionUrl && environment.mode !== 'demo') ||
          state.test !== 'passed')
      )
        return;
      if (!granted && previous?.status !== 'granted') return;
      // Withdrawing must remain possible when a configured provider becomes unavailable.
      const consent: ConsentRecord =
        !granted && previous
          ? {
              ...previous,
              timestamp: environment.now(),
              status: 'withdrawn',
            }
          : {
              version: '1',
              provider: provider!.id,
              recipientId: provider!.recipientId,
              dataClasses: ['post_text', 'classification_instructions'],
              timestamp: environment.now(),
              status: granted ? 'granted' : 'withdrawn',
            };
      return run(
        () => mutation({ ...envelope(), type: 'SET_CONSENT', consent }),
        granted
          ? 'Consent recorded. You can now enable filtering.'
          : 'Consent withdrawn. Filtering is disabled and hidden posts are restored.',
        'consent',
      );
    },
    enableLocalAds() {
      if (
        disposed ||
        state.busy ||
        environment.mode === 'unavailable' ||
        !state.settings
      )
        return;
      publish({ test: 'idle' });
      return run(
        () => mutation({ ...envelope(), type: 'ENABLE_LOCAL_ADS' }),
        environment.mode === 'demo'
          ? 'Ads-only mode simulated. No provider was contacted.'
          : 'Ads-only filtering enabled. Use this preview in an authorized test environment.',
        'activity',
      );
    },
    setEnabled(enabled: boolean) {
      const localAds = state.status && isLocalAdsOnly(state.status);
      // An existing consent already passed setup. Opening settings resets the
      // displayed test result without invalidating consent or the session key.
      if (
        enabled &&
        !localAds &&
        (!state.status?.credentialConfigured ||
          !state.status.consentGranted ||
          state.settings?.consent?.status !== 'granted' ||
          !state.permission ||
          state.test === 'failed')
      )
        return;
      return run(
        () =>
          mutation({
            ...envelope(),
            type: 'SET_ENABLED',
            enabled,
            ...(enabled && { expectedLocalAds: !!localAds }),
          }),
        enabled
          ? 'Filtering enabled.'
          : 'Filtering paused. Hidden posts are restored.',
        enabled && !localAds ? 'consent' : 'activity',
      );
    },
    disconnect() {
      if (!state.settings?.provider) return;
      const provider = state.settings.provider;
      publish({ test: 'idle', diagnostics: null });
      return run(
        () =>
          mutation({ ...envelope(), type: 'DISCONNECT_PROVIDER', provider }),
        'Provider disconnected. The session credential was removed.',
        'disconnect',
      );
    },
    clearData() {
      publish({ test: 'idle', diagnostics: null });
      return run(
        async () => {
          const reply = await send(client, {
            ...envelope(),
            type: 'CLEAR_DATA',
          });
          if (reply.type === 'ACK')
            publish({ dataRevision: reply.enablementGeneration });
          await reload();
        },
        'Local extension data cleared. Filtering is disabled.',
        'reset',
      );
    },
    previewDiagnostics() {
      return run(
        async () => {
          const reply = await send(client, {
            ...envelope(),
            type: 'EXPORT_DIAGNOSTICS',
          });
          if (reply.type !== 'DIAGNOSTICS')
            throw new Error(ERROR_COPY.internal_error);
          publish({
            diagnostics: DiagnosticExportSchema.parse(reply.diagnostics),
          });
        },
        'Review the sanitized preview before choosing to share it.',
        'data',
      );
    },
    dispose() {
      disposed = true;
      ++version;
      ++operationEpoch;
      unsubscribe?.();
      listeners.clear();
      state = initialOptions();
    },
  };
}

export type OptionsController = ReturnType<typeof createOptionsController>;

export function createPopupController(client: PopupClient) {
  let state = initial();
  let disposed = false;
  let unsubscribe: (() => void) | null = null;
  let statusVersion = 0;
  const listeners = new Set<() => void>();
  const publish = (change: Partial<UiSnapshot>) => {
    if (disposed) return;
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  async function getStatus() {
    const version = ++statusVersion;
    const request = { ...envelope(), type: 'GET_PUBLIC_STATUS' as const };
    const reply = await client.send(request);
    const parsed = ReplyMessageSchema.safeParse(reply);
    if (
      !parsed.success ||
      parsed.data.requestId !== request.requestId ||
      parsed.data.type !== 'PUBLIC_STATUS'
    ) {
      const error =
        parsed.success && parsed.data.type === 'ERROR'
          ? parsed.data.error
          : null;
      throw new Error(
        error ? ERROR_COPY[error.code] : ERROR_COPY.internal_error,
      );
    }
    if (
      version === statusVersion &&
      (!state.status ||
        parsed.data.status.enablementGeneration >=
          state.status.enablementGeneration)
    )
      publish({ status: parsed.data.status });
  }
  async function run(action: () => Promise<void>) {
    if (state.busy || disposed) return;
    publish({ busy: true, error: null, notice: '' });
    try {
      await action();
    } catch (error) {
      publish({ error: safeError(error) });
    } finally {
      publish({ busy: false, loading: false });
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start() {
      unsubscribe ??= client.subscribe((raw) => {
        const event = BroadcastMessageSchema.safeParse(raw);
        if (event.success && event.data.type === 'STATUS_CHANGED') {
          if (
            state.status &&
            event.data.status.enablementGeneration <
              state.status.enablementGeneration
          )
            return;
          ++statusVersion;
          const previous = state.status;
          publish({
            status: preserveSessionCounts(previous, event.data.status),
          });
          if (
            previous &&
            previous.enablementGeneration !==
              event.data.status.enablementGeneration &&
            !state.busy
          )
            void getStatus().catch(() => undefined);
        }
      });
      await run(getStatus);
    },
    refresh() {
      return run(getStatus);
    },
    setEnabled(enabled: boolean) {
      return run(async () => {
        const request: PopupRequest = {
          ...envelope(),
          type: 'SET_ENABLED',
          enabled,
          ...(enabled && {
            expectedLocalAds: !!state.status && isLocalAdsOnly(state.status),
          }),
        };
        const raw = await client.send(request);
        const reply = ReplyMessageSchema.safeParse(raw);
        if (
          !reply.success ||
          reply.data.requestId !== request.requestId ||
          reply.data.type !== 'ACK'
        ) {
          throw new Error(
            reply.success && reply.data.type === 'ERROR'
              ? ERROR_COPY[reply.data.error.code]
              : ERROR_COPY.internal_error,
          );
        }
        await getStatus();
        publish({
          notice: enabled
            ? 'Filtering resumed.'
            : 'Filtering paused. Hidden posts are restored.',
        });
      });
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
      listeners.clear();
    },
  };
}
export type PopupController = ReturnType<typeof createPopupController>;

// Broadcasts also reach content scripts and omit private session counters.
// Keep the last snapshot on transient provider updates, never across resets.
function preserveSessionCounts(
  previous: PublicStatus | null,
  next: PublicStatus,
): PublicStatus {
  if (
    next.sessionActivity ||
    !previous?.sessionActivity ||
    previous.enablementGeneration !== next.enablementGeneration
  )
    return next;
  return {
    ...next,
    sessionActivity: previous.sessionActivity,
    sessionHiddenCount: previous.sessionHiddenCount,
  };
}

export function statusHeading(status: PublicStatus): string {
  if (status.error?.code === 'invalid_credential')
    return 'Provider key rejected';
  if (status.error?.code === 'estimated_cost_limit')
    return 'Estimated cost cap blocking requests';
  if (status.state === 'unavailable') return 'Filtering unavailable';
  if (
    !status.error &&
    status.enabled &&
    !Object.values(status.categoryModes).includes('hide')
  )
    return 'No posts set to hide';
  if (!status.error && isLocalAdsOnly(status))
    return status.enabled ? 'Filtering ads only' : 'Ad filtering is paused';
  switch (status.state) {
    case 'needs_setup':
      return 'Setup needed';
    case 'limited':
      return 'Usage limit reached';
    default:
      return status.enabled ? 'Filtering is active' : 'Filtering is paused';
  }
}

export function statusCopy(status: PublicStatus): string {
  const ads =
    status.enabled && status.categoryModes.sponsored === 'hide'
      ? ' Labeled ads are still filtered locally.'
      : '';
  if (status.error?.code === 'estimated_cost_limit')
    return 'The estimated daily cost cap blocks new provider requests.' + ads;
  if (status.error) return ERROR_COPY[status.error.code];
  if (status.state === 'unavailable') return ERROR_COPY.provider_unavailable;
  if (isLocalAdsOnly(status))
    return status.enabled
      ? 'Posts labeled Sponsored or Promoted are filtered in this browser. No feed text goes to a provider.'
      : status.consentGranted
        ? 'Resuming ad filtering withdraws provider consent. Labeled ads are filtered locally.'
        : 'You can resume filtering labeled ads without a provider or API key.';
  if (status.state === 'needs_setup')
    return 'Filtering is off. Choose Ads only or connect a provider for other rules.';
  if (status.enabled && !Object.values(status.categoryModes).includes('hide'))
    return 'Choose Hide for at least one category in settings and save your rules.';
  if (status.state === 'limited')
    return 'The daily limit blocks new provider requests.' + ads;
  if (status.state === 'working')
    return 'Classifying visible feed text. Pending posts stay visible.';
  return status.enabled
    ? 'Filtering is active on the LinkedIn home feed.'
    : 'Filtering is paused. Your feed stays visible.';
}

/** The displayed time and zone must agree, including when the local browser zone differs. */
export function resetCopy(status: PublicStatus): string | null {
  if (status.resetAt === null) return null;
  try {
    return `Resets ${new Date(status.resetAt).toLocaleString(undefined, { timeZone: status.resetTimeZone })} (${status.resetTimeZone}).`;
  } catch {
    return `Resets ${new Date(status.resetAt).toISOString()} (UTC).`;
  }
}

export function publicError(code: ErrorCode): PublicError {
  return { code, retryable: false };
}
