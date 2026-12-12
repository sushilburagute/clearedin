import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type MouseEventHandler,
} from 'react';
import { CATEGORY_DEFINITIONS } from '@clearedin/taxonomy';
import {
  isLocalAdsOnly,
  REMOTE_CATEGORY_IDS,
  type CategoryModes,
  type PreferencesPatch,
  type ProviderId,
  type Settings,
} from '@clearedin/contracts';
import { SessionInsights } from './insights';
import { PRESETS } from './presets';
import { Button, CategoryControl, Notice } from './controls';
import { PROVIDER_LABELS } from './catalog';
import {
  resetCopy,
  statusCopy,
  statusHeading,
  type OptionsController,
  type PopupController,
} from './controller';

// Native disabled buttons lose focus during asynchronous updates. Restore the
// initiating control, or its successor if it disappeared. A user who tabbed
// elsewhere while waiting keeps their new position.
async function keepActionFocus(
  source: HTMLElement,
  action: () => unknown,
  fallback: string,
) {
  const doc = source.ownerDocument;
  const focused = doc.activeElement;
  const frame = source.closest('main');
  const initiatedHere = focused && source.contains(focused);
  await action();
  if (!initiatedHere || !frame?.isConnected) return;
  doc.defaultView?.requestAnimationFrame(() => {
    if (doc.activeElement !== doc.body || !frame.isConnected) return;
    if (
      focused instanceof HTMLElement &&
      focused.isConnected &&
      !focused.matches(':disabled')
    ) {
      focused.focus();
    } else {
      frame.querySelector<HTMLElement>(fallback)?.focus();
    }
  });
}

function focusAfter(
  action: () => unknown,
  fallback: string,
): MouseEventHandler<HTMLButtonElement> {
  return (event) => void keepActionFocus(event.currentTarget, action, fallback);
}

function Frame({
  children,
  demo = false,
  popup = false,
}: {
  children: ReactNode;
  demo?: boolean;
  popup?: boolean;
}) {
  return (
    <main className={popup ? 'ci-app ci-popup' : 'ci-app ci-options'}>
      <header>
        <p className="ci-wordmark">ClearedIn</p>
        <h1>{popup ? 'Feed filter' : 'Feed filter settings'}</h1>
      </header>
      {demo && (
        <aside className="ci-demo" aria-label="Synthetic demo">
          Synthetic UI demo only. Nothing is filtered, stored, or sent to a
          provider. Never enter a real key.
        </aside>
      )}
      {children}
    </main>
  );
}

