// Shared state panels (docs/ux-guidelines.md §8): load error (never shown as "empty"), stale data,
// offline, empty, and the page h1 that receives focus after a route change.
import { forwardRef, type ReactNode } from 'react';
import { Alert } from './Alert.tsx';
import { Button } from './Button.tsx';
import { Icon, type IconName } from './Icon.tsx';

export function LoadErrorPanel({ title, children, onRetry, retrying, retryLabel = 'ลองใหม่', testId = 'load-error' }: {
  title: string; children?: ReactNode; onRetry?: () => void; retrying?: boolean; retryLabel?: string; testId?: string;
}) {
  return (
    <Alert
      tone="error"
      role="alert"
      title={title}
      testId={testId}
      actions={onRetry ? <Button variant="secondary" icon="refresh" loading={retrying} loadingLabel="กำลังโหลด…" onClick={onRetry}>{retryLabel}</Button> : null}
    >
      {children}
    </Alert>
  );
}

export function StaleDataBanner({ updatedAt, onRetry }: { updatedAt: string; onRetry?: () => void }) {
  return (
    <Alert
      tone="warning"
      role="status"
      testId="stale-banner"
      actions={onRetry ? <Button variant="tertiary" icon="refresh" onClick={onRetry}>รีเฟรช</Button> : null}
    >
      ข้อมูลอาจไม่เป็นปัจจุบัน (อัปเดตล่าสุด {updatedAt})
    </Alert>
  );
}

export function OfflineBanner({ text = 'ไม่มีการเชื่อมต่ออินเทอร์เน็ต ข้อมูลอาจไม่ล่าสุด และบันทึกไม่ได้จนกว่าจะเชื่อมต่อ' }: { text?: string }) {
  return (
    <Alert tone="warning" role="status" testId="offline-banner">
      {text}
    </Alert>
  );
}

export function EmptyState({ title, children, action, icon = 'info' }: { title: string; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="ui-stack ui-stack--sm" data-testid="empty-state">
      <p className="ui-row u-strong"><Icon name={icon} />{title}</p>
      {children ? <div className="u-muted">{children}</div> : null}
      {action}
    </div>
  );
}

/** The page h1. tabIndex -1 so the router can move focus here after navigation. */
export const PageTitle = forwardRef<HTMLHeadingElement, { children: ReactNode; id?: string; className?: string }>(function PageTitle(
  { children, id = 'page-title', className }, ref,
) {
  return <h1 ref={ref} id={id} tabIndex={-1} className={className} data-page-title="true">{children}</h1>;
});

/** The one polite live region per page for selection announcements. */
export function LiveRegion({ text, testId }: { text: string; testId?: string }) {
  return <p className="u-sr" aria-live="polite" data-testid={testId}>{text}</p>;
}
