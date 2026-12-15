// Button: primary/secondary/tertiary/danger variants with loading and disabled-with-reason states
// (docs/ux-guidelines.md §5). Never uses the `disabled` attribute: aria-disabled keeps focus on the button,
// and the click handler is ignored while loading or disabled (no double submit).
import { forwardRef, useId, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import { Spinner } from './Spinner.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'danger-solid' | 'tertiary-danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
  variant?: ButtonVariant | undefined;
  loading?: boolean | undefined;
  /** Text shown while loading, e.g. "กำลังส่งการจอง…". */
  loadingLabel?: string | undefined;
  /** When set, the button is aria-disabled and this reason is shown under it (14px) and linked by aria-describedby. */
  disabledReason?: string | null | undefined;
  /** aria-disabled without a visible reason (e.g. "busy with another action"); prefer disabledReason. */
  inactive?: boolean | undefined;
  fullWidth?: boolean | undefined;
  icon?: IconName | undefined;
  iconOnly?: boolean | undefined;
  /** Called when the user presses the button while it is disabled-with-reason. */
  onDisabledPress?: (() => void) | undefined;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary', loading = false, loadingLabel, disabledReason, inactive = false, fullWidth = false,
    icon, iconOnly = false, onDisabledPress, onClick, className, children, type = 'button', ...rest
  },
  ref,
) {
  const reasonId = useId();
  const hasReason = !!disabledReason;
  const blocked = loading || hasReason || inactive;
  const describedBy = [rest['aria-describedby'], hasReason ? reasonId : null].filter(Boolean).join(' ') || undefined;

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    if (blocked) {
      e.preventDefault();
      if (hasReason && !loading) onDisabledPress?.();
      return;
    }
    onClick?.(e);
  }

  const classes = [
    'ui-btn', `ui-btn--${variant}`, fullWidth ? 'ui-btn--full' : '', iconOnly ? 'ui-btn--icon' : '', className ?? '',
  ].filter(Boolean).join(' ');

  const button = (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={classes}
      aria-disabled={blocked ? true : undefined}
      aria-busy={loading ? true : undefined}
      aria-describedby={describedBy}
      onClick={handleClick}
    >
      {loading ? <Spinner /> : icon ? <Icon name={icon} /> : null}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );

  if (!hasReason) return button;
  return (
    <span className={`ui-btn-wrap${fullWidth ? ' ui-btn-wrap--full' : ''}`}>
      {button}
      <span id={reasonId} className="ui-btn__reason">{disabledReason}</span>
    </span>
  );
});

export function ButtonGroup({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`ui-btn-group${className ? ` ${className}` : ''}`}>{children}</div>;
}
