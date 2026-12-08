import type { DemoPolicy } from './demo-policy';

export const studioRules = [
  { id: 'sponsored', label: 'Hide ads', initial: false },
  { id: 'engagement_bait', label: 'Hide engagement bait', initial: true },
] as const;

export function studioOutcome(
  policy: DemoPolicy,
  hiddenRules: ReadonlySet<string>,
) {
  const key = policy.categories
    .map((id) => (hiddenRules.has(id) ? 'hide' : 'show'))
    .join('/');
  return policy.outcomes[key]!;
}

export function mountStudio(document: Document) {
  const status = document.querySelector<HTMLElement>('.sample-status')!;
  const controls = [
    ...document.querySelectorAll<HTMLButtonElement>('[data-rule]'),
  ];
  const hiddenRules = new Set(
    controls
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.rule!),
  );
  const posts = [
    ...document.querySelectorAll<HTMLElement>('.sample-post[data-policy]'),
  ].map((element) => ({
    element,
    policy: JSON.parse(element.dataset.policy!) as DemoPolicy,
    content: element.querySelector<HTMLElement>('.post-content')!,
    placeholder: element.querySelector<HTMLElement>('.hidden-row')!,
    reason: element.querySelector<HTMLElement>('[data-reason]')!,
    reveal: element.querySelector<HTMLButtonElement>('[data-reveal]')!,
  }));
  const revealed = new Set<HTMLElement>();

  function render() {
    let hidden = 0;
    for (const { element, policy, content, placeholder, reason } of posts) {
      const outcome = studioOutcome(policy, hiddenRules);
      const collapsed = outcome.hidden && !revealed.has(element);
      content.hidden = collapsed;
      placeholder.hidden = !collapsed;
      reason.textContent = outcome.message;
      if (collapsed) {
        hidden++;
        element.setAttribute('aria-describedby', reason.id);
      } else {
        element.removeAttribute('aria-describedby');
      }
    }
    status.textContent = `${hidden} of ${posts.length} posts hidden`;
  }

  for (const control of controls) {
    control.disabled = false;
    control.addEventListener('click', () => {
      const id = control.dataset.rule!;
      if (hiddenRules.has(id)) hiddenRules.delete(id);
      else hiddenRules.add(id);
      control.setAttribute('aria-pressed', String(hiddenRules.has(id)));
      for (const { element, policy } of posts) {
        if (policy.categories.some((category) => category === id)) {
          revealed.delete(element);
        }
      }
      render();
    });
  }

  for (const { element, reveal } of posts) {
    reveal.disabled = false;
    reveal.addEventListener('click', () => {
      revealed.add(element);
      render();
      element.focus();
    });
  }
}
