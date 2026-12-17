// CSV for the activity log export (feature: activity log). Excel-friendly: UTF-8 with BOM, CRLF, every cell
// quoted (RFC 4180). Cells a spreadsheet would run as a formula get a leading apostrophe (CSV injection).
// The Thai labels mirror src/web/copy/messages.th.ts; tests/unit/activity.test.ts fails if they drift.
import type { ActivityItemView, BookingStatusView } from '../contracts/api-types.ts';
import { ACTIVITY_RULES } from '../domain/activity.ts';
import { fromIso, localDateOf, localTimeOf } from '../domain/time.ts';

export const CSV_EVENT_LABEL: Record<string, string> = {
  CREATED: 'สร้างการจอง',
  APPROVED: 'เจ้าของอนุมัติ',
  REJECTED: 'เจ้าของไม่อนุมัติ',
  CONFIRMED: 'ลูกค้ายืนยันแล้ว',
  CHECKED_IN: 'เช็กอิน (มาถึงแล้ว)',
  RESCHEDULED: 'เลื่อน / เปลี่ยนห้อง',
  CANCELLED: 'ยกเลิกการจอง',
  RELEASED_NO_SHOW: 'ปล่อยห้อง (ไม่มาตามนัด)',
};
export const CSV_REASON_LABEL: Record<string, string> = {
  CUSTOMER_CHANGED_PLAN: 'ลูกค้าเปลี่ยนแผน',
  CUSTOMER_BUSY: 'ติดธุระ',
  BOOKED_BY_MISTAKE: 'จองผิด',
  SHOP_CLOSED: 'ร้านปิดวันนั้น',
  SHOP_REJECTED: 'ร้านไม่อนุมัติ',
  UNREACHABLE: 'ติดต่อไม่ได้',
  CUSTOMER_SAID_NO_SHOW: 'ลูกค้าแจ้งไม่มา',
  OTHER: 'อื่น ๆ',
};
export const CSV_NOTICE_LABEL: Record<string, string> = { NORMAL: 'แจ้งปกติ', SHORT_NOTICE: 'กระชั้นชิด' };

const HEADER = ['เวลา', 'การกระทำ', 'เหตุผล', 'แจ้งล่วงหน้า', 'รหัสการจอง', 'ลูกค้า', 'เบอร์โทร', 'ห้อง', 'วันใช้ห้อง', 'เวลาใช้ห้อง',
  'สถานะปัจจุบัน', 'ผู้ทำ', 'รายละเอียดการเลื่อน'];

/** dd/mm/yyyy in the Buddhist era, as on screen. */
export function thaiDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${Number(y) + 543}`;
}

function statusText(s: BookingStatusView): string {
  if (s.lifecycle === 'CANCELLED') return s.approval === 'REJECTED' ? 'ไม่อนุมัติ' : 'ยกเลิกแล้ว';
  if (s.lifecycle === 'RELEASED_NO_SHOW') return 'ปล่อยห้องแล้ว (ไม่มาตามนัด)';
  if (s.approval === 'PENDING') return 'รออนุมัติ';
  if (s.arrival === 'CHECKED_IN') return 'มาถึงแล้ว';
  if (s.confirmation === 'CONFIRMED') return 'ยืนยันแล้ว';
  return 'ยังไม่ยืนยัน';
}

/** 081-234-5678: dashes keep Excel from reading the number and dropping the leading 0. */
export function phoneText(phone: string): string {
  return phone.length === 10 ? `${phone.slice(0, 3)}-${phone.slice(3, 6)}-${phone.slice(6)}` : `${phone.slice(0, 2)}-${phone.slice(2, 5)}-${phone.slice(5)}`;
}

/** One cell: neutralise formula starters, then quote. */
export function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function activityCsv(items: readonly (ActivityItemView & { phone: string })[], truncated: boolean): string {
  const lines = [HEADER.map(csvCell).join(',')];
  for (const it of items) {
    const at = fromIso(it.recordedAt);
    const b = it.booking;
    const ch = it.changes;
    lines.push([
      `${thaiDate(localDateOf(at))} ${localTimeOf(at)}`,
      CSV_EVENT_LABEL[it.action] ?? it.action,
      it.reasonCode ? (CSV_REASON_LABEL[it.reasonCode] ?? it.reasonCode) : '',
      it.noticeClass ? (CSV_NOTICE_LABEL[it.noticeClass] ?? it.noticeClass) : '',
      b.publicRef,
      b.customerName,
      phoneText(it.phone),
      b.roomName,
      thaiDate(b.date),
      `${b.start}–${b.end}`,
      statusText(b.status),
      it.actor.type === 'CUSTOMER_WEB' ? 'ลูกค้า (เว็บ)' : it.actor.staff?.displayName ?? 'ระบบ',
      ch ? `ห้อง ${ch.before.roomId} ${thaiDate(ch.before.date)} ${ch.before.start}–${ch.before.end} → ห้อง ${ch.after.roomId} ${thaiDate(ch.after.date)} ${ch.after.start}–${ch.after.end}` : '',
    ].map(csvCell).join(','));
  }
  if (truncated) lines.push(csvCell(`ตัดที่ ${ACTIVITY_RULES.exportMaxRows} แถว กรุณาเลือกช่วงวันที่ให้สั้นลง`));
  return `﻿${lines.join('\r\n')}\r\n`;
}
