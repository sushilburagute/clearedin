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
    await upgrade();
    evaluate = await open();
    check(
      'saved rule survives same-ID higher-version update',
      (await evaluate(selection)) === 'hide',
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
}
