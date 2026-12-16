// /staff/login (ux-flows §2.4 "เข้าสู่ระบบ"). Same message for wrong username/password/inactive account.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, PageTitle, TextField } from '../../ui/index.ts';
import { COPY, reasonText } from '../../web/copy/messages.th.ts';
import { navigate, useLocation } from '../../web/router.tsx';
import { useSession } from '../../web/state/session.tsx';
import { safeNext } from './admin/next.ts';
import './admin/admin.css';

export default function LoginPage() {
  const session = useSession();
  const loc = useLocation();
  const next = safeNext(loc.query.get('next'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alertRef = useRef<HTMLHeadingElement>(null);

  // Already signed in (e.g. back button): go on.
  useEffect(() => {
    if (session.status !== 'authenticated' || busy) return;
    if (session.user?.mustChangePassword) navigate(`/staff/password?next=${encodeURIComponent(next)}`, { replace: true });
    else navigate(next, { replace: true });
  }, [session.status, session.user, next, busy]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const fe: { username?: string; password?: string } = {};
    if (!username.trim()) fe.username = 'กรุณากรอกชื่อผู้ใช้';
    if (!password) fe.password = 'กรุณากรอกรหัสผ่าน';
    setErrors(fe);
    setFormError(null);
    if (fe.username || fe.password) {
      document.getElementById(fe.username ? 'login-username' : 'login-password')?.focus();
      return;
    }
    setBusy(true);
    const r = await session.login(username.trim(), password);
    if (r.ok) {
      if (r.data.user.mustChangePassword) navigate(`/staff/password?next=${encodeURIComponent(next)}`, { replace: true });
      else navigate(next, { replace: true });
      return;
    }
    setBusy(false);
    let msg: string;
    if (r.status === 401 || r.status === 403) msg = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
    else if (r.error.code === 'RATE_LIMITED') msg = COPY.loginRate;
    else msg = reasonText(r.error.code, {}, 'staff');
    setFormError(msg);
    setPassword('');
    requestAnimationFrame(() => alertRef.current?.focus());
  }

  return (
    <div className="admin-auth">
      <Card>
        <form className="ui-stack" onSubmit={onSubmit} noValidate data-testid="login-form">
          <PageTitle>เข้าสู่ระบบร้าน</PageTitle>
          {session.expired && !formError ? <Alert tone="warning" role="status" testId="session-expired">{COPY.sessionExpired}</Alert> : null}
          {formError ? <Alert ref={alertRef} tone="error" role="alert" title={formError} focusableTitle testId="login-error" /> : null}
          <TextField
            id="login-username"
            label="ชื่อผู้ใช้"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            error={errors.username ?? null}
            onChange={(e) => setUsername(e.currentTarget.value)}
            data-testid="login-username"
          />
          <TextField
            id="login-password"
            label="รหัสผ่าน"
            name="password"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            error={errors.password ?? null}
            onChange={(e) => setPassword(e.currentTarget.value)}
            data-testid="login-password"
            trailing={
              <Button
                variant="secondary"
                icon={show ? 'eyeOff' : 'eye'}
                iconOnly
                aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                title={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                aria-controls="login-password"
                onClick={() => setShow((v) => !v)}
                data-testid="login-show-password"
              />
            }
          />
          <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="กำลังเข้าสู่ระบบ…" data-testid="login-submit">
            เข้าสู่ระบบ
          </Button>
          <p className="u-small u-muted">ลืมรหัสผ่าน: แจ้งเจ้าของร้านให้ตั้งรหัสชั่วคราวใหม่</p>
        </form>
      </Card>
    </div>
  );
}
