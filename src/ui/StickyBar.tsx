// Sticky bottom bar for small screens (< 840px on /book). Safe-area insets; static on short screens.
import type { ReactNode } from 'react';

export function StickyBar({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div className={`ui-sticky-bar${className ? ` ${className}` : ''}`} role={label ? 'region' : undefined} aria-label={label}>
      {children}
    </div>
  );
}
