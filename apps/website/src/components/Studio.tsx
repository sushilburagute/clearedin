import type { DemoPolicy } from '../demo-policy';
import { studioRules, studioOutcome } from '../studio';
import { Icon } from './Icon';

interface StudioPost {
  id: string;
  text: string;
  author: string;
  role: string;
  policy: DemoPolicy;
}

export interface StudioProps {
  posts: StudioPost[];
  image: { src: string; srcSet: string; sizes: string };
}

export function Studio({ posts, image }: StudioProps) {
  const hiddenRules = new Set<string>(
    studioRules.filter((rule) => rule.initial).map((rule) => rule.id),
  );
  const examples = posts.map((post) => ({
    post,
    initial: studioOutcome(post.policy, hiddenRules),
  }));

  return (
    <div className="studio">
      <header className="intro">
        <h1>A LinkedIn feed worth reading.</h1>
        <p>
          Hide ads and engagement bait. Keep job openings, referrals, and
          technical posts in view.
        </p>
        <div className="hero-actions">
          <a className="btn btn-primary" href="/docs/">
            Set up ClearedIn <Icon name="arrow" size={17} />
          </a>
          <a className="text-action" href="/demo/">
            Try all rules
          </a>
        </div>
        <p className="availability">
          Development preview for Chrome and Firefox. Hide labeled ads locally
          without a key. Other Hide rules need your own provider key and may
          incur charges.
        </p>
      </header>
      <section className="workbench" aria-labelledby="studio">
        <div className="sample-header">
          <h2 id="studio" tabIndex={-1}>
            Sample feed
          </h2>
          <p>Fictional posts. No account or key needed.</p>
          <div
            className="sample-filters"
            role="group"
            aria-label="Sample feed filters"
          >
            {studioRules.map(({ id, label, initial }) => (
              <button
                key={id}
                type="button"
                data-rule={id}
                aria-pressed={initial}
                disabled
              >
                <span className="filter-switch" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <noscript>
            <p className="notice">Enable JavaScript to try the filters.</p>
          </noscript>
        </div>
        <div className="sample-stream">
          <p className="sample-status" role="status">
            {examples.filter(({ initial }) => initial.hidden).length} of{' '}
            {posts.length} posts hidden
          </p>
          <div className="feed-posts">
            {examples.map(({ post, initial }) => (
              <article
                key={post.id}
                id={'sample-' + post.id}
                tabIndex={-1}
                aria-label={post.author}
                aria-describedby={
                  initial.hidden ? 'note-' + post.id : undefined
                }
                className="sample-post"
                data-policy={JSON.stringify(post.policy)}
              >
                <div className="hidden-row" hidden={!initial.hidden}>
                  <Icon name="hide" size={18} />
                  <span id={'note-' + post.id} data-reason>
                    {initial.message}
                  </span>
                  <button
                    type="button"
                    className="link"
                    data-reveal
                    disabled
                    aria-label={'Show post from ' + post.author}
                  >
                    Show post
                  </button>
                </div>
                {initial.hidden && (
                  <noscript>
                    <details className="original-post">
                      <summary>Read the original post</summary>
                      <p>{post.text}</p>
                    </details>
                  </noscript>
                )}
                <div className="post-content" hidden={initial.hidden}>
                  <div className="post-top">
                    <span className="post-avatar" aria-hidden="true">
                      {post.author
                        .split(' ')
                        .map((name) => name[0])
                        .join('')}
                    </span>
                    <div>
                      <h3>{post.author}</h3>
                      <span className="post-kind">{post.role}</span>
                    </div>
                  </div>
                  {post.id === 'job-referral' && (
                    <div className="recruit-image">
                      <div>
                        <span>Open role</span>
                        <strong>Backend engineer</strong>
                      </div>
                      <img
                        src={image.src}
                        srcSet={image.srcSet}
                        sizes={image.sizes}
                        alt=""
                        width="960"
                        height="641"
                        loading="eager"
                        decoding="async"
                        fetchPriority="low"
                      />
                    </div>
                  )}
                  <p className="post-text">{post.text}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
