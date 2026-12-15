// /staff/password (ux-flows §2.4 "ตั้งรหัสผ่านใหม่"). Forced when mustChangePassword, or opened from the account menu.
import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, ButtonGroup, Card, ErrorSummary, PageTitle, TextField, useToast } from '../../ui/index.ts';
import { PASSWORD_MIN, passwordRejectText, reasonText } from '../../web/copy/messages.th.ts';
import { Link, navigate, useLocation } from '../../web/router.tsx';
import { sessionApi } from '../../web/api-client/index.ts';
import { useSession } from '../../web/state/session.tsx';
import { safeNext } from './admin/next.ts';
import './admin/admin.css';

type Field = 'current' | 'next' | 'confirm';

export default function PasswordPage() {
  const session = useSession();
  const toast = useToast();
  const loc = useLocation();
  const goTo = safeNext(loc.query.get('next'));
  const forced = !!session.user?.mustChangePassword;
  const [values, setValues] = useState<Record<Field, string>>({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [summaryKey, setSummaryKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alertRef = useRef<HTMLHeadingElement>(null);

  const set = (f: Field) => (e: { currentTarget: HTMLInputElement }) => {
    const v = e.currentTarget.value;
    setValues((s) => ({ ...s, [f]: v }));
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const fe: Partial<Record<Field, string>> = {};
    if (!values.current) fe.current = 'กรุณากรอกรหัสผ่านปัจจุบัน';
    if ([...values.next].length < PASSWORD_MIN) fe.next = passwordRejectText('new', 'TOO_SHORT');
    if (!fe.next && values.confirm !== values.next) fe.confirm = 'รหัสผ่านใหม่ 2 ช่องไม่ตรงกัน';
    setErrors(fe);
    setFormError(null);
    if (Object.keys(fe).length) {
      setSummaryKey((k) => k + 1);
      return;
    }
    setBusy(true);
    const r = await sessionApi.changePassword({ currentPassword: values.current, newPassword: values.next });
    setBusy(false);
    if (r.ok) {
      session.markPasswordChanged();
      toast({ text: 'เปลี่ยนรหัสผ่านแล้ว · เครื่องอื่นที่เคยเข้าไว้จะต้องเข้าสู่ระบบใหม่' });
      navigate(goTo, { replace: true });
      return;
    }
    if (r.status === 401) {
      setErrors({ current: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
      setSummaryKey((k) => k + 1);
      return;
    }
    if (r.error.fieldErrors?.['newPassword']) {
      setErrors({ next: passwordRejectText('new', (r.error.details as { reason?: string } | undefined)?.reason) });
      setSummaryKey((k) => k + 1);
      return;
    }
    setFormError(reasonText(r.error.code, {}, 'staff'));
    requestAnimationFrame(() => alertRef.current?.focus());
  }

  const items = (['current', 'next', 'confirm'] as const)
    .filter((f) => errors[f])
    .map((f) => ({ fieldId: `pw-${f}`, message: errors[f] ?? '' }));

  return (
    <div className="admin-auth">
      <Card>
        <form className="ui-stack" onSubmit={onSubmit} noValidate data-testid="password-form">
          <PageTitle>{forced ? 'ตั้งรหัสผ่านใหม่ก่อนเริ่มใช้งาน' : 'เปลี่ยนรหัสผ่าน'}</PageTitle>
          {forced ? <p>รหัสที่ได้รับเป็นรหัสชั่วคราว กรุณาตั้งรหัสของคุณเอง</p> : null}
          {items.length ? <ErrorSummary items={items} focusKey={summaryKey} /> : null}
          {formError ? <Alert ref={alertRef} tone="error" role="alert" title={formError} focusableTitle testId="password-error" /> : null}
          <input type="text" name="username" autoComplete="username" value={session.user?.username ?? ''} readOnly hidden />
          <TextField
            id="pw-current"
            label={forced ? 'รหัสผ่านปัจจุบัน (รหัสชั่วคราว)' : 'รหัสผ่านปัจจุบัน'}
            type="password"
            autoComplete="current-password"
            required
            value={values.current}
            error={errors.current ?? null}
            onChange={set('current')}
            data-testid="pw-current"
          />
          <TextField
            id="pw-next"
            label="รหัสผ่านใหม่"
            type="password"
            autoComplete="new-password"
            required
            hint={`อย่างน้อย ${PASSWORD_MIN} ตัวอักษร`}
            value={values.next}
            error={errors.next ?? null}
            onChange={set('next')}
            data-testid="pw-next"
          />
          <TextField
            id="pw-confirm"
            label="พิมพ์รหัสผ่านใหม่อีกครั้ง"
            type="password"
            autoComplete="new-password"
            required
            value={values.confirm}
            error={errors.confirm ?? null}
            onChange={set('confirm')}
            data-testid="pw-confirm"
          />
          <ButtonGroup>
            {!forced ? <Link to={goTo} className="ui-btn ui-btn--secondary" data-testid="pw-cancel">ยกเลิก</Link> : null}
            <Button type="submit" variant="primary" loading={busy} loadingLabel="กำลังบันทึก…" data-testid="pw-submit">บันทึกรหัสผ่านใหม่</Button>
          </ButtonGroup>
          {forced ? <p className="u-small u-muted">ถ้าไม่ใช่บัญชีของคุณ ให้ออกจากระบบจากเมนูบัญชีด้านบน</p> : null}
        </form>
      </Card>
    </div>
  );
}
