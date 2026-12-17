// /book/done/:ref — result after a committed booking (docs/ux-flows.md §2.2 step 6). Reads the stored result
// from sessionStorage (no personal data in the URL); "สำเร็จ" only when the booking is really saved.
import { useState } from 'react';
import { Alert, Button, Card, EmptyState, Icon, PageTitle } from '../../ui/index.ts';
import { loadResult } from '../../web/booking/draft.ts';
import { Link, useParams } from '../../web/router.tsx';
import { useMeta } from '../../web/state/meta.tsx';
import { BookingFacts, CustomerStatusBadge, KeyConditionsNotice } from './parts.tsx';
import './customer.css';

export default function DonePage() {
  const { ref = '' } = useParams();
  const result = loadResult(ref);
  const meta = useMeta();
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');

  if (!result) {
    return (
      <>
        <PageTitle>ไม่พบผลการจองในหน้าต่างนี้</PageTitle>
        <EmptyState title="ไม่พบข้อมูลการจองนี้ในหน้าต่างนี้"
          action={<div className="ui-row"><Link to="/status" className="ui-btn ui-btn--primary" data-testid="go-status">ตรวจสถานะการจอง</Link><Link to="/book" className="ui-btn ui-btn--secondary">จองห้อง</Link></div>}>
          ผลการจองเก็บไว้เฉพาะในแท็บที่จอง ถ้าจองไว้แล้ว ตรวจสถานะได้ด้วยรหัสการจองและเบอร์โทร 4 ตัวท้าย
        </EmptyState>
      </>
    );
  }
  const b = result.booking;

  async function copy() {
    try {
      await navigator.clipboard.writeText(b.publicRef);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }

  return (
    <div className="ui-stack ui-stack--lg form-narrow" data-testid="booking-result">
      <div className="result-head">
        <Icon name="checkCircle" size={32} />
        <PageTitle>จองห้องสำเร็จ</PageTitle>
      </div>
      <CustomerStatusBadge b={b} />
      <Card className="ui-stack">
        <div className="ui-stack ui-stack--sm">
          <p className="u-small u-muted" id="ref-label">รหัสการจอง</p>
          <div className="ui-row">
            <span className="ref-code u-strong u-code" aria-labelledby="ref-label" data-testid="booking-ref">{b.publicRef}</span>
            <Button variant="secondary" icon="copy" onClick={() => void copy()} data-testid="copy-ref">คัดลอกรหัส</Button>
          </div>
          <p role="status" className="u-small">
            {copied === 'ok' ? 'คัดลอกรหัสแล้ว' : copied === 'fail' ? 'คัดลอกไม่ได้ กรุณาจดรหัสไว้' : ''}
          </p>
        </div>
        <BookingFacts b={b} />
      </Card>
      {result.capacityWarning ? (
        <Alert tone="warning" role="status" testId="result-capacity">จำนวนคนมากกว่าที่ห้องจุได้ อาจนั่งไม่สะดวก ติดต่อร้านถ้าต้องการเปลี่ยนห้อง</Alert>
      ) : null}
      <section className="ui-stack ui-stack--sm" aria-labelledby="next-steps">
        <h2 id="next-steps">ขั้นต่อไป</h2>
        <ol className="u-prose">
          <li>ร้านอาจโทรยืนยันก่อนเวลาเริ่ม</li>
          <li>มาถึงตามเวลาและชำระที่หน้าร้าน</li>
          <li>เลื่อนหรือยกเลิก ให้ติดต่อร้านพร้อมรหัสการจอง
            {meta.data ? <> (โทร {meta.data.shopContact.phone} · LINE {meta.data.shopContact.line}{meta.data.shopContact.isSample ? ' ตัวอย่าง' : ''})</> : null}
          </li>
        </ol>
      </section>
      <KeyConditionsNotice compact />
      <div className="ui-row">
        <Link to="/book" className="ui-btn ui-btn--secondary" data-testid="book-another">จองห้องอื่นเพิ่ม</Link>
        <Link to={`/status?${new URLSearchParams({ ref: b.publicRef }).toString()}`} className="ui-btn ui-btn--tertiary" data-testid="done-status">ตรวจสถานะการจอง</Link>
      </div>
    </div>
  );
}
