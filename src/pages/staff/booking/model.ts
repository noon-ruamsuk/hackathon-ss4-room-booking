// Staff booking presentation helpers: labels, reason text for disabled actions, error text for failed
// mutations, and toast copy (docs/ux-flows.md §2.4 action table and error table). No rendering here.
import {
  BOOKING_RULES, classifyNotice, formatMinuteOfDay, fromIso, minuteOfDayOf, type AllowedAction, type NoticeClass,
} from '../../../domain/index.ts';
import type { StaffBookingView } from '../../../contracts/api-types.ts';
import type { ApiFail } from '../../../web/api-client/index.ts';
import { COPY, NOTICE_LABEL, invalidStateText, reasonText } from '../../../web/copy/messages.th.ts';
import { dateOfIso, formatDate, formatDayMonthYear, formatTimeRange, timeOfIso, truncate } from '../../../web/format.ts';

export type ActionKey = 'confirm' | 'checkIn' | 'reschedule' | 'cancel' | 'release' | 'approve';

/**
 * Overdue: still active, nobody checked in, and the no-show release time (start + 30 min, BR18) has passed.
 * The server closes confirmation then, so screens offer "ปล่อยห้อง" instead and show the overdue badge.
 */
export function isOverdue(b: Pick<StaffBookingView, 'status' | 'startsAt'>, serverNow: string): boolean {
  return b.status.lifecycle === 'ACTIVE' && b.status.arrival === 'NOT_ARRIVED'
    && fromIso(serverNow) >= fromIso(b.startsAt) + BOOKING_RULES.noShowReleaseAfterMinutes * 60_000;
}

/** Sentence for a booking that accepts no more actions, e.g. "การจองนี้ยกเลิกแล้ว". */
export function closedText(status: string): string {
  if (status === 'REJECTED') return 'การจองนี้ไม่ได้รับอนุมัติ';
  if (status === 'CANCELLED') return 'การจองนี้ยกเลิกแล้ว';
  if (status === 'RELEASED_NO_SHOW') return 'การจองนี้ปล่อยห้องแล้ว (ลูกค้าไม่มาตามนัด)';
  return 'การจองนี้ปิดแล้ว';
}

export const LIFECYCLE_TEXT: Record<string, string> = { ACTIVE: 'ใช้งานอยู่', CANCELLED: 'ยกเลิกแล้ว', RELEASED_NO_SHOW: 'ปล่อยห้องแล้ว (ไม่มาตามนัด)' };
export const APPROVAL_TEXT: Record<string, string> = { NOT_REQUIRED: 'ไม่ต้องอนุมัติ', PENDING: 'รอเจ้าของอนุมัติ', APPROVED: 'เจ้าของอนุมัติแล้ว', REJECTED: 'เจ้าของไม่อนุมัติ' };
export const CONFIRMATION_TEXT: Record<string, string> = { UNCONFIRMED: 'ยังไม่ยืนยัน', CONFIRMED: 'ลูกค้ายืนยันแล้ว' };
export const ARRIVAL_TEXT: Record<string, string> = { NOT_ARRIVED: 'ยังไม่มาถึง', CHECKED_IN: 'มาถึงแล้ว (เช็กอิน)' };

/** "ห้อง A" whether the API sends "A" or "ห้อง A". */
export function roomLabel(b: Pick<StaffBookingView, 'roomName' | 'roomId'>): string {
  const n = b.roomName || b.roomId;
  return n.startsWith('ห้อง') ? n : `ห้อง ${n}`;
}

/** End of the claim including cleaning ("{start}–{blockEnd}"). */
export function blockEnd(b: Pick<StaffBookingView, 'end'>): string {
  return formatMinuteOfDay(minuteOfDayOf(b.end) + BOOKING_RULES.cleaningMinutes);
}

export function summaryLine(b: StaffBookingView): string {
  return `${b.customerName} · ${roomLabel(b)} · ${formatDate(b.date)} ${formatTimeRange(b.start, b.end)}`;
}

