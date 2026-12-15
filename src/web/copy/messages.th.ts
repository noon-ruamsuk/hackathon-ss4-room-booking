// Thai copy for every ReasonCode, in ONE place (docs/ux-flows.md §2.3, §2.4; docs/domain-contract.md §2.6).
// The same text is used for the reason under a disabled chip and for the server error after submit.
import { SECURITY_RULES, type ReasonCode } from '../../domain/index.ts';

export interface MessageParams {
  date?: string; // already formatted Thai date
  label?: string; // closed-date label
  room?: string;
  start?: string;
  blockEnd?: string;
  nextStart?: string;
  latestEnd?: string;
  lastDate?: string;
  earliest?: string;
  time?: string;
  today?: string;
  field?: string;
  stateText?: string;
}

export type MessageContext = 'customer' | 'staff';

type Builder = (p: MessageParams, ctx: MessageContext) => string;

const MESSAGES: Record<ReasonCode, Builder> = {
  CLOSED_SUNDAY: () => 'ร้านปิดทุกวันอาทิตย์ กรุณาเลือกวันจันทร์–เสาร์',
  CLOSED_DATE: (p) => (p.date ? `ร้านปิดวันที่ ${p.date}${p.label ? ` (${p.label})` : ''} กรุณาเลือกวันอื่น` : 'ร้านปิดวันนี้ กรุณาเลือกวันอื่น'),
  OUTSIDE_HOURS: () => 'เวลาใช้ห้องต้องอยู่ระหว่าง 08:00–20:00 น. (วันจันทร์–เสาร์)',
  DURATION_TOO_SHORT: () => 'จองได้ขั้นต่ำ 1 ชั่วโมง',
  DURATION_TOO_LONG: () => 'จองได้สูงสุด 4 ชั่วโมงต่อครั้ง',
  INVALID_SLOT_MINUTE: () => 'เวลาเริ่มและเวลาจบต้องเป็นนาที :00 หรือ :30 เช่น 09:00 หรือ 09:30',
  SLOT_CONFLICT: (p, ctx) => {
    if (ctx === 'staff') return 'ช่วงใหม่ไม่ว่างแล้ว มีการจองหรือเวลาทำความสะอาดทับ การจองเดิมยังอยู่ครบ กรุณาเลือกช่วงอื่น';
    if (p.nextStart && p.latestEnd) {
      return `ต้องเว้น 30 นาทีหลังจบเพื่อทำความสะอาด ช่วงนี้จึงชนการจองถัดไปที่เริ่ม ${p.nextStart} น. กรุณาเลือกให้จบไม่เกิน ${p.latestEnd} น.`;
    }
    if (p.room && p.start && p.blockEnd) {
      return `ห้อง ${p.room} ไม่ว่างช่วง ${p.start}–${p.blockEnd} น. (รวมเวลาทำความสะอาด 30 นาทีหลังการจอง) กรุณาเลือกเวลาหรือห้องอื่น`;
    }
    return 'ช่วงเวลานี้ไม่ว่าง (รวมเวลาทำความสะอาด 30 นาทีหลังการจอง) กรุณาเลือกเวลาหรือห้องอื่น';
  },
  BEYOND_BOOKING_WINDOW: (p, ctx) => (ctx === 'staff'
    ? 'วันที่ไกลเกินกว่าที่ระบบรับจองได้ กรุณาเลือกวันที่ใกล้กว่านี้'
    : `จองผ่านเว็บได้ล่วงหน้าไม่เกิน 30 วัน${p.lastDate ? ` (ถึง ${p.lastDate})` : ''} หากเป็นองค์กรที่ต้องการจองไกลกว่านี้ โปรดโทรหาร้าน`),
  LEAD_TIME_TOO_SHORT: (p) => `ต้องจองผ่านเว็บก่อนเวลาเริ่มอย่างน้อย 1 ชั่วโมง${p.earliest ? ` ตอนนี้เริ่มได้เร็วที่สุด ${p.earliest} น.` : ''} หากต้องการใช้ห้องเร็วกว่านี้ โปรดโทรหาร้าน`,
  PAST_TIME: () => 'เวลานี้ผ่านไปแล้ว กรุณาเลือกเวลาอื่น',
  REQUIRED_FIELD: (p) => FIELD_REQUIRED[p.field ?? ''] ?? 'กรุณากรอกข้อมูลช่องนี้',
  INVALID_PHONE: () => 'เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0 เช่น 0812345678',
  INVALID_PARTY_SIZE: () => 'จำนวนผู้ใช้ห้องต้องเป็นตัวเลขตั้งแต่ 1 คนขึ้นไป (ไม่เกิน 50 คน)',
  INVALID_FIELD: (p) => FIELD_INVALID[p.field ?? ''] ?? 'ข้อมูลบางช่องไม่ถูกต้อง กรุณาตรวจแล้วลองอีกครั้ง',
  STALE_VERSION: () => 'รายการนี้เพิ่งถูกเปลี่ยนโดยพนักงานอีกคน ระบบโหลดข้อมูลล่าสุดแล้ว กรุณาตรวจแล้วทำรายการอีกครั้ง',
  INVALID_STATE: (p) => `ทำรายการไม่ได้ เพราะการจองนี้${p.stateText ?? 'อยู่ในสถานะที่ทำรายการนี้ไม่ได้แล้ว'}`,
  RELEASE_TOO_EARLY: (p) => `ยังปล่อยห้องไม่ได้ ปล่อยได้ตั้งแต่ ${p.time ?? '–'} น. (30 นาทีหลังเวลาเริ่ม)`,
  ALREADY_STARTED: () => 'เลยเวลาเริ่มแล้ว ยกเลิกหรือเลื่อนไม่ได้ ใช้ "เช็กอิน" หรือ "ปล่อยห้อง" แทน',
  OUTSIDE_CHECK_IN_WINDOW: (p) => (p.time ? `เช็กอินได้ตั้งแต่ ${p.time} น. จนถึงเวลาจบการจอง` : 'อยู่นอกช่วงเวลาที่เช็กอินได้ (30 นาทีก่อนเริ่มจนถึงเวลาจบ)'),
  NO_CHANGE: () => 'ช่วงใหม่เหมือนเดิม',
  NOT_FOUND: () => 'ไม่พบข้อมูลที่ต้องการ',
  UNAUTHENTICATED: () => 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
  FORBIDDEN: () => 'ทำรายการนี้ได้เฉพาะเจ้าของร้าน',
  RATE_LIMITED: () => 'ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่',
  IDEMPOTENCY_KEY_REUSED: () => 'คำขอนี้ถูกส่งไปแล้วด้วยข้อมูลอื่น กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง',
  OUTCOME_UNKNOWN: (_p, ctx) => (ctx === 'staff'
    ? 'ยังไม่ทราบผลการบันทึก (การเชื่อมต่อขาด) กำลังตรวจสอบ…'
    : 'การเชื่อมต่อขาดระหว่างส่ง ระบบอาจบันทึกแล้วหรือยังไม่บันทึก กดตรวจผลได้โดยไม่เกิดการจองซ้ำ'),
  SERVER_ERROR: (_p, ctx) => (ctx === 'staff'
    ? 'บันทึกไม่สำเร็จ ข้อมูลเดิมยังอยู่ครบ กรุณาลองอีกครั้ง'
    : 'บันทึกการจองไม่สำเร็จ ยังไม่มีการกันห้อง กรุณาลองอีกครั้ง'),
};

