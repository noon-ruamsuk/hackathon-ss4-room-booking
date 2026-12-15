// Dialogs for /staff/users: create account, rename, set a new temporary password, deactivate.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { StaffUserView, UpdateUserRequest } from '../../../contracts/api-types.ts';
import { Alert, Button, ButtonGroup, Dialog, TextField, useToast } from '../../../ui/index.ts';
import { staffApi, type ApiFail } from '../../../web/api-client/index.ts';
import { PASSWORD_MIN, passwordRejectText, reasonText } from '../../../web/copy/messages.th.ts';
import { generatePassword } from './next.ts';

const NAME_MAX = 60;
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

type Fields = 'displayName' | 'username' | 'temporaryPassword';

function fieldMessage(field: Fields, value: string): string | null {
  if (field === 'displayName') {
    if (!value.trim()) return 'กรุณากรอกชื่อที่แสดง';
    if (value.trim().length > NAME_MAX) return 'ชื่อที่แสดงยาวได้ไม่เกิน 60 ตัวอักษร';
  }
  if (field === 'username' && !USERNAME_RE.test(value)) return 'ชื่อผู้ใช้ต้องยาว 3–32 ตัว ใช้ได้เฉพาะ a–z 0–9 . _ -';
  if (field === 'temporaryPassword' && [...value].length < PASSWORD_MIN) return passwordRejectText('temporary', 'TOO_SHORT');
  return null;
}

function serverFieldErrors(r: ApiFail): Partial<Record<Fields, string>> {
  const out: Partial<Record<Fields, string>> = {};
  const fe = r.error.fieldErrors ?? {};
  if (fe['displayName']) out.displayName = fieldMessage('displayName', '') ?? 'ชื่อที่แสดงไม่ถูกต้อง';
  if (fe['username']) out.username = (r.error.details as { reason?: string } | undefined)?.reason === 'TAKEN' ? 'ชื่อผู้ใช้นี้มีคนใช้แล้ว กรุณาเลือกชื่ออื่น' : 'ชื่อผู้ใช้ต้องยาว 3–32 ตัว ใช้ได้เฉพาะ a–z 0–9 . _ -';
  if (fe['temporaryPassword']) out.temporaryPassword = passwordRejectText('temporary', (r.error.details as { reason?: string } | undefined)?.reason);
  return out;
}

