// Skeleton rules (docs/ux-guidelines.md §7): appear only after 300 ms, then stay at least 500 ms;
// grey (never "free" green); aria-hidden, with aria-busy on the section and a role="status" message.
import { useEffect, useRef, useState, type CSSProperties } from 'react';

export const SKELETON_DELAY_MS = 300;
export const SKELETON_MIN_MS = 500;

/**
 * Returns whether the skeleton should be visible for a `loading` flag.
 * - shown only when loading lasts longer than 300 ms
 * - once shown, kept for at least 500 ms
 */
export function useDelayedSkeleton(loading: boolean): boolean {
  const [visible, setVisible] = useState(false);
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (loading) {
      if (!visible) {
        timer = setTimeout(() => {
          shownAt.current = performance.now();
          setVisible(true);
        }, SKELETON_DELAY_MS);
      }
    } else if (visible) {
      const elapsed = performance.now() - (shownAt.current ?? 0);
      const wait = Math.max(0, SKELETON_MIN_MS - elapsed);
      timer = setTimeout(() => {
        shownAt.current = null;
        setVisible(false);
      }, wait);
    }
    return () => { if (timer) clearTimeout(timer); };
  }, [loading, visible]);
  return visible;
}

export function Skeleton({ count = 1, minHeight, className, style }: { count?: number; minHeight?: string; className?: string; style?: CSSProperties }) {
  const items = Array.from({ length: count }, (_, i) => i);
  return (
    <>
      {items.map((i) => (
        <div key={i} className={`sk${className ? ` ${className}` : ''}`} aria-hidden="true" style={minHeight ? { ...style, minHeight } : style} />
      ))}
    </>
  );
}

/** Screen-reader loading message for a section that is aria-busy. */
export function LoadingStatus({ text }: { text: string }) {
  return <p className="u-sr" role="status">{text}</p>;
}
