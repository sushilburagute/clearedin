import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { source } from '../lib/source';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://clearedin.sush.dev'),
  title: { default: 'ClearedIn Docs', template: '%s | ClearedIn Docs' },
  robots:
    process.env.VERCEL_ENV === 'production' ? undefined : { index: false },
  icons: { icon: '/favicon.png' },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col">
        <RootProvider theme={{ enabled: false }} search={{ enabled: false }}>
          <DocsLayout
            tree={source.getPageTree()}
            nav={{ title: 'ClearedIn Docs', url: '/' }}
            themeSwitch={{ enabled: false }}
            links={[
              {
                type: 'custom',
                children: (
                  <a
                    href="/"
                    className="text-sm text-fd-muted-foreground hover:text-fd-foreground"
                  >
                    Back to ClearedIn
                  </a>
                ),
              },
            ]}
          >
            {children}
          </DocsLayout>
        </RootProvider>
      </body>
    </html>
  );
}
