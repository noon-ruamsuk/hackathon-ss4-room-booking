// Inline alert / banner. role="alert" for errors the user must notice now, role="status" for calm news.
import { forwardRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export type AlertTone = 'info' | 'success' | 'warning' | 'error' | 'neutral';

const TONE_ICON: Record<AlertTone, IconName> = {
  info: 'info', success: 'checkCircle', warning: 'warning', error: 'warning', neutral: 'info',
};

export interface AlertProps {
  tone?: AlertTone;
  title?: ReactNode;
  /** id for the title so focus can move there (tabIndex -1 is added when focusTitle is set). */
  titleId?: string;
  focusableTitle?: boolean;
  role?: 'alert' | 'status' | 'none';
  actions?: ReactNode;
  children?: ReactNode;
  testId?: string;
  className?: string;
}

export const Alert = forwardRef<HTMLHeadingElement, AlertProps>(function Alert(
  { tone = 'info', title, titleId, focusableTitle, role = 'status', actions, children, testId, className }, titleRef,
) {
  return (
    <div className={`ui-alert${className ? ` ${className}` : ''}`} data-tone={tone} role={role === 'none' ? undefined : role} data-testid={testId}>
      <span className="ui-alert__icon"><Icon name={TONE_ICON[tone]} /></span>
      <div className="ui-alert__body">
        {title ? (
          <h2 className="ui-alert__title" id={titleId} ref={titleRef} tabIndex={focusableTitle ? -1 : undefined}>{title}</h2>
        ) : null}
        {children ? <div>{children}</div> : null}
        {actions ? <div className="ui-alert__actions">{actions}</div> : null}
      </div>
    </div>
  );
});
