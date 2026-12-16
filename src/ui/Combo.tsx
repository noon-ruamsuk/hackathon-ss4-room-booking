// Text field with a suggestion list (WAI-ARIA 1.2 combobox, list autocomplete). The caller owns the text and the
// options; picking an option calls onPick. Keyboard: ArrowDown/ArrowUp move, Enter picks, Escape closes.
// Typing stays free text: the list only helps (docs/ux-guidelines.md §9).
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { TextField, type TextFieldProps } from './Field.tsx';

export interface ComboOption {
  key: string;
  label: ReactNode;
  detail?: ReactNode;
}

export type ComboFieldProps = Omit<TextFieldProps, 'role' | 'onKeyDown'> & {
  options: readonly ComboOption[];
  onPick: (key: string) => void;
  /** Read out under the list, e.g. "ลูกค้าที่เคยจอง". */
  listLabel: string;
  testId?: string;
};

export function ComboField({ options, onPick, listLabel, testId, id, onFocus, onBlur, onChange, ...field }: ComboFieldProps) {
  const auto = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const listId = `${id ?? auto}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const shown = open && options.length > 0;
  useEffect(() => setActive(-1), [options]);

  function pick(i: number) {
    const o = options[i];
    if (!o) return;
    onPick(o.key);
    setOpen(false);
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (options.length ? (a + 1) % options.length : -1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (options.length ? (a <= 0 ? options.length - 1 : a - 1) : -1));
    } else if (e.key === 'Enter' && shown && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className="ui-combo">
      <TextField
        {...field}
        {...(id ? { id } : {})}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setOpen(true);
          onChange?.(e);
        }}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          onBlur?.(e);
        }}
      />
      <ul id={listId} role="listbox" aria-label={listLabel} className="ui-combo__list" hidden={!shown} data-testid={testId ? `${testId}-list` : undefined}>
        {options.map((o, i) => (
          <li
            key={o.key}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            className="ui-combo__option"
            data-testid={testId ? `${testId}-option` : undefined}
            // mousedown, not click: the input's blur would close the list before a click lands.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(i);
            }}
          >
            <span className="ui-combo__label">{o.label}</span>
            {o.detail ? <span className="ui-combo__detail">{o.detail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
