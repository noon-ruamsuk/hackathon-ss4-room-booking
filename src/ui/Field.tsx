// Form fields: visible label above the control, "(จำเป็น)/(ไม่บังคับ)" as text, hint and error wired by
// aria-describedby, aria-invalid on error (docs/ux-guidelines.md §9).
import { ThaiDateInput, type ThaiDateInputProps } from './DateInput.tsx';
import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

interface FieldFrameProps {
  label: ReactNode;
  /** true -> "(จำเป็น)", false -> "(ไม่บังคับ)", undefined -> nothing. */
  required?: boolean | undefined;
  hint?: ReactNode;
  error?: string | null | undefined;
  /** Extra content under the control (e.g. a counter or a warning). */
  after?: ReactNode;
  className?: string | undefined;
}

function useFieldIds(id?: string) {
  const auto = useId();
  const base = id ?? `f${auto.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return { id: base, hintId: `${base}-hint`, errorId: `${base}-error` };
}

function Frame({ label, required, hint, error, after, className, ids, children }: FieldFrameProps & { ids: ReturnType<typeof useFieldIds>; children: ReactNode }) {
  return (
    <div className={`ui-field${className ? ` ${className}` : ''}`}>
      <label htmlFor={ids.id} className="ui-field__label">
        {label}
        {required === true ? <span className="ui-field__req"> (จำเป็น)</span> : null}
        {required === false ? <span className="ui-field__req"> (ไม่บังคับ)</span> : null}
      </label>
      {children}
      {hint ? <p id={ids.hintId} className="ui-field__hint">{hint}</p> : null}
      {error ? <p id={ids.errorId} className="ui-field__error">{error}</p> : null}
      {after}
    </div>
  );
}

function describedBy(ids: ReturnType<typeof useFieldIds>, hint: unknown, error: unknown, extra?: string): string | undefined {
  return [error ? ids.errorId : null, hint ? ids.hintId : null, extra ?? null].filter(Boolean).join(' ') || undefined;
}

export type TextFieldProps = FieldFrameProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'required'> & { trailing?: ReactNode };

export function TextField({ label, required, hint, error, after, className, id, trailing, ...input }: TextFieldProps) {
  const ids = useFieldIds(id);
  const control = (
    <input
      {...input}
      id={ids.id}
      className="ui-input"
      required={required === true ? true : undefined}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(ids, hint, error, input['aria-describedby'])}
    />
  );
  return (
    <Frame label={label} required={required} hint={hint} error={error} after={after} className={className} ids={ids}>
      {trailing ? <div className="ui-input-row">{control}{trailing}</div> : control}
    </Frame>
  );
}

export type DateFieldProps = FieldFrameProps & Omit<ThaiDateInputProps, 'id' | 'describedBy' | 'invalid' | 'required' | 'className'> & { id?: string };

/** Labelled Thai date field (พ.ศ. text + calendar); same frame as TextField. */
export function DateField({ label, required, hint, error, after, className, id, ...date }: DateFieldProps) {
  const ids = useFieldIds(id);
  return (
    <Frame label={label} required={required} hint={hint} error={error} after={after} className={className} ids={ids}>
      <ThaiDateInput {...date} id={ids.id} required={required === true ? true : undefined} invalid={!!error} describedBy={describedBy(ids, hint, error)} />
    </Frame>
  );
}

export type TextAreaFieldProps = FieldFrameProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'required'>;

export function TextAreaField({ label, required, hint, error, after, className, id, ...area }: TextAreaFieldProps) {
  const ids = useFieldIds(id);
  return (
    <Frame label={label} required={required} hint={hint} error={error} after={after} className={className} ids={ids}>
      <textarea
        {...area}
        id={ids.id}
        className="ui-textarea"
        required={required === true ? true : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(ids, hint, error, area['aria-describedby'])}
      />
    </Frame>
  );
}

export type SelectFieldProps = FieldFrameProps & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'required'> & {
  options: readonly { value: string; label: string }[];
};

export function SelectField({ label, required, hint, error, after, className, id, options, ...select }: SelectFieldProps) {
  const ids = useFieldIds(id);
  return (
    <Frame label={label} required={required} hint={hint} error={error} after={after} className={className} ids={ids}>
      <select
        {...select}
        id={ids.id}
        className="ui-select"
        required={required === true ? true : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(ids, hint, error, select['aria-describedby'])}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Frame>
  );
}

export function Checkbox({ label, checked, onChange, required, describedById, testId }: {
  label: ReactNode; checked: boolean; onChange: (v: boolean) => void; required?: boolean; describedById?: string; testId?: string;
}) {
  return (
    <label className="ui-checkbox">
      <input
        type="checkbox"
        checked={checked}
        required={required}
        aria-describedby={describedById}
        data-testid={testId}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
