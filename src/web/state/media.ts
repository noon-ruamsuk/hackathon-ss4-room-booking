// Media query hook (breakpoints from docs/ux-guidelines.md: 600 / 840 / 1024 / 1200).
import { useCallback, useSyncExternalStore } from 'react';

export const BP = { sm: 600, md: 840, lg: 1024, xl: 1200 } as const;

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((cb: () => void) => {
    const m = window.matchMedia(query);
    m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export function useMinWidth(px: number): boolean {
  return useMediaQuery(`(min-width: ${px}px)`);
}
