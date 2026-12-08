import type { ReactNode } from 'react';

export function Brand() {
  return (
    <a className="brand" href="/" aria-label="ClearedIn home">
      <img src="/mark.svg" alt="" width="28" height="28" />
      ClearedIn
    </a>
  );
}

export function Frame({
  path,
  children,
}: {
  path: string;
  children: ReactNode;
}) {
  const links = [
    ['/demo/', 'Demo'],
    ['/docs/', 'Docs'],
  ] as const;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="header">
        <div className="container header-inner">
          <Brand />
          <nav aria-label="Main navigation">
            {links.map(([href, label]) => (
              <a
                key={href}
                href={href}
                aria-current={path === href ? 'page' : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main id="main" className="container" tabIndex={-1}>
        {children}
      </main>
      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <Brand />
            <p>Public demo with fictional posts. Independent of LinkedIn.</p>
          </div>
          <nav aria-label="More information">
            <a href="/docs/">Docs</a>
            <a href="/privacy/">Privacy</a>
            <a href="/support/">Support</a>
            <a href="/privacy/#analytics">Analytics settings</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
