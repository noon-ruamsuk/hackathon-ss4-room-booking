// /status: look up a booking with its ref + the last 4 digits of the phone (docs/ux-flows.md §2.1, P2).
// A wrong ref and a wrong phone give the same answer (no enumeration). Rate limited by the API.
import { useRef, useState, type FormEvent } from 'react';
import type { PublicBookingView } from '../../contracts/api-types.ts';
import { Alert, Button, Card, ErrorSummary, PageTitle, TextField, type SummaryItem } from '../../ui/index.ts';
import { publicApi } from '../../web/api-client/index.ts';
import { reasonText } from '../../web/copy/messages.th.ts';
import { Link, useLocation } from '../../web/router.tsx';
import { BookingFacts, CustomerStatusBadge } from './parts.tsx';
import './customer.css';

function checkRef(v: string): string | null {
  const s = v.replace(/[\s-]/g, '');
  if (!s) return 'กรุณากรอกรหัสการจอง';
  return /^[A-Za-z0-9]{4,20}$/.test(s) ? null : 'รหัสการจองไม่ถูกต้อง ตรวจจากหน้าผลการจองอีกครั้ง';
}
function checkLast4(v: string): string | null {
  if (!v.trim()) return 'กรุณากรอกเบอร์โทร 4 ตัวท้าย';
  return /^\d{4}$/.test(v.trim()) ? null : 'กรอกตัวเลข 4 หลักท้ายของเบอร์โทรที่ใช้จอง';
}

export default function StatusPage() {
  const { query } = useLocation();
  const [ref, setRef] = useState(query.get('ref') ?? '');
  const [last4, setLast4] = useState('');
  const [errors, setErrors] = useState<{ ref?: string | null; last4?: string | null }>({});
  const [summary, setSummary] = useState<{ items: SummaryItem[]; key: number }>({ items: [], key: 0 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PublicBookingView | null>(null);
  const [message, setMessage] = useState<{ title: string; text: string } | null>(null);
  const resultHead = useRef<HTMLHeadingElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const er = { ref: checkRef(ref), last4: checkLast4(last4) };
    setErrors(er);
    const items: SummaryItem[] = [];
    if (er.ref) items.push({ fieldId: 's-ref', message: er.ref });
    if (er.last4) items.push({ fieldId: 's-last4', message: er.last4 });
    setSummary((s) => ({ items, key: s.key + 1 }));
    if (items.length) return;
    setBusy(true);
    setMessage(null);
    const r = await publicApi.lookup({ publicRef: ref.trim(), phoneLast4: last4.trim() });
    setBusy(false);
    if (r.ok) {
      setResult(r.data.booking);
      requestAnimationFrame(() => resultHead.current?.focus());
      return;
    }
    setResult(null);
    if (r.error.code === 'NOT_FOUND') setMessage({ title: 'ไม่พบการจอง', text: 'ไม่พบการจองที่ตรงกับรหัสและเบอร์โทรนี้ ตรวจรหัสการจองและเบอร์ 4 ตัวท้ายอีกครั้ง' });
    else if (r.error.code === 'RATE_LIMITED') setMessage({ title: 'ลองหลายครั้งเกินไป', text: 'ตรวจสถานะหลายครั้งเกินไป กรุณารอประมาณ 10 นาทีแล้วลองใหม่ หรือโทรหาร้าน' });
    else setMessage({ title: 'ตรวจสถานะไม่สำเร็จ', text: r.network ? 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่' : reasonText(r.error.code, {}, 'customer') });
  }

  return (
    <div className="ui-stack ui-stack--lg form-narrow">
      <div className="ui-stack ui-stack--sm">
        <PageTitle>ตรวจสถานะการจอง</PageTitle>
        <p className="u-muted">กรอกรหัสการจองและเบอร์โทร 4 ตัวท้ายที่ใช้จอง</p>
      </div>
      <ErrorSummary items={summary.items} focusKey={summary.key} />
      <form className="ui-stack" noValidate onSubmit={(e) => void submit(e)} aria-busy={busy || undefined} data-testid="status-form">
        <TextField id="s-ref" label="รหัสการจอง" required value={ref} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          error={errors.ref ?? null} onChange={(e) => { const v = e.currentTarget.value; setRef(v); if (errors.ref) setErrors((x) => ({ ...x, ref: checkRef(v) })); }} onBlur={() => ref && setErrors((x) => ({ ...x, ref: checkRef(ref) }))} data-testid="field-ref" />
        <TextField id="s-last4" label="เบอร์โทร 4 ตัวท้าย" required value={last4} inputMode="numeric" autoComplete="off" maxLength={4}
          error={errors.last4 ?? null} onChange={(e) => { const v = e.currentTarget.value; setLast4(v); if (errors.last4) setErrors((x) => ({ ...x, last4: checkLast4(v) })); }} onBlur={() => last4 && setErrors((x) => ({ ...x, last4: checkLast4(last4) }))} data-testid="field-last4" />
        <Button type="submit" variant="primary" loading={busy} loadingLabel="กำลังตรวจสอบ…" data-testid="lookup-submit">ตรวจสถานะ</Button>
      </form>
      {message ? <Alert tone="warning" role="alert" title={message.title} testId="lookup-message">{message.text}</Alert> : null}
      {result ? (
        <Card className="ui-stack" aria-labelledby="lookup-result" data-testid="lookup-result">
          <h2 id="lookup-result" ref={resultHead} tabIndex={-1}>การจอง {result.publicRef}</h2>
          <CustomerStatusBadge b={result} />
          <BookingFacts b={result} />
          <p className="u-small u-muted">ต้องการเลื่อนหรือยกเลิก โปรดติดต่อร้านทางโทรศัพท์หรือ LINE พร้อมรหัสการจอง</p>
        </Card>
      ) : null}
      <Link to="/book" className="ui-link-btn">จองห้องใหม่</Link>
    </div>
  );
}
