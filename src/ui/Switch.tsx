// Switch: <button role="switch" aria-checked> with visible "เปิด"/"ปิด" text (not position/colour alone),
// loading state ("กำลังบันทึก…") and disabled-with-reason (docs/ux-flows.md §2.4 settings).
import { useId, type ReactNode } from 'react';
import { Spinner } from './Spinner.tsx';

export function Switch({
  label, description, checked, onToggle, loading = false, disabledReason, error, testId,
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onToggle: () => void;
  loading?: boolean;
  disabledReason?: string | null;
  error?: string | null;
  testId?: string;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const descId = `${id}-desc`;
  const reasonId = `${id}-reason`;
  const errorId = `${id}-error`;
  const blocked = loading || !!disabledReason;
  const described = [description ? descId : null, disabledReason ? reasonId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ui-switch-row">
      <div className="ui-switch-row__text">
        <span id={labelId} className="u-strong">{label}</span>
        {description ? <span id={descId} className="u-small u-muted">{description}</span> : null}
        {disabledReason ? <span id={reasonId} className="u-small u-muted">{disabledReason}</span> : null}
        {error ? <span id={errorId} className="ui-field__error" role="alert">{error}</span> : null}
      </div>
      <button
        type="button"
        role="switch"
        className="ui-switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={described}
        aria-disabled={blocked ? true : undefined}
        aria-busy={loading ? true : undefined}
        data-testid={testId}
        onClick={() => { if (!blocked) onToggle(); }}
      >
        {loading ? <Spinner /> : <span className="ui-switch__knob" aria-hidden="true" />}
        <span>{loading ? 'กำลังบันทึก…' : checked ? 'เปิด' : 'ปิด'}</span>
      </button>
    </div>
  );
}
