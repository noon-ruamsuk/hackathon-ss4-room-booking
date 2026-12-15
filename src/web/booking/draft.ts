// Customer booking draft and result, kept in sessionStorage (this tab only, cleared when the tab closes).
// - The form values survive "เลือกเวลาใหม่" and a reload.
// - The Idempotency-Key lives with the draft so "ตรวจผลอีกครั้ง" resends the SAME key (IT01) and a new key is
//   made only after the outcome is known (success, or a definite "not saved").
// - The result page reads the booking by its ref; no personal data is put in the URL.
import type { PublicBookingView } from '../../contracts/api-types.ts';
import { normalizePartySize, normalizePhone, BOOKING_RULES } from '../../domain/index.ts';
import { newRequestId } from '../api-client/index.ts';

const DRAFT_KEY = 'ss4.bookingDraft';
const RESULT_KEY = 'ss4.bookingResults';

export interface DraftFields {
  customerName: string;
  phone: string;
  partySize: string;
  lineContact: string;
  notes: string;
}

export interface Draft {
  fields: DraftFields;
  /** Key of the submit in flight or with an unknown outcome; null when the next submit is a new request. */
  idempotencyKey: string | null;
  /** The selection the key was made for; a different selection needs a new key. */
  keyFor: string | null;
}

export const EMPTY_FIELDS: DraftFields = { customerName: '', phone: '', partySize: '', lineContact: '', notes: '' };

function read<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the flow still works, the draft is just not kept
  }
}

export function loadDraft(): Draft {
  const d = read<Draft>(DRAFT_KEY);
  return { fields: { ...EMPTY_FIELDS, ...(d?.fields ?? {}) }, idempotencyKey: d?.idempotencyKey ?? null, keyFor: d?.keyFor ?? null };
}
export function saveDraft(d: Draft): void {
  write(DRAFT_KEY, d);
}
export function clearDraft(): void {
  window.sessionStorage.removeItem(DRAFT_KEY);
}

/** The key to send for this selection: reuse the pending one, or make a new one. */
export function keyForSubmit(d: Draft, selection: string): Draft {
  if (d.idempotencyKey && d.keyFor === selection) return d;
  return { ...d, idempotencyKey: newRequestId(), keyFor: selection };
}

export interface StoredResult {
  booking: PublicBookingView;
  capacityWarning: boolean;
  savedAt: string;
}
export function saveResult(r: StoredResult): void {
  const all = read<Record<string, StoredResult>>(RESULT_KEY) ?? {};
  all[r.booking.publicRef] = r;
  write(RESULT_KEY, all);
}
export function loadResult(ref: string): StoredResult | null {
  return read<Record<string, StoredResult>>(RESULT_KEY)?.[ref] ?? null;
}

// ---- client-side field checks (same rules as the domain; the server checks again) ----
export type FieldName = keyof DraftFields;
export type FieldErrors = Partial<Record<FieldName, string>>;

export function checkField(name: FieldName, value: string): string | null {
  const v = value.trim();
  switch (name) {
    case 'customerName':
      if (!v) return 'กรุณากรอกชื่อผู้จอง';
      return v.length > BOOKING_RULES.nameMaxLength ? `ชื่อผู้จองยาวได้ไม่เกิน ${BOOKING_RULES.nameMaxLength} ตัวอักษร` : null;
    case 'phone':
      if (!v) return 'กรุณากรอกเบอร์โทร';
      return normalizePhone(v) ? null : 'เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0 เช่น 0812345678';
    case 'partySize':
      if (!v) return 'กรุณาระบุจำนวนผู้ใช้ห้อง';
      return normalizePartySize(v) === null ? `จำนวนผู้ใช้ห้องต้องเป็นตัวเลขตั้งแต่ 1 คนขึ้นไป (ไม่เกิน ${BOOKING_RULES.maxPartySize} คน)` : null;
    case 'lineContact':
      return v.length > BOOKING_RULES.lineMaxLength ? `LINE ID ยาวได้ไม่เกิน ${BOOKING_RULES.lineMaxLength} ตัวอักษร` : null;
    case 'notes':
      return v.length > BOOKING_RULES.notesMaxLength ? `หมายเหตุยาวได้ไม่เกิน ${BOOKING_RULES.notesMaxLength} ตัวอักษร` : null;
    default:
      return null;
  }
}

export const FIELD_ORDER: readonly FieldName[] = ['customerName', 'phone', 'partySize', 'lineContact', 'notes'];

export function checkAll(fields: DraftFields): FieldErrors {
  const out: FieldErrors = {};
  for (const f of FIELD_ORDER) {
    const e = checkField(f, fields[f]);
    if (e) out[f] = e;
  }
  return out;
}
