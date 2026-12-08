import { pages } from '../content';

const documentation = {
  'how-it-works': ['/docs/filtering/', 'Read the filtering guide'],
  install: ['/docs/', 'Open the installation guide'],
  setup: ['/docs/api-keys/', 'Read the API key guide'],
  privacy: ['/docs/api-keys/', 'Read about API key storage'],
  support: ['/docs/troubleshooting/', 'Open the troubleshooting guide'],
  changelog: ['/docs/', 'Open the docs'],
} as const;

export function Guide({
  page,
  production,
}: {
  page: (typeof pages)[number];
  production: boolean;
}) {
  const faq = page.slug === 'support';
  const [docsHref, docsLabel] = documentation[page.slug];
  return (
    <div className="guide-layout">
      <article className="guide">
        <header className="guide-intro">
          <h1>{page.title}</h1>
          <p>{page.description}</p>
          {page.slug === 'install' && (
            <div className="guide-actions">
              <a
                className="btn btn-primary"
                href="https://github.com/sushilburagute/clearedin/tree/main/apps/extension"
              >
                View extension source
              </a>
              <a
                className="btn btn-outline"
                href="https://github.com/sushilburagute/clearedin/archive/refs/heads/main.zip"
              >
                Download source ZIP
              </a>
            </div>
          )}
          {(faq || page.slug === 'privacy') && (
            <p>
              {faq ? 'For help, email ' : 'For privacy questions, email '}
              <a href="mailto:support@sush.dev">support@sush.dev</a> or send a
              direct message to{' '}
              <a href="https://x.com/sush_dev">@sush_dev on X</a>.
            </p>
          )}
        </header>
        <div className="guide-sections">
          {page.slug === 'privacy' && (
            <section aria-labelledby="analytics">
              <h2 id="analytics" tabIndex={-1}>
                Website analytics
              </h2>
              {production ? (
                <>
                  <p>
                    Analytics are optional. If you allow them, Google Tag
                    Manager loads Google Analytics to measure visits. Google can
                    receive your browser information and the pages you visit,
                    and may set cookies.
                  </p>
                  <p>
                    Your browser remembers this setting for this site. You can
                    turn analytics off here at any time.
                  </p>
                  <button
                    id="analytics-toggle"
                    className="btn btn-outline"
                    type="button"
                    hidden
                  >
                    Allow Google Analytics
                  </button>
                  <p id="analytics-status" role="status">
                    Analytics are off.
                  </p>
                </>
              ) : (
                <p>
                  Analytics are off on this build. Only the production website
                  offers opt-in analytics.
                </p>
              )}
            </section>
          )}
          {page.sections.map((section) =>
            faq ? (
              <details key={section.title}>
                <summary>{section.title}</summary>
                {section.paragraphs.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </details>
            ) : (
              <section key={section.title}>
                <h2>{section.title}</h2>
                {section.paragraphs.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </section>
            ),
          )}
        </div>
        <a className="text-action" href={docsHref}>
          {docsLabel}
        </a>
      </article>
    </div>
  );
}
export function MissingPage() {
  return (
    <div className="missing">
      <h1>Page not found</h1>
      <p>Try the sample feed or browse the docs.</p>
      <a className="btn btn-primary" href="/#studio">
        Back to sample feed
      </a>
    </div>
  );
}
