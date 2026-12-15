// Radio groups as native <fieldset> + <legend> + <input type="radio"> so arrow keys work inside the
// group and Tab moves between groups (docs/ux-flows.md §2.7).
import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface ChipOption<V extends string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
  testId?: string;
}

export function RadioChips<V extends string>({
  legend, name, options, value, onChange, error, required, hint, testId,
}: {
  legend: ReactNode;
  name: string;
  options: readonly ChipOption<V>[];
  value: V | null;
  onChange: (v: V) => void;
  error?: string | null;
  required?: boolean;
  hint?: ReactNode;
  testId?: string;
}) {
  const id = useId();
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  const described = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset className="ui-chips" aria-describedby={described} data-testid={testId} aria-invalid={error ? true : undefined}>
      <legend className="ui-chips__legend">
        {legend}
        {required ? <span className="ui-field__req"> (จำเป็น)</span> : null}
      </legend>
      {hint ? <p id={hintId} className="ui-field__hint">{hint}</p> : null}
      <div className="ui-chips__list">
        {options.map((o) => (
          <label key={o.value} className="ui-chip">
            <input
              className="ui-chip__input"
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              data-testid={o.testId}
              onChange={() => onChange(o.value)}
            />
            <span className="ui-chip__face">{o.label}</span>
          </label>
        ))}
      </div>
      {error ? <p id={errorId} className="ui-field__error" role="alert">{error}</p> : null}
    </fieldset>
  );
}

export type TileTone = 'free' | 'booked' | 'cleaning' | 'not-startable' | 'past' | 'closed';

export interface TileOption<V extends string> {
  value: V;
  main: ReactNode;
  sub?: ReactNode;
  icon?: IconName | undefined;
  tone: TileTone;
  disabled?: boolean | undefined;
  ariaLabel?: string | undefined;
  testId?: string | undefined;
  /** Called when the user presses a disabled tile with the mouse (shows an InlineHint). */
  onDisabledPress?: (() => void) | undefined;
}

/** Large radio tiles (start time, duration, room, date). Disabled tiles stay visible with their reason. */
export function OptionTiles<V extends string>({
  name, options, value, onChange, wide = false, align = 'center', className,
}: {
  name: string;
  options: readonly TileOption<V>[];
  value: V | null;
  onChange: (v: V) => void;
  wide?: boolean;
  align?: 'center' | 'start';
  className?: string;
}) {
  return (
    <div className={`ui-tiles${wide ? ' ui-tiles--wide' : ''}${className ? ` ${className}` : ''}`}>
      {options.map((o) => (
        <label
          key={o.value}
          className="ui-tile"
          data-tone={o.tone}
          onPointerUp={o.disabled ? () => o.onDisabledPress?.() : undefined}
        >
          <input
            className="ui-tile__input"
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            disabled={o.disabled}
            aria-label={o.ariaLabel}
            data-testid={o.testId}
            onChange={() => onChange(o.value)}
          />
          <span className={`ui-tile__face${align === 'start' ? ' ui-tile__face--start' : ''}`}>
            <span className="ui-tile__main">
              {o.icon ? <Icon name={o.icon} size={14} /> : null}
              {o.main}
            </span>
            {o.sub ? <span className="ui-tile__sub">{o.sub}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}