function addMinutes(t: string, m: number): string {
  return formatMinuteOfDay(minuteOfDayOf(t) + m);
}

/**
 * Visible reason under a disabled action button (from allowedActions[action].reason). With `serverNow`, a time on
 * another day carries its date ("เช็กอินได้ตั้งแต่ 14 ม.ค. 2570 09:30 น.").
 */
export function actionReasonText(action: ActionKey, a: AllowedAction, b: StaffBookingView, serverNow?: string): string | null {
  if (a.allowed || !a.reason) return null;
  const s = b.status;
  const at = (t: string) => (serverNow && dateOfIso(serverNow) !== b.date ? `${formatDayMonthYear(b.date)} ${t}` : t);
  switch (a.reason) {
    case 'FORBIDDEN':
      return COPY.ownerOnlyHint;
    case 'ALREADY_STARTED':
      return action === 'reschedule' || action === 'cancel' ? 'เลยเวลาเริ่มแล้ว ใช้ "เช็กอิน" หรือ "ปล่อยห้อง" แทน' : reasonText('ALREADY_STARTED', {}, 'staff');
    case 'OUTSIDE_CHECK_IN_WINDOW':
      return s.arrival === 'NOT_ARRIVED' && minuteOfDayOf(b.start) > 0
        ? reasonText('OUTSIDE_CHECK_IN_WINDOW', { time: at(addMinutes(b.start, -BOOKING_RULES.checkInOpensMinutesBeforeStart)) }, 'staff')
        : reasonText('OUTSIDE_CHECK_IN_WINDOW', {}, 'staff');
    case 'RELEASE_TOO_EARLY':
      return `ปล่อยห้องได้ตั้งแต่ ${at(addMinutes(b.start, BOOKING_RULES.noShowReleaseAfterMinutes))} น.`;
    case 'INVALID_STATE':
      if (action === 'confirm' && s.confirmation === 'CONFIRMED') return 'ลูกค้ายืนยันแล้ว';
      if (action === 'checkIn' && s.arrival === 'CHECKED_IN') return 'เช็กอินแล้ว';
      if (action === 'release' && s.arrival === 'CHECKED_IN') return 'ลูกค้าเช็กอินแล้ว ปล่อยห้องไม่ได้';
      if (action === 'approve' && s.approval !== 'PENDING') return 'ไม่มีคำขอที่รออนุมัติ';
      return reasonText('INVALID_STATE', { stateText: invalidStateText(s) }, 'staff');
    default:
      return reasonText(a.reason, {}, 'staff');
  }
}

/** Text for a failed staff mutation (inline alert). */
export function mutationErrorText(fail: ApiFail, b?: StaffBookingView | null): string {
  const code = fail.error.code;
  const d = fail.error.details ?? {};
  switch (code) {
    case 'RELEASE_TOO_EARLY': {
      const at = typeof d['eligibleAt'] === 'string' ? timeOfIso(d['eligibleAt']) : b ? addMinutes(b.start, BOOKING_RULES.noShowReleaseAfterMinutes) : undefined;
      return reasonText('RELEASE_TOO_EARLY', at ? { time: at } : {}, 'staff');
    }
    case 'OUTSIDE_CHECK_IN_WINDOW': {
      const at = typeof d['opensAt'] === 'string' ? timeOfIso(d['opensAt']) : undefined;
      return reasonText('OUTSIDE_CHECK_IN_WINDOW', at ? { time: at } : {}, 'staff');
    }
    case 'INVALID_STATE':
      return reasonText('INVALID_STATE', b ? { stateText: invalidStateText(b.status) } : {}, 'staff');
    case 'UNAUTHENTICATED':
      return COPY.sessionExpired;
    case 'OUTCOME_UNKNOWN':
      return 'ยังไม่ทราบผลการบันทึก (การเชื่อมต่อขาด) กดตรวจผลอีกครั้งได้โดยไม่เกิดรายการซ้ำ';
    default:
      return reasonText(code, {}, 'staff');
  }
}

