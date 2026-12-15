// Customer page pieces shared by /book/details, /book/done and /status. Layout + copy only.
import type { PublicBookingView } from '../../contracts/api-types.ts';
import { Icon, StatusBadge, customerStatusOf } from '../../ui/index.ts';
import { ariaTimeRange, formatDate, formatTimeRange } from '../../web/format.ts';
import './customer.css';

export function KeyConditionsNotice({ compact = false, headingLevel = 2 }: { compact?: boolean; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={`ui-notice${compact ? ' ui-notice--compact' : ''}`} aria-labelledby="key-conditions-title" data-testid="key-conditions">
      <H id="key-conditions-title" className="u-strong">{compact ? 'เงื่อนไขสำคัญ' : 'ก่อนส่งการจอง โปรดอ่าน'}</H>
      <ul>
        <li className="u-strong"><Icon name="card" size={18} /> ชำระเงินที่หน้าร้านเมื่อมาใช้บริการ · ไม่มีมัดจำ</li>
        {compact ? null : <li>ค่าบริการ: สอบถามอัตราที่ร้าน (ระบบยังไม่มีข้อมูลราคา)</li>}
        <li>ร้านจะโทรยืนยันในวันใช้ห้อง หากยังไม่ได้ยืนยัน</li>
        <li>ต้องการเลื่อนหรือยกเลิก โปรดติดต่อร้านทางโทรศัพท์หรือ LINE แจ้งล่วงหน้าอย่างน้อย 4 ชั่วโมง</li>
        <li>หากไม่มาภายใน 30 นาทีหลังเวลาเริ่ม ร้านอาจปล่อยห้องให้ผู้อื่น</li>
        {compact ? null : <li>ร้านเว้นเวลาทำความสะอาด 30 นาทีหลังการจองทุกครั้ง</li>}
      </ul>
    </section>
  );
}

export function SelectionLine({ roomName, date, start, end }: { roomName: string; date: string; start: string; end: string }) {
  return (
    <span className="u-strong" data-testid="selection-summary">
      {roomName} · {formatDate(date)} · <span aria-label={ariaTimeRange(start, end)}>{formatTimeRange(start, end)}</span>
    </span>
  );
}

export function BookingFacts({ b }: { b: PublicBookingView }) {
  return (
    <dl className="ui-dl" data-testid="booking-facts">
      <dt>ห้อง</dt><dd>{b.roomName}</dd>
      <dt>วันที่</dt><dd>{formatDate(b.date)}</dd>
      <dt>เวลา</dt><dd><span aria-label={ariaTimeRange(b.start, b.end)}>{formatTimeRange(b.start, b.end)}</span></dd>
      <dt>จำนวนคน</dt><dd>{b.partySize} คน</dd>
      <dt>ชื่อผู้จอง</dt><dd>{b.customerNameMasked}</dd>
    </dl>
  );
}

export function CustomerStatusBadge({ b }: { b: PublicBookingView }) {
  // PublicBookingStatus has no `arrival` field, so "มาถึงแล้ว" cannot be shown yet (contract gap, see report).
  return <StatusBadge status={customerStatusOf(b.status)} testId="booking-status" />;
}
