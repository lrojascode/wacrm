import { ImageResponse } from 'next/og';
import { getTranslations } from 'next-intl/server';
import { DEFAULT_BRAND_TITLE } from '@/lib/branding/brand';
import { PREVIEW_IMAGE } from '@/lib/branding/preview';

// What a chat shows next to a link of this app. It opens without a session,
// so it names no company: the generic mark and what the app is for.

export const alt = PREVIEW_IMAGE.alt;
export const size = {
  width: PREVIEW_IMAGE.width,
  height: PREVIEW_IMAGE.height,
};
export const contentType = PREVIEW_IMAGE.type;

export default async function Image() {
  const t = await getTranslations('Ui.share');
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: 96,
        // --background and --foreground of the dark mode.
        background: '#05070b',
        color: '#fafafa',
      }}
    >
      <div
        style={{
          width: 136,
          height: 136,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#7c3aed',
          borderRadius: 32,
        }}
      >
        <svg
          width="76"
          height="76"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </div>
      <div style={{ marginTop: 48, fontSize: 96, letterSpacing: -3 }}>
        {DEFAULT_BRAND_TITLE}
      </div>
      <div style={{ marginTop: 12, fontSize: 40, color: '#9a9ea6' }}>
        {t('tagline')}
      </div>
    </div>,
    size
  );
}
