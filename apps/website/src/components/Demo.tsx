import {
  CATEGORY_DEFINITIONS,
  CATEGORY_DEFINITION_BY_ID,
  type CategoryDefinition,
} from '@clearedin/taxonomy';
import { SYNTHETIC_FIXTURES } from '@clearedin/test-fixtures/fake-classifier';
import { Icon } from './Icon';
import type { DemoPolicy } from '../demo-policy';

const titles: Partial<Record<string, string>> = {
  'job-referral': 'Job opening with a referral',
  'technical-launch': 'Compiler release',
  'motivational-story': 'Lessons from a missed flight',
  'engagement-bait': 'Comment for the swipe file',
  other: 'Office cactus update',
  ambiguous: 'A vague teaser',
  partial: 'An incomplete project update',
  'unsupported-language': 'A post outside the language coverage',
  refused: 'A declined classification',
  injection: 'A post with embedded instructions',
  'career-workshop': 'Interview practice workshop',
  'industry-news': 'New interoperability standard',
  'consulting-milestone': 'A consulting offer',
};

function CategoryRule({ category }: { category: CategoryDefinition }) {
  return (
    <div className="quick-rule">
      <label htmlFor={'rule-' + category.id}>{category.label}</label>
      <select
        id={'rule-' + category.id}
        data-category={category.id}
        aria-describedby={'help-' + category.id}
        disabled
      >
        <option value="show">Show normally</option>
        <option value="hide">Hide</option>
        <option value="always_show">Always show</option>
      </select>
      <small id={'help-' + category.id}>{category.definition}</small>
      <div className="rule-result" id={'result-' + category.id} hidden />
    </div>
  );
}

export function Demo({
  policies,
}: {
  policies: ReadonlyMap<string, DemoPolicy>;
}) {
  const featured = ['sponsored', 'job_posting', 'referral'] as const;
  const otherRules = CATEGORY_DEFINITIONS.filter(
    (category) => !featured.some((id) => id === category.id),
  );
  const posts = [
    ...SYNTHETIC_FIXTURES.map((f) => ({
      id: f.id,
      title: titles[f.id] ?? f.id.replaceAll('-', ' '),
      body: f.text.replace('[Synthetic example] ', ''),
    })),
    {
      id: 'sponsored',
      title: 'Sponsored course',
      body: 'Sponsored: Explore our imaginary developer course.',
    },
  ];
  return (
    <div className="full-demo">
      <header className="demo-intro">
        <h1>Try your feed rules</h1>
        <p>
          Set a rule to see how it changes the sample feed. Your choices reset
          when you reload.
        </p>
      </header>
      <noscript>
        <p className="notice">
          Enable JavaScript to change rules. All sample posts remain visible.
        </p>
      </noscript>
      <div className="demo-layout">
        <section className="demo-controls panel" aria-labelledby="demo-rules">
          <h2 id="demo-rules" tabIndex={-1}>
            Category rules
          </h2>
          <p>
            Always show protects a post even when another rule would hide it.
          </p>
          {featured.map((id) => (
            <CategoryRule category={CATEGORY_DEFINITION_BY_ID[id]} key={id} />
          ))}
          <div className="demo-toolbar">
            <p id="demo-status" role="status">
              All posts start visible.
            </p>
            <a id="feed-jump" href="#demo-feed">
              Sample feed
            </a>
            <div className="toolbar-buttons">
              <button
                id="pause"
                className="btn btn-outline"
                type="button"
                disabled
              >
                Pause demo
              </button>
              <button
                id="reset"
                className="btn btn-outline"
                type="button"
                disabled
              >
                Reset demo
              </button>
            </div>
          </div>
          <details className="other-rules">
            <summary>More categories</summary>
            {otherRules.map((c) => (
              <CategoryRule category={c} key={c.id} />
            ))}
          </details>
          <p className="demo-setup">
            <a href="/docs/">Set up the extension</a> to hide labeled ads
            without a key. Other Hide rules need a provider key and may incur
            charges.
          </p>
        </section>
        <section aria-labelledby="demo-feed" className="full-feed">
          <div className="feed-line">
            <h2 id="demo-feed" tabIndex={-1}>
              Sample feed
            </h2>
            <a className="feed-shortcut" href="#demo-rules">
              Back to category rules
            </a>
          </div>
          <p className="section-intro">
            Fictional posts with preset categories.
          </p>
          {posts.map((post) => (
            <article
              className="demo-post panel"
              key={post.id}
              id={'post-' + post.id}
              tabIndex={-1}
              data-fixture={post.id === 'sponsored' ? undefined : post.id}
              data-sponsored={post.id === 'sponsored' ? '' : undefined}
              data-policy={JSON.stringify(policies.get(post.id))}
              aria-labelledby={'title-' + post.id}
              aria-describedby={'reason-' + post.id}
            >
              <div className="post-top">
                <span className="post-avatar">
                  <Icon name="feed" />
                </span>
                <h3 id={'title-' + post.id}>{post.title}</h3>
              </div>
              <p data-body>{post.body}</p>
              <span id={'reason-' + post.id} data-reason>
                Visible
              </span>
              <button
                className="link"
                type="button"
                data-reveal
                aria-label={`Show this post — ${post.title}`}
                aria-describedby={`reason-${post.id}`}
                hidden
              >
                Show this post
              </button>
            </article>
          ))}
          <a href="#demo-rules">Back to category rules</a>
        </section>
      </div>
    </div>
  );
}
