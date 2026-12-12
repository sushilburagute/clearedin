import type { DemoPolicy } from './demo-policy';

export function mountDemo(document: Document) {
  const selects = [
    ...document.querySelectorAll<HTMLSelectElement>('[data-category]'),
  ];
  const controls = new Map(
    selects.map((select) => [select.dataset.category!, select]),
  );
  const posts = [...document.querySelectorAll<HTMLElement>('.demo-post')].map(
    (post) => ({
      post,
      policy: JSON.parse(post.dataset.policy!) as DemoPolicy,
      body: post.querySelector<HTMLElement>('[data-body]')!,
      button: post.querySelector<HTMLButtonElement>('[data-reveal]')!,
      reason: post.querySelector<HTMLElement>('[data-reason]')!,
    }),
  );
  const pause = document.querySelector<HTMLButtonElement>('#pause')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset')!;
  const status = document.querySelector<HTMLElement>('#demo-status')!;
  const feedJump = document.querySelector<HTMLAnchorElement>('#feed-jump')!;
  const revealed = new Set<Element>();
  const examples = selects.map((select) => {
    const id = select.dataset.category!;
    const panel = document.getElementById('result-' + id)!;
    const matches = [];
    for (const { policy, post, reason } of posts) {
      if (!policy.categories.some((category) => category === id)) continue;
      const outcome = document.createElement('span');
      const link = document.createElement('a');
      link.href = '#' + post.id;
      link.textContent = post.querySelector('h3')!.textContent;
      panel.append(outcome, link);
      matches.push({ reason, outcome });
    }
    return { select, panel, matches };
  });
  let lastChanged: HTMLSelectElement | undefined;
  let paused = false;

  function render() {
    let hidden = 0;
    let firstHidden: HTMLElement | undefined;
    for (const { post, policy, body, button, reason } of posts) {
      const key = policy.categories
        .map((id) => controls.get(id)!.value)
        .join('/');
      const decision = paused
        ? policy.paused
        : revealed.has(post)
          ? policy.revealed
          : policy.outcomes[key]!;
      body.hidden = decision.hidden;
      button.hidden = !decision.hidden;
      reason.textContent = decision.message;
      if (decision.hidden) {
        hidden++;
        firstHidden ??= post;
      }
    }
    for (const { select, panel, matches } of examples) {
      panel.hidden = select.value === 'show' && select !== lastChanged;
      const help = 'help-' + select.dataset.category;
      select.setAttribute(
        'aria-describedby',
        panel.hidden ? help : help + ' ' + panel.id,
      );
      if (panel.hidden) continue;
      // One matching post can be revealed while another remains hidden.
      for (const { reason, outcome } of matches)
        outcome.textContent = reason.textContent;
    }
    pause.textContent = paused ? 'Resume demo' : 'Pause demo';
    status.textContent = paused
      ? 'Paused. All posts are visible.'
      : `${hidden} of ${posts.length} posts hidden.`;
    feedJump.href = firstHidden ? `#${firstHidden.id}` : '#demo-feed';
    feedJump.textContent = firstHidden ? 'First hidden post' : 'Sample feed';
  }

  function resetDemo() {
    revealed.clear();
    lastChanged = undefined;
    paused = false;
    for (const select of selects) {
      select.querySelector<HTMLOptionElement>(
        'option[value="show"]',
      )!.selected = true;
    }
    render();
  }

  for (const select of selects)
    select.addEventListener('change', () => {
      lastChanged = select;
      render();
    });
  for (const { post, button } of posts) {
    button.addEventListener('click', () => {
      revealed.add(post);
      render();
      post.focus();
    });
  }
  pause.addEventListener('click', () => {
    paused = !paused;
    render();
  });
  reset.addEventListener('click', resetDemo);
  resetDemo();
  for (const control of [pause, reset, ...selects]) control.disabled = false;
}