function otherError(r: ApiFail): string {
  if (r.error.code === 'FORBIDDEN') return 'ทำรายการนี้ได้เฉพาะเจ้าของร้าน';
  if (r.error.code === 'INVALID_STATE') return 'ปิดบัญชีของตัวเองไม่ได้';
  return reasonText(r.error.code, {}, 'staff');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function PasswordField({ value, onChange, error, testId }: { value: string; onChange: (v: string) => void; error: string | null; testId: string }) {
  const toast = useToast();
  return (
    <TextField
      id={`${testId}-input`}
      label="รหัสผ่านชั่วคราว"
      required
      hint={`อย่างน้อย ${PASSWORD_MIN} ตัวอักษร · แจ้งรหัสนี้ให้พนักงาน ระบบจะให้ตั้งรหัสใหม่ตอนเข้าครั้งแรก`}
      autoComplete="off"
      spellCheck={false}
      value={value}
      error={error}
      onChange={(e) => onChange(e.currentTarget.value)}
      data-testid={testId}
      after={
        <div className="admin-actions">
          <Button variant="secondary" icon="key" onClick={() => onChange(generatePassword())} data-testid={`${testId}-generate`}>สร้างรหัสให้</Button>
          <Button
            variant="secondary"
            icon="copy"
            disabledReason={value ? null : 'ยังไม่มีรหัสให้คัดลอก'}
            onClick={async () => toast(await copyText(value) ? { text: 'คัดลอกรหัสแล้ว' } : { text: 'คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วคัดลอกเอง', tone: 'error' })}
            data-testid={`${testId}-copy`}
          >
            คัดลอก
          </Button>
        </div>
      }
    />
  );
}

export function CreateUserDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (u: StaffUserView) => void }) {
  const toast = useToast();
  const [v, setV] = useState({ displayName: '', username: '', temporaryPassword: '' });
  const [errors, setErrors] = useState<Partial<Record<Fields, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setV({ displayName: '', username: '', temporaryPassword: generatePassword() });
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const fe: Partial<Record<Fields, string>> = {};
    for (const f of ['displayName', 'username', 'temporaryPassword'] as const) {
      const m = fieldMessage(f, v[f]);
      if (m) fe[f] = m;
    }
    setErrors(fe);
    setFormError(null);
    const first = (['displayName', 'username', 'temporaryPassword'] as const).find((f) => fe[f]);
    if (first) {
      document.getElementById(first === 'temporaryPassword' ? 'user-temp-password-input' : `user-${first}`)?.focus();
      return;
    }
    setBusy(true);
    const r = await staffApi.createUser({ displayName: v.displayName.trim(), username: v.username, temporaryPassword: v.temporaryPassword });
    setBusy(false);
    if (!r.ok) {
      const sfe = serverFieldErrors(r);
      if (Object.keys(sfe).length) setErrors(sfe);
      else setFormError(otherError(r));
      return;
    }
    toast({ text: `เพิ่มบัญชี ${r.data.user.displayName} แล้ว · แจ้งรหัสชั่วคราวให้พนักงาน ระบบจะให้ตั้งรหัสใหม่ตอนเข้าครั้งแรก` });
    onCreated(r.data.user);
  }

  return (
    <Dialog open={open} onClose={onClose} busy={busy} title="เพิ่มบัญชีพนักงาน" testId="create-user-dialog">
      <form className="ui-stack" onSubmit={submit} noValidate>
        {formError ? <Alert tone="error" role="alert">{formError}</Alert> : null}
        <TextField id="user-displayName" label="ชื่อที่แสดง" required maxLength={NAME_MAX + 10} value={v.displayName} error={errors.displayName ?? null}
          onChange={(e) => { const x = e.currentTarget.value; setV((s) => ({ ...s, displayName: x })); }} data-testid="user-display-name" data-autofocus />
        <TextField id="user-username" label="ชื่อผู้ใช้" required hint="ใช้ได้เฉพาะ a–z 0–9 . _ -" autoCapitalize="none" autoComplete="off" spellCheck={false}
          value={v.username} error={errors.username ?? null}
          onChange={(e) => { const x = e.currentTarget.value; setV((s) => ({ ...s, username: x })); }} data-testid="user-username" />
        <PasswordField value={v.temporaryPassword} onChange={(x) => setV((s) => ({ ...s, temporaryPassword: x }))} error={errors.temporaryPassword ?? null} testId="user-temp-password" />
        <p className="u-small">บทบาท: <span className="u-strong">พนักงาน</span></p>
        <ButtonGroup>
          <Button variant="secondary" inactive={busy} onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" variant="primary" loading={busy} loadingLabel="กำลังบันทึก…" data-testid="create-user-submit">เพิ่มบัญชี</Button>
        </ButtonGroup>
      </form>
    </Dialog>
  );
}

export type EditMode = { kind: 'rename' | 'password' | 'deactivate'; user: StaffUserView };

