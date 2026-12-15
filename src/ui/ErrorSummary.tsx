// ErrorSummary: heading "กรุณาแก้ไข {n} รายการก่อนส่ง", each item links to its field; receives focus
// whenever `focusKey` changes (docs/ux-guidelines.md §9).
import { useEffect, useRef } from 'react';

export interface SummaryItem {
  fieldId: string;
  message: string;
}

export function ErrorSummary({ items, focusKey }: { items: readonly SummaryItem[]; focusKey: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (items.length > 0) ref.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus only when a new submit fails
  }, [focusKey]);
  if (items.length === 0) return null;
  return (
    <div ref={ref} className="ui-error-summary" tabIndex={-1} aria-labelledby="error-summary-title" data-testid="error-summary">
      <h2 id="error-summary-title">กรุณาแก้ไข {items.length} รายการก่อนส่ง</h2>
      <ul>
        {items.map((it) => (
          <li key={it.fieldId}>
            <a
              href={`#${it.fieldId}`}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(it.fieldId)?.focus();
              }}
            >
              {it.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
