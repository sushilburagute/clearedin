// Only evaluated in the temporary install. Seed the last pre-upgrade write
// directly, then require the NEW worker to parse it via the public broker.
// No test hooks, provider permissions or credentials in the shipping build.
const history = `(async () => {
  const api = globalThis.browser ?? globalThis.chrome;
  const highWater = Date.now();
  // Keep the fixture away from a midnight rollover wherever the runner lives.
  const utcHour = new Date(highWater).getUTCHours();
  const offset = utcHour < 6 || utcHour >= 18 ? 12 : 0;
  const timeZone = offset ? 'Etc/GMT-12' : 'UTC';
  const day = new Date(highWater + offset * 3600000).toISOString().slice(0, 10);
  const rows = Array.from({ length: 257 }, (_, i) => [
    'recovery-' + i, 'openai', day, highWater, 0,
    i === 0 ? {amount: 0.25, currency: 'USD'} : null, i === 0
  ]);
  await api.storage.local.set({
    'clearedin.usage': { schemaVersion: 2, timeZone, highWater, entries: JSON.stringify(rows) },
  });
  return true;
})()`;

const recoveryStatus = `(async () => {
  const api = globalThis.browser ?? globalThis.chrome;
  const {status} = await api.runtime.sendMessage({
    protocolVersion: 1, requestId: 'recovery-status', type: 'GET_PUBLIC_STATUS',
  });
  return {used: status.dailyRequestsUsed, enabled: status.enabled, provider: status.provider, consent: status.consentGranted};
})()`;

// Use the shipped options page's controls with an isolated, temporary install.
export async function checkSettings(openOptions, until, check, upgrade) {
  async function open() {
    const evaluate = await openOptions();
    await until(
      () =>
        evaluate(
          "document.querySelector('.ci-category select:enabled') !== null",
        ),
      'local category settings',
    );
    return evaluate;
  }
  const selection = "document.querySelector('.ci-category select').value";
  let evaluate = await open();
  check(
    'default category shows normally',
    (await evaluate(selection)) === 'show',
  );
  check(
    'credential entry waits for provider selection and host permission',
    !(await evaluate(
      "document.querySelector('input[type=password]:enabled') !== null",
    )),
  );
  await evaluate("document.querySelector('#enable-local-ads').click()");
  await until(
    () =>
      evaluate("Boolean(document.querySelector('#pause-filtering:enabled'))"),
    'keyless Ads enablement',
  );
  evaluate = await open();
  check(
    'keyless filtering persists after reopening options',
    await evaluate(
      "Boolean(document.querySelector('#pause-filtering:enabled'))",
    ),
  );
  await evaluate("document.querySelector('#pause-filtering').click()");
  await until(
    () =>
      evaluate("Boolean(document.querySelector('#resume-local-ads:enabled'))"),
    'keyless Ads pause',
  );
  await evaluate("document.querySelector('#resume-local-ads').click()");
  await until(
    () =>
      evaluate("Boolean(document.querySelector('#pause-filtering:enabled'))"),
    'keyless Ads resume',
  );
  check(
    'keyless resume needs no selected provider',
    await evaluate(
      "document.querySelector('#provider-title + p + form select').value === ''",
    ),
  );
  await evaluate("document.querySelector('#pause-filtering').click()");
  await until(
    () =>
      evaluate("Boolean(document.querySelector('#resume-local-ads:enabled'))"),
    'paused before preference test',
  );
  await evaluate(`(() => {
    const select = document.querySelector('.ci-category select');
    select.value = 'hide';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(
    () =>
      evaluate(
        "document.querySelector('.ci-category').closest('form').querySelector('button[type=submit]:enabled') !== null",
      ),
    'save available',
  );
  await evaluate(
    "document.querySelector('.ci-category').closest('form').requestSubmit()",
  );
  await until(
    () =>
      evaluate(
        "[...document.querySelectorAll('.ci-feedback')].some(status => status.textContent.includes('Rules and limits saved'))",
      ),
    'settings saved',
  );
  evaluate = await open();
  check(
    'saved rule survives reopening settings',
    (await evaluate(selection)) === 'hide',
  );
  if (upgrade) {
    await evaluate(history);
    await upgrade();
    evaluate = await open();
    check(
      'saved rule survives same-ID higher-version update',
      (await evaluate(selection)) === 'hide',
    );
    const status = await evaluate(recoveryStatus);
    check(
      'same-ID update reads compact usage and preserves the paused state',
      status.used === 257 &&
        status.enabled === false &&
        status.consent === false &&
        status.provider === null,
    );
  }
  const dataSection =
    "document.getElementById('data-title').closest('section')";
  await evaluate(
    `${dataSection}.querySelector('input[type=checkbox]').click()`,
  );
  await until(
    () =>
      evaluate(
        `${dataSection}.querySelector('button.ci-danger:enabled') !== null`,
      ),
    'clear confirmed',
  );
  await evaluate(`${dataSection}.querySelector('button.ci-danger').click()`);
  await until(
    () =>
      evaluate(
        "[...document.querySelectorAll('.ci-feedback')].some(status => status.textContent.includes('Local extension data cleared'))",
      ),
    'settings cleared',
  );
  evaluate = await open();
  check(
    'confirmed reset persists across reopening',
    (await evaluate(selection)) === 'show',
  );
  if (upgrade) {
    const status = await evaluate(recoveryStatus);
    check(
      'confirmed reset removes compact usage',
      status.used === 0 && status.enabled === false,
    );
  }
}
