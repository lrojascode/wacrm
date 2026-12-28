'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { mediaState, type MediaState } from '@/lib/media/media-state';

/** Why the file at `url` is gone, once `check` finds out after a failed load. */
export function useMediaGone(url: string) {
  const [gone, setGone] = useState<{ url: string; state: MediaState } | null>(
    null
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const check = useCallback(() => {
    void mediaState(url).then((state) => {
      if (state && mounted.current) setGone({ url, state });
    });
  }, [url]);
  return [gone?.url === url ? gone.state : null, check] as const;
}