export function PopupSurface({
  controller,
  openSettings,
  mode = 'connected',
}: {
  controller: PopupController;
  openSettings(): void;
  mode?: 'connected' | 'demo' | 'unavailable';
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  useEffect(() => {
    void controller.start();
    return () => controller.dispose();
  }, [controller]);
  const status = state.status;
  const adsOnly = status && isLocalAdsOnly(status);
  const setup = mode === 'connected' && status?.state === 'needs_setup';
  const showUsage =
    status &&
    (status.dailyRequestsUsed > 0 ||
      (!adsOnly && !!status.provider) ||
      mode === 'demo');
  const reset = status && resetCopy(status);
  return (
    <Frame popup demo={mode === 'demo'}>
      {mode === 'unavailable' && (
        <Notice>
          Development build: live filtering and provider connections are
          unavailable. Open settings to save local rules or explore the
          synthetic demo.
        </Notice>
      )}
      {state.loading && <p role="status">Loading extension status…</p>}
      {state.error && (
        <>
          <Notice error>{state.error}</Notice>
          <Button
            className="ci-secondary"
            disabled={state.busy}
            onClick={focusAfter(controller.refresh, '#popup-title')}
          >
            Reload status
          </Button>
        </>
      )}
      {status && (
        <>
          <h2 id="popup-title" tabIndex={-1}>
            {statusHeading(status)}
          </h2>
          <p>{statusCopy(status)}</p>
          {(status.enabled ||
            (mode !== 'unavailable' && (status.consentGranted || adsOnly))) && (
            <Button
              disabled={
                state.busy ||
                (!status.enabled &&
                  ((!adsOnly &&
                    (!status.credentialConfigured ||
                      status.error?.code === 'invalid_credential' ||
                      !status.consentGranted)) ||
                    !Object.values(status.categoryModes).includes('hide') ||
                    status.state === 'unavailable'))
              }
              onClick={focusAfter(
                () => controller.setEnabled(!status.enabled),
                '#popup-title',
              )}
            >
              {state.busy
                ? 'Updating…'
                : status.enabled
                  ? 'Pause filtering'
                  : 'Resume filtering'}
            </Button>
          )}
          {status.error?.code === 'estimated_cost_limit' && (
            <p>
              To allow requests without a cost cap, open settings, clear the
              estimated daily cost cap under Usage limits, and save.
            </p>
          )}
          {mode === 'connected' &&
            (!setup || status.sessionHiddenCount > 0) && (
              <SessionInsights status={status} />
            )}
          {showUsage && (
            <dl className="ci-stats">
              <div>
                <dt>Provider</dt>
                <dd>
                  {status.provider
                    ? PROVIDER_LABELS[status.provider]
                    : 'Not selected'}
                  {status.model && ` / ${status.model}`}
                </dd>
              </div>
              {mode === 'demo' && (
                <div>
                  <dt>Hidden this session</dt>
                  <dd>{status.sessionHiddenCount}</dd>
                </div>
              )}
              <div>
                <dt>Requests remaining today</dt>
                <dd>
                  {Math.max(
                    0,
                    status.dailyRequestLimit - status.dailyRequestsUsed,
                  )}{' '}
                  of {status.dailyRequestLimit}
                </dd>
              </div>
            </dl>
          )}
          {reset && showUsage && <p className="ci-muted">{reset}</p>}
          {status.error?.retryAfterMs !== undefined && (
            <p>
              Retry after {Math.ceil(status.error.retryAfterMs / 1000)} seconds.
            </p>
          )}
        </>
      )}
      {mode === 'connected' && status?.enabled && (
        <p>
          Reload the LinkedIn home feed if you arrived from another section.
        </p>
      )}
      <Button
        className={mode === 'unavailable' || setup ? undefined : 'ci-secondary'}
        onClick={openSettings}
      >
        {status?.error?.code === 'invalid_credential'
          ? 'Update key in settings'
          : setup
            ? 'Set up feed filtering'
            : 'Open settings'}
      </Button>
      <p className="ci-feedback" role="status">
        {state.notice}
      </p>
    </Frame>
  );
}

function SetupSection({
  id,
  title,
  collapsed,
  children,
}: {
  id: string;
  title: string;
  collapsed: boolean;
  children: ReactNode;
}) {
  const heading = (
    <h2 id={id} tabIndex={collapsed ? undefined : -1}>
      {title}
    </h2>
  );
  return collapsed ? (
    <details className="ci-setup-details">
      <summary>{heading}</summary>
      {children}
    </details>
  ) : (
    <section aria-labelledby={id}>
      {heading}
      {children}
    </section>
  );
}

function PreferencesForm({
  controller,
  settings,
  busy,
  feedback,
  onDirtyChange,
}: {
  controller: OptionsController;
  settings: Settings;
  busy: boolean;
  feedback: ReactNode;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [ruleEdits, setRuleEdits] = useState<Partial<CategoryModes>>({});
  const [limitEdit, setLimit] = useState<string | null>(null);
  const [capEdit, setCap] = useState<string | null>(null);
  const [currencyEdit, setCurrency] = useState<string | null>(null);
  const modes = { ...settings.categoryModes, ...ruleEdits };
  const savedLimit = String(settings.dailyRequestLimit);
  const savedCap = settings.estimatedCostCap
    ? String(settings.estimatedCostCap.amount)
    : '';
  const savedCurrency = settings.estimatedCostCap?.currency ?? 'USD';
  const limit = limitEdit ?? savedLimit;
  const cap = capEdit ?? savedCap;
  const currency = currencyEdit ?? savedCurrency;
  const changedCategories = CATEGORY_DEFINITIONS.filter(
    ({ id }) => modes[id] !== settings.categoryModes[id],
  );
  const changedCap =
    cap !== savedCap || (cap !== '' && currency !== savedCurrency);
  const dirty =
    changedCategories.length > 0 || limit !== savedLimit || changedCap;
  const needsProvider = REMOTE_CATEGORY_IDS.some((id) => modes[id] === 'hide');
  const summary = (mode: 'always_show' | 'hide') =>
    CATEGORY_DEFINITIONS.filter(({ id }) => modes[id] === mode)
      .map(({ label }) => label)
      .join(', ') || 'None';
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  function discard() {
    setRuleEdits({});
    setLimit(null);
    setCap(null);
    setCurrency(null);
  }
  return (
    <form
      className="ci-preferences"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!dirty) return;
        const preferences: PreferencesPatch = {
          ...(changedCategories.length > 0 && {
            categoryModes: Object.fromEntries(
              changedCategories.map(({ id }) => [id, modes[id]]),
            ),
          }),
          ...(limit !== savedLimit && { dailyRequestLimit: Number(limit) }),
          ...(changedCap && {
            estimatedCostCap:
              cap === '' ? null : { amount: Number(cap), currency },
          }),
        };
        await keepActionFocus(
          event.currentTarget,
          async () => {
            if (await controller.setPreferences(preferences)) discard();
          },
          '#save-preferences',
        );
      }}
    >
      <section aria-labelledby="categories-title">
        <h2 id="categories-title" tabIndex={-1}>
          Choose what stays in your feed
        </h2>
        <p>
          Choose Hide to collapse matching posts. Always show takes priority
          when several categories match. Labeled ads follow only the Ads rule,
          even if another category is set to Always show. Show normally leaves
          the decision to your other rules.
        </p>
        <p>
          Ads use the feed’s disclosure label. Ad text stays in your browser.
        </p>
        <div
          className="ci-presets"
          role="group"
          aria-labelledby="presets-title"
        >
          <h3 id="presets-title">Start with a preset</h3>
          <p>
            Choosing a preset replaces your draft rules. Edit them before
            saving. Your usage limits stay the same.
          </p>
          <div className="ci-actions">
            {PRESETS.map(({ name, modes: preset }) => (
              <Button
                key={name}
                className="ci-secondary"
                disabled={busy}
                aria-pressed={CATEGORY_DEFINITIONS.every(
                  ({ id }) => modes[id] === preset[id],
                )}
                onClick={() =>
                  setRuleEdits(
                    Object.fromEntries(
                      CATEGORY_DEFINITIONS.filter(
                        ({ id }) => preset[id] !== settings.categoryModes[id],
                      ).map(({ id }) => [id, preset[id]]),
                    ),
                  )
                }
              >
                {name}
              </Button>
            ))}
          </div>
          <div
            className="ci-rule-preview"
            aria-live="polite"
            aria-atomic="true"
          >
            <p>
              <strong>Hide</strong> · {summary('hide')}
            </p>
            <p>
              <strong>Always show</strong> · {summary('always_show')}
            </p>
            {needsProvider && (
              <p>
                {settings.enabled && settings.consent?.status !== 'granted'
                  ? 'Saving pauses local filtering. Connect a provider and record consent before enabling these rules.'
                  : settings.enabled
                    ? 'Saving applies these rules to your feed immediately.'
                    : 'These rules need a provider and your consent to filter posts.'}
              </p>
            )}
            {isLocalAdsOnly({ categoryModes: modes }) && (
              <p>
                Ads use local labels only.{' '}
                {settings.consent?.status === 'granted' &&
                  'Saving withdraws provider consent.'}
              </p>
            )}
          </div>
        </div>
        {CATEGORY_DEFINITIONS.map((category) => (
          <CategoryControl
            key={category.id}
            label={category.label}
            description={category.definition}
            value={modes[category.id]}
            disabled={busy}
            onChange={(mode) =>
              setRuleEdits((edits) => {
                const next = { ...edits };
                if (mode === settings.categoryModes[category.id])
                  delete next[category.id];
                else next[category.id] = mode;
                return next;
              })
            }
          />
        ))}
      </section>
      <section aria-labelledby="limits-title">
        <h2 id="limits-title" tabIndex={-1}>
          Set usage limits
        </h2>
        <p>
          Connection tests, failures, and retries can count as requests. Your
          provider determines the amount billed.
        </p>
        <div className="ci-fields">
          <label>
            Daily request limit
            <input
              type="number"
              required
              min="1"
              max="100000"
              step="1"
              value={limit}
              disabled={busy}
              onChange={(event) =>
                setLimit(
                  event.target.value === savedLimit ? null : event.target.value,
                )
              }
            />
          </label>
          <label>
            Optional estimated daily cost cap
            <input
              aria-describedby="cost-warning"
              type="number"
              min="0.000001"
              step="any"
              value={cap}
              disabled={busy}
              onChange={(event) =>
                setCap(
                  event.target.value === savedCap ? null : event.target.value,
                )
              }
            />
          </label>
          <label>
            Cost cap currency
            <input
              type="text"
              required
              pattern="[A-Z]{3}"
              maxLength={3}
              value={currency}
              disabled={busy || cap === ''}
              onChange={(event) =>
                setCurrency(event.target.value.toUpperCase())
              }
            />
          </label>
        </div>
        <p className="ci-muted" id="cost-warning">
          No provider in this preview has a reliable cost estimate. Setting a
          cost cap blocks all provider requests, including connection tests.
          Leave it blank to use the daily request limit instead.
        </p>
      </section>
      <div
        id="save-preferences"
        role="group"
        aria-labelledby="edit-state"
        tabIndex={-1}
        className={dirty ? 'ci-save ci-unsaved' : 'ci-save'}
      >
        <div className="ci-actions">
          <Button type="submit" disabled={busy || !dirty}>
            Save rules and limits
          </Button>
          {dirty && (
            <Button
              className="ci-secondary"
              disabled={busy}
              onClick={focusAfter(discard, '#save-preferences')}
            >
              Discard
            </Button>
          )}
          <span id="edit-state" className="ci-muted" aria-live="polite">
            {dirty ? 'Unsaved changes' : 'No unsaved changes'}
          </span>
        </div>
        {feedback}
      </div>
    </form>
  );
}

