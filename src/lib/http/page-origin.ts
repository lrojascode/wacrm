import { headers } from 'next/headers';
import { resolveRequestOrigin } from './base-url';

/** The address in NEXT_PUBLIC_SITE_URL, if it is one. */
export function configuredOrigin(): URL | undefined {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() ?? '');
  } catch {
    return undefined;
  }
}

/** The address of this installation as the visitor sees it. Makes the page dynamic. */
export async function pageOrigin(): Promise<URL | undefined> {
  const configured = configuredOrigin();
  if (configured) return configured;
  const origin = resolveRequestOrigin(
    new Request('http://localhost', { headers: await headers() }),
    { fallback: '', logContext: 'page-origin' }
  );
  try {
    return new URL(origin);
  } catch {
    return undefined;
  }
}
