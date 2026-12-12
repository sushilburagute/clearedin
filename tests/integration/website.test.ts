import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { describe, expect, it, vi } from 'vitest';
import { mountDemo } from '../../apps/website/src/demo';
import { mountStudio } from '../../apps/website/src/studio';

describe('built website synthetic demo', () => {
  it('keeps the filter thumb distinct from its track in both forced-color states', async () => {
    const css = await readFile('apps/website/src/styles/site.css', 'utf8');
    const forced = css.split('@media (forced-colors: active)')[1];
    expect(forced).toMatch(
      /\.filter-switch::after\s*\{\s*forced-color-adjust: none;/,
    );
    expect(forced).toMatch(
      /\.filter-switch::after\s*\{\s*background: ButtonText;/,
    );
    expect(forced).toMatch(
      /\[aria-pressed='true'\] \.filter-switch::after\s*\{\s*background: HighlightText;/,
    );
    expect(forced).toContain('background: Highlight;');
    expect(forced).toContain('background: ButtonFace;');
  });
  it('toggles each sample filter independently and reveals a single post', async () => {
    const html = await readFile('apps/website/dist/index.html', 'utf8');
    const { document } = parseHTML(html);
    const adFilter = document.querySelector<HTMLButtonElement>(
      '[data-rule="sponsored"]',
    )!;
    const baitFilter = document.querySelector<HTMLButtonElement>(
      '[data-rule="engagement_bait"]',
    )!;
    const ad = document.querySelector<HTMLElement>('#sample-sponsored')!;
    const adContent = ad.querySelector<HTMLElement>('.post-content')!;
    const baitContent = document.querySelector<HTMLElement>(
      '#sample-engagement-bait .post-content',
    )!;
    const status = document.querySelector('.sample-status')!;

    mountStudio(document);
    expect(adFilter.disabled).toBe(false);
    expect(adContent.hidden).toBe(false);
    expect(baitContent.hidden).toBe(true);

    adFilter.click();
    expect(adFilter.getAttribute('aria-pressed')).toBe('true');
    expect(adContent.hidden).toBe(true);
    expect(status.textContent).toBe('2 of 3 posts hidden');

    ad.querySelector<HTMLButtonElement>('[data-reveal]')!.click();
    expect(adContent.hidden).toBe(false);
    expect(baitContent.hidden).toBe(true);
    expect(adFilter.getAttribute('aria-pressed')).toBe('true');
    expect(status.textContent).toBe('1 of 3 posts hidden');

    baitFilter.click();
    expect(baitContent.hidden).toBe(false);
    expect(status.textContent).toBe('0 of 3 posts hidden');
    adFilter.click();
    adFilter.click();
    expect(adContent.hidden).toBe(true);
  });

  it('hides, protects, reveals, pauses and resets without any network request', async () => {
    const html = await readFile('apps/website/dist/demo/index.html', 'utf8');
    const { document, window } = parseHTML(html);
    const network = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('network forbidden'));
    try {
      const pause = document.querySelector<HTMLButtonElement>('#pause')!;
      const reset = document.querySelector<HTMLButtonElement>('#reset')!;
      const rules = [
        ...document.querySelectorAll<HTMLSelectElement>('[data-category]'),
      ];
      expect(
        [pause, reset, ...rules].every((control) => control.disabled),
      ).toBe(true);
      // Moving a sample must preserve its own classification and rule text.
      const sponsored =
        document.querySelector<HTMLElement>('[data-sponsored]')!;
      sponsored.parentElement!.insertBefore(
        sponsored,
        document.querySelector('[data-fixture]'),
      );
      mountDemo(document);
      expect(
        [pause, reset, ...rules].every((control) => !control.disabled),
      ).toBe(true);
      expect(sponsored.querySelector('[data-reason]')!.textContent).toContain(
        'Sponsored posts',
      );
      expect(
        document.querySelector('[data-fixture="ambiguous"] [data-reason]')!
          .textContent,
      ).toContain('ambiguous');
      function select(category: string, value: string) {
        const node = document.querySelector<HTMLSelectElement>(
          `[data-category="${category}"]`,
        )!;
        for (const option of node.querySelectorAll('option'))
          option.removeAttribute('selected');
        node
          .querySelector(`option[value="${value}"]`)!
          .setAttribute('selected', '');
        node.dispatchEvent(new window.Event('change'));
      }
      for (const rule of rules) {
        const category = rule.dataset.category!;
        const panel = document.getElementById('result-' + category)!;
        expect(panel.hidden).toBe(true);
        select(category, 'hide');
        const affected = document.querySelectorAll<HTMLElement>(
          '[data-body][hidden]',
        );
        expect(
          affected.length,
          `A sample should demonstrate ${category}`,
        ).toBeGreaterThan(0);
        expect(document.querySelector('#feed-jump')!.getAttribute('href')).toBe(
          `#${affected[0]!.parentElement!.id}`,
        );
        expect(panel.hidden).toBe(false);
        expect(rule.getAttribute('aria-describedby')?.split(' ')).toContain(
          panel.id,
        );
        expect(panel.querySelector('a')!.getAttribute('href')).toBe(
          `#${affected[0]!.parentElement!.id}`,
        );
        expect(panel.textContent).toContain('Hidden by');
        select(category, 'always_show');
        expect(panel.textContent).toContain('Always show');
        for (const body of affected) {
          expect(body.hidden).toBe(false);
          expect(
            body.parentElement!.querySelector('[data-reason]')!.textContent,
          ).toContain('Always show');
        }
        select(category, 'show');
      }
      const bait = document.querySelector('[data-fixture="engagement-bait"]')!;
      const body = bait.querySelector<HTMLElement>('[data-body]')!;
      select('sponsored', 'hide');
      expect(sponsored.querySelector<HTMLElement>('[data-body]')!.hidden).toBe(
        true,
      );
      select('engagement_bait', 'hide');
      expect(body.hidden).toBe(true);
      const reveal = bait.querySelector<HTMLButtonElement>('button')!;
      const reason = bait.querySelector<HTMLElement>('[data-reason]')!;
      expect(bait.getAttribute('aria-describedby')).toBe(reason.id);
      expect(reveal.getAttribute('aria-describedby')!.split(' ')).toContain(
        reason.id,
      );
      expect(reason.textContent).toContain('Engagement bait');
      reveal.click();
      expect(body.hidden).toBe(false);
      expect(reason.textContent).toContain('Revealed');
      expect(
        document.querySelector('#result-engagement_bait')!.textContent,
      ).toContain('Revealed');
      select('product_launch', 'hide');
      const launch = document.querySelector(
        '[data-fixture="technical-launch"] [data-body]',
      ) as HTMLElement;
      expect(launch.hidden).toBe(true);
      select('technical_content', 'always_show');
      expect(launch.hidden).toBe(false);
      expect(
        document.querySelector('#result-product_launch')!.textContent,
      ).toContain('Always show');
      select('motivational_story', 'hide');
      pause.click();
      expect(pause.textContent).toBe('Resume demo');
      expect(
        document.querySelector('#result-sponsored')!.textContent,
      ).toContain('paused');
      expect(
        [...document.querySelectorAll<HTMLElement>('[data-body]')].every(
          (node) => !node.hidden,
        ),
      ).toBe(true);
      pause.click();
      expect(sponsored.querySelector<HTMLElement>('[data-body]')!.hidden).toBe(
        true,
      );
      reset.click();
      expect(document.querySelector('.rule-result:not([hidden])')).toBeNull();
      expect(
        rules.every(
          (rule) =>
            rule.getAttribute('aria-describedby') ===
            'help-' + rule.dataset.category,
        ),
      ).toBe(true);
      expect(rules.every((rule) => rule.value === 'show')).toBe(true);
      expect(pause.textContent).toBe('Pause demo');
      expect(document.querySelector('#demo-status')!.textContent).toContain(
        '0 of 14',
      );
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });
});