const FIELD_REQUIRED: Record<string, string> = {
  customerName: 'กรุณากรอกชื่อผู้จอง',
  phone: 'กรุณากรอกเบอร์โทร',
  partySize: 'กรุณาระบุจำนวนผู้ใช้ห้อง',
  reasonCode: 'กรุณาเลือกเหตุผล',
  source: 'กรุณาเลือกช่องทาง',
  username: 'กรุณากรอกชื่อผู้ใช้',
  password: 'กรุณากรอกรหัสผ่าน',
  currentPassword: 'กรุณากรอกรหัสผ่านปัจจุบัน',
  newPassword: 'กรุณากรอกรหัสผ่านใหม่',
  displayName: 'กรุณากรอกชื่อที่แสดง',
  temporaryPassword: 'กรุณากรอกรหัสผ่านชั่วคราว',
  publicRef: 'กรุณากรอกรหัสการจอง',
  phoneLast4: 'กรุณากรอกเบอร์โทร 4 ตัวท้าย',
  date: 'กรุณาเลือกวันที่',
};

const FIELD_INVALID: Record<string, string> = {
  customerName: 'ชื่อผู้จองยาวได้ไม่เกิน 100 ตัวอักษร',
  lineContact: 'LINE ID ยาวได้ไม่เกิน 100 ตัวอักษร',
  notes: 'หมายเหตุยาวได้ไม่เกิน 500 ตัวอักษร',
  username: 'ชื่อผู้ใช้ต้องยาว 3–32 ตัว ใช้ได้เฉพาะ a–z 0–9 . _ -',
  displayName: 'ชื่อที่แสดงยาวได้ไม่เกิน 60 ตัวอักษร',
  temporaryPassword: `รหัสผ่านชั่วคราวต้องยาวอย่างน้อย ${SECURITY_RULES.passwordMinLength} ตัวอักษร`,
  newPassword: `รหัสผ่านใหม่ต้องยาวอย่างน้อย ${SECURITY_RULES.passwordMinLength} ตัวอักษร`,
  publicRef: 'รหัสการจองไม่ถูกต้อง',
  phoneLast4: 'กรุณากรอกเบอร์โทร 4 ตัวท้ายเป็นตัวเลข 4 หลัก',
  date: 'วันที่ไม่ถูกต้อง',
  start: 'เวลาเริ่มไม่ถูกต้อง',
  end: 'เวลาจบไม่ถูกต้อง',
  roomId: 'ไม่พบห้องที่เลือก',
  reasonCode: 'กรุณาเลือกเหตุผลจากรายการ',
};

export function reasonText(code: ReasonCode, params: MessageParams = {}, ctx: MessageContext = 'customer'): string {
  return MESSAGES[code](params, ctx);
}