/** "45 นาที", "3 ชม. 5 นาที", "1 วัน 2 ชม."; from 1 day up, minutes are dropped. */
export function leadText(mins: number): string {
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return h > 0 ? `${d} วัน ${h} ชม.` : `${d} วัน`;
  return h > 0 ? (m > 0 ? `${h} ชม. ${m} นาที` : `${h} ชม.`) : `${m} นาที`;
}

/** Notice preview for cancel and reschedule, counted from the ORIGINAL start (BR15/BR16). */
export function noticePreview(b: StaffBookingView, serverNow: string, verb: 'cancel' | 'reschedule'): { cls: NoticeClass; text: string } {
  const start = fromIso(b.startsAt);
  const now = fromIso(serverNow);
  const cls = classifyNotice(start, now);
  const mins = Math.max(0, Math.floor((start - now) / 60_000));
  const lead = `แจ้งก่อนเวลาเริ่ม ${leadText(mins)}`;
  if (verb === 'cancel') {
    return { cls, text: cls === 'SHORT_NOTICE' ? `${lead} → ระบบบันทึกเป็น 'ยกเลิกกระชั้นชิด' อัตโนมัติ` : `${lead} → ยกเลิกปกติ` };
  }
  return { cls, text: cls === 'SHORT_NOTICE' ? `${lead} → ระบบบันทึกเป็น 'เปลี่ยนการจองกระชั้นชิด'` : `${lead} → เปลี่ยนปกติ` };
}

export function noticeLabel(cls: NoticeClass | undefined | null): string {
  return cls ? NOTICE_LABEL[cls] ?? cls : NOTICE_LABEL['NORMAL'] ?? '';
}

export const TOAST = {
  confirm: (b: StaffBookingView) => `บันทึกการยืนยันแล้ว · ${truncate(b.customerName, 30)} ออกจากคิวโทรตาม`,
  checkIn: (b: StaffBookingView) => `เช็กอินแล้ว · ${roomLabel(b)} ${formatTimeRange(b.start, b.end)}`,
  cancel: (b: StaffBookingView, cls?: NoticeClass) => `ยกเลิกการจองแล้ว (${noticeLabel(cls)}) · คืนเวลา ${b.start}–${blockEnd(b)} น. ${roomLabel(b)}`,
  release: (b: StaffBookingView) => `ปล่อยห้อง ${roomLabel(b).replace(/^ห้อง\s*/, '')} แล้ว · เวลาที่เหลือจองได้อีกครั้ง`,
  approve: () => 'บันทึกอนุมัติแล้ว · ห้องยังกันไว้ อย่าลืมแจ้งลูกค้า',
  reject: (b: StaffBookingView) => `บันทึกไม่อนุมัติแล้ว · ยกเลิกและคืนเวลา${roomLabel(b)} แล้ว`,
  reschedule: (b: StaffBookingView, cls?: NoticeClass) => `เปลี่ยนการจองแล้ว (${noticeLabel(cls)}) · ใหม่: ${roomLabel(b)} ${formatDate(b.date)} ${formatTimeRange(b.start, b.end)}`,
  created: (b: StaffBookingView) => `บันทึกการจองแล้ว · ${roomLabel(b)} ${formatDate(b.date)} ${formatTimeRange(b.start, b.end)}`,
  createdPending: () => "บันทึกเป็น 'รอร้านอนุมัติ' แล้ว และกันห้องไว้ · อย่าลืมแจ้งเจ้าของ",
};

/** Link to the detail route, keeping the board date behind the drawer. */
export function detailHref(b: Pick<StaffBookingView, 'bookingId' | 'date'>): string {
  return `/staff/bookings/${b.bookingId}?date=${b.date}`;
}
