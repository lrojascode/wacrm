// ============================================================
// /join/[token] layout — minimal full-bleed dark shell.
//
// The route group sits outside both `(auth)` and `(dashboard)`
// because it's hybrid: the page must render for anonymous
// visitors (to show "Sign up to join Acme") *and* for signed-in
// users (to show "Accept invite"). Reusing `(auth)`'s layout
// would funnel signed-in users through the proxy's auth-
// page redirect; reusing `(dashboard)` would funnel anonymous
// visitors through its login redirect. A dedicated layout
// avoids both.
//
// Styling matches the login / signup pages — centered card on a
// slate-950 background — so the join experience feels like a
// natural step in the auth funnel rather than a foreign page.
//
// Referrer-Policy: no-referrer
//   The plaintext invite token lives in the URL path. Without
//   this header, any externally-loaded resource (third-party
//   font, CDN script, image) would receive the full join URL in
//   its `Referer` header. The /join page doesn't currently load
//   anything external, but `Referrer-Policy: no-referrer` is a
//   cheap belt-and-braces guard against future regressions
//   accidentally leaking tokens. Per Next.js 16's `metadata`
//   export, this surfaces as `<meta name="referrer" content="no-referrer">`.
// ============================================================

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_BRAND_TITLE } from '@/lib/branding/brand';
import { pageOrigin } from '@/lib/http/page-origin';
import { PREVIEW_IMAGE } from '@/lib/branding/preview';
import { pageTitle } from '@/components/layout/route-messages';

const access: Metadata = {
  referrer: 'no-referrer',
  // Belt-and-braces against an invite URL ending up in search
  // results if a join page is ever crawled.
  robots: { index: false, follow: false },
};

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...access,
    // Invitations are sent by chat: their preview has to work whatever the
    // address of this installation is.
    metadataBase: await pageOrigin(),
    openGraph: {
      type: 'website',
      siteName: DEFAULT_BRAND_TITLE,
      images: [PREVIEW_IMAGE],
    },
    ...(await pageTitle('Ui.titles.join')()),
  };
}

export default function JoinLayout({ children }: { children: ReactNode }) {
  return (
    <main className="bg-background flex min-h-screen items-center justify-center px-4">
      {children}
    </main>
  );
}
