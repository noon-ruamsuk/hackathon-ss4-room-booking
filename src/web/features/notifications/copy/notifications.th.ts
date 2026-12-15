// Thai copy for staff notifications, in one place (docs/ux-flows.md §2.4 "การแจ้งเตือน", domain-contract §2.9.9).
// Pure: no DOM or React, because the service worker (src/web/sw/sw.ts) imports it too.
// Screens read the declared properties (urgent, icon, ownerOnly) from TYPE_UI, never the type name.
import type { NotificationPayload, NotificationType } from '../../../../domain/index.ts';
import type { IconName } from '../../../../ui/Icon.tsx';
import { formatDateShort, formatDayMonthYear } from '../../../format.ts';

export interface TypeUi {
  /** Label in the bell and on the settings switch. */
  label: string;
  /** Description under the settings switch. */
  description: string;
  urgent: boolean;
  icon: IconName;
  /** Only the OWNER receives it (switch is aria-disabled for STAFF). */
  ownerOnly: boolean;
  /** Counted in the "มีการจองใหม่ n รายการ · ดู" bar over the board. */
  newBookingBar?: boolean;
}

export const TYPE_UI: Readonly<Record<NotificationType, TypeUi>> = {
  NEW_WEB_BOOKING: { label: 'จองใหม่จากเว็บ', description: 'ลูกค้าจองผ่านเว็บ ระบบกันห้องให้แล้ว รอร้านโทรยืนยัน', urgent: false, icon: 'globe', ownerOnly: false, newBookingBar: true },
  UNCONFIRMED_SOON: { label: 'ใกล้เวลา · ลูกค้ายังไม่ยืนยัน', description: 'การจองจะเริ่มภายใน 2 ชม. และลูกค้ายังไม่ยืนยัน', urgent: true, icon: 'alarm', ownerOnly: false },
  BOOKING_CHANGED_BY_OTHER: { label: 'การจองถูกแก้ไขโดยคนอื่น', description: 'พนักงานคนอื่นหรือเจ้าของ เลื่อน ยกเลิก หรือปล่อยห้องของการจองวันนี้', urgent: false, icon: 'refresh', ownerOnly: false },
  CLOSED_DATE_IMPACT: { label: 'วันปิดร้านมีการจอง', description: 'มีการปิดร้านในวันที่มีการจองอยู่ ต้องโทรแจ้งลูกค้า', urgent: false, icon: 'calendarX', ownerOnly: false },
  APPROVAL_REQUESTED: { label: 'รออนุมัติ', description: 'มีการจองล่วงหน้าเกิน 30 วันรอเจ้าของอนุมัติ', urgent: false, icon: 'hourglass', ownerOnly: true },
  APPROVAL_OVERDUE: { label: 'รออนุมัติเกิน 2 ชม.ทำการ', description: 'รายการรออนุมัติเกิน 2 ชม.ทำการ (นับเฉพาะ จ.–ส. 08:00–20:00 น.)', urgent: true, icon: 'warning', ownerOnly: true },
};

/** Floating bar over the board (ux-flows §2.4 "การแจ้งเตือนใหม่ขณะเปิดหน้า"). */
export const NEW_BAR = {
  text: (n: number) => `มีการจองใหม่ ${n} รายการ`,
  view: 'ดู',
  viewLabel: (n: number) => (n > 1 ? `ดูการจองใหม่ล่าสุด (มีใหม่ ${n} รายการ)` : 'ดูการจองใหม่'),
  dismiss: 'ปิดแถบการจองใหม่',
};

/** Settings order (ux-flows table). */
export const SETTINGS_ORDER: readonly NotificationType[] = [
  'NEW_WEB_BOOKING', 'UNCONFIRMED_SOON', 'BOOKING_CHANGED_BY_OTHER', 'CLOSED_DATE_IMPACT', 'APPROVAL_REQUESTED', 'APPROVAL_OVERDUE',
];

export function typeUi(type: string): TypeUi {
  return (TYPE_UI as Record<string, TypeUi>)[type] ?? { label: 'การแจ้งเตือน', description: '', urgent: false, icon: 'bell', ownerOnly: false };
}

type Data = Partial<Pick<NotificationPayload, 'roomId' | 'localDate' | 'start' | 'end' | 'affectedCount'>>;

function timeRange(d: Data): string {
  return d.start && d.end ? `${d.start}–${d.end} น.` : '';
}

/** Where a notification leads. `n` is added only for push clicks (the page marks it read). */
export function targetUrl(n: { type: string; bookingId: number | null; data: Data }, notificationId?: number): string {
  const q = notificationId ? `n=${notificationId}` : '';
  if (n.bookingId != null) return `/staff/bookings/${n.bookingId}${q ? `?${q}` : ''}`;
  if (n.data.localDate) return `/staff/closed-dates?date=${n.data.localDate}${q ? `&${q}` : ''}`;
  return '/staff';
}