function OptionsFeedback({
  error,
  notice,
}: {
  error: string | null;
  notice: string | undefined;
}) {
  return (
    <>
      {error && <Notice error>{error}</Notice>}
      <p className="ci-feedback" role="status">
        {notice}
      </p>
    </>
  );
}

export function OptionsSurface({
  controller,
}: {
  controller: OptionsController;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const environment = controller.environment;
  const localOnly = environment.mode === 'unavailable';
  const [providerId, setProviderId] = useState<ProviderId | ''>('');
  const [modelId, setModelId] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const credentialForm = useRef<HTMLFormElement>(null);
  const provider = environment.providers.find((item) => item.id === providerId);
  const configured =
    state.settings?.provider === providerId && state.settings.model === modelId;
  const savedProvider = state.settings?.provider;
  const savedModel = state.settings?.model;
  const recipient = environment.providers.find(
    (item) => item.id === savedProvider,
  );
  const canConfigure = provider?.available === true && modelId !== '';
  useEffect(() => {
    void controller.start();
    return () => controller.dispose();
  }, [controller]);
  useEffect(() => {
    setProviderId(savedProvider ?? '');
    setModelId(savedModel ?? '');
    setConsentChecked(false);
    credentialForm.current?.reset();
  }, [savedProvider, savedModel, state.dataRevision]);
  useEffect(() => {
    setConsentChecked(false);
  }, [state.settings?.consent?.status]);
  useEffect(() => {
    credentialForm.current?.reset();
    setConsentChecked(false);
  }, [providerId, modelId]);
  const connectionReady =
    configured && state.permission && state.status?.credentialConfigured;
  const hasConsent = state.status?.consentGranted === true;
  const adsOnly = state.status && isLocalAdsOnly(state.status);
  const canConsent =
    connectionReady && state.test === 'passed' && !unsaved && !adsOnly;
  const localAds = adsOnly && !hasConsent;
  const capped = !!state.settings?.estimatedCostCap;
  const feedback = (section: typeof state.feedbackSection) => (
    <OptionsFeedback
      error={section === state.feedbackSection ? state.error : null}
      notice={
        section === state.feedbackSection &&
        !(section === 'preferences' && unsaved)
          ? state.notice
          : undefined
      }
    />
  );
  const canEnterKey =
    !state.busy &&
    configured &&
    state.permission &&
    environment.credentialEntry &&
    environment.mode === 'connected' &&
    state.status?.error?.code !== 'storage_unavailable';
  const preferences = state.settings && (
    <PreferencesForm
      key={state.dataRevision}
      controller={controller}
      settings={state.settings}
      busy={state.busy}
      feedback={feedback('preferences')}
      onDirtyChange={setUnsaved}
    />
  );
  const reset = state.status && resetCopy(state.status);
  const preferenceLinks = state.settings && (
    <>
      <a href="#categories-title">Category rules</a>
      <a href="#limits-title">Usage limits</a>
    </>
  );
  return (
    <Frame demo={environment.mode === 'demo'}>
      {localOnly && (
        <Notice>
          Development build: category settings are saved locally. Provider
          connections and live filtering are unavailable. Do not enter API keys
          into this build.
        </Notice>
      )}
      {state.loading && <p role="status">Loading settings…</p>}
      {feedback('settings')}
      {state.error && state.feedbackSection === 'settings' && (
        <Button
          className="ci-secondary"
          disabled={state.busy}
          onClick={focusAfter(controller.refresh, '#activity-title')}
        >
          Reload settings
        </Button>
      )}
      {state.status && (
        <section aria-labelledby="activity-title">
          <h2 id="activity-title" tabIndex={-1}>
            {environment.mode === 'demo' ? 'Simulated status: ' : ''}
            {statusHeading(state.status)}
          </h2>
          <p>{statusCopy(state.status)}</p>
          {state.status.error?.code === 'estimated_cost_limit' &&
            state.settings && (
              <p>
                To allow requests without a cost cap, clear Optional estimated
                daily cost cap under <a href="#limits-title">Usage limits</a>{' '}
                and save.
              </p>
            )}
          {!localOnly &&
            state.settings &&
            !localAds &&
            state.status.state !== 'unavailable' && (
              <div className="ci-local-ads">
                <h3>Ads only</h3>
                <p>
                  Hide Sponsored or Promoted posts locally. No provider
                  requests.
                </p>
                <p id="local-effects">
                  This replaces all category rules and withdraws provider
                  consent.{' '}
                  {state.status.provider &&
                    'Your limits and any saved session key stay in place.'}
                </p>
                <Button
                  id="enable-local-ads"
                  aria-describedby="local-effects"
                  disabled={state.busy || unsaved}
                  onClick={(event) => {
                    credentialForm.current?.reset();
                    setConsentChecked(false);
                    void keepActionFocus(
                      event.currentTarget,
                      () => controller.enableLocalAds(),
                      '#pause-filtering',
                    );
                  }}
                >
                  Hide ads without a key
                </Button>
                {unsaved && (
                  <p>
                    <a href="#save-preferences">Save or discard your edits</a>{' '}
                    before switching to Ads only.
                  </p>
                )}
              </div>
            )}
          {localAds && !localOnly && !state.status.enabled && (
            <>
              <Button
                id="resume-local-ads"
                disabled={
                  state.busy || unsaved || state.status.state === 'unavailable'
                }
                onClick={focusAfter(
                  () => controller.setEnabled(true),
                  '#pause-filtering',
                )}
              >
                Resume ad filtering
              </Button>
              {unsaved && (
                <p>
                  <a href="#save-preferences">Save or discard your edits</a>{' '}
                  before resuming.
                </p>
              )}
            </>
          )}
          {state.status.error?.retryAfterMs !== undefined && (
            <p>
              Retry after {Math.ceil(state.status.error.retryAfterMs / 1000)}{' '}
              seconds.
            </p>
          )}
          {state.status.enabled && (
            <Button
              id="pause-filtering"
              disabled={state.busy}
              onClick={focusAfter(
                () => controller.setEnabled(false),
                localAds ? '#resume-local-ads' : '#activity-title',
              )}
            >
              Pause filtering
            </Button>
          )}
          {feedback('activity')}
          {(state.status.provider || state.status.dailyRequestsUsed > 0) && (
            <>
              <p>
                {state.status.dailyRequestsUsed} of{' '}
                {state.status.dailyRequestLimit} daily requests used. {reset}
              </p>
              <a href="#limits-title">Review usage limits</a>
            </>
          )}
          {environment.mode === 'connected' && (
            <>
              <SessionInsights status={state.status} />
              <Button
                className="ci-secondary"
                disabled={state.busy}
                onClick={focusAfter(controller.refresh, '#activity-title')}
              >
                Refresh activity
              </Button>
            </>
          )}
        </section>
      )}
      <nav className="ci-settings-nav" aria-label="Settings sections">
        {localOnly && preferenceLinks}
        <a href="#provider-title">Provider setup</a>
        {!localOnly && preferenceLinks}
        <a href="#consent-title">Consent</a>
        <a href="#data-title">Data and diagnostics</a>
      </nav>
      {localOnly && preferences}
      <SetupSection
        id="provider-title"
        title={
          localOnly
            ? 'Provider setup requirements'
            : 'Connect a provider for other categories'
        }
        collapsed={localOnly}
      >
        <p>
          Skip this section for Ads only. With your consent, other Hide rules
          send selected post text and classification instructions to your
          provider. Post bodies may contain personal information. ClearedIn’s
          website does not receive your feed or key.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canConfigure && providerId)
              void keepActionFocus(
                event.currentTarget,
                () => controller.selectProvider(providerId, modelId),
                '#permission-title',
              );
          }}
        >
          <div className="ci-fields">
            <label>
              Provider
              <select
                value={providerId}
                disabled={state.busy}
                onChange={(event) => {
                  const id = event.target.value as ProviderId | '';
                  setProviderId(id);
                  setModelId(
                    environment.providers.find((item) => item.id === id)
                      ?.models[0]?.id ?? '',
                  );
                }}
              >
                <option value="">Choose a provider</option>
                {environment.providers.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.label}
                    {!item.available ? ' — unavailable' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Model
              <select
                value={modelId}
                disabled={state.busy || !provider?.available}
                onChange={(event) => setModelId(event.target.value)}
              >
                <option value="">Choose a model</option>
                {provider?.models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {provider && !provider.available && (
            <p>{provider.unavailableReason}</p>
          )}
          <p>
            Switching providers pauses remote filtering. Give fresh consent for
            the new recipient. Ads only can keep running.
          </p>
          <Button
            type="submit"
            disabled={state.busy || !canConfigure || configured}
          >
            Save provider and model
          </Button>
          {feedback('provider')}
        </form>
        <h3 id="permission-title" tabIndex={-1}>
          Allow provider host access
        </h3>
        <p>
          {state.permission && configured
            ? 'Host access granted.'
            : `Grant the browser permissions for ${provider?.permissionLabel ?? 'your selected provider'}. You will review consent for sending feed text separately.`}
        </p>
        <Button
          disabled={
            state.busy ||
            !configured ||
            !provider?.available ||
            state.permission
          }
          onClick={focusAfter(
            controller.requestPermission,
            environment.mode === 'demo'
              ? '#connection-title'
              : '#credential-title',
          )}
        >
          {configured && state.permission
            ? 'Host access granted'
            : 'Grant provider host access'}
        </Button>
        {feedback('permission')}
        <h3 id="credential-title" tabIndex={-1}>
          Enter a session credential
        </h3>
        <p>
          Your API key stays in extension session storage and authenticates
          requests to your selected provider. Closing the browser clears the
          key. Enter it again after restarting the browser. Saving a key pauses
          provider filtering and requires fresh consent for provider use.
        </p>
        <form
          ref={credentialForm}
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem(
              'credential',
            ) as HTMLInputElement | null;
            const credential = input?.value ?? '';
            event.currentTarget.reset();
            if (credential)
              void keepActionFocus(
                event.currentTarget,
                () => controller.setCredential(credential),
                '#credential-title',
              );
          }}
        >
          <label>
            Provider API key
            <input
              name="credential"
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
              required
              disabled={!canEnterKey}
            />
          </label>
          <Button type="submit" disabled={!canEnterKey}>
            Save session credential
          </Button>
        </form>
        {environment.mode === 'demo' && (
          <p>
            The demo uses a fixed synthetic credential flag. Credential entry is
            disabled.
          </p>
        )}
        {state.status && (
          <p>
            {state.status.credentialConfigured
              ? 'Session credential configured. Its value is never returned here.'
              : 'No session credential configured.'}
          </p>
        )}
        {feedback('credential')}
        <h3 id="connection-title" tabIndex={-1}>
          Test with synthetic text
        </h3>
        <p>
          The test sends a fixed example without feed text. Each attempt,
          including a failed test, can count toward your daily limit and your
          provider bill.
        </p>
        {capped && (
          <p className="ci-notice">
            The saved cost cap blocks all provider requests. Clear the cap in{' '}
            <a href="#limits-title">Usage limits</a> and save before testing.
          </p>
        )}
        <Button
          disabled={
            state.busy ||
            unsaved ||
            capped ||
            !configured ||
            !state.permission ||
            !state.status?.credentialConfigured
          }
          onClick={focusAfter(controller.testConnection, '#connection-title')}
        >
          {state.test === 'pending'
            ? 'Testing connection…'
            : 'Run synthetic connection test'}
        </Button>
        {unsaved && (
          <p>
            <a href="#save-preferences">Save or discard your edits</a> before
            testing. Tests use saved limits.
          </p>
        )}
        <p>
          {state.test === 'passed'
            ? environment.mode === 'demo'
              ? 'UI simulation passed; no live connection tested.'
              : 'Synthetic connection test passed.'
            : state.test === 'failed'
              ? 'Connection test failed. Review the error and try again.'
              : state.test === 'pending'
                ? 'Waiting for the connection test.'
                : hasConsent && connectionReady
                  ? 'Run another connection test if you need to troubleshoot.'
                  : 'Run a successful connection test before recording consent.'}
        </p>
        {feedback('connection')}
        {state.test === 'passed' && !hasConsent && state.settings && (
          <p>
            <a href="#categories-title">Choose and save your category rules</a>,
            then <a href="#consent-title">review and record consent</a>.
          </p>
        )}
      </SetupSection>
      {!localOnly && preferences}
      <SetupSection
        id="consent-title"
        title="Review and consent"
        collapsed={localOnly && state.settings?.consent?.status !== 'granted'}
      >
        {environment.mode === 'demo' ? (
          <p>
            Try the consent step for this simulation. All demo choices reset
            when you exit the demo.
          </p>
        ) : (
          <p>
            When you enable Hide rules beyond Ads,{' '}
            {recipient?.label ?? 'your chosen provider'} receives visible post
            text and classification instructions to apply your rules on the
            desktop LinkedIn home feed. Provider billing and retention policies
            apply. Clearing extension data only clears this browser.
          </p>
        )}
        {environment.mode === 'connected' && (
          <p>
            Messages, comments and author details are excluded from extraction.
            Post text itself can contain names and other personal information.
            Classification thresholds are experimental and can hide a post
            incorrectly. Use Show to read it again.
          </p>
        )}
        {recipient?.retentionUrl ? (
          <p>
            <a href={recipient.retentionUrl} target="_blank" rel="noreferrer">
              Read about {recipient.label} data handling
            </a>
          </p>
        ) : environment.mode !== 'demo' ? (
          <p>
            Save your provider to review its data handling and record consent.
          </p>
        ) : null}
        {localAds && !unsaved && (
          <p>
            Local ad filtering needs no provider consent. To filter other
            categories, <a href="#categories-title">choose another Hide rule</a>{' '}
            and save it first.
          </p>
        )}
        {unsaved && (
          <p>
            <a href="#save-preferences">Save or discard your edits</a> before
            recording consent or enabling filtering.
          </p>
        )}
        <label className="ci-check">
          <input
            type="checkbox"
            checked={hasConsent || consentChecked}
            disabled={state.busy || !canConsent || hasConsent}
            onChange={(event) => setConsentChecked(event.target.checked)}
          />
          {environment.mode === 'demo'
            ? 'Simulate consent to classify fictional posts. This choice applies only to the demo.'
            : `I agree to send rendered post text and classification instructions to ${recipient?.label ?? 'the selected provider'} for category classification and understand possible charges and provider retention. I want to use these experimental filters.`}
        </label>
        <div className="ci-actions">
          <Button
            disabled={
              state.busy ||
              !canConsent ||
              !consentChecked ||
              hasConsent ||
              (!recipient?.retentionUrl && environment.mode !== 'demo')
            }
            onClick={focusAfter(
              () => controller.consent(true),
              '#consent-title',
            )}
          >
            {hasConsent ? 'Consent recorded' : 'Record consent'}
          </Button>
          <Button
            className="ci-secondary"
            disabled={
              state.busy ||
              !state.settings?.consent ||
              state.settings.consent.status !== 'granted'
            }
            onClick={focusAfter(
              () => controller.consent(false),
              '#consent-title',
            )}
          >
            Withdraw consent
          </Button>
        </div>
        {!localOnly && !state.status?.enabled && (
          <>
            <Button
              disabled={
                state.busy ||
                unsaved ||
                !state.settings ||
                !Object.values(state.settings.categoryModes).includes('hide') ||
                state.status?.error?.code === 'invalid_credential' ||
                !connectionReady ||
                !hasConsent ||
                state.test === 'failed'
              }
              onClick={focusAfter(
                () => controller.setEnabled(true),
                '#activity-title',
              )}
            >
              Enable filtering
            </Button>
            {hasConsent && state.test === 'failed' && (
              <p>
                <a href="#connection-title">Retry the connection test</a> before
                enabling filtering.
              </p>
            )}
          </>
        )}
        {feedback('consent')}
        {!unsaved &&
          hasConsent &&
          state.settings &&
          !Object.values(state.settings.categoryModes).includes('hide') && (
            <p>
              Choose Hide for at least one{' '}
              <a href="#categories-title">category</a> to start filtering posts.
            </p>
          )}
        <p>
          Withdraw consent or pause at any time to stop new requests and restore
          hidden posts.
        </p>
      </SetupSection>
      <section aria-labelledby="data-title">
        <h2 id="data-title" tabIndex={-1}>
          Data and diagnostics
        </h2>
        <p>
          Disconnect removes the selected session credential and disables
          provider filtering. Ads only can keep running. Global request
          accounting remains until its normal retention expires.
        </p>
        <Button
          className="ci-secondary"
          disabled={state.busy || !state.settings?.provider}
          onClick={focusAfter(controller.disconnect, '#data-title')}
        >
          Disconnect provider
        </Button>
        {feedback('disconnect')}
        <p>
          Clear all data removes local configuration, consent, credentials,
          cache, diagnostics, and usage records, then returns to disabled
          onboarding. A non-secret generation marker remains to reject stale
          work.
        </p>
        <label className="ci-check">
          <input
            type="checkbox"
            checked={confirmClear}
            disabled={state.busy}
            onChange={(event) => setConfirmClear(event.target.checked)}
          />
          I want to clear all local extension data.
        </label>
        <Button
          className="ci-danger"
          disabled={state.busy || !confirmClear}
          onClick={(event) => {
            setConfirmClear(false);
            void keepActionFocus(
              event.currentTarget,
              () => controller.clearData(),
              '#data-title',
            );
          }}
        >
          Clear all data
        </Button>
        {feedback('reset')}
        <h3>Preview sanitized diagnostics</h3>
        <p>
          Local only. Preview includes version, browser, provider/model and
          allowlisted error/timing codes. Never attach real feed captures or
          keys to support messages.
        </p>
        <Button
          className="ci-secondary"
          disabled={state.busy}
          onClick={focusAfter(controller.previewDiagnostics, '#data-title')}
        >
          Preview diagnostics
        </Button>
        {feedback('data')}
        {state.diagnostics && (
          <label>
            Review before sharing
            <textarea
              readOnly
              rows={10}
              value={JSON.stringify(state.diagnostics, null, 2)}
            />
          </label>
        )}
      </section>
    </Frame>
  );
}
