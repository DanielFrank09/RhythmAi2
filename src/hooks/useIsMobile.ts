import { useState, useEffect } from 'react';

const MOBILE_BREAKPOINT = 768;

/**
 * Returns `true` when the viewport width is below 768px.
 * Listens for resize and orientation‑change events so the value stays current.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth < MOBILE_BREAKPOINT,
  );

  useEffect(() => {
    // Use matchMedia for efficient, debounce-free breakpoint tracking
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);

    const handler = (e: MediaQueryListEvent | MediaQueryList) => {
      setIsMobile(e.matches);
    };

    // Set initial state from the query (handles SSR → client hydration)
    handler(mql);

    // Modern browsers
    mql.addEventListener('change', handler as (e: MediaQueryListEvent) => void);

    return () => {
      mql.removeEventListener('change', handler as (e: MediaQueryListEvent) => void);
    };
  }, []);

  return isMobile;
}
