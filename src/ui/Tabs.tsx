// Tabs (APG pattern: role tablist/tab/tabpanel, arrow keys move between tabs, Home/End jump).
// SegmentedToggle: a group of aria-pressed buttons for filters (e.g. "ทั้งหมด / ยังไม่อ่าน").
import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem<V extends string> {
  value: V;
  label: ReactNode;
  /** Full accessible name when the visible label is abbreviated (e.g. counts "999+"). */
  ariaLabel?: string;
  testId?: string;
}

export function Tabs<V extends string>({
  label, items, value, onChange, idPrefix,
}: { label: string; items: readonly TabItem<V>[]; value: V; onChange: (v: V) => void; idPrefix: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const item = items[next];
    if (!item) return;
    onChange(item.value);
    refs.current[next]?.focus();
  }
  return (
    <div className="ui-tabs" role="tablist" aria-label={label}>
      {items.map((it, i) => (
        <button
          key={it.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${it.value}`}
          aria-controls={`${idPrefix}-panel-${it.value}`}
          aria-selected={value === it.value}
          aria-label={it.ariaLabel}
          tabIndex={value === it.value ? 0 : -1}
          className="ui-tab"
          data-testid={it.testId}
          onClick={() => onChange(it.value)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ idPrefix, value, children, hidden }: { idPrefix: string; value: string; children: ReactNode; hidden?: boolean }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${value}`} aria-labelledby={`${idPrefix}-tab-${value}`} hidden={hidden}>
      {children}
    </div>
  );
}

export function SegmentedToggle<V extends string>({
  label, items, value, onChange,
}: { label: string; items: readonly TabItem<V>[]; value: V; onChange: (v: V) => void }) {
  return (
    <div className="ui-tabs" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          className="ui-tab"
          aria-pressed={value === it.value}
          aria-label={it.ariaLabel}
          data-testid={it.testId}
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
