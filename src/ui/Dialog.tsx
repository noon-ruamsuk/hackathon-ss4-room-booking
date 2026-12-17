// Dialog / Sheet / Drawer on the native <dialog> element (showModal): focus is trapped by the browser,
// the page behind is inert, Esc closes. Focus starts on `initialFocusRef` (the safer button in
// destructive dialogs) and returns to the opener on close (docs/ux-flows.md §2.7).
// Layout: < 600px full-screen sheet; >= 600px centred (max 560px); `drawer` >= 840px is a right drawer.
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { Button } from './Button.tsx';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** alertdialog for destructive confirmations. */
  alert?: boolean;
  variant?: 'center' | 'wide' | 'drawer';
  description?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** While true, Esc and the close button do nothing (a request is in flight and cannot be cancelled). */
  busy?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
  testId?: string;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  closeLabel?: string;
}

export function Dialog({
  open, onClose, title, alert = false, variant = 'center', description, initialFocusRef, busy = false,
  footer, children, testId, titleRef, closeLabel = 'ปิด',
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      opener.current = document.activeElement;
      el.showModal();
      const target = initialFocusRef?.current ?? el.querySelector<HTMLElement>('[data-autofocus]');
      target?.focus();
    } else if (!open && el.open) {
      el.close();
      restoreFocus(opener.current);
    }
  }, [open, initialFocusRef]);

  // Screens that unmount the dialog instead of setting open=false still get focus back.
  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.open) restoreFocus(opener.current);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      if (!busyRef.current) onClose();
    };
    el.addEventListener('cancel', onCancel);
    return () => el.removeEventListener('cancel', onCancel);
  }, [onClose]);

  const cls = variant === 'drawer' ? 'ui-dialog ui-dialog--drawer' : variant === 'wide' ? 'ui-dialog ui-dialog--center ui-dialog--wide' : 'ui-dialog ui-dialog--center';
  return (
    <dialog
      ref={ref}
      className={cls}
      role={alert ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      data-testid={testId}
    >
      {open ? (
        <>
          <div className="ui-dialog__head">
            <h2 id={titleId} ref={titleRef} tabIndex={-1} className="ui-dialog__title u-wrap-any">{title}</h2>
            <Button variant="tertiary" iconOnly icon="close" aria-label={closeLabel} inactive={busy} onClick={onClose} />
          </div>
          <div className="ui-dialog__body">
            {description ? <p id={descId}>{description}</p> : null}
            {children}
          </div>
          {footer ? <div className="ui-dialog__foot">{footer}</div> : null}
        </>
      ) : null}
    </dialog>
  );
}

/** Back to the opener; if it left the page (its row was removed), to the page title so keyboard users keep their place. */
function restoreFocus(prev: Element | null) {
  if (prev instanceof HTMLElement && prev.isConnected) {
    prev.focus();
    return;
  }
  document.querySelector<HTMLElement>('[data-page-title="true"]')?.focus();
}