/** One-line summary in the bell, e.g. "ห้อง A 15:00–16:00 น. · คุณสมชาย". */
export function bellSummary(n: { data: Data; customerName: string | null; actorDisplayName: string | null }, affectedLabel = true): string {
  const d = n.data;
  const parts: string[] = [];
  if (d.affectedCount != null && d.localDate && affectedLabel) {
    parts.push(`${formatDateShort(d.localDate)} · ${d.affectedCount} การจองต้องแจ้งลูกค้า`);
  } else {
    const where = [d.roomId ? `ห้อง ${d.roomId}` : '', d.localDate ? formatDateShort(d.localDate) : '', timeRange(d)].filter(Boolean).join(' ');
    if (where) parts.push(where);
  }
  if (n.customerName) parts.push(n.customerName);
  if (n.actorDisplayName) parts.push(`โดย ${n.actorDisplayName}`);
  return parts.join(' · ');
}

/** Push title/body (no customer name or phone: shown on the lock screen). */
export function pushText(p: Partial<NotificationPayload> & { type?: string }, nowMs: number, startMs: number | null): { title: string; body: string } {
  const room = p.roomId ? `ห้อง ${p.roomId}` : '';
  const date = p.localDate ? formatDateShort(p.localDate) : '';
  const range = timeRange(p);
  switch (p.type) {
    case 'NEW_WEB_BOOKING':
      return { title: `จองใหม่จากเว็บ · ${room}`, body: `${date} ${range} · รอโทรยืนยัน` };
    case 'APPROVAL_REQUESTED':
      return { title: `รออนุมัติ · ${room}`, body: `${date} ${range} · จองล่วงหน้าเกิน 30 วัน` };
    case 'APPROVAL_OVERDUE':
      return { title: 'รออนุมัติเกิน 2 ชม.ทำการ', body: `${room} ${date} ${range} · ลูกค้ายังรอคำตอบ` };
    case 'UNCONFIRMED_SOON': {
      const mins = startMs ? Math.max(0, Math.round((startMs - nowMs) / 60_000)) : null;
      return { title: mins != null ? `อีก ${mins} นาทีเริ่ม · ยังไม่ยืนยัน` : 'ใกล้เวลา · ยังไม่ยืนยัน', body: `${room} ${range} · กดเพื่อโทรยืนยัน` };
    }
    case 'BOOKING_CHANGED_BY_OTHER':
      return { title: 'การจองถูกแก้ไขโดยคนอื่น', body: `${room} ${date} ${range}` };
    case 'CLOSED_DATE_IMPACT':
      return {
        title: `ปิดร้าน ${p.localDate ? formatDayMonthYear(p.localDate) : ''} · มี ${p.affectedCount ?? 0} การจองต้องแจ้ง`,
        body: 'กดเพื่อดูรายชื่อแล้วโทรแจ้งลูกค้า',
      };
    default:
      return { title: 'ทดสอบการแจ้งเตือน', body: 'เครื่องนี้รับแจ้งเตือนได้แล้ว · กดเพื่อเปิดตารางห้อง' };
  }
}

export const NOTIF_COPY = {
  bellLabel: (n: number | null, capped: boolean) =>
    n === null ? 'การแจ้งเตือน, กำลังโหลด' : n === 0 ? 'การแจ้งเตือน, ไม่มีรายการที่ยังไม่อ่าน' : `การแจ้งเตือน, ยังไม่อ่าน ${capped ? '99+' : n} รายการ`,
  panelTitle: 'การแจ้งเตือน',
  markAll: 'อ่านทั้งหมดแล้ว',
  markedAll: (n: number) => `อ่านทั้งหมดแล้ว ${n} รายการ`,
  filterAll: 'ทั้งหมด',
  filterUnread: (n: string) => `ยังไม่อ่าน (${n})`,
  today: 'วันนี้',
  earlier: 'ก่อนหน้า',
  empty: 'ยังไม่มีการแจ้งเตือน',
  emptyUnread: 'ไม่มีรายการที่ยังไม่อ่าน',
  loadError: 'โหลดการแจ้งเตือนไม่สำเร็จ',
  loadMore: 'ดูเพิ่มเติม',
  settingsLink: 'ตั้งค่าการแจ้งเตือน',
  urgent: 'ด่วน',
  unread: 'ยังไม่อ่าน',
  newArrived: (label: string, summary: string, unread: string) => `การแจ้งเตือนใหม่: ${label} ${summary} · ยังไม่อ่าน ${unread} รายการ`,
  testSent: 'ส่งการแจ้งเตือนทดสอบแล้ว · ถ้าไม่เห็นบนเครื่อง ให้ตรวจโหมดห้ามรบกวน',
  privacy: 'การแจ้งเตือนบนเครื่องจะไม่แสดงเบอร์โทรลูกค้า ชื่อลูกค้ายาวเกิน 20 ตัวอักษรจะถูกตัด ดูข้อมูลเต็มได้เมื่อกดเปิดรายการ',
} as const;
