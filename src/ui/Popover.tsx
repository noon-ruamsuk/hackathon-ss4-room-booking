// Non-modal popover placed right after its trigger in the DOM (so Tab order continues naturally).
// >= 600px: 380px panel under the trigger; < 600px: full-screen sheet. Esc closes and returns focus to
// the trigger; a click outside closes without moving focus (docs/ux-flows.md §2.4 NotificationPanel).
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

export function Popover({
  open, onClose, triggerRef, id, labelledBy, children, testId,
}: {
  open: boolean;
  onClose: (reason: 'escape' | 'outside') => void;
  triggerRef: RefObject<HTMLElement | null>;
  id: string;
  labelledBy: string;
  children: ReactNode;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose('escape');
        triggerRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || triggerRef.current?.contains(t)) return;
      onClose('outside');
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open, onClose, triggerRef]);
  if (!open) return null;
  return (
    <div ref={ref} id={id} className="ui-popover" role="dialog" aria-labelledby={labelledBy} data-testid={testId}>
      {children}
    </div>
  );
}