export function EditUserDialog({ mode, onClose, onSaved }: { mode: EditMode | null; onClose: () => void; onSaved: (u: StaffUserView) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!mode) return;
    setName(mode.user.displayName);
    setPassword(generatePassword());
    setError(null);
    setFormError(null);
  }, [mode]);
  // Keep the last mode while the dialog closes, so one <dialog> instance closes and restores focus itself.
  const last = useRef<EditMode | null>(null);
  if (mode) last.current = mode;
  const m = mode ?? last.current;
  if (!m) return null;
  const u = m.user;

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (busy || !mode) return;
    let body: UpdateUserRequest;
    if (mode.kind === 'rename') {
      const m = fieldMessage('displayName', name);
      if (m) {
        setError(m);
        document.getElementById('edit-name')?.focus();
        return;
      }
      body = { displayName: name.trim() };
    } else if (mode.kind === 'password') {
      const m = fieldMessage('temporaryPassword', password);
      if (m) {
        setError(m);
        return;
      }
      body = { temporaryPassword: password };
    } else {
      body = { isActive: false };
    }
    setBusy(true);
    setFormError(null);
    const r = await staffApi.updateUser(u.staffId, body);
    setBusy(false);
    if (!r.ok) {
      const sfe = serverFieldErrors(r);
      const msg = sfe.displayName ?? sfe.temporaryPassword;
      if (msg) setError(msg);
      else setFormError(otherError(r));
      return;
    }
    const saved = r.data.user;
    if (mode.kind === 'rename') toast({ text: `เปลี่ยนชื่อเป็น ${saved.displayName} แล้ว` });
    if (mode.kind === 'password') toast({ text: `ตั้งรหัสชั่วคราวใหม่ให้ ${saved.displayName} แล้ว · ต้องตั้งรหัสใหม่ตอนเข้าครั้งถัดไป` });
    if (mode.kind === 'deactivate') toast({ text: `ปิดใช้งานบัญชี ${saved.displayName} แล้ว` });
    onSaved(saved);
  }

  const deactivate = m.kind === 'deactivate';
  return (
    <Dialog
      open={!!mode}
      alert={deactivate}
      onClose={onClose}
      busy={busy}
      title={deactivate ? `ปิดใช้งานบัญชี ${u.displayName}?` : m.kind === 'rename' ? `แก้ชื่อ ${u.displayName}` : `ตั้งรหัสชั่วคราวใหม่ให้ ${u.displayName}`}
      description={deactivate ? 'บัญชีนี้จะเข้าสู่ระบบไม่ได้ และเครื่องที่เข้าไว้อยู่จะออกจากระบบ' : undefined}
      testId={deactivate ? 'deactivate-dialog' : m.kind === 'rename' ? 'rename-dialog' : 'reset-password-dialog'}
      footer={deactivate ? (
        <ButtonGroup>
          <Button variant="secondary" inactive={busy} onClick={onClose} data-autofocus>ไม่ปิด</Button>
          <Button variant="danger-solid" loading={busy} loadingLabel="กำลังบันทึก…" onClick={() => void save()} data-testid="deactivate-confirm">ปิดใช้งาน</Button>
        </ButtonGroup>
      ) : undefined}
    >
      {deactivate ? (
        formError ? <Alert tone="error" role="alert">{formError}</Alert> : null
      ) : (
        <form key={`${m.kind}-${u.staffId}`} className="ui-stack" onSubmit={save} noValidate>
          {formError ? <Alert tone="error" role="alert">{formError}</Alert> : null}
          {m.kind === 'rename' ? (
            <TextField id="edit-name" label="ชื่อที่แสดง" required maxLength={NAME_MAX + 10} value={name} error={error}
              onChange={(e) => setName(e.currentTarget.value)} data-testid="rename-input" data-autofocus />
          ) : (
            <>
              <p>รหัสนี้แสดงครั้งเดียว คัดลอกแล้วแจ้งให้ {u.displayName} ระบบจะให้ตั้งรหัสใหม่ตอนเข้าครั้งถัดไป และเครื่องที่เข้าไว้อยู่จะออกจากระบบ</p>
              <PasswordField value={password} onChange={setPassword} error={error} testId="reset-password" />
            </>
          )}
          <ButtonGroup>
            <Button variant="secondary" inactive={busy} onClick={onClose}>ยกเลิก</Button>
            <Button type="submit" variant="primary" loading={busy} loadingLabel="กำลังบันทึก…" data-testid="edit-user-submit">
              {m.kind === 'rename' ? 'บันทึกชื่อ' : 'ตั้งรหัสชั่วคราวใหม่'}
            </Button>
          </ButtonGroup>
        </form>
      )}
    </Dialog>
  );
}