/** Message for one field error (fieldErrors[field] = code). */
export function fieldErrorText(field: string, code: ReasonCode): string {
  return reasonText(code, { field }, 'customer');
}

/** INVALID_STATE wording by lifecycle/arrival (docs/ux-flows.md §2.4 error table). */
export function invalidStateText(s: { lifecycle: string; arrival?: string; approval?: string }): string {
  if (s.lifecycle === 'CANCELLED') return 'ถูกยกเลิกแล้ว';
  if (s.lifecycle === 'RELEASED_NO_SHOW') return 'ปล่อยห้องแล้ว';
  if (s.arrival === 'CHECKED_IN') return 'เช็กอินแล้ว';
  if (s.approval === 'PENDING') return 'ยังรอเจ้าของอนุมัติ';
  return 'อยู่ในสถานะที่ทำรายการนี้ไม่ได้แล้ว';
}

// ---- shared vocabulary (docs/ux-flows.md §2.0) ----
export const COPY = {
  appName: 'จองห้องประชุม',
  loginRate: 'ลองเข้าสู่ระบบผิดหลายครั้งเกินไป กรุณารอ 5 นาทีแล้วลองใหม่',
  sessionExpired: 'หมดเวลาใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง',
  ownerOnly: 'เฉพาะเจ้าของร้าน',
  ownerOnlyHint: 'เฉพาะเจ้าของร้าน · แจ้งเจ้าของทาง LINE หรือโทร',
  offline: 'ไม่มีการเชื่อมต่ออินเทอร์เน็ต',
  offlineStaff: 'ออฟไลน์อยู่ ข้อมูลอาจไม่ล่าสุด และบันทึกไม่ได้จนกว่าจะเชื่อมต่อ',
  sample: '(ตัวอย่าง)',
  busyOther: 'กำลังบันทึกรายการอื่น',
  saving: 'กำลังบันทึก…',
} as const;

export const SOURCE_LABEL: Record<string, string> = {
  WEB: 'เว็บ',
  STAFF_LINE: 'LINE',
  STAFF_PHONE: 'โทรศัพท์',
  STAFF_WALK_IN: 'หน้าร้าน',
};

export const CANCEL_REASON_LABEL: Record<string, string> = {
  CUSTOMER_CHANGED_PLAN: 'ลูกค้าเปลี่ยนแผน',
  CUSTOMER_BUSY: 'ติดธุระ',
  BOOKED_BY_MISTAKE: 'จองผิด',
  SHOP_CLOSED: 'ร้านปิดวันนั้น',
  SHOP_REJECTED: 'ร้านไม่อนุมัติ',
  OTHER: 'อื่น ๆ',
};

export const RELEASE_REASON_LABEL: Record<string, string> = {
  UNREACHABLE: 'ติดต่อไม่ได้',
  CUSTOMER_SAID_NO_SHOW: 'ลูกค้าแจ้งไม่มา',
  OTHER: 'อื่น ๆ',
};

export const ROLE_LABEL: Record<string, string> = { OWNER: 'เจ้าของร้าน', STAFF: 'พนักงาน' };

export const NOTICE_LABEL: Record<string, string> = { NORMAL: 'แจ้งปกติ', SHORT_NOTICE: 'กระชั้นชิด' };

export const EVENT_LABEL: Record<string, string> = {
  CREATED: 'สร้างการจอง',
  APPROVED: 'เจ้าของอนุมัติ',
  REJECTED: 'เจ้าของไม่อนุมัติ',
  CONFIRMED: 'ลูกค้ายืนยันแล้ว',
  CHECKED_IN: 'เช็กอิน (มาถึงแล้ว)',
  RESCHEDULED: 'เลื่อน / เปลี่ยนห้อง',
  CANCELLED: 'ยกเลิกการจอง',
  RELEASED_NO_SHOW: 'ปล่อยห้อง (ไม่มาตามนัด)',
};

/** Shortest password the server accepts (ID-04); forms check this before sending. */
export const PASSWORD_MIN = SECURITY_RULES.passwordMinLength;

/**
 * Copy for a password the server rejected (fieldErrors.newPassword / temporaryPassword + details.reason,
 * PasswordRejectReason in the contract). `which` names the field in the sentence.
 */
export function passwordRejectText(which: 'new' | 'temporary', reason: string | undefined): string {
  const name = which === 'new' ? 'รหัสผ่านใหม่' : 'รหัสผ่านชั่วคราว';
  switch (reason) {
    case 'TOO_LONG': return `${name}ยาวได้ไม่เกิน 128 ตัวอักษร`;
    case 'TOO_COMMON': return `${name}เดาง่ายเกินไป กรุณาตั้งรหัสอื่น`;
    case 'CONTAINS_USERNAME': return `${name}ต้องไม่มีชื่อผู้ใช้อยู่ในรหัส`;
    case 'SAME_AS_CURRENT': return 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสปัจจุบัน';
    default: return `${name}ต้องยาวอย่างน้อย ${PASSWORD_MIN} ตัวอักษร`;
  }
}
