# Domain Contract และ Technical Design: ระบบจองห้องประชุม (Hackathon SS4)

- **ผู้จัดทำ:** right-hand:sa (ขั้น 3 ของ plan.md)
- **อ้างอิง:** `requirements/SA-Meeting-Room-Handoff.md` (หัวข้อ 2, 4, 5, 7.2, 7.3), `plan.md` (D1–D5, H1–H24), `brief.md`, `app/docs/ux-flows.md`
- **สถานะ:** แบบฉบับรวม H1–H22 ที่ Lead รับแล้ว · §2.9 การแจ้งเตือน (H23, H24) เพิ่ม 15 ธ.ค. ตามที่นูญสั่ง รอ Lead รับ · ไฟล์นี้เป็นแหล่งหลักของชื่อ error code ถ้า ux-flows.md ใช้ชื่อต่างจากนี้ ให้ยึดไฟล์นี้
- **ตรวจกับ:** wrangler 4.158 + workerd ในเครื่อง (spike ของ Lead 15 ธ.ค.), hono 5.0.3, vite 8.4.3, react 19.3.1, @playwright/test 1.66.0, @axe-core/playwright 4.14.1
- **เปลี่ยน platform (15 ธ.ค., นูญเลือก):** จาก VM + Bun + ไฟล์ SQLite เป็น **Cloudflare Workers + Durable Object (SQLite)** บน Free plan ไม่มีค่าใช้จ่ายและไม่ต้องใช้บัตร Bun ยังใช้เป็นตัวติดตั้ง package และรันสคริปต์ แต่ runtime ของ server คือ workerd

## 2.0 Stack

| ส่วน | เลือก | เหตุผล |
|---|---|---|
| Platform | **Cloudflare Workers (Free plan)** โดเมน `ss4.zenesta.org` ผูกเป็น Custom Domain | ฟรีจริง ไม่มี server ให้ดูแล HTTPS และใบรับรองจัดการให้ ไม่มี port เปิด |
| API | **Hono 5.0.3** ใน Worker (`src/api`) | routing, signed cookie, middleware ใช้บน Workers ได้ตรง ๆ |
| ข้อมูล | **Durable Object `BookingStore` 1 ตัว (ชื่อ `main`) ที่ใช้ SQLite storage** | Free plan ใช้ได้เฉพาะ DO แบบ SQLite DO รันทีละคำขอ (single-threaded) จึงได้ "ผู้เขียนทีละราย" เหมือนแบบเดิม และ `ctx.storage.transactionSync()` ให้ transaction แบบ sync ที่ rollback เมื่อ throw |
| หน้าเว็บ | Vite 8.4 + React 19.3 build เป็น static แล้วเสิร์ฟด้วย Workers Static Assets (`not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`) | Worker เดียวเสิร์ฟทั้งหน้าเว็บและ API |
| Test | Vitest + `@cloudflare/vitest-plugin` (integration ใน workerd จริง พร้อม `runInDurableObject`) · Playwright 1.66 + @axe-core/playwright | `bun test` รันใน workerd ไม่ได้ จึงใช้ Vitest ชุดเดียวทั้ง unit และ integration |
| เครื่องมือ | **bun** (ติดตั้ง package, `bun.lock`, รันสคริปต์) · **wrangler** (dev, deploy, secrets) เป็น devDependency | – |

ข้อจำกัดของ Free plan ที่เกี่ยวข้อง (เอกสาร Cloudflare, ธ.ค. 2569):
- Worker: CPU 10 ms ต่อคำขอ, 100,000 คำขอต่อวัน งานหนักทั้งหมด (กฎ, SQL, hash รหัสผ่าน) จึงทำใน DO ไม่ใช่ใน Worker
- Durable Object: 100,000 คำขอ/วัน, 13,000 GB-s/วัน, เขียน 100,000 แถว/วัน, อ่าน 5 ล้านแถว/วัน, พื้นที่รวม 5 GB เกินพอสำหรับ demo
- CPU ต่อคำขอของ DO บน Free plan เอกสารไม่ระบุชัด ถ้า hash รหัสผ่านโดน limit ให้ลดรอบ PBKDF2 (ดู R-DO2)

ผล spike ของ Lead บน workerd ในเครื่อง (15 ธ.ค.):

| พฤติกรรม | ผล | ผลต่อแบบ |
|---|---|---|
| `PRAGMA foreign_keys` | เปิดอยู่ (`1`) | – |
| UPDATE ที่ version ไม่ตรง | `rowsWritten: 0` ไม่ throw | เช็ก `rowsWritten === 1` เอง |
| PK ซ้ำใน `transactionSync` | throw `SQLITE_CONSTRAINT_PRIMARYKEY` และ rollback ทั้งก้อน | map เป็น `SLOT_CONFLICT` จาก `message` |
| FK แบบ immediate ผิดใน `transactionSync` | throw `SQLITE_CONSTRAINT_FOREIGNKEY` และ rollback | ใช้ได้ |
| **FK แบบ `DEFERRABLE INITIALLY DEFERRED` ผิด** | **DO ถูก reset ทั้งตัว** ("rolled back to its last known good state") จับด้วย try/catch ไม่ได้ | **ห้ามใช้ deferred FK** เปลี่ยนเป็น FK ปกติและเรียงลำดับคำสั่งให้ถูก (ดู 2.7) |
| `sql.exec("BEGIN")` | ถูกปฏิเสธ ต้องใช้ `transactionSync()` | ไม่มี BEGIN/COMMIT ในโค้ด |
| PBKDF2-SHA256 100,000 / 600,000 รอบ | ทำงานได้ในเครื่อง แต่ production จำกัดที่ 100,000 | ใช้ 100,000 รอบ (ดู R-DO2) |

## 2.1 โครงสร้างโฟลเดอร์และเจ้าของ

```
src/
  domain/              [software] ฟังก์ชันล้วน: ไม่มี I/O ไม่มี UI ไม่เรียกนาฬิกา
    config.ts          ตัวเลขกฎ + H1–H22
    types.ts           Booking, สถานะ 4 มิติ, Room, SlotClaim, Actor, ScheduleSnapshot
    reason-codes.ts    ReasonCode enum ที่ใช้ร่วม server/UI/getStartOptions
    errors.ts          DomainError, Result<T>
    time.ts            local ↔ UTC, slotFloor, daysBetween, dayOfWeek
    slots.ts           expandSlots, blockRange, findConflicts, diffClaims
    rule-checks.ts     ฟังก์ชันตรวจทีละกฎ (แหล่งเดียวของลำดับการตรวจ)
    booking-rules.ts   normalizeDraft, validateBookingRequest
    start-options.ts   getStartOptions, getEndOptions (ใช้ใน UI)
    transitions.ts     checkCancel/Reschedule/Release/Confirm/CheckIn/Approval, classifyNotice
    queues.ts          isInCallQueue, isInApprovalQueue, isApprovalOverdue, businessMinutesBetween (H21)
    notifications.ts   ประเภทแจ้งเตือน, dedupe, payload, รอบตรวจตามเวลา (§2.9, H23–H24)
    grid.ts            buildScheduleSnapshot
  contracts/           [Lead; software+web ต้องตกลงกันก่อนแก้] api-types.ts (DTO, envelope)
  data/                [software] schema.sql, migrate.ts, transaction.ts, seed.ts, invariants.ts, repos/* (รับ SqlStorage เป็นอาร์กิวเมนต์)
  services/            [software] use case ละไฟล์ + clock.ts, idempotency.ts, faults.ts, password.ts (PBKDF2), events.ts (hook ของ domain event)
                       notifications/ = feature folder (§2.9.8)
  infra/               [software] web-push/gateway.ts: ส่ง Web Push (§2.9.9)
  store/               [software] booking-store.ts: class BookingStore extends DurableObject เปิด RPC method ละ use case, migrate ใน blockConcurrencyWhile
  api/                 [software] worker.ts (entry: export default + export BookingStore), app.ts, auth.ts, error-mapping.ts, projections.ts, routes/{public,staff,session,test-only}.ts
  web/                 [web] main.tsx, App.tsx, api-client/, state/, copy/messages.th.ts (ข้อความไทยต่อ ReasonCode), features/notifications/, sw/sw.ts
  ui/                  [web] component kit + theme/tokens.css
  pages/               [web] customer/*, staff/*
scripts/               [software] check-layers.ts
wrangler.jsonc         [Lead] DO binding + migration `new_sqlite_classes`, assets, custom domain, vars
tests/unit | tests/integration  [software]      tests/e2e  [qa]
```

กฎการ import (บังคับด้วย `bun run lint:layers` ข้อยกเว้นอยู่ใน allowlist พร้อมเหตุผล):

| layer | import ได้ | ห้าม |
|---|---|---|
| domain | domain | `node:*`, `cloudflare:*`, react, fetch, `new Date()`/`Date.now()` ที่ไม่มีอาร์กิวเมนต์ |
| contracts | `import type` จาก domain | ค่า runtime |
| data | domain, type `SqlStorage` | services, store, api, web |
| services | domain, data, contracts | store, api, web, hono, infra |
| infra | domain, `import type` จาก `services/notifications/ports`, `@block65/webcrypto-web-push` | data, store, api, web |
| store | services, data, infra, `cloudflare:workers` | api, web, hono |
| api | store (ผ่าน RPC stub เท่านั้น), domain, contracts, hono | data, services |
| web/ui/pages | domain, contracts, ui | data, services, api |

tsconfig แยกเป็นสองไฟล์ ทั้งสองไฟล์มี `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`
- `tsconfig.server.json`: `module: esnext`, `moduleResolution: bundler`, types จาก `wrangler types` (ไฟล์ `worker-configuration.d.ts`)
- `tsconfig.web.json`: bundler + `react-jsx` + DOM
- `tsconfig.tools.json` (เพิ่มในขั้น phase 1): `scripts/`, ไฟล์ config และ `tests/e2e`, `tests/tools` ที่ใช้ type ของ Node แยกจาก type ของ workerd เพื่อไม่ให้ชนกัน

package.json scripts (เรียกด้วย `bun run <ชื่อ>`):

```json
{
  "dev": "concurrently -k -n api,web \"wrangler dev --port 8787\" \"vite\"",
  "typecheck": "wrangler types --strict-vars=false && tsc -p tsconfig.server.json && tsc -p tsconfig.web.json && tsc -p tsconfig.tools.json",
  "build": "bun run typecheck && vite build",
  "preview": "bun run build && wrangler dev",
  "test": "vitest run",
  "test:e2e": "playwright test",
  "deploy": "bun run build && wrangler deploy",
  "lint:layers": "bun scripts/check-layers.ts"
}
```

- Vite dev proxy ส่ง `/api` ไปที่ `127.0.0.1:8787` (wrangler dev) ตอน deploy Worker เสิร์ฟ `dist/web` ผ่าน assets
- ค่าลับตอน dev อยู่ใน `.dev.vars` (ไม่ commit) มี `.dev.vars.example` ใน repo ตอน production ตั้งด้วย `wrangler secret put`
- wrangler ต้องเป็นเวอร์ชันที่รองรับ `compatibility_date` ที่ตั้งไว้ (wrangler 4.158 ในเครื่องรองรับถึง 2026-11-11)

## 2.2 ReasonCode: enum กลางชุดเดียว

ไฟล์ `src/domain/reason-codes.ts` ใช้ทั้งใน error ของ server, ใน `fieldErrors`, ใน reason ต่อช่องของ `getStartOptions` และเป็น key ของข้อความไทยใน `src/web/copy/messages.th.ts`

```ts
export const REASON_CODES = [
  // ชุดหลักจาก UX (19)
  'CLOSED_SUNDAY', 'CLOSED_DATE', 'OUTSIDE_HOURS', 'DURATION_TOO_SHORT', 'DURATION_TOO_LONG',
  'INVALID_SLOT_MINUTE', 'SLOT_CONFLICT', 'BEYOND_BOOKING_WINDOW', 'LEAD_TIME_TOO_SHORT', 'PAST_TIME',
  'REQUIRED_FIELD', 'INVALID_PHONE', 'INVALID_PARTY_SIZE', 'STALE_VERSION', 'INVALID_STATE',
  'RELEASE_TOO_EARLY', 'ALREADY_STARTED', 'OUTCOME_UNKNOWN', 'SERVER_ERROR',
  // ส่วนเพิ่มจาก SA (7) — เหตุผลอยู่ในตารางถัดไป
  'INVALID_FIELD', 'OUTSIDE_CHECK_IN_WINDOW', 'NO_CHANGE', 'NOT_FOUND',
  'UNAUTHENTICATED', 'FORBIDDEN', 'RATE_LIMITED', 'IDEMPOTENCY_KEY_REUSED',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export const CLIENT_ONLY_CODES = ['OUTCOME_UNKNOWN'] as const;  // server ไม่ส่งรหัสนี้
```

**ส่วนเพิ่ม 7 รหัสและเหตุผล** (UX ต้องเขียนข้อความไทยให้ด้วย)

| รหัส | ใช้เมื่อ | ทำไมชุด UX ไม่พอ |
|---|---|---|
| `INVALID_FIELD` | ช่องอื่นนอกจากเบอร์/จำนวนคนผิดรูป: วันที่ผิดรูป, ห้องไม่มี, ชื่อเกิน 100, หมายเหตุเกิน 500, LINE เกิน 100, `reasonCode` ไม่อยู่ในรายการ, ส่ง field ที่ไม่อนุญาต (BR11) | `REQUIRED_FIELD` หมายถึงช่องว่าง ใช้แทนกรณีกรอกแล้วแต่ผิดรูปไม่ได้ |
| `OUTSIDE_CHECK_IN_WINDOW` | เช็กอินก่อน `start − 30` หรือหลัง `end` (H18) | `RELEASE_TOO_EARLY` ใช้กับการปล่อยห้องเท่านั้น |
| `NO_CHANGE` | เลื่อนไปห้อง/เวลาเดิมทุกค่า | ถ้าใช้ `INVALID_STATE` จะทำให้เข้าใจว่าสถานะรายการผิด |
| `NOT_FOUND` | ไม่พบ booking หรือวันปิดที่จะลบ | – |
| `UNAUTHENTICATED` | ไม่มี session, session หมดอายุ หรือชื่อผู้ใช้/รหัสผ่านผิด | ต้องพาไปหน้า login |
| `FORBIDDEN` | พนักงานเรียกงานที่เฉพาะเจ้าของทำได้ (อนุมัติ, วันปิด, จัดการบัญชี) | ใช้คำว่า "เฉพาะเจ้าของร้าน" |
| `RATE_LIMITED` | ล็อกอินผิดเกิน 5 ครั้งใน 5 นาที (ต่อ IP + username) | – |
| `IDEMPOTENCY_KEY_REUSED` | ใช้ `Idempotency-Key` เดิมกับข้อมูลชุดใหม่ (IT02) | เป็นบั๊กของ client UI แสดงข้อความแบบเดียวกับ `SERVER_ERROR` ได้ |

**รหัสเดิมที่ SA เคยเสนอ → ชื่อใหม่** (ใช้แค่เทียบกับร่างก่อนหน้า ไม่มีในโค้ด)

| เดิม | ใหม่ |
|---|---|
| `VALIDATION` | ตาม `fieldErrors` แต่ละช่อง: `REQUIRED_FIELD` / `INVALID_PHONE` / `INVALID_PARTY_SIZE` / `INVALID_FIELD` |
| `CLOSED_DATE` (`closedBy: SUNDAY`) | `CLOSED_SUNDAY` |
| `CLOSED_DATE` (`closedBy: SPECIAL`) | `CLOSED_DATE` |
| `BEYOND_ADVANCE_WINDOW` | `BEYOND_BOOKING_WINDOW` |
| `INVALID_SLOT` | `INVALID_SLOT_MINUTE` |
| `INVALID_DURATION` | `DURATION_TOO_SHORT` (รวม end ≤ start) / `DURATION_TOO_LONG` |
| `TOO_LATE_FOR_WEB` | `LEAD_TIME_TOO_SHORT` |
| `IN_THE_PAST` | `PAST_TIME` |
| `AFTER_START` | `ALREADY_STARTED` |
| `NOT_ELIGIBLE` (release) | `RELEASE_TOO_EARLY` |
| `NOT_ELIGIBLE` (check-in) | `OUTSIDE_CHECK_IN_WINDOW` |
| `NOT_ELIGIBLE` (approval pending) | `INVALID_STATE` + `details.reason: 'APPROVAL_PENDING'` |
| `INTERNAL` (รวม DO ถูก reset หรือเรียก DO ไม่สำเร็จ) | `SERVER_ERROR` (503 + `details.retryable: true` เมื่อเรียก DO ไม่ได้, นอกนั้น 500) |

```ts
// errors.ts
export type FieldName = 'roomId' | 'date' | 'start' | 'end' | 'customerName' | 'phone' | 'partySize' | 'lineContact' | 'notes' | 'reasonCode';
export type FieldReason = Extract<ReasonCode, 'REQUIRED_FIELD' | 'INVALID_PHONE' | 'INVALID_PARTY_SIZE' | 'INVALID_FIELD'>;
export interface DomainError {
  code: ReasonCode;
  fieldErrors?: Partial<Record<FieldName, FieldReason>>;   // มีเมื่อ code เป็น FieldReason
  details?: Record<string, unknown>;                       // เช่น { conflictingSlots }, { eligibleAt }, { maxDays, channel }
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: DomainError };
```

ถ้ามีช่องผิดหลายช่อง `code` ระดับบนคือ reason ของช่องแรกตามลำดับ `FieldName` ข้างบน ส่วน `fieldErrors` มีครบทุกช่อง

| code | HTTP |
|---|---|
| REQUIRED_FIELD, INVALID_PHONE, INVALID_PARTY_SIZE, INVALID_FIELD | 400 |
| CLOSED_SUNDAY, CLOSED_DATE, OUTSIDE_HOURS, DURATION_TOO_*, INVALID_SLOT_MINUTE, BEYOND_BOOKING_WINDOW, LEAD_TIME_TOO_SHORT, PAST_TIME, ALREADY_STARTED, RELEASE_TOO_EARLY, OUTSIDE_CHECK_IN_WINDOW, NO_CHANGE | 422 |
| SLOT_CONFLICT, STALE_VERSION, INVALID_STATE, IDEMPOTENCY_KEY_REUSED | 409 |
| UNAUTHENTICATED 401 · FORBIDDEN 403 · NOT_FOUND 404 · RATE_LIMITED 429 | |
| SERVER_ERROR | 503 (SQLite busy, ให้ลองใหม่ด้วย key เดิม) / 500 |

## 2.3 Types และ config

```ts
// types.ts
export type LocalDate = string;   // 'YYYY-MM-DD' Asia/Bangkok
export type LocalTime = string;   // 'HH:MM'
export type InstantMs = number;   // epoch ms UTC (ใช้ภายใน domain)
export type IsoInstant = string;  // 'YYYY-MM-DDTHH:MM:00Z' (ใช้ที่ DB/API)

export const LIFECYCLES = ['ACTIVE', 'CANCELLED', 'RELEASED_NO_SHOW'] as const;
export const APPROVALS = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export const CONFIRMATIONS = ['UNCONFIRMED', 'CONFIRMED'] as const;
export const ARRIVALS = ['NOT_ARRIVED', 'CHECKED_IN'] as const;                       // H4
export const SOURCES = ['WEB', 'STAFF_LINE', 'STAFF_PHONE', 'STAFF_WALK_IN'] as const;
export const CANCEL_REASONS = ['CUSTOMER_CHANGED_PLAN', 'CUSTOMER_BUSY', 'BOOKED_BY_MISTAKE',
  'SHOP_REJECTED', 'SHOP_CLOSED', 'OTHER'] as const;                                   // H6 + H20
export const RELEASE_REASONS = ['UNREACHABLE', 'CUSTOMER_SAID_NO_SHOW', 'OTHER'] as const; // H6
export type Lifecycle = (typeof LIFECYCLES)[number];      // ฯลฯ สำหรับ Approval, Confirmation, Arrival, BookingSource, CancelReason, ReleaseReason
export type Channel = 'WEB' | 'STAFF';
export type SlotKind = 'USE' | 'CLEANING';
export type NoticeClass = 'NORMAL' | 'SHORT_NOTICE';
export type StaffRole = 'OWNER' | 'STAFF';
export type Actor = { kind: 'CUSTOMER_WEB' } | { kind: 'STAFF'; staffId: string; role: StaffRole };

export interface BookingStatus { lifecycle: Lifecycle; approval: Approval; confirmation: Confirmation; arrival: Arrival }
export interface Room { roomId: string; displayName: string; capacity: number | null; sortOrder: number }
export interface Booking {
  bookingId: number; publicRef: string; roomId: string;
  startsAt: InstantMs; endsAt: InstantMs; localDate: LocalDate;
  customerName: string; phone: string; lineContact: string | null; notes: string | null;
  partySize: number; source: BookingSource; status: BookingStatus;
  version: number; createdAt: InstantMs; updatedAt: InstantMs; createdBy: string | null;
}
export interface PlannedSlot { slotStart: InstantMs; kind: SlotKind }
export interface SlotClaim extends PlannedSlot { roomId: string; bookingId: number }
export interface BookingDraft {           // ไม่มีช่องประเภทลูกค้า (BR11)
  roomId: string; date: string; start: string; end: string;
  customerName: string; phone: string; partySize: number | string; lineContact?: string; notes?: string;
}
export interface ValidatedBooking {
  roomId: string; localDate: LocalDate; startsAt: InstantMs; endsAt: InstantMs;
  customerName: string; phone: string; partySize: number; lineContact: string | null; notes: string | null;
  slots: PlannedSlot[]; approval: 'NOT_REQUIRED' | 'PENDING'; capacityWarning: boolean;
}

// ตารางวันรูปเดียวทั้ง public และ staff (staff มี field เพิ่ม)
export type CellState = 'FREE' | 'BOOKED' | 'PENDING_APPROVAL' | 'CLEANING';   // public ไม่มี PENDING_APPROVAL
export interface ScheduleCell { start: LocalTime; state: CellState; bookingId?: number }   // bookingId มีเฉพาะ staff
export interface ScheduleSnapshot {
  date: LocalDate;
  closedBy: 'SUNDAY' | 'SPECIAL' | null;
  rooms: { roomId: string; displayName: string; capacity: number | null; cells: ScheduleCell[] }[]; // 25 ช่อง 08:00–20:00
}
```

ใน cell ไม่ฝังสถานะ "ผ่านไปแล้ว" หรือ "วันปิด" เพราะสิ่งนั้นขึ้นกับ `serverNow` และ channel ซึ่ง `getStartOptions` คำนวณเอง ผลคือ cell บอกเฉพาะว่ามี claim หรือไม่ ข้อมูลจึงไม่ล้าสมัยเมื่อเวลาผ่านไป

```ts
// config.ts
export const BOOKING_RULES = {
  timeZone: 'Asia/Bangkok', utcOffsetMinutes: 420,   // ไทยไม่มี DST
  openDaysOfWeek: [1, 2, 3, 4, 5, 6],                 // BR01/BR02
  openTime: '08:00', closeTime: '20:00',              // BR01
  slotMinutes: 30,                                    // BR05
  minDurationMinutes: 60, maxDurationMinutes: 240,    // BR04
  cleaningMinutes: 30,                                // BR06
  webMaxAdvanceDays: 30,                              // BR08 + H13 (นับตามวันที่)
  staffMaxAdvanceDays: 365,                           // H20
  shortNoticeMinutes: 240,                            // BR13/BR15/BR16
  noShowReleaseAfterMinutes: 30,                      // BR18
  webMinLeadMinutes: 60,                              // H2
  callQueueLeadMinutes: 60,                           // H3
  checkInOpensMinutesBeforeStart: 30,                 // H18 (เปิดถึงเวลาจบ)
  approvalOverdueBusinessMinutes: 120,                // H7 + H21
  cleaningMayExtendPastClose: true,                   // H1
  noShowReleasesCleaning: true,                       // H5
  unconfirmedSoonAlertMinutes: 120,                   // H24 (การแจ้งเตือน §2.9)
  notificationRetentionDays: 30,                      // §2.9.4
  shopContact: { phone: '02-000-0000', line: '@example-cowork', isSample: true },  // H22 ค่าตัวอย่าง ติดป้าย "ตัวอย่าง"
  maxPartySize: 50, nameMaxLength: 100, notesMaxLength: 500, lineMaxLength: 100,  // ค่าที่ SA ตั้ง
  assumptionIds: ['H1','H2','H3','H4','H5','H6','H7','H8','H9','H10','H11','H12','H13',
                  'H14','H15','H16','H17','H18','H19','H20','H21','H22','H23','H24'],   // ใช้ทำป้าย "สมมติฐาน" ผ่าน /meta
} as const;
export type BookingRules = typeof BOOKING_RULES;
```

สมมติฐานที่เป็นพฤติกรรม ไม่ใช่ตัวเลข อยู่ในโค้ดของฟังก์ชันที่กำกับด้วยรหัส H ในหัวข้อ 2.4: H4, H8, H9, H11, H12, H14–H17, H19, H20

## 2.4 ฟังก์ชัน domain (pure)

**time.ts**
- `toInstant(date, time, cfg)` = `Date.UTC(...) − 420·60000`
- `localDateOf(t)`, `localTimeOf(t)`, `todayOf(now)`, `dayOfWeek(date)`
- `daysBetween(a, b)` นับตามวันที่ (H13)
- `slotFloor(now)` = ปัดลงเป็นรอบ 30 นาที
- `toIso(t)`

**slots.ts**
- `blockRange(s, e)` = `[s, e + 30m)`
- `expandSlots(s, e)`: ทุก 30 นาทีใน `[s, e)` เป็น USE และ `[e, e+30)` เป็น CLEANING (10:00–12:00 ได้ 5 แถว)
- `rangesOverlap(a, b)` = `a.start < b.end && b.start < a.end` (oracle ใน test)
- `findConflicts(planned, claims, selfBookingId | null)`
- `diffClaims(current, nextRoomId, next) → {keep, retype, release, add}`: ห้องเดียวกันคำนวณจากจุดตัดของสองชุด ห้องต่างกันคืนชุดเดิมทั้งหมดแล้วจองชุดใหม่ทั้งหมด ผลเรียงตาม `(roomId, slotStart)`

**rule-checks.ts**: แหล่งเดียวของลำดับการตรวจ แต่ละฟังก์ชันคืน `ReasonCode | null`

```ts
export const DAY_CHECKS = [checkClosed, checkPastDate, checkBookingWindow] as const;          // (date, ctx)
export const START_CHECKS = [checkSlotMinute('start'), checkStartPast, checkLeadTime] as const;   // (date, start, ctx)
export const RANGE_CHECKS = [checkSlotMinute('end'), checkDuration, checkHours, checkConflict] as const; // (date, start, end, ctx)
// ctx = { now, channel, isClosedDate, claimsOf(roomId) | snapshot, ignoreBookingId?, cfg }
```

| ลำดับ | check | reason | ตรรกะ |
|---|---|---|---|
| 1 | checkClosed | `CLOSED_SUNDAY` / `CLOSED_DATE` | `dayOfWeek ∉ openDaysOfWeek` / `isClosedDate(date)` |
| 2 | checkPastDate | `PAST_TIME` | `date < todayOf(now)` (H14) |
| 3 | checkBookingWindow | `BEYOND_BOOKING_WINDOW` | `daysBetween(today, date)` > 30 (WEB) หรือ > 365 (STAFF) |
| 4 | checkSlotMinute(start) | `INVALID_SLOT_MINUTE` | นาทีไม่ใช่ 0/30 |
| 5 | checkStartPast | `PAST_TIME` | `startsAt < slotFloor(now)` ทุก channel (H14: 11:40 เริ่ม 11:30 ได้) |
| 6 | checkLeadTime | `LEAD_TIME_TOO_SHORT` | WEB เท่านั้น: `startsAt − now < 60m` (H2) |
| 7 | checkSlotMinute(end) | `INVALID_SLOT_MINUTE` | |
| 8 | checkDuration | `DURATION_TOO_SHORT` / `DURATION_TOO_LONG` | `< 60` (รวม end ≤ start) / `> 240` |
| 9 | checkHours | `OUTSIDE_HOURS` | `start < 08:00` หรือ `end > 20:00` (H1: cleaning ล้นถึง 20:30 ได้) |
| 10 | checkConflict | `SLOT_CONFLICT` | มี claim ของรายอื่น (ไม่นับ `ignoreBookingId`) ใน `blockRange` |

**booking-rules.ts**: `validateBookingRequest(draft, ctx): Result<ValidatedBooking>`
1. `normalizeDraft` รวม error ทุกช่อง:
   - ช่องบังคับว่างได้ `REQUIRED_FIELD`
   - เบอร์: ตัดช่องว่างและ `-` แล้วต้องตรง `^0\d{8,9}$` ไม่งั้น `INVALID_PHONE`
   - จำนวนคนต้องเป็นจำนวนเต็ม 1–50 ไม่งั้น `INVALID_PARTY_SIZE`
   - ที่เหลือที่ผิดได้ `INVALID_FIELD`
2. `DAY_CHECKS`, `START_CHECKS`, `RANGE_CHECKS` ตามลำดับ เจอข้อแรกที่ผิดแล้วหยุด
   - ฝั่ง server ส่ง `checkConflict` เป็น no-op แล้วให้ service ตรวจกับ DB ภายใต้ lock
   - ฝั่ง UI ตรวจกับ snapshot
3. ผ่านครบ ได้ `approval`:
   - STAFF และ `daysAhead > 30` → `PENDING` เสมอ (BR09, H17)
   - นอกนั้น → `NOT_REQUIRED`
   - และคำนวณ `capacityWarning` (H10)

ผลกับกรณี AT: AT05 ช่วง 07:30–08:30 และ 19:30–20:30 ได้ `OUTSIDE_HOURS`; AT07 ช่วง 09:00–09:30 ได้ `DURATION_TOO_SHORT`, 09:00–13:30 ได้ `DURATION_TOO_LONG`, 09:15–10:15 ได้ `INVALID_SLOT_MINUTE`

**start-options.ts** (ตามสัญญาของ UX ใน ux-flows.md)

```ts
export interface StartOption { start: LocalTime; available: boolean; reason: ReasonCode | null }
export interface EndOption   { end: LocalTime;   available: boolean; reason: ReasonCode | null }

export function getStartOptions(
  schedule: ScheduleSnapshot, roomId: string, date: LocalDate, serverNow: IsoInstant, channel: Channel,
  options?: { ignoreBookingId?: number; cfg?: BookingRules },   // ใช้ตอนเลื่อน: ไม่นับ claim ของตัวเอง
): StartOption[];
export function getEndOptions(
  schedule: ScheduleSnapshot, roomId: string, date: LocalDate, start: LocalTime, serverNow: IsoInstant, channel: Channel,
  options?: { ignoreBookingId?: number; cfg?: BookingRules },
): EndOption[];
```

- **getStartOptions**: คืนทุก start 08:00…19:30 (24 ช่อง) ตามขั้นนี้
  1. ถ้า `DAY_CHECKS` ผิด ทุกช่องได้ reason เดียวกัน
  2. ถ้าไม่ผิด รัน `START_CHECKS`
  3. ผ่านแล้ว ช่องนี้ `available` เมื่อมี end อย่างน้อยหนึ่งค่าใน `getEndOptions` ที่ available
  4. ถ้าไม่มี end ไหนผ่าน reason คือ reason ของ end ที่สั้นที่สุดที่ยาวพอ (`start + 60`) เช่น 19:30 ได้ `OUTSIDE_HOURS` และช่องที่ติดรายการถัดไปได้ `SLOT_CONFLICT`
- **getEndOptions**: คืนทุก end ตั้งแต่ `start+30` ถึง 20:00 แต่ละค่ามี reason จาก `RANGE_CHECKS`
- **สัญญาที่ต้องเป็นจริง (มี test):** สำหรับทุก `(date, start, end, now, channel)`
  - reason ที่ `getStartOptions`/`getEndOptions` คืน
  - เท่ากับ code ที่ `validateBookingRequest` คืน เมื่อข้อมูลช่องอื่นถูกต้อง
  - และเท่ากับที่ server คืน เมื่อ snapshot ตรงกับ DB

**transitions.ts**

| ฟังก์ชัน | เงื่อนไขตามลำดับ (ไม่ผ่านได้ reason) | ผล |
|---|---|---|
| `classifyNotice(originalStart, requestedAt)` | – | `requestedAt <= originalStart − 240m` ได้ NORMAL นอกนั้น SHORT_NOTICE · `requestedAt` = เวลา server ตอนรับคำขอ (H15) |
| `checkCancel(b, now, reason)` | ACTIVE ไม่งั้น `INVALID_STATE` · `now < startsAt` ไม่งั้น `ALREADY_STARTED` (H12) · reason ∈ CANCEL_REASONS และ ≠ SHOP_REJECTED ไม่งั้น `INVALID_FIELD` | noticeClass · ใช้ `SHOP_CLOSED` ได้ (H20) |
| `planReschedule(b, draft, ctx)` | ACTIVE + NOT_ARRIVED ไม่งั้น `INVALID_STATE` · `now < b.startsAt` ไม่งั้น `ALREADY_STARTED` · ห้อง/เวลาเดิมทั้งหมดได้ `NO_CHANGE` · `validateBookingRequest(channel STAFF, ignoreBookingId = b.id)` | `{ next, noticeClass (จากเวลาเริ่มเดิม), approval: approvalAfterReschedule(), confirmation: ค่าเดิม (H17) }` |
| `approvalAfterReschedule(cur, newDaysAhead)` | H11/H17 | PENDING คง PENDING · `newDaysAhead > 30` ได้ PENDING · นอกนั้นคงเดิม (APPROVED ที่เลื่อนภายใน 30 วันคง APPROVED) |
| `checkApproval(b, now)` | ACTIVE + PENDING ไม่งั้น `INVALID_STATE` · `now < startsAt` ไม่งั้น `ALREADY_STARTED` (H17: หลังเริ่มใช้ปล่อยห้องแทน) | APPROVED คง confirmation · REJECTED ได้ CANCELLED + SHOP_REJECTED และคืนช่องเวลา |
| `checkConfirm(b, now)` | ACTIVE + UNCONFIRMED ไม่งั้น `INVALID_STATE` · approval = PENDING ได้ `INVALID_STATE{reason:'APPROVAL_PENDING'}` (H19) · `now < endsAt` ไม่งั้น `INVALID_STATE` · ยังไม่มา (NOT_ARRIVED) และ `now ≥ startsAt + 30m` ได้ `INVALID_STATE{reason:'NO_SHOW_OVERDUE'}` (เกินเวลา: ให้ปล่อยห้องหรือเช็กอินแทน) | |
| `checkCheckIn(b, now)` | ACTIVE + NOT_ARRIVED ไม่งั้น `INVALID_STATE` · approval = PENDING ได้ `INVALID_STATE{reason:'APPROVAL_PENDING'}` (Lead ตัดสินแล้ว) · `startsAt − 30m ≤ now < endsAt` ไม่งั้น `OUTSIDE_CHECK_IN_WINDOW{opensAt, closesAt}` (H18) | ไม่เปลี่ยน confirmation (H16) |
| `checkRelease(b, now)` | ACTIVE + NOT_ARRIVED ไม่งั้น `INVALID_STATE` · `now ≥ startsAt + 30m` ไม่งั้น `RELEASE_TOO_EARLY{eligibleAt}` · ไม่ดูค่า confirmation และ approval (H4) | |
| `claimsReleasedOnNoShow(claims)` | H5 | ทุก claim (USE + CLEANING) |

**queues.ts**
- `isInCallQueue(b, now)` ต้องจริงทุกข้อ:
  - ACTIVE และ approval ∈ {NOT_REQUIRED, APPROVED} (H19: PENDING ไม่เข้าคิว)
  - UNCONFIRMED และ NOT_ARRIVED (H16: เช็กอินแล้วออกจากคิว)
  - `localDate ≤ today` และ `startsAt − now ≤ 60m` (H3: ค้างอยู่จนพนักงานจัดการ)
  - แต่ละรายการมี flag `releasable`
- `isInApprovalQueue(b)` = ACTIVE + PENDING ไม่จำกัดวัน
- `isApprovalOverdue(b, now, closedDates)` = `businessMinutesBetween(b.createdAt, now, closedDates) >= 120` (H7, ครบ 120 นาทีพอดีก็เตือน ตรงกับตัวอย่างใน traceability)
- `businessMinutesBetween(from, to, closedDates, cfg)` (H21):
  - วนทีละวันท้องถิ่นจาก `localDateOf(from)` ถึง `localDateOf(to)`
  - ข้ามวันอาทิตย์และวันใน `closedDates`
  - แต่ละวันนับ `overlap([from, to), [day 08:00, day 20:00))` เป็นนาที แล้วรวม

  ตัวอย่าง: สร้างเสาร์ 19:00 ตรวจจันทร์ 09:30 ได้ 60 + 90 = 150 นาที จึงเกินกำหนด

**grid.ts**: `buildScheduleSnapshot(date, rooms, claims, bookingsById, closedBy, audience)`
- `audience = 'PUBLIC'`: ตัด `bookingId` ออก และรวม PENDING_APPROVAL เข้ากับ BOOKED
- ฟังก์ชันนี้ไม่ใช้ `now`

## 2.5 SQLite DDL

DDL รันใน Durable Object (`ctx.storage.sql`) ซึ่งเปิด foreign keys อยู่แล้ว ไม่ต้องตั้ง WAL หรือ busy timeout

ตอนสร้าง DO (`constructor` → `ctx.blockConcurrencyWhile`):
- อ่านเวอร์ชัน schema จากตาราง `schema_meta(version INTEGER)` แล้วรัน migration ที่ยังไม่ได้รันใน `transactionSync`
- ถ้ายังไม่มีบัญชีเจ้าของ สร้างจาก secret `OWNER_USERNAME` + `OWNER_INITIAL_PASSWORD`

```sql
CREATE TABLE rooms (
  room_id TEXT PRIMARY KEY CHECK (room_id GLOB '[A-Z]'),
  display_name TEXT NOT NULL,
  capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
  sort_order INTEGER NOT NULL UNIQUE
) STRICT;

CREATE TABLE staff (                        -- บัญชีสมาชิก (H9 ฉบับแก้ 15 ธ.ค.): เจ้าของ + พนักงาน
  staff_id TEXT PRIMARY KEY,                -- เช่น 'u-owner', 'u-' + random
  username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (username GLOB '[a-z0-9._-]*' AND length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 60),
  role TEXT NOT NULL CHECK (role IN ('OWNER','STAFF')),
  password_hash TEXT NOT NULL,              -- 'pbkdf2-sha256$600000$<salt b64>$<hash b64>' ไม่เก็บรหัสจริง
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0,1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  session_version INTEGER NOT NULL DEFAULT 1, -- เพิ่มเมื่อเปลี่ยนรหัสหรือปิดบัญชี ทำให้ cookie เก่าใช้ไม่ได้
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
) STRICT;

CREATE TABLE bookings (
  booking_id INTEGER PRIMARY KEY,
  public_ref TEXT NOT NULL UNIQUE CHECK (length(public_ref) BETWEEN 8 AND 16),
  room_id TEXT NOT NULL REFERENCES rooms(room_id),
  starts_at_utc TEXT NOT NULL CHECK (starts_at_utc GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[03]0:00Z'),
  ends_at_utc   TEXT NOT NULL CHECK (ends_at_utc   GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[03]0:00Z'),
  local_date TEXT NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) BETWEEN 1 AND 100),
  phone TEXT NOT NULL CHECK (phone GLOB '0[0-9]*' AND length(phone) BETWEEN 9 AND 10),
  party_size INTEGER NOT NULL CHECK (party_size >= 1),
  line_contact TEXT CHECK (line_contact IS NULL OR length(line_contact) <= 100),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  source TEXT NOT NULL CHECK (source IN ('WEB','STAFF_LINE','STAFF_PHONE','STAFF_WALK_IN')),
  lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (lifecycle IN ('ACTIVE','CANCELLED','RELEASED_NO_SHOW')),
  approval TEXT NOT NULL CHECK (approval IN ('NOT_REQUIRED','PENDING','APPROVED','REJECTED')),
  confirmation TEXT NOT NULL DEFAULT 'UNCONFIRMED' CHECK (confirmation IN ('UNCONFIRMED','CONFIRMED')),
  arrival TEXT NOT NULL DEFAULT 'NOT_ARRIVED' CHECK (arrival IN ('NOT_ARRIVED','CHECKED_IN')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  created_by TEXT REFERENCES staff(staff_id),
  CHECK (ends_at_utc > starts_at_utc),
  CHECK (approval <> 'REJECTED' OR lifecycle = 'CANCELLED'),
  CHECK (NOT (approval = 'PENDING' AND confirmation = 'CONFIRMED')),   -- H19
  CHECK (NOT (approval = 'PENDING' AND arrival = 'CHECKED_IN')),       -- ห้ามเช็กอิน PENDING (Lead ตัดสินแล้ว)
  UNIQUE (booking_id, room_id)
) STRICT;
CREATE INDEX ix_bookings_room_start ON bookings (room_id, starts_at_utc);
CREATE INDEX ix_bookings_local_date ON bookings (local_date, room_id);
CREATE INDEX ix_bookings_call_queue ON bookings (lifecycle, confirmation, starts_at_utc);
CREATE INDEX ix_bookings_approval   ON bookings (approval, starts_at_utc);

CREATE TABLE room_slot_claims (
  room_id TEXT NOT NULL REFERENCES rooms(room_id),
  slot_start_utc TEXT NOT NULL CHECK (slot_start_utc GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[03]0:00Z'),
  booking_id INTEGER NOT NULL,
  slot_kind TEXT NOT NULL CHECK (slot_kind IN ('USE','CLEANING')),
  PRIMARY KEY (room_id, slot_start_utc),
  FOREIGN KEY (booking_id, room_id) REFERENCES bookings (booking_id, room_id)   -- FK ปกติ ห้าม DEFERRABLE (deferred FK ที่ผิดทำให้ DO reset ทั้งตัว)
) STRICT, WITHOUT ROWID;
CREATE INDEX ix_claims_booking ON room_slot_claims (booking_id, room_id);

CREATE TABLE booking_events (
  event_id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(booking_id),
  action TEXT NOT NULL CHECK (action IN ('CREATED','APPROVED','REJECTED','CONFIRMED','CHECKED_IN','RESCHEDULED','CANCELLED','RELEASED_NO_SHOW')),
  reason_code TEXT,
  notice_class TEXT CHECK (notice_class IS NULL OR notice_class IN ('NORMAL','SHORT_NOTICE')),
  requested_at_utc TEXT NOT NULL,          -- H15: เวลา server ตอนรับคำขอ
  recorded_at_utc TEXT NOT NULL,           -- เวลา commit
  actor_type TEXT NOT NULL CHECK (actor_type IN ('CUSTOMER_WEB','STAFF','SYSTEM_SEED')),
  actor_ref TEXT REFERENCES staff(staff_id),
  changes_json TEXT CHECK (changes_json IS NULL OR json_valid(changes_json)),
  CHECK (actor_type <> 'STAFF' OR actor_ref IS NOT NULL)
) STRICT;
CREATE INDEX ix_events_booking ON booking_events (booking_id, recorded_at_utc, event_id);

CREATE TABLE booking_requests (
  scope_key TEXT NOT NULL,
  request_key TEXT NOT NULL CHECK (length(request_key) BETWEEN 16 AND 64),
  payload_hash TEXT NOT NULL,
  booking_id INTEGER REFERENCES bookings(booking_id),
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED')),
  created_at_utc TEXT NOT NULL,
  PRIMARY KEY (scope_key, request_key)
) STRICT, WITHOUT ROWID;

CREATE TABLE closed_dates (
  local_date TEXT PRIMARY KEY CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 100),
  created_by TEXT NOT NULL REFERENCES staff(staff_id),
  created_at_utc TEXT NOT NULL
) STRICT;

CREATE TABLE closed_date_events (           -- ประวัติการตั้งและลบวันปิด (H20 ลบวันปิดได้ จึงต้องเก็บประวัติแยก)
  event_id INTEGER PRIMARY KEY,
  local_date TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('CLOSED','REOPENED')),
  reason TEXT,
  actor_ref TEXT NOT NULL REFERENCES staff(staff_id),
  recorded_at_utc TEXT NOT NULL
) STRICT;
```

ตารางของการแจ้งเตือน (`notifications`, `notification_cursors`, `notification_reads`, `push_subscriptions`) อยู่ใน migration 2 ดู §2.9.3

กติกาที่ต้องเป็นจริงเสมอ (`data/db/invariants.ts` ตรวจท้าย seed และใน `afterEach`):
- ACTIVE มี claim ตรงกับ `expandSlots` ทุกช่อง
- ไม่ ACTIVE มี claim 0 แถว
- ห้องของ claim ตรงกับห้องของ booking

**Seed** (dev/e2e: `/api/__test__/reset`; production: ข้อมูลตัวอย่างเมื่อ var `SEED_DEMO_DATA=1` และตารางยังว่าง; `D0` = วันนี้ ถ้าเป็นอาทิตย์ใช้วันเปิดถัดไป, `D±n` = นับเฉพาะวันเปิด, รับ `SEED_NOW` ได้)

| ข้อมูล | ค่า |
|---|---|
| rooms | A 4 · B 6 · C 8 · D 12 คน (H10) |
| staff | เจ้าของ 1 บัญชีจาก secret `OWNER_USERNAME` + `OWNER_INITIAL_PASSWORD` (ถ้ามีบัญชีอยู่แล้วไม่ทับ) · โหมด demo (var `SEED_DEMO_STAFF=1`) เพิ่ม `staff-morning` "พนักงานกะเช้า" และ `staff-afternoon` "พนักงานกะบ่าย" รหัสจาก secret `DEMO_STAFF_PASSWORD` · ไม่มีรหัสใดอยู่ใน repo |
| closed_dates | D+10 "วันหยุดพิเศษ (ตัวอย่าง)" + event CLOSED |

| # | วัน ห้อง เวลา | source | สถานะ | ใช้สาธิต |
|---|---|---|---|---|
| 1 | D0 A 09:00–11:00 | WEB | ACTIVE/NOT_REQUIRED/CONFIRMED/CHECKED_IN | มาถึงแล้ว |
| 2 | D0 A 13:00–14:00 | STAFF_PHONE | ACTIVE/NOT_REQUIRED/UNCONFIRMED/NOT_ARRIVED | คิวโทรตาม |
| 3 | D0 B 10:00–12:00 | STAFF_LINE | ACTIVE/NOT_REQUIRED/CONFIRMED/NOT_ARRIVED | ยืนยันแล้วแต่ไม่มา (H4) |
| 4 | D0 C 15:00–17:00 | WEB | ACTIVE/NOT_REQUIRED/UNCONFIRMED/CHECKED_IN* | *ถ้า `now` อยู่ในช่วงเช็กอิน ไม่งั้นเป็น NOT_ARRIVED · สาธิต H16 (ออกจากคิว แต่ confirmation ไม่เปลี่ยน) |
| 5 | D0 D 18:00–20:00 | STAFF_PHONE | ACTIVE/NOT_REQUIRED/CONFIRMED | cleaning ล้นถึง 20:30 (H1) |
| 6 | D0 B 14:00–15:00 | WEB | CANCELLED + SHORT_NOTICE | ประวัติ |
| 7 | D-1 A 10:00–11:00 | WEB | RELEASED_NO_SHOW + UNREACHABLE | ประวัติ no-show |
| 8 | D+2 C 10:00–12:00 | WEB | ACTIVE/UNCONFIRMED | อนาคต |
| 9 | D+7 B 13:00–14:00 | STAFF_PHONE | ACTIVE + event RESCHEDULED | ประวัติการเลื่อน |
| 10 | D+10 A 10:00–11:00 | STAFF_PHONE | ACTIVE (ตั้งวันปิดทับทีหลัง) | ผลกระทบของวันปิด (H8) / ยกเลิกด้วย SHOP_CLOSED (H20) |
| 11 | D+35 D 09:00–12:00 | STAFF_PHONE | ACTIVE/PENDING สร้างก่อนหน้า 3 ชม.ทำการ (H21) | คิวรออนุมัติ + เตือน |
| 12 | D+40 D 13:00–15:00 | STAFF_PHONE | ACTIVE/APPROVED/UNCONFIRMED | AT12 |

## 2.6 HTTP API contract

ข้อกำหนดรวม:
- JSON ทุก response รวม error มี `serverNow` (ISO UTC) ระดับบนสุด
- เวลาที่รับเข้าเป็นเวลาท้องถิ่น (`date`, `start`, `end`) ส่วนเวลาที่ส่งออกมีทั้ง UTC และท้องถิ่น
- รูป error:

```json
{ "serverNow": "2026-12-16T03:12:00Z",
  "error": { "code": "REQUIRED_FIELD", "fieldErrors": { "phone": "REQUIRED_FIELD", "partySize": "INVALID_PARTY_SIZE" }, "details": {} } }
```

ข้อความไทยอยู่ที่ `src/web/copy/messages.th.ts` ที่เดียว ใช้ `ReasonCode` เป็น key

**Idempotency:**
- `Idempotency-Key` (UUID) บังคับใน `POST /api/public/bookings` และ `POST /api/staff/bookings` ใส่หรือไม่ก็ได้ใน route แก้ไขอื่น
- ส่งแล้วไม่ได้คำตอบ (timeout หรือเครือข่าย) client ตั้ง `OUTCOME_UNKNOWN` แล้วส่งซ้ำด้วย key เดิมได้ไม่เกิน 2 ครั้ง server คืนผลเดิมพร้อม `replayed: true`
- รูปแบบ key: `^[A-Za-z0-9_-]{16,64}$` (UUID ผ่าน) · ไม่ตรงได้ 400 `INVALID_FIELD` (`details.reason`: `IDEMPOTENCY_KEY_REQUIRED` ใน route ที่บังคับ, `IDEMPOTENCY_KEY_INVALID` ใน route ที่ไม่บังคับ)
- route แก้ไขของพนักงาน (cancel, reschedule, confirmation, check-in, release, approval) เก็บ key ต่อ `พนักงาน + operation + bookingId` พร้อม hash ของ body และ eventId ใน transaction เดียวกับการแก้ไข · ส่งซ้ำด้วย key และ body เดิมได้คำตอบแรก (booking ปัจจุบัน, event เดิม, noticeClass เดิม, `replayed: true`) แทน `STALE_VERSION` · key เดิมกับ body ใหม่ได้ `IDEMPOTENCY_KEY_REUSED` · ถ้าการแก้ไขล้ม (rollback) key ไม่ถูกเก็บ ส่งใหม่ด้วย key เดิมได้ (migration 4: `booking_requests.event_id`)

**H15:** middleware เก็บ `c.var.receivedAt = clock.now()` ทันทีที่รับคำขอ service ใช้ค่านี้เป็นทั้ง `now` ของกฎทุกข้อและ `requested_at_utc` ส่วน `recorded_at_utc` คือเวลาตอน commit

**สาธารณะ (NFR06: response สร้างจาก allowlist ใน `api/projections.ts`)**

| Method Path | Request | Response 2xx |
|---|---|---|
| `GET /api/public/meta` | – | `{ serverNow, today, timeZone, rules:{...ตัวเลขจาก config}, rooms:[{roomId,displayName,capacity}], assumptionIds, shopContact:{phone,line,isSample}, payment:{onSite:true, deposit:false} }` |
| `GET /api/public/schedule?date=` | – | `{ serverNow, schedule: ScheduleSnapshot(PUBLIC), closedLabel: string \| null }` · `closedLabel` = ข้อความวันปิดพิเศษที่เจ้าของเขียน (null ในวันเปิดและวันอาทิตย์) |
| `POST /api/public/bookings` | `{ roomId, date, start, end, customerName, phone, partySize, lineContact?, notes? }` field อื่นได้ `INVALID_FIELD` | `201 { serverNow, booking: PublicBookingView, capacityWarning, replayed }` |
| `GET /api/public/bookings/:publicRef` (ทางเลือก) | – | `{ serverNow, booking: PublicBookingView }` |
| `POST /api/public/bookings/lookup` (หน้า `/status`) | `{ publicRef, phoneLast4 }` · `publicRef` ไม่สนตัวพิมพ์ ตัดช่องว่างและ `-` · `phoneLast4` ตัวเลข 4 หลัก (ผิดรูปได้ `INVALID_FIELD`) | `{ serverNow, booking: PublicBookingView }` · รหัสหรือเบอร์ไม่ตรงได้ `NOT_FOUND` แบบเดียวกัน (ไม่บอกว่ารหัสมีอยู่) · เกิน 10 ครั้ง/10 นาที ต่อ IP ได้ `RATE_LIMITED` (`SECURITY_RULES.publicLookup`) |

`PublicBookingView = { publicRef, roomId, roomName, date, start, end, partySize, customerNameMasked, status:{lifecycle, approval, confirmation, arrival} }` · `arrival` ให้หน้า `/status` บอก "มาถึงแล้ว" ได้ (เฉพาะการจองของผู้ถาม ซึ่งยืนยันด้วยรหัส + เบอร์ 4 ตัวท้ายแล้ว)

ห้ามออกจาก `/api/public/*`:
- bookingId และ publicRef ของรายอื่น
- ชื่อ, เบอร์, LINE, หมายเหตุ, จำนวนคน, source, สถานะ 4 มิติของรายอื่น (PENDING แสดงเป็น BOOKED)
- createdBy และชื่อพนักงาน, event ทั้งหมด
- ข้อความเหตุผลของวันปิดใน `schedule` (ส่งเฉพาะ `closedBy`) · ข้อความที่ลูกค้าเห็นได้แยกเป็น `closedLabel` (เปลี่ยน 16 ธ.ค.: หน้าจองต้องบอกเหตุผล ฟอร์มวันปิดบอกเจ้าของว่า "ลูกค้าเห็นข้อความนี้")
- `SLOT_CONFLICT.details` ส่งเฉพาะ `conflictingSlots`

**ระบบสมาชิก (H9 ฉบับแก้ 15 ธ.ค.: แยกบัญชีเจ้าของกับพนักงาน)**

ลูกค้ายังจองได้โดยไม่ต้องสมัคร ระบบสมาชิกมีเฉพาะฝั่งร้าน

| สิทธิ์ | STAFF | OWNER |
|---|---|---|
| ดูตาราง คิว รายละเอียด, สร้าง/เลื่อน/ยกเลิก, บันทึกยืนยัน, เช็กอิน, ปล่อยห้อง | ✓ | ✓ |
| อนุมัติ/ไม่อนุมัติรายการเกิน 30 วัน (BR09, FR11) | – (ได้ `FORBIDDEN`) | ✓ |
| ตั้ง/ลบวันปิดพิเศษ (Q06) | – | ✓ |
| จัดการบัญชีพนักงาน: เพิ่ม, ปิดใช้งาน, ตั้งรหัสชั่วคราวใหม่ | – | ✓ |
| เปลี่ยนรหัสผ่านของตัวเอง | ✓ | ✓ |

เพิ่ม `FORBIDDEN` (HTTP 403) ใน `REASON_CODES` และ `allowedActions` คืน `{ allowed:false, reason:'FORBIDDEN' }` ให้ปุ่มของพนักงานบอกว่า "เฉพาะเจ้าของ"

| Method Path | Request | Response |
|---|---|---|
| `POST /api/staff/session` | `{ username, password }` | `200 { serverNow, user:{staffId, username, displayName, role, mustChangePassword} }` + cookie · ผิดได้ `UNAUTHENTICATED` (ข้อความเดียวกันทั้งชื่อผิดและรหัสผิด) · เกิน 5 ครั้ง/5 นาที ต่อ IP+username ได้ `RATE_LIMITED` |
| `GET /api/staff/session` / `DELETE` | – | `{ serverNow, user }` / `204` |
| `POST /api/staff/me/password` | `{ currentPassword, newPassword }` | `204` · รหัสใหม่ยาว ≥ 12 ตัว (`SECURITY_RULES.passwordMinLength`, ฟอร์มใช้ค่าเดียวกัน) · ไม่ผ่านได้ `INVALID_FIELD` + `fieldErrors.newPassword` + `details.reason: PasswordRejectReason` · `session_version + 1` แล้วออก cookie ใหม่ |
| `GET /api/staff/users` (OWNER) | – | `{ serverNow, users:[{staffId, username, displayName, role, isActive}] }` |
| `POST /api/staff/users` (OWNER) | `{ username, displayName, temporaryPassword }` | `201` · role เป็น STAFF เสมอ · `must_change_password = 1` · username ซ้ำได้ `INVALID_FIELD` + `fieldErrors.username` และ `details.reason: 'TAKEN'` (UI: "ชื่อผู้ใช้นี้มีอยู่แล้ว") |
| `PATCH /api/staff/users/:id` (OWNER) | `{ displayName?, isActive?, temporaryPassword? }` | `200` · ปิดบัญชีตัวเองไม่ได้ (`INVALID_STATE`) |

- เก็บรหัสด้วย WebCrypto PBKDF2-SHA256 600,000 รอบ salt สุ่ม 16 ไบต์ ทำใน DO (ไม่ทำใน Worker เพราะ CPU 10 ms) เทียบผลด้วยการเปรียบเทียบแบบเวลาคงที่ ถ้าไม่พบ username ให้คำนวณกับ hash หลอกด้วย เพื่อให้เวลาตอบเท่ากัน
- cookie: `setSignedCookie(c, 'rb_staff_session', `${staffId}.${sessionVersion}.${expEpoch}`, SESSION_SECRET, { httpOnly:true, sameSite:'Strict', secure:isProd, path:'/', maxAge:43200 })` ตอนอ่านตรวจลายเซ็น, `exp`, `is_active` และ `session_version` ตรงกับ DB
- middleware `requireRole('OWNER')` ครอบ route ของเจ้าของ ฝั่ง service ตรวจ role ซ้ำอีกชั้น (actor มี `role`)
- บัญชีที่ `must_change_password = 1` ใช้ได้แค่ `/me/password` และ `DELETE session` จนกว่าจะเปลี่ยนรหัส
- `SESSION_SECRET` บังคับใน prod (ไม่มีแล้ว server ไม่ยอมเปิด) ตอน dev สุ่มใหม่ทุกครั้งที่เปิด server
- ไม่มีรหัสใดใน repo มีแค่ `.env.example` ที่เป็นค่าว่าง
- route แก้ไขต้องมี `Content-Type: application/json` (ไม่งั้น 415)
- `/api/staff/*` ใส่ `Cache-Control: no-store`

**พนักงาน** (route แก้ไขรับ `expectedVersion` และตอบ `{ serverNow, booking: StaffBookingView, event, noticeClass?, replayed }`)

| Method Path | Request | หมายเหตุ |
|---|---|---|
| `GET /api/staff/schedule?date=` (getSchedule) | – | `{ serverNow, schedule: ScheduleSnapshot(STAFF), closed:{date,reason}\|null, bookings:[StaffBookingView], counts:{callQueue, approvalQueue, notificationsUnread, notificationsUnreadCapped} }` · 2 ค่าหลังมาจาก §2.9.5 |
| `GET /api/staff/queues` (getWorkQueues) | – | `{ serverNow, callQueue:[StaffBookingView & {releasable}], approvalQueue:[StaffBookingView & {overdue, businessMinutesWaiting, allowedActions}] }` · `allowedActions` คิดตามผู้เรียกด้วย serverNow (STAFF ได้ `approve: {allowed:false, reason:'FORBIDDEN'}`) |
| `GET /api/staff/customers?q=` (searchCustomers) | – | `{ serverNow, customers:[{customerName, phone, lineContact, bookings, lastBookedAt}] }` ลูกค้าที่เคยจองซึ่งชื่อมี q หรือเบอร์มีเลขใน q (3 หลักขึ้นไป) หนึ่งแถวต่อชื่อ+เบอร์ ใหม่สุดก่อน สูงสุด 8 แถว q สั้นกว่า 2 ตัวได้รายการว่าง เฉพาะพนักงานที่ล็อกอิน (401 ถ้าไม่มี session) |
| `GET /api/staff/activity?from&to&action&room&actor&q&limit&cursor` (getActivity, feature: activity log) | – | `{ serverNow, range:{from,to}, items:[BookingEventView + booking:{bookingId, publicRef, customerName, roomId, roomName, date, start, end, status}], summary:{total, byAction, shortNoticeCancels}, nextCursor, staff, rooms }` ทุกการกระทำกับการจองทุกรายการ ใหม่ไปเก่า (`recorded_at_utc DESC, event_id DESC`) กรองตามวันที่บันทึก (ท้องถิ่น, ค่าเริ่มต้น 30 วันล่าสุด, ยาวสุด 366 วัน) `actor` = staffId หรือ `CUSTOMER_WEB` ไม่มีเบอร์โทรในรายการ ตัวกรองผิดได้ 400 `INVALID_FIELD{field}` · flag ปิดได้ 404 |
| `GET /api/staff/activity/export.csv` (exportActivity, OWNER) | – | `text/csv` UTF-8 + BOM, CRLF, ทุกช่อง quote, ช่องที่ขึ้นต้นด้วย `= + - @` tab CR ใส่ `'` นำหน้า (กัน CSV injection), มีเบอร์โทร, สูงสุด 10,000 แถว · STAFF ได้ 403 · `Cache-Control: no-store` |
| `GET /api/staff/bookings/:id` (getBookingDetail) | – | `{ serverNow, booking, events, allowedActions }` |
| `POST /api/staff/bookings` | draft + `source` | เกิน 30 วันได้ PENDING (H17) |
| `POST …/:id/approval` | `{ expectedVersion, decision }` | หลังเวลาเริ่มได้ `ALREADY_STARTED` (H17) |
| `POST …/:id/confirmation` | `{ expectedVersion }` | PENDING ได้ `INVALID_STATE` (H19) |
| `POST …/:id/check-in` | `{ expectedVersion }` | H16, H18 · PENDING ได้ `INVALID_STATE` |
| `POST …/:id/reschedule` | `{ expectedVersion, roomId, date, start, end }` | |
| `POST …/:id/cancel` | `{ expectedVersion, reasonCode }` | รวม `SHOP_CLOSED` (H20) |
| `POST …/:id/release` | `{ expectedVersion, reasonCode }` | |
| `GET /api/staff/closed-dates?from&to` | – | |
| `GET /api/staff/closed-dates/:date/impact` | – | `{ serverNow, affectedBookings }` |
| `POST /api/staff/closed-dates` | `{ date, reason }` | `201 { serverNow, closedDate, affectedBookings }` (H8) |
| `DELETE /api/staff/closed-dates/:date` | – | `200 { serverNow, reopenedDate }` · ไม่มีวันนั้นได้ `NOT_FOUND` · วันที่ก่อนวันนี้ได้ `PAST_TIME` · วันนี้ลบได้ (Lead ตัดสินแล้ว) · UI มี dialog ยืนยัน (H20) |

**allowedActions:** `allowedActions: { cancel, reschedule, confirm, checkIn, release, approve }` แต่ละค่าเป็น `{ allowed: boolean, reason: ReasonCode | null }` คำนวณด้วยฟังก์ชัน `check*` ตัวเดียวกับ service โดยใช้ `serverNow` ทำให้ UI ไม่ต้องคำนวณสิทธิ์เอง และถ้า UI จะคำนวณเองก็เรียกฟังก์ชันเดียวกันจาก `src/domain` ได้

**โหมดทดสอบ:** ลงทะเบียนเมื่อ `APP_TEST_MODE=1` เท่านั้น
- `POST /api/__test__/reset {now, scenario?}`
- `PUT /api/__test__/clock {now}`
- `PUT /api/__test__/faults {point}`

## 2.7 Transaction pseudo-code

```ts
// src/data/transaction.ts — ใช้ใน DO เท่านั้น
export function inWriteTransaction<T>(storage: DurableObjectStorage, fn: (sql: SqlStorage) => T): T {
  try {
    return storage.transactionSync(() => fn(storage.sql));   // fn ต้อง sync ห้าม await (transactionSync บังคับอยู่แล้ว)
  } catch (err) {
    throw mapSqliteError(err);   // message มี SQLITE_CONSTRAINT_PRIMARYKEY/UNIQUE บน room_slot_claims → SLOT_CONFLICT · อื่น ๆ → SERVER_ERROR
  }
}
function updateWithVersion(sql, id, expectedVersion, patch) {
  const r = sql.exec(`UPDATE bookings SET ..., version = version + 1, updated_at_utc = ?
                      WHERE booking_id = ? AND version = ?`, ..., id, expectedVersion);
  if (r.rowsWritten !== 1) throw err('STALE_VERSION', { current: bookings.get(id) });   // UPDATE 0 แถวไม่ throw เอง
}
```

ลำดับคำสั่งเมื่อเปลี่ยนห้อง (เพราะ FK ของ claims ตรวจทันที): ลบ claim เดิมของ booking → UPDATE `bookings.room_id` → INSERT claim ใหม่ ถ้าห้องเดิมให้ลำดับ release → update → retype → add เหมือนเดิม

Durable Object `main` รับคำขอทีละรายการ และทุก use case เป็น RPC method ที่ทำงานใน `transactionSync` ครั้งเดียวโดยไม่มี `await` คั่น ทุกคำสั่งข้างล่างจึงทำงานตามลำดับ และอ่าน `closed_dates` กับ claims ที่ commit แล้วภายใน lock เสมอ (IT05 และ §5.5 กรณีที่ยังไม่มีแถวของวันนั้น) ทุกคำสั่งใช้ `now = receivedAt` (H15)

```
createBooking(actor, key, draft, now):
  tx: idempotent(scope(actor,'create'), key, normalized, () =>
        v = validateBookingRequest(draft, {now, channel, rooms, isClosedDate: closedDates.has})   // ไม่ผ่านได้ CLOSED_*/PAST_TIME/...
        if findConflicts(v.slots, claims.inRoom(v.roomId, v.slots), null) → SLOT_CONFLICT
        b = bookings.insert({...v, lifecycle:ACTIVE, version:1})
        claims.insertMany(v.roomId, v.slots, b.id)          // PK กันซ้ำอีกชั้น
        faults.hit('afterClaimsWritten')
        events.insert(CREATED, actor, requested=now, recorded=clock.now()))

reschedule(staff, id, v, draft, now):
  tx: b = loadForUpdate(id, v)
      p = planReschedule(b, draft, {now, ..., ignoreBookingId: b.id})   // ALREADY_STARTED / NO_CHANGE / กฎช่องเวลา
      d = diffClaims(claims.byBooking(b.id), p.next.roomId, p.next.slots)
      if findConflicts(d.add, claims.inRoom(...), b.id) → SLOT_CONFLICT    // rollback, ช่องเดิมอยู่ครบ (BR17)
      claims.delete(d.release, WHERE booking_id=b.id)
      updateWithVersion(b.id, v, {room, starts, ends, local_date, approval:p.approval})   // confirmation คงเดิม (H17)
      claims.retype(d.retype); claims.insert(d.add)
      faults.hit('afterClaimsWritten')
      events.insert(RESCHEDULED, p.noticeClass, changes:{before, after})
  FK ปกติตรวจทุกคำสั่ง ห้องของ claim จึงตรงกับ booking เสมอ

cancelBooking(staff, id, v, reason, now):
  tx: b = loadForUpdate; notice = checkCancel(b, now, reason)
      updateWithVersion(... lifecycle:CANCELLED); claims.deleteByBooking(b.id)   // คืนเฉพาะช่องของตัวเอง (BR14)
      faults.hit('beforeCommit'); events.insert(CANCELLED, reason, notice)

recordApproval(staff, id, v, decision, now):
  tx: b = loadForUpdate; checkApproval(b, now)                // ALREADY_STARTED หลังเวลาเริ่ม (H17)
      APPROVED → updateWithVersion(approval:APPROVED)
      REJECTED → updateWithVersion(approval:REJECTED, lifecycle:CANCELLED) + claims.deleteByBooking
      events.insert(APPROVED|REJECTED, reason: SHOP_REJECTED?)

releaseNoShow(staff, id, v, reason, now):
  tx: b = loadForUpdate; checkRelease(b, now)                 // RELEASE_TOO_EARLY{eligibleAt}
      updateWithVersion(lifecycle:RELEASED_NO_SHOW)
      claims.delete(claimsReleasedOnNoShow(claims.byBooking(b.id)))   // H5 ทุกช่อง
      events.insert(RELEASED_NO_SHOW, reason)

confirm / checkIn: loadForUpdate → checkConfirm|checkCheckIn → updateWithVersion → event

setClosedDate(staff, date, reason, now):
  tx: date < today → PAST_TIME · Sunday → CLOSED_SUNDAY · มีอยู่แล้ว → INVALID_STATE
      closedDates.insert; closedDateEvents.insert(CLOSED)
      affected = bookings(local_date=date, ACTIVE)            // H8: ไม่ยกเลิกเอง พนักงานใช้ cancel + SHOP_CLOSED (H20)
  IT05: ปิดวันก่อน → การจองถัดไปได้ CLOSED_DATE · จองก่อน → รายการนั้นอยู่ใน affected

reopenClosedDate(staff, date, now):
  tx: !closedDates.has(date) → NOT_FOUND · date < today → PAST_TIME (วันนี้ลบได้)
      closedDates.delete(date); closedDateEvents.insert(REOPENED)
```

การอ่านหลาย query (schedule, queues, detail) เป็น RPC method เดียวที่ไม่มี `await` คั่น DO จึงไม่สลับไปทำคำขออื่นระหว่างนั้น ทุก query เห็นข้อมูลชุดเดียวกัน

## 2.8 แผนทดสอบ

**การปลอมนาฬิกา**
- Domain รับ `now` เป็นอาร์กิวเมนต์
- Service inject `createFixedClock(iso)` ที่มี `.set()`/`.advance()` และ middleware ใช้ clock ตัวเดียวกันสร้าง `receivedAt`
- Integration: `@cloudflare/vitest-plugin` รันใน workerd จริง ใช้ `runInDurableObject` เรียก service ใน DO ตรง ๆ และ `reset()` ล้างข้อมูลระหว่าง test
- E2E: Playwright เปิด `wrangler dev` ด้วย var `APP_TEST_MODE=1` แต่ละ test เรียก `/api/__test__/reset {now}` (route นี้ไม่ลงทะเบียนเมื่อ deploy)
- UI ใช้ `serverNow` จาก response จึงไม่พึ่งนาฬิกาเบราว์เซอร์ ส่วน `page.clock.setFixedTime` ใช้แค่ให้ข้อความบนจอตรงกัน เพราะ `page.clock` ไม่กระทบ server

**การทำงานพร้อมกัน:** ยิง `Promise.all` หลายคำขอเข้า Worker (`SELF.fetch`) แล้วดูว่าสำเร็จ 1 ที่เหลือ `SLOT_CONFLICT` และเรียก `assertInvariants` ใน `afterEach` (ไม่มีกรณี BUSY เพราะ DO เขียนทีละรายการ)

**ปลอมความล้มเหลว:** `faults.hit(point)`

| กรณี | Unit | Integration | E2E (desktop + mobile + axe) |
|---|---|---|---|
| AT01 | buildScheduleSnapshot | GET schedule ครบ 4 ห้อง + serverNow | 2 context คนละกะเห็นตรงกัน |
| AT02 | normalizeDraft | POST public ตรงกับ staff detail · field ประเภทลูกค้าได้ INVALID_FIELD | flow ลูกค้า |
| AT03 | REQUIRED_FIELD ทีละช่อง | ไม่มีแถวใหม่ | error ผูกกับช่อง (`aria-describedby`) |
| AT04 | – | 3 source + LINE/หมายเหตุ | พนักงานเพิ่มรายการ |
| AT05 | OUTSIDE_HOURS ขอบเวลา | public = staff | – |
| AT06 | CLOSED_SUNDAY / CLOSED_DATE | ทั้งสองช่องทางได้ 422 | ช่องเวลาแสดง reason |
| AT07 | DURATION_TOO_SHORT/LONG, INVALID_SLOT_MINUTE | – | – |
| AT08 | findConflicts + oracle | 4 กรณีกับ DB | ช่อง CLEANING กดไม่ได้ |
| AT09 | – | web + staff พร้อมกันได้ 1 สำเร็จ | 2 context ฝ่ายแพ้เห็น SLOT_CONFLICT |
| AT10 | +30 ผ่าน, +31 ได้ BEYOND_BOOKING_WINDOW | 422 | วันเกินกำหนดถูกปิด |
| AT11 | staff +31 ได้ PENDING | จองทับได้ SLOT_CONFLICT · อยู่ใน approvalQueue ไม่อยู่ใน callQueue | คิวแยกกัน |
| AT12 | checkApproval คง confirmation | ยังกันห้อง · UNCONFIRMED | – |
| AT13 | – | REJECTED แล้ว claims 0 + event | – |
| AT14 | isInCallQueue (รวม H16, H19) | confirm แล้วออกจากคิว | โทรตามแล้วยืนยัน |
| AT15 | diffClaims + NORMAL | claims + before/after | – |
| AT16 | SHORT_NOTICE ที่ 10:01 | ย้ายข้ามห้องและวัน | dialog เลื่อน |
| AT17 | – | ชน cleaning ได้ 409 · fault ได้ rollback | – |
| AT18 | – | 2 รายการย้ายมาช่องเดียวกันได้ 1 สำเร็จ | – |
| AT19/AT20 | classifyNotice ขอบ 4 ชม. | คืน 14:00–15:30 · event | ยกเลิกด้วยเหตุผลสั้น |
| AT21 | – | fault beforeCommit ได้ 500 รายการคงเดิม | UI แจ้งล้มเหลว รายการคงเดิม |
| AT22 | 11:29 ได้ RELEASE_TOO_EARLY / 11:30 ผ่าน | ไม่ปล่อยเอง | ปุ่มเปิดตามเวลา |
| AT23 | claimsReleasedOnNoShow | event + reason, claims 0 | – |
| AT24 | – | ไม่มี field การชำระเงิน | ข้อความ "ชำระที่หน้าร้าน ไม่มีมัดจำ" |
| IT01/IT02 | – | replay / IDEMPOTENCY_KEY_REUSED | client ส่งซ้ำหลัง timeout |
| IT03 | – | STALE_VERSION + current | UI โหลดใหม่ |
| IT04 | – | fault หลัง claims, ไม่มี claim กำพร้า | – |
| IT05 | – | ทั้งสองลำดับ (ปิดวันก่อน/จองก่อน) | – |
| **H14** | PAST_TIME: 11:40 เริ่ม 11:30 ผ่าน, 11:00 ไม่ผ่าน, วันก่อนไม่ผ่าน | staff create | – |
| **H15** | – | requested_at = receivedAt แม้ commit ช้า | – |
| **H16/H18** | ช่วงเช็กอิน start−30 ถึง end · OUTSIDE_CHECK_IN_WINDOW · PENDING ได้ INVALID_STATE | เช็กอินแล้วออกจากคิว confirmation เดิม · DB CHECK กัน PENDING+CHECKED_IN | – |
| **H17** | approvalAfterReschedule ทุกกรณี · checkApproval หลังเริ่ม | recordApproval หลังเริ่มได้ ALREADY_STARTED | – |
| **H19** | checkConfirm PENDING | DB CHECK กันอีกชั้น | – |
| **H20** | SHOP_CLOSED ผ่าน, SHOP_REJECTED ใน cancel ไม่ผ่าน · staff +365 ผ่าน, +366 ได้ BEYOND_BOOKING_WINDOW | ยกเลิกรายการในวันปิด · ลบวันปิดของวันนี้ได้, ของเมื่อวานได้ PAST_TIME, มี event REOPENED | dialog ยืนยันการลบวันปิด |
| **H21** | businessMinutesBetween: ข้ามอาทิตย์, วันปิด, ก่อน 08:00, หลัง 20:00 | approvalQueue.overdue | – |
| **H22** | – | /meta มี shopContact.isSample = true | ป้าย "ตัวอย่าง" ข้างเบอร์/LINE ร้าน |
| **สัญญา UX** | `getStartOptions`/`getEndOptions` ให้ reason เท่ากับ `validateBookingRequest` ทุก start×end × 3 ค่าของ now × 2 channel | snapshot จาก API แล้วเทียบผล POST จริง | reason บนจอตรงกับ error |
| **NFR06** | projection | JSON public ไม่มีคีย์ต้องห้าม | – |

## 2.9 การแจ้งเตือน (in-app + Web Push)

เพิ่ม 15 ธ.ค. ตามที่นูญสั่ง (H23, H24) ใช้กับ STAFF และ OWNER เท่านั้น ลูกค้าไม่ได้รับ push

### 2.9.1 ขอบเขต และเหตุผลที่ไม่ขัด C04

- มี 2 ฟีเจอร์ แยก flag กัน
  - **ศูนย์แจ้งเตือนในแอป** (`FEATURE_NOTIFICATIONS`): กระดิ่งที่หัวจอพนักงาน มีตัวเลขยังไม่อ่าน และรายการแจ้งเตือน
  - **Web Push** (`FEATURE_PUSH`, ต้องเปิด `FEATURE_NOTIFICATIONS` ด้วย): ส่งแจ้งเตือนไปที่อุปกรณ์ที่พนักงานกดเปิดรับเอง
- **ไม่ขัด C04, BR10 และ SA บรรทัด 80, 152**
  - ระบบไม่ส่ง LINE, SMS หรืออีเมลอัตโนมัติไปหาลูกค้าหรือเจ้าของ
  - การแจ้งเตือนอยู่ในเครื่องมือของร้านเอง และไปถึงเฉพาะบัญชีพนักงานที่ล็อกอินและเปิดรับบนอุปกรณ์ของตัวเอง
  - พนักงานยังโทรหรือ LINE หาลูกค้าและเจ้าของด้วยมือเหมือนเดิม
- **ไม่ขัด SA บรรทัด 566**: การแจ้งเตือนไม่เปลี่ยนสถานะการจอง ไม่อนุมัติและไม่ยกเลิกอะไรเอง
- push เป็น best effort คือช่องทางเสริม ช่องทางหลักคือกระดิ่งในแอป ซึ่งอัปเดตทันทีผ่านช่องทาง realtime (§2.9.7) และ poll ทุก 30 วินาทีเป็นทางสำรอง

### 2.9.2 ประเภทการแจ้งเตือน

```ts
// src/domain/notifications.ts (pure)
export const NOTIFICATION_TYPES = ['NEW_WEB_BOOKING', 'APPROVAL_REQUESTED', 'APPROVAL_OVERDUE',
  'UNCONFIRMED_SOON', 'BOOKING_CHANGED_BY_OTHER', 'CLOSED_DATE_IMPACT'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type Audience = 'ALL_STAFF' | 'OWNER_ONLY' | 'ONE_STAFF';   // ALL_STAFF รวม OWNER
```

| type | ผู้รับ | เกิดเมื่อ | dedupe_key | push (TTL · Urgency) |
|---|---|---|---|---|
| `NEW_WEB_BOOKING` | ALL_STAFF | `createBooking` ที่ actor = `CUSTOMER_WEB` commit แล้ว | `NEW_WEB_BOOKING:{bookingId}` | 1 ชม. · normal |
| `APPROVAL_REQUESTED` | OWNER_ONLY | รายการเข้าสู่ `approval = PENDING`: staff จองเกิน 30 วัน หรือเลื่อนจนกลายเป็น PENDING (H17) · รายการที่ PENDING อยู่แล้วและถูกเลื่อนไม่นับ | `APPROVAL_REQUESTED:{bookingId}:v{versionหลังเปลี่ยน}` | 4 ชม. · normal |
| `APPROVAL_OVERDUE` | ALL_STAFF (เจ้าของตัดสิน พนักงานโทรหรือ LINE ตามเจ้าของตาม BR10) | ตามเวลา: `isApprovalOverdue(b, now, closedDates)` เป็นจริง (H7, H21, H24) ใช้ฟังก์ชันเดียวกับป้าย overdue ในคิว | `APPROVAL_OVERDUE:{bookingId}` | 2 ชม. · high |
| `UNCONFIRMED_SOON` | ALL_STAFF | ตามเวลา: ACTIVE, approval ∈ {NOT_REQUIRED, APPROVED}, UNCONFIRMED, NOT_ARRIVED และ `0 < startsAt − now ≤ 120 นาที` (H24) | `UNCONFIRMED_SOON:{bookingId}:{starts_at_utc}` (เลื่อนเวลาแล้วเตือนใหม่ได้) | ถึงเวลาเริ่ม (อย่างน้อย 60 วินาที) · high |
| `BOOKING_CHANGED_BY_OTHER` (ทางเลือก, ปิดไว้ก่อน `notifyChangedByOther: false`) | ALL_STAFF ยกเว้นคนที่แก้เอง (`actor_staff_id`) ตรงกับ ux-flows | staff บันทึก RESCHEDULED/CANCELLED/RELEASED_NO_SHOW กับรายการที่ `local_date` = วันนี้ (ตอบคำถามข้อ 3 ของ ux-flows: เฉพาะวันนี้ เพื่อไม่ให้แจ้งถี่) | `BOOKING_CHANGED_BY_OTHER:{eventId}` | 1 ชม. · low |
| `CLOSED_DATE_IMPACT` | ALL_STAFF | `setClosedDate` commit แล้ว และ `affectedBookings ≥ 1` (H8: พนักงานต้องโทรแจ้งลูกค้า) | `CLOSED_DATE_IMPACT:{closedDateEventId}` | 12 ชม. · normal |

กติกา dedupe:
- เขียนด้วย `INSERT … ON CONFLICT(dedupe_key) DO NOTHING` ทำให้รอบตรวจซ้ำ, alarm ที่รันซ้ำ (at-least-once) และคำขอ replay (IT01) ไม่สร้างแถวซ้ำ
- key สร้างจากฟังก์ชัน `dedupeKey(type, parts)` ใน domain ที่เดียว ความยาว 8–120 ตัว

**payload** (allowlist ใน `buildNotificationPayload`, ไม่เกิน 512 ไบต์):

```ts
export interface NotificationPayload {
  v: 1; notificationId: number; type: NotificationType;
  bookingId: number | null; roomId?: string; localDate?: LocalDate; start?: LocalTime; end?: LocalTime;
  affectedCount?: number;       // CLOSED_DATE_IMPACT
}
```

ห้ามใส่ชื่อลูกค้า เบอร์ LINE หมายเหตุ จำนวนคน หรือ publicRef ใน payload และใน push เพราะ OS แสดงข้อความ push บนหน้าจอล็อก ข้อความไทยประกอบที่ฝั่ง web จาก `type` + payload

**ชื่อในกระดิ่งกับใน push ต่างกัน:**
- รายการในกระดิ่ง (S6) แสดงชื่อลูกค้าได้ เพราะ API join `customerName` และ `actorDisplayName` จากตาราง `bookings`/`staff` ตอนอ่าน ผ่าน session ไม่ได้เก็บไว้ในแถว notification
- ข้อความ push ใน sw.js ต้องตัด `{name}` ออกจาก copy ของ ux-flows (ต้องให้ UX ปรับ ดูรายงาน)

### 2.9.3 DDL (migration 2)

- เพิ่มเป็น migration ลำดับที่ 2
- `migrate.ts` รันใน `transactionSync` เดียวกับการเปลี่ยน `schema_meta.version` จาก 1 เป็น 2
- FK ทุกตัวเป็นแบบปกติ ห้าม DEFERRABLE (R-DO3)
- ชื่อคอลัมน์ใช้แบบเดียวกับตารางเดิม (`*_id`, `*_at_utc`, `*_json`) ซึ่งตรงกับ id, created_at, payload ในโจทย์

```sql
CREATE TABLE notifications (
  notification_id INTEGER PRIMARY KEY,            -- เพิ่มขึ้นเรื่อย ๆ ใช้เป็น cursor ของรายการและของการอ่าน
  type TEXT NOT NULL CHECK (type IN ('NEW_WEB_BOOKING','APPROVAL_REQUESTED','APPROVAL_OVERDUE',
                                     'UNCONFIRMED_SOON','BOOKING_CHANGED_BY_OTHER','CLOSED_DATE_IMPACT')),
  audience TEXT NOT NULL CHECK (audience IN ('ALL_STAFF','OWNER_ONLY','ONE_STAFF')),
  recipient_staff_id TEXT REFERENCES staff(staff_id),
  actor_staff_id TEXT REFERENCES staff(staff_id),   -- คนที่ทำให้เกิด (ไม่แจ้งกลับหาตัวเอง) · NULL = ระบบหรือลูกค้า
  booking_id INTEGER REFERENCES bookings(booking_id),
  local_date TEXT CHECK (local_date IS NULL OR local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND length(payload_json) <= 512),
  dedupe_key TEXT NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 8 AND 120),
  created_at_utc TEXT NOT NULL,
  push_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (push_status IN ('PENDING','DONE','SKIPPED')),
  push_attempts INTEGER NOT NULL DEFAULT 0 CHECK (push_attempts >= 0),
  CHECK ((audience = 'ONE_STAFF') = (recipient_staff_id IS NOT NULL)),
  CHECK (booking_id IS NOT NULL OR local_date IS NOT NULL)
) STRICT;
CREATE INDEX ix_notifications_created ON notifications (created_at_utc);
CREATE INDEX ix_notifications_push ON notifications (push_status, notification_id);

CREATE TABLE notification_cursors (               -- 1 แถวต่อบัญชี: อ่านถึง id ไหนแล้ว
  staff_id TEXT PRIMARY KEY REFERENCES staff(staff_id),
  read_through_id INTEGER NOT NULL DEFAULT 0 CHECK (read_through_id >= 0),
  updated_at_utc TEXT NOT NULL
) STRICT;

CREATE TABLE notification_reads (                 -- อ่านทีละรายการ เก็บเฉพาะ id ที่มากกว่า read_through_id
  staff_id TEXT NOT NULL REFERENCES staff(staff_id),
  notification_id INTEGER NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
  read_at_utc TEXT NOT NULL,
  PRIMARY KEY (staff_id, notification_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE push_subscriptions (
  subscription_id INTEGER PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(staff_id),
  endpoint TEXT NOT NULL UNIQUE CHECK (endpoint GLOB 'https://*' AND length(endpoint) <= 1024),
  p256dh TEXT NOT NULL CHECK (length(p256dh) = 87),        -- base64url ไม่มี padding ของ P-256 65 ไบต์
  auth TEXT NOT NULL CHECK (length(auth) = 22),            -- base64url ของ 16 ไบต์
  ua_label TEXT CHECK (ua_label IS NULL OR length(ua_label) <= 60),   -- เช่น "iPhone · Safari" ไม่เก็บ User-Agent เต็ม
  vapid_key_id TEXT NOT NULL CHECK (length(vapid_key_id) = 8),        -- 8 ตัวแรกของ VAPID public key ตอน subscribe
  created_at_utc TEXT NOT NULL,
  last_success_at_utc TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0)
) STRICT;
CREATE INDEX ix_push_subs_staff ON push_subscriptions (staff_id);
```

**ทำไมใช้ cursor + ตาราง reads แทน reads อย่างเดียว**
- ต้องรองรับทั้ง "อ่านทีละรายการ" (`ids`) และ "อ่านทั้งหมด" ถ้าใช้ cursor อย่างเดียว จะทำเครื่องหมายอ่านทีละรายการไม่ได้
- ถ้าใช้ reads อย่างเดียว "อ่านทั้งหมด" ต้องเขียนแถวเท่ากับจำนวนรายการ และการนับยังไม่อ่านต้องสแกนทุกแถวในช่วง 30 วัน
- การนับนี้รันทุก 30 วินาทีต่อเครื่อง Free plan ให้อ่านได้ 5 ล้านแถวต่อวัน 1 เครื่องที่เปิดทั้งวันยิงประมาณ 2,880 ครั้งต่อวัน
- แบบนี้นับเฉพาะแถวที่ `notification_id > read_through_id` ผ่าน PK และหยุดที่ 100 แถว (`unreadCount` สูงสุด 99 UI แสดง "99+")
- "อ่านทั้งหมด" = ตั้ง `read_through_id = max(เดิม, upToId)` แล้วลบ reads ที่ ≤ ค่านั้น เขียนไม่กี่แถว
- ถ้ายังไม่มีแถว cursor ถือว่า `read_through_id = 0`

```sql
-- unreadCount ของ (staffId, role, C = read_through_id)
SELECT COUNT(*) FROM (
  SELECT 1 FROM notifications n
  WHERE n.notification_id > :C
    AND (n.audience = 'ALL_STAFF' OR (n.audience = 'OWNER_ONLY' AND :role = 'OWNER') OR n.recipient_staff_id = :staffId)
    AND (n.actor_staff_id IS NULL OR n.actor_staff_id <> :staffId)
    AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.staff_id = :staffId AND r.notification_id = n.notification_id)
  LIMIT 100);
```

`/api/__test__/reset` ต้องลบ `notification_reads`, `notification_cursors`, `notifications`, `push_subscriptions` ก่อนลบ `bookings` และ `staff` เพราะ FK ตรวจทันที

### 2.9.4 การเก็บข้อมูลและงานล้างข้อมูล

| ข้อมูล | เก็บ | ล้างเมื่อ |
|---|---|---|
| `notifications` (+ `notification_reads` ลบตามด้วย CASCADE) | 30 วัน (`notificationRetentionDays`) | รอบ sweep แรกของวัน (หลัง 06:00 ICT) ลบแถวที่ `created_at_utc < now − 30 วัน` ครั้งละไม่เกิน 500 แถว |
| `push_status = 'PENDING'` ที่ค้าง | 15 นาที | เกิน 15 นาที หรือ `push_attempts ≥ 3` ให้เปลี่ยนเป็น `SKIPPED` เพราะ push ที่ช้าเกินไม่มีประโยชน์ แถวยังแสดงในกระดิ่ง |
| `push_subscriptions` | จนกว่าจะใช้ไม่ได้ | ลบทันทีเมื่อได้ 404 หรือ 410 · ลบเมื่อ `failure_count ≥ 5` และไม่สำเร็จเลยใน 7 วัน · ลบของบัญชีที่ `is_active = 0` ในรอบล้างประจำวัน · ลบเมื่อผู้ใช้ปิดรับ หรือ logout บนเครื่องนั้น |
| `notification_cursors` | ตลอด (1 แถวต่อบัญชี) | – |

### 2.9.5 HTTP API

ทุก route ต้องมี session (`rb_staff_session`) ใส่ `Cache-Control: no-store` และใช้กฎ CSRF เดิมของ §2.6 คือ cookie `SameSite=Strict` และ route แก้ไขต้องมี `Content-Type: application/json` (ไม่งั้น 415) บัญชีที่ `must_change_password = 1` เรียกไม่ได้ เหมือน route พนักงานอื่น ใช้ error code เดิมทั้งหมด ไม่มีรหัสใหม่

| Method Path | Request | Response 2xx |
|---|---|---|
| `GET /api/staff/notifications?cursor&limit` | `cursor` = notificationId (ดึงรายการที่เก่ากว่านี้), `limit` 1–50 ค่าเริ่ม 20 | `{ serverNow, items:[NotificationView], nextCursor: number \| null, unreadCount, unreadCapped }` เรียงใหม่ไปเก่า เห็นเฉพาะ audience ของตัวเอง |
| `POST /api/staff/notifications/read` | `{ ids: number[] }` (1–100) หรือ `{ all: true, upToId: number }` | `{ serverNow, unreadCount, unreadCapped }` · id ที่ไม่มีหรือมองไม่เห็นถูกข้ามเงียบ ๆ (ไม่บอกว่ามีอยู่) · `upToId` กันไม่ให้รายการที่มาทีหลังถูกนับว่าอ่านแล้ว |
| `GET /api/staff/notifications/unread-count` | – | `{ serverNow, unreadCount, unreadCapped, latestId }` สำหรับหน้าที่ไม่ได้ poll schedule |
| `GET /api/staff/push/vapid-public-key` | – | `{ serverNow, enabled, publicKey: string \| null }` · `enabled = false` เมื่อ `FEATURE_PUSH ≠ 1` หรือไม่มี secret |
| `GET /api/staff/push/subscriptions` | – | `{ serverNow, devices:[{subscriptionId, uaLabel, createdAt, lastSuccessAt, failureCount, isThisDevice}] }` เฉพาะของตัวเอง (`isThisDevice` เทียบกับ query `endpoint` ถ้าส่งมา) |
| `POST /api/staff/push/subscriptions` | `{ endpoint, keys:{p256dh, auth}, expirationTime?, uaLabel? }` (รูปเดียวกับ `PushSubscription.toJSON()`) | `201 { serverNow, subscriptionId }` · endpoint เดิมทับเป็นของบัญชีนี้ (เครื่องเปลี่ยนคนใช้) · เกิน 5 เครื่องต่อบัญชี ลบเครื่องที่สำเร็จล่าสุดเก่าที่สุด |
| `DELETE /api/staff/push/subscriptions` | `{ endpoint }` | `204` · endpoint ของบัญชีอื่นหรือไม่มีได้ `NOT_FOUND` |
| `DELETE /api/staff/push/subscriptions/:subscriptionId` | – | `204` · เลิกใช้เครื่องอื่นของตัวเอง (เช่น มือถือที่หาย) จากหน้าตั้งค่า · id ของบัญชีอื่นหรือไม่มีได้ `NOT_FOUND` |
| `GET /api/staff/notifications/preferences` | – | `{ serverNow, preferences: Record<NotificationType, boolean>, available: Record<NotificationType, boolean> }` · ค่าเริ่มเปิดทุกชนิด · ชนิดของเจ้าของเท่านั้นเป็น false ทั้งสองค่าสำหรับ STAFF |
| `PUT /api/staff/notifications/preferences` | `{ type, enabled }` | `200` รูปเดียวกับ GET · เก็บต่อพนักงาน (migration 4: `push_preferences`) · ชนิดที่บัญชีนี้ไม่ได้รับได้ `FORBIDDEN` · ใช้กรองเฉพาะ Web Push (drain ข้ามเครื่องของคนที่ปิดชนิดนั้น) กระดิ่งยังแสดงทุกรายการ |
| `POST /api/staff/push/test` | `{}` | `200 { serverNow, results:[{subscriptionId, uaLabel, outcome:'SENT'\|'GONE'\|'FAILED', status}] }` ส่งเฉพาะเครื่องของคนกด รอผลจริง (ไม่ใช้ waitUntil) · กดถี่กว่า 1 ครั้ง/30 วินาที ได้ `RATE_LIMITED` · ไม่มีเครื่องได้ `results: []` |

```ts
// contracts/api-types.ts (เพิ่ม)
export interface NotificationView {
  notificationId: number; type: NotificationType; createdAt: IsoInstant; read: boolean;
  bookingId: number | null; data: Omit<NotificationPayload, 'v' | 'notificationId' | 'type' | 'bookingId'>;
  customerName: string | null;      // join ตอนอ่าน เฉพาะใน API ที่มี session ไม่อยู่ใน push
  actorDisplayName: string | null;  // BOOKING_CHANGED_BY_OTHER
}
```

ตรวจข้อมูล subscription (ไม่ผ่านได้ `INVALID_FIELD` + `fieldErrors`):
- `endpoint` ต้องเป็น https และ host อยู่ใน allowlist ของ push service `PUSH_ENDPOINT_HOSTS` ใน config: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`
  - allowlist กันไม่ให้บัญชีที่ล็อกอินได้สั่ง DO ส่ง POST ไปยัง URL ใดก็ได้ (SSRF)
  - ต้องยืนยันรายชื่อ host กับอุปกรณ์จริงในขั้น 12 (ดู R-N7)
- `p256dh` ยาว 87 ตัว และ `auth` ยาว 22 ตัว เป็น base64url (ตัด `=` ออกก่อนตรวจ)
- `uaLabel` ไม่เกิน 60 ตัว

**ส่วนที่เพิ่มใน route เดิม** (additive, Lead + web ต้องรับ):
- `GET /api/staff/schedule` เพิ่ม `counts.notificationsUnread` และ `counts.notificationsUnreadCapped` ทำให้ตัวเลขบนกระดิ่งมากับการ poll ทุก 30 วินาทีที่มีอยู่แล้ว ไม่ต้องยิงคำขอเพิ่ม
- `GET /api/staff/session` และ `POST /api/staff/session` เพิ่ม `features: { notifications: boolean, push: boolean }` ให้ UI ซ่อนกระดิ่งหรือปุ่มเปิดรับเมื่อปิด flag

**โหมดทดสอบ** (เฉพาะ `APP_TEST_MODE=1`): `POST /api/__test__/sweep {now?}` สั่งรอบตรวจตามเวลาทันที ใช้ใน E2E

### 2.9.6 ลำดับการทำงานและการจัดการความล้มเหลว

หลัก: แถว `notifications` เขียนใน transaction เดียวกับการเปลี่ยนการจอง ส่วน push ส่งหลัง commit เท่านั้น push ช้าหรือล้มเหลวต้องไม่ทำให้การจองล้มหรือตอบช้า

```
Worker (Hono) → DO RPC เช่น createBooking(actor, key, draft, now)
  DO: inWriteTransaction(sql =>
        ... bookings + claims + booking_events (เหมือน §2.7)
        recordBookingEvent(sql, evt)          // services/events.ts: INSERT booking_events แล้วเรียก hook ที่ลงทะเบียนไว้
          └ notifications hook (sync)         // decideForBookingEvent() → INSERT … ON CONFLICT(dedupe_key) DO NOTHING
                                              // push_status = 'PENDING' ถ้าเปิด push ไม่งั้น 'SKIPPED'
      )                                       // throw ที่ไหนก็ rollback ทั้งการจองและแถวแจ้งเตือน
  DO: if (push เปิด && มีแถว PENDING) ctx.waitUntil(this.push.drain())   // ไม่ await
  DO → Worker → 201 ทันที (ไม่รอ push)

push.drain()   ทำทีละรอบ (in-memory flag กันสองรอบซ้อน เพราะ DO สลับคำขอได้ตอน await fetch)
  1. แถว PENDING เรียงตาม id ไม่เกิน 10 แถว แล้วตั้ง push_attempts + 1
  2. ผู้รับ = staff ที่ is_active = 1, audience ตรง และไม่ใช่ actor_staff_id → push_subscriptions ของคนเหล่านั้น
  3. ส่งทีละไม่เกิน 6 คำขอพร้อมกัน รวมไม่เกิน 40 fetch ต่อรอบ (เผื่อจาก limit 50 subrequest) timeout 5 วินาทีต่อคำขอ
  4. เขียนผลแต่ละคำขอด้วย transactionSync สั้น ๆ (ไม่มี await อยู่ข้างใน)
  5. แถวที่ส่งครบทุกเครื่องแล้ว (สำเร็จหรือไม่ก็ตาม) เป็น DONE ถ้าส่งไม่ครบเพราะเกินเพดาน ให้คง PENDING ไว้ให้รอบ alarm ถัดไปส่งต่อ
```

| ผลจาก push service | ทำอะไร |
|---|---|
| 201 | `last_success_at_utc = now`, `failure_count = 0` |
| 404, 410 | ลบ subscription ทันที (RFC 8030 ใช้ 404 กับ subscription หมดอายุ · Apple: 410 "device token has expired" · Mozilla: 404/410 "should not be used again") |
| 413 | log error (payload เกิน ซึ่งไม่ควรเกิด เพราะ library pad เป็น 4096 ไบต์และ payload ≤ 512) `failure_count + 1` |
| 400, 403 | `failure_count + 1` และ log (มักเกิดจาก VAPID ผิดหรือเปลี่ยนกุญแจ ดู R-N5) |
| 429, 5xx, timeout, network error | `failure_count + 1` ไม่ส่งซ้ำในรอบนี้ (push ช้าไม่มีประโยชน์ และกระดิ่งยังแจ้งอยู่) |
| exception ในการเข้ารหัส | log แล้วข้าม subscription นั้น ไม่ throw ออกจาก drain |

- **DO ถูก evict ก่อนส่งเสร็จ:** แถวยัง PENDING รอบ alarm ถัดไป (≤ 5 นาที) ส่งต่อ ถ้าเกิน 15 นาทีหรือพยายามครบ 3 รอบ เปลี่ยนเป็น SKIPPED
- **ส่งซ้ำได้ (at-least-once):** ถ้า DO ตายหลังส่งแต่ก่อนบันทึก DONE เครื่องอาจได้ซ้ำ ใช้ header `Topic` และ `tag` ของ notification เดียวกัน OS จึงแทนที่ของเดิมแทนการแสดงสองอัน
- **VAPID JWT:** สร้างครั้งเดียวต่อ origin ของ push service แล้วเก็บไว้ในหน่วยความจำของ DO จนเหลืออายุ 1 ชม. (library ตั้ง `exp` 12 ชม.) เพราะ Apple ระบุว่าไม่ควรสร้าง JWT ใหม่บ่อยกว่าชั่วโมงละครั้ง
- **Header ต่อ push:** `TTL` และ `Urgency` ตามตาราง §2.9.2 · `Topic` = `b{bookingId}` หรือ `d{yyyymmdd}` (ไม่เกิน 32 ตัว base64url ไม่มีข้อมูลลูกค้า) ทำให้ push ที่ยังค้างของรายการเดียวกันถูกแทนที่ · `Content-Encoding: aes128gcm`

**รอบตรวจตามเวลา (sweep) ด้วย Durable Object Alarm**

```
alarm():  try { sweep(clock.now()) } finally { scheduleNext() }
sweep(now):
  tx: APPROVAL_OVERDUE   สำหรับ ACTIVE + PENDING ที่ isApprovalOverdue(b, now, closedDates)
      UNCONFIRMED_SOON   สำหรับรายการที่เข้าเงื่อนไข §2.9.2 (ใช้ index ix_bookings_call_queue)
      ทั้งสองแบบใช้ INSERT … ON CONFLICT DO NOTHING
  tx: ล้างข้อมูลตาม §2.9.4 (เฉพาะรอบแรกของวันหลัง 06:00 ICT)
  await push.drain()
scheduleNext(): ถ้าเวลาท้องถิ่นอยู่ในช่วง 06:00–20:30 → setAlarm(now + 5 นาที) ไม่งั้น → setAlarm(06:00 ของวันถัดไป)
constructor (ใน blockConcurrencyWhile หลัง migrate): if (getAlarm() === null) setAlarm(now + 60 วินาที)
```

- เริ่มตั้งแต่ 06:00 เพราะรายการ 08:00 ต้องเตือน UNCONFIRMED_SOON ตอน 06:00 (H24) และจบ 20:30 เพราะหลัง 20:00 ไม่มีรายการเริ่มแล้ว
- วันอาทิตย์และวันปิดก็ยังรัน เพราะงานเบาและทำให้โค้ดไม่ต้องรู้เรื่องวันปิด
- ถ้า `alarm()` throw ระบบจะรันซ้ำให้เอง (สูงสุด 6 ครั้ง backoff เริ่ม 2 วินาที) dedupe จึงทำให้การรันซ้ำปลอดภัย และ `finally` ตั้งรอบถัดไปไว้แล้ว

**ทำไมใช้ DO Alarm แทน Cron Trigger** (เอกสาร Cloudflare ธ.ค. 2569)

| | DO Alarm (เลือก) | Cron Trigger |
|---|---|---|
| ตั้งค่า | ไม่ต้องแก้ `wrangler.jsonc` โค้ดอยู่ใน DO ที่มีข้อมูลอยู่แล้ว | `triggers.crons` + `scheduled()` ใน worker.ts แล้วเรียก DO ผ่าน RPC อีกทอด |
| ข้อจำกัด Free | 1 alarm ต่อ object · นับเป็น DO request · `setAlarm()` คิดเป็นเขียน 1 แถว · wall time 15 นาที | 5 cron ต่อ account (ใช้ร่วมกับ Worker อื่นของนูญ) · CPU 10 ms ต่อครั้ง · เวลาเป็น UTC · เปลี่ยนแล้วอาจใช้เวลาถึง 15 นาทีกว่าจะมีผล |
| ปริมาณ | ประมาณ 175 ครั้ง/วัน (06:00–20:30 ทุก 5 นาที) = 175 request + 175 แถวที่เขียน จาก 100,000 | 288 ครั้ง/วัน ถ้าทุก 5 นาที และปลุก DO ทั้งคืน |
| เมื่อล้มเหลว | retry อัตโนมัติ 6 ครั้ง | ไม่มี retry ในตัว รอรอบหน้า |
| ทดสอบ | `runDurableObjectAlarm(stub)` ใน `cloudflare:test` | `createScheduledController()` หรือ `GET /cdn-cgi/local/scheduled` |

ทางสำรอง: ถ้า alarm มีปัญหาบน production ให้เพิ่ม `"triggers": { "crons": ["*/5 * * * *"] }` และ `scheduled()` ที่เรียก RPC `sweep()` ตัวเดิม เปลี่ยนแค่ wrangler 1 บรรทัดและ handler 3 บรรทัด

### 2.9.7 ช่องทาง realtime และการ poll สำรอง

**ช่องทาง realtime (`FEATURE_LIVE`, เพิ่ม 16 ธ.ค.)**
- หน้าพนักงานเปิด WebSocket 1 เส้นต่อแท็บไปที่ `GET /api/staff/live` หลังล็อกอิน และเปิดเฉพาะบัญชีที่ไม่ได้ถูกบังคับเปลี่ยนรหัส
- **เงื่อนไขของ Worker:** ต้องมี cookie session (`requireSession`), `Upgrade: websocket` (ถ้าไม่มีตอบ 426) และ `Origin` ต้องเป็นเว็บเราเอง (ถ้าไม่ใช่ตอบ 403 `ORIGIN` เพื่อกัน cross-site WebSocket hijacking เพราะ handshake ไม่ผ่าน CORS)
- **ฝั่ง `BookingStore`:** ตรวจ session ซ้ำ แล้วรับ socket ด้วย WebSocket Hibernation API ระหว่างที่ไม่มีข้อความจะไม่ใช้ CPU และ `ping` ได้ `pong` จาก runtime โดยไม่ปลุก object
- **ข้อความ:** มีชนิดเดียวคือ `{"type":"changed"}` ไม่มีข้อมูลการจองหรือลูกค้า หน้าเว็บที่ได้รับจะดึงข้อมูลใหม่ผ่าน API ปกติซึ่งตรวจสิทธิ์ทุกครั้ง
- **จังหวะส่ง:** hook ของ domain event ตั้ง flag ภายใน transaction แล้วส่งหลัง RPC จบ คือหลัง commit การอ่านอย่างเดียวไม่ส่งอะไร นอกจากนี้ยังส่งหลัง mark read และหลัง sweep ที่สร้างการแจ้งเตือน
  - ถ้า transaction rollback อาจส่ง "changed" เกินมา 1 ครั้ง ไม่มีผลเสียนอกจากหน้าเว็บดึงข้อมูลซ้ำ
- **ปิด socket ด้วย 4401:** เมื่อ session จบ ได้แก่ logout, เปลี่ยนรหัส, ถูกปิดบัญชี หรือ cookie หมดอายุ ระบบจะตรวจทุก socket ก่อนส่งทุกครั้ง
- **ฝั่ง client (`src/web/state/live.ts`):**
  - ต่อใหม่แบบ backoff 1 → 30 วินาที
  - ส่ง `ping` ทุก 30 วินาที
  - ต่อกลับได้แล้วดึงข้อมูลใหม่ 1 ครั้ง เผื่อมีการเปลี่ยนแปลงระหว่างหลุด
  - ระหว่างที่ socket เปิดอยู่ หยุด poll
- **เทสต์:** `tests/integration/live.test.ts` และ E2E `staff.spec.ts` › "realtime: …" ซึ่งรับรองว่ากระดิ่งอัปเดตภายใน 5 วินาทีโดยไม่ต้อง poll

**การ poll สำรอง** (ใช้เมื่อ socket ไม่ได้เชื่อมอยู่)

- หน้าพนักงานรีเฟรชทุก 30 วินาที เมื่อกลับมาที่แท็บ และหลังทำรายการ (ux-flows §2.1) ตัวเลขบนกระดิ่งมากับ `counts.notificationsUnread` ใน `/api/staff/schedule`
- หน้าที่ไม่ได้ poll schedule (เช่นรายละเอียดการจองบนมือถือ) เรียก `/api/staff/notifications/unread-count` ด้วยรอบเดียวกัน
- เมื่อ service worker ได้รับ push จะ `postMessage({ kind: 'notification' })` ไปยังหน้าที่เปิดอยู่ หน้าจึงรีเฟรชตัวเลขทันทีโดยไม่ต้องรอรอบ 30 วินาที
- ถ้าไม่มี push (ปฏิเสธสิทธิ์, iOS ที่ไม่ได้ติดตั้ง, เครือข่ายบล็อก) ทุกอย่างยังทำงานด้วยการ poll และช้าที่สุดประมาณ 30 วินาที บวกรอบ sweep 5 นาทีสำหรับประเภทที่อิงเวลา

### 2.9.8 ตำแหน่งในโครงสร้างและ feature flag

```
src/domain/notifications.ts            NOTIFICATION_TYPES, dedupeKey, audienceOf, decideForBookingEvent,
                                       decideForClosedDate, dueTimeAlerts(now, bookings, closedDates),
                                       buildNotificationPayload, classifyPushResponse  (pure ไม่มี I/O)
src/services/events.ts       [core]    DomainEvent union + registerDomainEventHook(fn) + recordBookingEvent/recordClosedDateEvent
src/services/notifications/  [feature] index.ts (ลงทะเบียน hook 1 ครั้ง), on-domain-event.ts, sweep.ts, deliver.ts,
                                       read.ts, subscriptions.ts, ports.ts (interface PushGateway)
src/data/repos/notifications.ts, src/data/repos/push-subscriptions.ts, migration 2
src/infra/web-push/gateway.ts [ใหม่]  PushGateway ด้วย @block65/webcrypto-web-push + fetch + cache VAPID header
src/store/booking-store.ts             composition root: ถ้า flag เปิด เรียก registerNotifications(...) 1 บรรทัด, alarm(), RPC ของฟีเจอร์
src/api/routes/notifications.ts, src/api/routes/push.ts   app.ts mount 1 บรรทัดต่อไฟล์
src/web/features/notifications/        กระดิ่ง, รายการ, หน้าตั้งค่าอุปกรณ์, push-client.ts (subscribe/unsubscribe), copy/notifications.th.ts
src/web/sw/sw.ts → dist/web/sw.js      service worker (build แยก)
public/manifest.webmanifest, public/icons/*
```

- **ใช้ร่วมระหว่าง feature ผ่าน hook ของ core เท่านั้น**
  - use case ทุกตัวบันทึก event ผ่าน `recordBookingEvent` แทนการเรียก `events.insert` ตรง ๆ ส่วน `setClosedDate` ใช้ `recordClosedDateEvent`
  - hook ได้ `{ sql, event, before, after, actor, now }` และต้องทำงานแบบ sync เท่านั้น
  - core ไม่รู้จักชื่อฟีเจอร์ notifications
- **ลบฟีเจอร์ออก** = ลบโฟลเดอร์ของฟีเจอร์ + บรรทัดลงทะเบียนใน store และ app.ts + migration ที่ drop 4 ตาราง
- **กฎ import ที่เพิ่ม** (ใน `check-layers.ts`):

| layer | import ได้ | ห้าม |
|---|---|---|
| infra (ใหม่) | domain, `import type` จาก services/notifications/ports, `@block65/webcrypto-web-push` | data, services (ค่า runtime), store, api, web |
| store | เพิ่ม infra | – |
| services | ห้าม import infra (รับ `PushGateway` ที่ store ส่งเข้ามา ทำให้ test ใส่ตัวปลอมได้) | – |

| Flag (var) | ค่าเริ่ม | ผล |
|---|---|---|
| `FEATURE_NOTIFICATIONS` | `"1"` | `"0"` = ไม่ลงทะเบียน hook, ไม่ตั้ง alarm, route ของ notifications ได้ 404, `features.notifications = false` |
| `FEATURE_PUSH` | `"1"` | `"0"` หรือไม่มี VAPID secret = แถวใหม่เป็น `SKIPPED`, `vapid-public-key` คืน `enabled: false`, route subscriptions และ test ได้ 404 ส่วนกระดิ่งยังทำงาน |

**config ที่เพิ่ม** (`BOOKING_RULES` หรือ `NOTIFICATION_RULES` ใน domain):
- `unconfirmedSoonAlertMinutes: 120` (H24)
- `notificationRetentionDays: 30`
- `sweepEveryMinutes: 5`
- `sweepWindowLocal: ['06:00', '20:30']`
- `notifyChangedByOther: false`
- `maxPushDevicesPerStaff: 5`
- `pushFetchCapPerInvocation: 40`
- `pushEndpointHosts: [...]`

APPROVAL_OVERDUE ใช้ `approvalOverdueBusinessMinutes` ตัวเดิม

### 2.9.9 Web Push: library, กุญแจ, service worker และเบราว์เซอร์

**Library: `@block65/webcrypto-web-push` 2.0.0** (ออก 3 ก.ย. 2569, MIT, dependency เดียวคือ `uint8array-extras`) ตรึงเวอร์ชันตายตัว

| ตัวเลือก | ผล |
|---|---|
| `web-push` 4.0.0 (6 พ.ย. 2569) | ใน workerd ที่เปิด nodejs_compat: `generateVAPIDKeys()` และ `generateRequestDetails()` ทำงานได้ แต่ `sendNotification()` ใช้ `https.request` ซึ่ง Cloudflare บอกว่าใช้ได้เฉพาะใน handler และ agent เป็น stub · ยังลากลำดับ dependency ของ Node มาด้วย (`jws`, `asn1.js`, `https-proxy-agent`) · issue เรื่องรองรับ Workers (#718) ยังเปิดอยู่ จึง**ไม่เลือก** |
| `@pushforge/builder` 2.0.5 (23 เม.ย. 2569) | เป็น WebCrypto ใช้บน Workers ได้ แต่ spike พบว่าส่ง `Content-Encoding: aesgcm` (draft เก่า) ไม่ใช่ `aes128gcm` ของ RFC 8291 จึง**ไม่เลือก** |
| `@block65/webcrypto-web-push` 2.0.0 | spike ใน workerd (wrangler 4.158, compat date 2026-11-11) สร้าง request ได้: `aes128gcm`, `vapid t=…, k=…`, body 4096 ไบต์ ถอดรหัสกลับได้ข้อความเดิมด้วยโค้ดถอดรหัส RFC 8291 ที่เขียนแยกเอง · export `vapidHeaders` กับ `encryptNotification` แยกกัน จึง cache JWT ได้ · **เลือกตัวนี้** |
| เขียนเอง (RFC 8291 + 8292 ประมาณ 150 บรรทัด) | ทางสำรอง ถ้า library หยุดพัฒนา ใช้ test round-trip ชุดเดียวกันคุม |

ข้อควรรู้ของ block65:
- endpoint ต้องเป็น https (ไม่งั้น throw) test จึงใส่ `PushGateway` ปลอมหรือ fetch ปลอม แทนการตั้ง server http
- ถ้าไม่ส่ง `ttl` จะใช้ 60 วินาที (`ttl: 0` ก็กลายเป็น 60) ให้ส่งค่าเองทุกครั้ง

**กุญแจ VAPID**
- สร้างครั้งเดียวในเครื่องด้วย `bunx web-push@4.0.0 generate-vapid-keys --json`
  - ได้ public key base64url 87 ตัว (65 ไบต์) และ private key 43 ตัว (32 ไบต์) ตรงกับรูปที่ block65 รับ
  - คำสั่งนี้ใช้แค่ตอนสร้างกุญแจ ไม่ได้อยู่ใน bundle
- dev กับ production ใช้คนละคู่ ห้ามใช้ร่วมกัน
- `VAPID_SUBJECT` = `https://ss4.zenesta.org`
  - RFC 8292 และ Apple รับทั้ง URL และ `mailto:` แบบ URL ไม่ต้องเปิดเผยอีเมล
  - ห้ามใช้ localhost
- เปลี่ยนกุญแจ = subscription เดิมใช้ไม่ได้ทั้งหมด
  - client เก็บ `vapid_key_id` ที่ใช้ตอน subscribe
  - ถ้าไม่ตรงกับ key ปัจจุบัน ให้ unsubscribe แล้ว subscribe ใหม่ ซึ่งทำได้โดยไม่ต้องขอสิทธิ์ซ้ำถ้าเคยอนุญาตแล้ว

**Service worker และ static assets**
- source คือ `src/web/sw/sw.ts` build เป็น `dist/web/sw.js` ด้วย `bun build src/web/sw/sw.ts --outfile dist/web/sw.js` ต่อท้าย `vite build` (ชื่อไฟล์คงที่ ไม่มี hash)
- `sw.js` import ข้อความจาก `copy/notifications.th.ts` ข้อความไทยจึงอยู่ที่เดียว
- ลงทะเบียนเฉพาะในหน้าพนักงานหลังล็อกอิน ด้วย `navigator.serviceWorker.register('/sw.js', { scope: '/staff/' })` หน้าลูกค้าจึงไม่มี service worker
- `/sw.js`, `/manifest.webmanifest`, `/icons/*` เป็นไฟล์จริงใน `dist/web` Workers Static Assets จึงส่งไฟล์ตรง ไม่ตกไปที่ `index.html` และไม่ผ่าน Worker เพราะ `run_worker_first = ["/api/*"]`
  - ถ้า build ลืมไฟล์ `sw.js` ไป `/sw.js` จะได้ `index.html` แบบ 200 แล้วการลงทะเบียนจะล้ม มี E2E ตรวจ content-type ไว้แล้ว
- header เริ่มต้นของ asset คือ `Cache-Control: public, max-age=0, must-revalidate` + ETag ซึ่งพอสำหรับ sw.js ไม่ต้องมี `_headers` ส่วน content-type ของ `.webmanifest` ให้ตรวจด้วย curl ในขั้น 10 ถ้าไม่ใช่ `application/manifest+json` ให้เพิ่ม `public/_headers`
- sw.js **ไม่มี `fetch` handler** จึงไม่ cache และไม่แทรกคำขอ API ส่วน SPA, Playwright `route()` และ `serverNow` ยังเหมือนเดิม
- `push`
  - ต้อง `showNotification()` ทุกครั้ง เพราะ Safari ไม่รองรับ push ที่ไม่แสดงผล และจะถอนสิทธิ์ถ้าไม่แสดง
  - `tag` = Topic เดียวกับ header
  - แล้ว `postMessage` ไปยังหน้าที่เปิดอยู่
- `notificationclick`
  - ปิดแจ้งเตือน แล้วเปิด `/staff/bookings/:id?n={notificationId}` (หรือ `/staff/closed-dates?date=…&n=…`)
  - ถ้ามีหน้าต่างของแอปเปิดอยู่ ให้ `focus()` แล้ว `navigate()` ถ้าไม่มี ให้ `clients.openWindow()`
  - หน้าที่ได้ `n` จะเรียก `POST …/notifications/read {ids:[n]}`
- `pushsubscriptionchange`: subscribe ใหม่แล้ว POST ไปที่ server (บางเบราว์เซอร์ไม่ส่ง event นี้ รอบตรวจ `vapid_key_id` ตอนเปิดแอปจะช่วยซ่อม)
- logout: client เรียก `DELETE /api/staff/push/subscriptions` และ `subscription.unsubscribe()` ก่อน `DELETE /api/staff/session` เครื่องที่ใช้ร่วมกันจึงไม่ได้แจ้งเตือนของคนที่ออกไปแล้ว
- manifest: `name`, `short_name`, `start_url: "/staff"`, `scope: "/"`, `display: "standalone"`, `lang: "th"`, ไอคอน 192 และ 512 ใส่ `<link rel="manifest">` เฉพาะใน staff shell (ยังไม่ได้ทดสอบว่า iOS อ่าน link ที่เพิ่มทีหลังได้หรือไม่ ถ้าไม่ได้ให้ย้ายไปใส่ใน `index.html`)

**การรองรับและการขอสิทธิ์** (สถานะที่ UI ต้องแยก: `unsupported` · `needs-install` · `default` · `denied` · `subscribed` · `error`)

| แพลตฟอร์ม | เงื่อนไข |
|---|---|
| Android Chrome, desktop Chrome/Edge/Firefox | รองรับใน browser ปกติผ่าน HTTPS (ยังไม่ได้ตรวจตารางรองรับรายเวอร์ชัน ให้ยืนยันบนเครื่องจริงในขั้น 12) |
| macOS Safari 16+ (macOS 13+) | รองรับในหน้าเว็บปกติ |
| iPhone/iPad | ต้อง iOS/iPadOS 16.4+ **และ**เพิ่มเว็บไปที่ Home Screen (manifest `display: standalone`) แล้วเปิดจากไอคอนนั้น แท็บ Safari ธรรมดาไม่มี `PushManager` จึงแสดง `needs-install` พร้อมวิธีติดตั้ง ไม่แสดงปุ่มขอสิทธิ์ สิทธิ์แยกตามแอปที่ติดตั้ง |

- เรียก `Notification.requestPermission()` แล้ว `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` **ภายใน handler ของการกดปุ่ม "เปิดการแจ้งเตือน"** ห้ามขอตอนโหลดหน้า (Apple และ WebKit กำหนดให้มาจาก user gesture, MDN แนะนำแบบเดียวกัน)
- `denied`: ในทางปฏิบัติเบราว์เซอร์จะไม่ถามซ้ำ (`requestPermission()` คืน `denied` ทันที) ให้แสดงวิธีเปิดในการตั้งค่าของเบราว์เซอร์หรือระบบ แยกตามแพลตฟอร์ม และบอกว่ายังเห็นแจ้งเตือนในกระดิ่งได้
- ปุ่ม "ส่งทดสอบ" ใช้ตรวจว่าเครื่องนี้ได้รับจริง (ช่วยหาเครือข่ายที่บล็อก push service)

### 2.9.10 ความเป็นส่วนตัว

- payload ถูกเข้ารหัสแบบ end-to-end (RFC 8291) push service อ่านเนื้อหาไม่ได้ แต่เห็น endpoint, IP ของ server, เวลา, ขนาด (pad เป็น 4096 เท่ากันทุกครั้ง) และ header `TTL`/`Urgency`/`Topic` ที่ไม่เข้ารหัส จึงห้ามใส่ข้อมูลลูกค้าใน `Topic`
- payload มีเฉพาะ allowlist ใน §2.9.2 ข้อความบนหน้าจอล็อกจึงไม่มีชื่อหรือเบอร์ลูกค้า
- `push_subscriptions` เป็นข้อมูลของพนักงาน (endpoint ระบุอุปกรณ์ได้) จึงไม่ส่งออกทาง API ยกเว้นให้เจ้าของเครื่องเอง และไม่ log endpoint เต็ม (log แค่ origin + subscriptionId)
- ไม่มีข้อมูลใดของ notifications ออกทาง `/api/public/*` (NFR06)

### 2.9.11 wrangler.jsonc และ secret

```jsonc
// ส่วนที่เพิ่ม (Lead/infra เป็นเจ้าของไฟล์)
{
  "vars": {
    "FEATURE_NOTIFICATIONS": "1",
    "FEATURE_PUSH": "1"
  }
  // ไม่มี "triggers": ใช้ DO Alarm ซึ่งไม่ต้องประกาศใน config และไม่ต้องเพิ่ม DO migration tag (class เดิม)
  // ไม่ต้องเพิ่ม compatibility flag: block65 ใช้ WebCrypto + fetch
  // assets เดิมพอ: not_found_handling = "single-page-application", run_worker_first = ["/api/*"]
}
```

| Secret (`wrangler secret put <ชื่อ>`) | ค่า | หมายเหตุ |
|---|---|---|
| `VAPID_PUBLIC_KEY` | base64url 87 ตัว | ไม่ลับ แต่ตั้งคู่กับ private เพื่อเปลี่ยนพร้อมกัน |
| `VAPID_PRIVATE_KEY` | base64url 43 ตัว | ลับ ห้ามอยู่ใน repo หรือ log |
| `VAPID_SUBJECT` | `https://ss4.zenesta.org` | – |

- `.dev.vars.example` เพิ่ม 3 ชื่อนี้เป็นค่าว่าง
- `wrangler types` จะสร้าง type ให้ `Env`
- ไม่มี VAPID secret = push ปิดเอง (log เตือน 1 ครั้ง) แต่ server ยังเปิดได้ ต่างจาก `SESSION_SECRET` ที่บังคับ

### 2.9.12 งบของ Free plan

| ทรัพยากร | Limit (Free) | ที่ใช้ |
|---|---|---|
| Subrequest ต่อ invocation | 50 · พร้อมกัน 6 | เพดาน 40 fetch ต่อรอบ drain, พร้อมกันไม่เกิน 6 (ร้าน 3 บัญชี × ≤ 5 เครื่อง = ≤ 15 ต่อแจ้งเตือน) |
| CPU | Worker 10 ms ต่อคำขอ · DO ไม่ระบุชัดสำหรับ Free (R-DO2) | push ทำใน DO · spike วัดเวลาสร้าง push 1 ข้อความ (ECDH + HKDF + AES-GCM + เซ็น JWT): ประมาณ 0.2 ms บน Bun และ 0.46 ms ใน workerd ในเครื่อง (Apple Silicon, หลัง warm-up; ครั้งแรก 4.4 ms) · ยังไม่ได้วัดบน production |
| DO requests | 100,000/วัน | alarm ประมาณ 175 + RPC ของ route ใหม่ |
| แถวที่เขียน | 100,000/วัน | แจ้งเตือนวันละหลักสิบ + reads + `setAlarm` 175 ครั้ง |
| แถวที่อ่าน | 5 ล้าน/วัน | นับยังไม่อ่านหยุดที่ 100 แถว (§2.9.3) |
| Worker requests | 100,000/วัน | ไม่เพิ่มรอบ poll (ตัวเลขมากับ schedule) |

### 2.9.13 แผนทดสอบ

| ระดับ | กรณี |
|---|---|
| Unit (domain) | `dedupeKey`: input เดิมได้ key เดิม · เลื่อนเวลาได้ key UNCONFIRMED_SOON ใหม่ · ความยาว 8–120 |
| Unit | `decideForBookingEvent`: WEB create → NEW_WEB_BOOKING · staff +31 วัน → APPROVAL_REQUESTED (OWNER_ONLY) · staff +30 วัน → ไม่มี · APPROVED เลื่อนไป +38 วัน → APPROVAL_REQUESTED · PENDING เลื่อนแล้วยัง PENDING → ไม่มี · `notifyChangedByOther` ปิด → ไม่มี BOOKING_CHANGED_BY_OTHER · เปิดแล้ว: รายการวันนี้ → แจ้ง, รายการวันอื่น → ไม่แจ้ง, คนที่แก้ไม่เห็นของตัวเอง |
| Unit | `dueTimeAlerts`: ขอบ 120/121 นาที · ไม่รวม PENDING, CONFIRMED, CHECKED_IN, CANCELLED, รายการที่เริ่มแล้ว · APPROVAL_OVERDUE ตรงกับ `isApprovalOverdue` ทุกกรณีของ H21 |
| Unit | `buildNotificationPayload`: ไม่มี key `customerName`/`phone`/`lineContact`/`notes`/`partySize`/`publicRef` · ไม่เกิน 512 ไบต์ · `classifyPushResponse`: 201/404/410/413/429/5xx |
| Integration (`runInDurableObject`) | createBooking WEB → มีทั้ง booking และ notification · fault `afterClaimsWritten` และ `beforeCommit` → ไม่มีทั้งสองแถว (อยู่ใน transaction เดียวกัน) · replay ด้วย key เดิม → แจ้งเตือนแถวเดียว |
| Integration (`runDurableObjectAlarm`) | ตั้งนาฬิกาที่ขอบเวลา แล้วรัน alarm 2 ครั้ง → APPROVAL_OVERDUE / UNCONFIRMED_SOON 1 แถว · booking ไม่เปลี่ยน (ไม่อนุมัติหรือยกเลิกเอง) · alarm ตั้งรอบถัดไปตามช่วง 06:00–20:30 |
| Integration (PushGateway ปลอม) | 410 และ 404 → ลบ subscription · 500/timeout → `failure_count + 1` ยังเก็บไว้ · 201 → `last_success_at_utc` · gateway throw → createBooking ยังได้ 201 · เกิน 40 fetch → แถวที่เหลือยัง PENDING |
| Integration (block65 จริง ไม่ยิงเครือข่าย) | สร้าง request แล้วถอดรหัสด้วยโค้ด RFC 8291 ใน test ต้องได้ payload เดิม · header มี `aes128gcm`, `ttl`, `urgency`, `topic` (ล็อกพฤติกรรมเมื่ออัปเกรด library) |
| Integration (HTTP) | ทุก route ใหม่ไม่มี session → 401 · ไม่มี JSON content-type → 415 · STAFF ไม่เห็น OWNER_ONLY · read `ids` ของคนอื่นไม่มีผล · `all + upToId` · `unreadCapped` · endpoint http หรือ host นอก allowlist → `INVALID_FIELD` · ลบ endpoint ของคนอื่น → `NOT_FOUND` · test push ถี่ → `RATE_LIMITED` · retention 30 วัน |
| E2E (Playwright) | `context.grantPermissions(['notifications'])` → ล็อกอิน OWNER และ STAFF คนละ context → ลูกค้าจองผ่านเว็บ → `page.clock.fastForward(30_000)` ให้รอบ poll ทำงาน → ตัวเลขกระดิ่ง +1 ทั้งสองคน → เปิดรายการแล้วไป `/staff/bookings/:id` ตัวเลขลดลง · staff จอง +31 วัน → เฉพาะ OWNER เห็น · `/api/__test__/sweep` + clock → UNCONFIRMED_SOON · จำลอง `Notification.permission = 'denied'` ด้วย `addInitScript` → หน้าตั้งค่าแสดงวิธีเปิดสิทธิ์และการจองไม่กระทบ · `GET /sw.js` ได้ JavaScript ไม่ใช่ HTML · axe ผ่านบนกระดิ่งและรายการ |
| ตรวจเองบนอุปกรณ์จริง (ขั้น 12) | Android Chrome, iPhone ที่ติดตั้งบน Home Screen (iOS ≥ 16.4), desktop Chrome/Edge/Firefox/Safari: กด "ส่งทดสอบ" แล้วเห็นแจ้งเตือน → กดแล้วเปิดหน้ารายการถูก · บันทึกภาพไว้ใน `evidence/deploy/` |

Playwright ตรวจไม่ได้ว่า OS แสดงแจ้งเตือนจริง และไม่ควร subscribe กับ push service จริงใน CI (Chromium จะติดต่อ FCM) E2E จึงตรวจกระดิ่ง การ poll และ static asset ส่วนการส่งถึงเครื่องตรวจด้วย integration ที่ใช้ gateway ปลอม และตรวจเองบนอุปกรณ์จริง


## 5. ความเสี่ยงและเรื่องที่ต้องตัดสินใจ

1. **ตัดสินแล้ว: plan.md มีข้อมูลใหม่ครบ** H18–H22 อยู่ใน plan.md แล้ว (บรรทัด 41–45) README และป้าย "สมมติฐาน" ใช้ `assumptionIds` จาก config ซึ่งตรงกับ plan.md
2. **ส่วนเพิ่ม 7 รหัสต้องได้รับการยอมรับจาก UX** UX ต้องเขียนข้อความไทยให้ทั้ง 7 รหัสใน `messages.th.ts` และยอมรับว่า `VALIDATION` แยกเป็นสี่รหัสต่อช่อง ถ้า UX ไม่รับ `INVALID_FIELD` กรณีวันที่ผิดรูปหรือชื่อยาวเกินจะไม่มีรหัสรองรับ
3. **ตัดสินแล้ว: ห้ามเช็กอินรายการ PENDING** ห้ามตามคำแนะนำ ได้ `INVALID_STATE{reason:'APPROVAL_PENDING'}` และ DB มี CHECK กันอีกชั้น หลังเวลาเริ่มให้ใช้ปล่อยห้อง (H17)
4. **ตัดสินแล้ว: ลบวันปิดของวันนี้ได้** ลบแถวจริงและเก็บประวัติใน `closed_date_events` วันที่ก่อนวันนี้ลบไม่ได้ (`PAST_TIME`) UI มี dialog ยืนยัน (H20)
5. **`getStartOptions` ต้องได้ snapshot ที่ใหม่** reason จะตรงกับ server ก็ต่อเมื่อ snapshot ยังไม่ล้าสมัย ถ้ามีคนจองตัดหน้า server ยังคืน `SLOT_CONFLICT` ได้ (§4.1) UI ต้องโหลด schedule ใหม่หลังได้ 409
6. **ตัดสินแล้ว: platform + เครื่องมือ** Cloudflare Workers + Durable Object (นูญเลือก 15 ธ.ค.) ใช้ bun + `bun.lock` เป็นตัวติดตั้งและรันสคริปต์ ผู้ตรวจรันในเครื่องด้วย `bun install && bun run dev` (wrangler จำลอง Workers + DO ในเครื่อง) Playwright ต้องมี Node
7. **ค้างจากรอบก่อน:**
   - TypeScript 7.0.2 กับ tsconfig ชุดนี้ยังไม่ได้ลองรัน แนะนำให้ Lead รัน `typecheck` บนโครงเปล่าก่อน ถ้ามีปัญหาให้ตรึงเวอร์ชันที่ผ่าน
   - `app.request` และ middleware `csrf` ของ Hono v5 ยังไม่ได้ตรวจ ดีไซน์นี้ใช้ SameSite=Strict + JSON content-type แทน `csrf`
   - seed ที่ขึ้นกับเวลาสาธิต: ใช้ `SEED_NOW` หรือ `APP_TEST_MODE` + `/__test__/clock`
   - ห้ามมี `await` ใน transaction: `transactionSync` บังคับอยู่แล้ว
   - **R-DO1** ทุกข้อมูลอยู่ใน DO ตัวเดียว ถ้าคำขอเยอะเกิน DO จะช้า สำหรับร้าน 4 ห้องไม่เป็นปัญหา
   - **R-DO2 (เจอแล้ว 16 ธ.ค.)** runtime ของ Cloudflare บน production ไม่รับ PBKDF2 เกิน 100,000 รอบ (`NotSupportedError: iteration counts above 100000 are not supported`) แม้ workerd ในเครื่องรับ 600,000 ได้ deploy แรกจึงล้มตอน seed บัญชีเจ้าของ แก้เป็น 100,000 รอบ (สูงสุดที่ทำได้) ต่ำกว่าคำแนะนำ OWASP (600,000) ชดเชยด้วยรหัสอย่างน้อย 12 ตัว + blocklist, จำกัด 5 ครั้งต่อ 5 นาทีต่อ IP+username และสร้างบัญชีได้เฉพาะเจ้าของ hash เก็บจำนวนรอบไว้ จึงเพิ่มรอบได้เมื่อ platform รองรับ
   - **R-DO3** ห้าม deferred FK และห้ามปล่อยให้ข้อมูลผิด constraint หลังจบ transaction เพราะ DO จะ reset ทั้งตัว
   - ใช้ offset +7 คงที่ ซึ่งถูกเพราะไทยไม่มี DST และไม่ใช้ `Temporal` ใน domain เพราะยังไม่ได้ตรวจว่าเบราว์เซอร์เป้าหมายรองรับ
   - เบอร์และ LINE ของร้านใน config เป็นค่าตัวอย่าง (H22) ต้องเปลี่ยนก่อนใช้งานจริง
8. **การแจ้งเตือน (§2.9, H23–H24):**
   - **R-N1 iPhone/iPad ต้องติดตั้งก่อน** Web Push ใช้ได้เฉพาะเว็บที่เพิ่มไปที่ Home Screen บน iOS/iPadOS 16.4+ และ manifest ต้องมี `display: standalone` พนักงานที่ใช้แท็บ Safari ธรรมดาได้แค่กระดิ่ง + poll 30 วินาที หน้าตั้งค่าต้องบอกวิธีติดตั้ง
   - **R-N2 limit ของ Free plan** subrequest 50 ต่อ invocation (พร้อมกัน 6) และ CPU ของ DO บน Free ไม่ระบุชัด (R-DO2) ตั้งเพดาน 40 fetch ต่อรอบ เวลาเข้ารหัสวัดในเครื่องได้ต่ำกว่า 1 ms ต่อ push ต้องวัดบน production ในขั้น 10 พร้อมกับ R-DO2
   - **R-N3 เครือข่ายบล็อก push service** เครือข่ายบริษัทหรือร้านที่ปิดทางออกไป FCM / APNs (`*.push.apple.com`) / Mozilla ทำให้ push ไม่ถึงโดยไม่มี error ฝั่ง server ปุ่ม "ส่งทดสอบ" ช่วยตรวจ และกระดิ่ง + poll ยังทำงาน
   - **R-N4 ผู้ใช้ปฏิเสธสิทธิ์** เว็บถามซ้ำเองไม่ได้ ต้องให้ผู้ใช้เปิดในการตั้งค่า แจ้งเตือนยังอยู่ในกระดิ่ง ห้ามขอสิทธิ์ตอนโหลดหน้า (ทำให้ปฏิเสธง่ายขึ้น)
   - **R-N5 เปลี่ยนกุญแจ VAPID** subscription เดิมใช้ไม่ได้ทั้งหมด (403) client ต้อง subscribe ใหม่เมื่อ `vapid_key_id` ไม่ตรง (§2.9.9) และ `failure_count` จะล้างของเก่าออก
   - **R-N6 library เล็ก** `@block65/webcrypto-web-push` มีผู้ดูแลน้อย ตรึงเวอร์ชันตายตัว และมี test round-trip ถอดรหัสคุมไว้ ถ้าหยุดพัฒนา ให้เขียน RFC 8291/8292 เอง
   - **R-N7 allowlist ของ push host** รายชื่อ host ใน §2.9.5 ยังไม่ได้ยืนยันครบทุกเบราว์เซอร์ (โดยเฉพาะ Edge) ถ้าเครื่องจริง subscribe แล้วได้ `INVALID_FIELD` ให้ดู host แล้วเพิ่มใน config
   - **R-N8 (ปิดแล้ว 15 ธ.ค.)** ใช้ `>= 120` ใน §2.4 ให้ตรงกับตัวอย่าง H7 ใน traceability
   - **R-N9 รายการที่เลื่อนจนกลับมา PENDING** `isApprovalOverdue` นับจาก `createdAt` รายการเก่าที่ถูกเลื่อนจนเป็น PENDING จะ overdue ทันที ถ้าต้องการนับจากเวลาที่เข้า PENDING ต้องเพิ่ม `pending_since_utc` (ยังไม่ทำ)
9. **การตัดสินในขั้น phase 1 (software, 15 ธ.ค.)** โค้ดอยู่ใน `src/domain`, `src/contracts/api-types.ts`, test ใน `tests/unit`
   - **เวอร์ชันจริง (`bun pm view`, 15 ธ.ค.):** typescript 7.0.2 (เวอร์ชัน stable ล่าสุด ไม่ใช่ 6) · wrangler 4.173.1 · vite 8.4.4 · vitest 5.1.2 · `@cloudflare/vitest-plugin` 1.11.3 (ชื่อใหม่ของ `@cloudflare/vitest-pool-workers` ใช้ `cloudflareTest()` เป็น Vite plugin และ `exports.default.fetch()` จาก `cloudflare:workers` แทน `SELF`) · `@vitejs/plugin-react` 6.3.1 · concurrently 10.1.0 · ที่เหลือตรงกับ §2.0
   - **unit test รันใน Node ส่วน integration รันใน workerd** domain เป็นฟังก์ชันล้วนจึงไม่ต้องใช้ workerd ทั้งสองชุดยังรันด้วย `vitest run` คำสั่งเดียว (vitest projects)
   - **`toIso` เก็บวินาที** (`YYYY-MM-DDTHH:MM:SSZ`) เพราะ `serverNow` ต้องมีวินาที UI จึงตัดสิน lead time 1 ชม. ตรงกับ server (13:00:30 จอง 14:00 ได้ `LEAD_TIME_TOO_SHORT`) ค่าของช่องเวลาใน DB ยังลงท้าย `:00Z` เสมอ
   - **เวลาแบบ `HH:MM:SS`** ถือว่ารูปถูก วินาทีไม่ใช่ 0 ได้ `INVALID_SLOT_MINUTE` (V-SL3) รูปผิดอื่น ๆ ได้ `INVALID_FIELD`
   - **`getEndOptions` รัน DAY และ START checks ด้วย** reason ของทุก end จึงเท่ากับ code ของ `validateBookingRequest` เสมอ (test เทียบครบ 12,600 คู่) · วันปิดพิเศษฝั่ง UI อ่านจาก `schedule.closedBy`
   - **`FieldName` เพิ่มชื่อต่อท้าย** (`source`, `decision`, `username`, `publicRef`, `phoneLast4`, `endpoint` ฯลฯ) ลำดับ 10 ชื่อแรกคงเดิม · key ที่ route ไม่รับได้ `INVALID_FIELD` + `details.unknownFields` (ไม่มีใน `fieldErrors`)
   - **config เพิ่ม `approvalRequiredBeyondDays: 30`** แยกจาก `webMaxAdvanceDays` เพราะเป็นคนละกฎ (BR09 กับ BR08) แม้ค่าเท่ากัน · เพิ่ม `NOTIFICATION_RULES` และ `SECURITY_RULES` (rate limit, ความยาวรหัสผ่าน, ความยาว publicRef)
   - **ยกเลิกโดยไม่เลือกเหตุผลได้ `REQUIRED_FIELD`** (H6) · `checkRelease`/`checkApproval` ตรวจ `reasonCode`/`decision` ต่อจากเงื่อนไขสถานะและเวลา
   - **`allowedActions.approve` ตรวจ `FORBIDDEN` ก่อนสถานะ** ให้ตรงกับ `requireRole('OWNER')` ที่ทำงานก่อนโหลดรายการ
   - **`isApprovalOverdue` ต้องเป็น ACTIVE + PENDING ด้วย** รายการที่อนุมัติแล้วไม่ overdue
   - **`nextSweepAt` ก่อน 06:00 ตั้งเป็น 06:00 ของวันนี้** (ข้อความ §2.9.6 เขียนว่า "วันถัดไป" ซึ่งจะข้ามรอบเช้าของวันนี้)
   - **`BOOKING_CHANGED_BY_OTHER` นับว่า "วันนี้"** เมื่อวันก่อนหรือหลังเปลี่ยนเป็นวันนี้ (เลื่อนออกจากวันนี้ก็แจ้ง)
   - **ตัดสินแล้ว (Lead, 16 ธ.ค.): คิวโทรตามเก็บรายการเมื่อวานที่ยังไม่ปิดงาน** ใช้ `localDate ≤ today` ตาม §2.4 ต่อไป G10 ปิดแล้ว รายการเมื่อวานไม่หายจากคิวหลังเที่ยงคืน (แถว G10 ใน traceability.md ต้องให้ Lead แก้ เพราะไฟล์นั้นไม่ใช่ของ software)
   - **endpoint ใหม่ `POST /api/public/bookings/lookup`** (ดู §2.6) สำหรับหน้า `/status` ของ ux-flows
   - §2.2 เขียนว่าส่วนเพิ่มจาก SA มี 7 รหัส แต่รายการจริงมี 8 (รวม `FORBIDDEN`) รวมทั้งหมด 27 รหัส
10. **การตัดสินในขั้น phase 2 (server, software, 16 ธ.ค.)** โค้ดอยู่ใน `src/data`, `src/services`, `src/infra`, `src/store`, `src/api` test ใน `tests/integration` (รันใน workerd) และ `tests/unit/server-helpers.test.ts`
   - **CHECK ของช่องเวลาใน DDL เปลี่ยนรูป** SQLite ของ DO ไม่รับ pattern ของ GLOB/LIKE ที่ยาวเกิน 50 ตัว (`LIKE or GLOB pattern too complex` วัดใน workerd) จึงใช้ `strftime('%Y-%m-%dT%H:%M:%SZ', col) = col AND col GLOB '*:[03]0:00Z'` แทน pattern 62 ตัวใน §2.5 ผลเท่าเดิมและกันวันที่ที่ไม่มีจริงได้ด้วย
   - **ตารางเพิ่ม (migration 3):** `app_meta` (นาฬิกาทดสอบ, วันล้างข้อมูลล่าสุด), `audit_events` (เหตุการณ์บัญชี/login), `rate_limits` · `notifications` เพิ่มคอลัมน์ `starts_at_utc` สำหรับ TTL แบบ `UNTIL_START`
   - **rate limit เก็บใน SQLite ของ DO** (fixed window นับจากครั้งแรก) ใช้ร่วมกันทุก isolate และไม่หายเมื่อ DO ถูก evict · login 5 ครั้ง/5 นาที ต่อ IP+username นับทุกครั้งรวมครั้งที่ถูก และล้างเมื่อ login สำเร็จ · ค้นสถานะ 10/10 นาที ต่อ IP · สร้างการจองจากเว็บ 10/10 นาที ต่อ IP · เปลี่ยนรหัสผ่าน 5/5 นาที · ส่ง push ทดสอบ 1/30 วินาที
   - **ค่าใน cookie `rb_staff_session`:** `staffId.role.sessionVersion.exp` เซ็นด้วย HMAC (`SESSION_SECRET`) เพิ่ม role จากสเปกเพื่อให้ Worker ตอบ 403 ได้ทันที DO ยังตรวจ role, `is_active`, `session_version`, `must_change_password` จาก DB ทุกคำขอ
   - **logout เพิ่ม `session_version`** จึงออกจากระบบทุกเครื่องของบัญชีนั้น (ง่ายและปลอดภัยกว่าเก็บตาราง session)
   - **รหัสผ่านขั้นต่ำ 12 ตัว** บังคับใน `src/services/password-policy.ts` แต่ `SECURITY_RULES.passwordMinLength` ใน domain ยังเป็น 10 ต้องให้เจ้าของ domain แก้เป็น 12
   - **error ที่ขอบ Worker:** 413 และ 415 ใช้ `INVALID_FIELD` + `details.reason` (`BODY_TOO_LARGE`, `CONTENT_TYPE`) · Origin ไม่ผ่านได้ 403 `FORBIDDEN{reason:'ORIGIN'}` · JSON เสียได้ 400 `INVALID_FIELD{reason:'INVALID_JSON'}` · ทุก error มี `requestId` ตรงกับ header `X-Request-Id`
   - **Idempotency-Key บังคับเฉพาะการสร้าง** (`^[A-Za-z0-9_-]{16,64}$`) route อื่นตอบ `replayed:false` เสมอ
   - **ไม่ทำ `GET /api/public/bookings/:publicRef`** เพราะรหัสอย่างเดียวไม่พอ (AC-02) ใช้ `POST /api/public/bookings/lookup` เท่านั้น
   - **feature flag:** API ปิด route แจ้งเตือนเมื่อ `FEATURE_NOTIFICATIONS≠1` และปิด route push เมื่อ `FEATURE_PUSH≠1` DO ตอบ `NOT_FOUND` ถ้าไม่มีกุญแจ VAPID (ไม่มี gateway)
   - **audit (IR-01):** บัญชีและ login ลง `audit_events` · การจองและวันปิดใช้ `booking_events` / `closed_date_events` เดิม · `GET /api/staff/audit` (OWNER) รวมทั้งสามตาราง เรียงใหม่ไปเก่า

## 6. Security baseline: ข้อกำหนด → โค้ด → test

| ID | ทำอย่างไร | โค้ด | test ที่พิสูจน์ |
|---|---|---|---|
| AC-01 | ทุก `/api/staff/*` ต้องมี session ยกเว้น `POST /api/staff/session` | `src/api/auth.ts` `requireSession` | `security.test.ts` "AC-01: deny by default" |
| AC-02 | lookup ต้องมีรหัส + เบอร์ 4 ตัวท้าย ผิดแบบไหนก็ได้ 404 เดียวกัน · ชื่อถูกปิดเป็น `ส*** ใ***` · ไม่มี GET ด้วยรหัสอย่างเดียว | `src/services/queries.ts` `lookupBooking`, `src/api/projections.ts` | `public.test.ts` "status lookup (AC-02)" |
| AC-03 | route ของ OWNER ตอบ 403 ให้ STAFF (Worker ตรวจ + DO ตรวจซ้ำ) | `requireOwner`, `resolveSession({ownerOnly})` | `security.test.ts` "AC-03", `staff-bookings.test.ts` approval |
| AC-04 | allowlist ของ key ต่อ route รวม key ซ้อน · key แปลกได้ `INVALID_FIELD` + `unknownFields` · client ตั้ง approval/status/source=WEB ไม่ได้ | `src/api/body.ts` `ALLOW` | `security.test.ts` "AC-04", `public.test.ts` AC-04 |
| AC-06 / ID-07 | ปิดบัญชีหรือ logout เพิ่ม `session_version` cookie เดิมใช้ไม่ได้ทันที | `src/services/accounts.ts` | `security.test.ts` ID-07, AC-06 |
| ID-04 | 12–128 ตัว, blocklist, ห้ามมี username, ห้ามซ้ำของเดิม · รหัสเหตุผลอยู่ใน `PasswordRejectReason` | `src/services/password-policy.ts` | `server-helpers.test.ts`, `security.test.ts` policy |
| ID-06 | cookie HttpOnly, Secure (ยกเว้น localhost), SameSite=Strict, Path=/, Max-Age 12 ชม. + Expires · ออกใหม่ตอน login และเปลี่ยนรหัสผ่าน | `src/api/auth.ts` | `security.test.ts` ID-06, `modes.test.ts` local dev |
| BE-01 / AB-04 | body ≤ 16 KB (413) · mutation ต้องเป็น JSON (415) · rate limit ต่อ IP ใน DO | `src/api/security.ts`, `src/services/rate-limit.ts` | `security.test.ts` BE-01, `public.test.ts` AB-04 |
| FE-06 | mutation ต้องมี Origin ตรงกับตัวเอง (localhost อนุญาตเมื่อ Worker อยู่บน localhost) หรือ `Sec-Fetch-Site` same-origin/none · ไม่มีทั้งสอง header = client ที่ไม่ใช่เบราว์เซอร์ | `originGuard` | `security.test.ts` FE-06, `modes.test.ts` |
| BE-13 | onError/notFound คืน envelope + `requestId` ไม่มี stack · DO ล่มได้ 503 retryable | `src/api/app.ts`, `src/api/rpc.ts`, `error-mapping.ts` | `security.test.ts` BE-13, `modes.test.ts` |
| OP-04 | `/api/__test__/*` มีเฉพาะ `APP_TEST_MODE=1` DO ปฏิเสธซ้ำอีกชั้น | `src/api/routes/test-only.ts`, `requireTestMode` | `modes.test.ts` OP-04 |
| Headers | CSP, nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options, HSTS (ไม่ใช่ localhost), `Cache-Control: no-store` ทุก `/api/*` | `securityHeaders` | `security.test.ts` headers |
| IR-01 | login สำเร็จ/ล้มเหลว/ติด limit, logout, เปลี่ยน/รีเซ็ตรหัส, สร้าง/ปิดบัญชี, วันปิด, ทุก action ของการจอง | `audit_events` + event tables | `security.test.ts` IR-01 |
| IR-02 | log เป็น JSON บรรทัดเดียว ปิดรหัสผ่าน cookie session push key · เบอร์เหลือ 2 ตัวท้าย · endpoint เหลือ origin | `src/services/log.ts` `redact` | `server-helpers.test.ts` redaction |
| BE-04 | push ส่งเฉพาะ host ใน allowlist ตรวจตอน subscribe และตอนส่ง | `validatePushSubscription`, `src/infra/web-push/gateway.ts` | `notifications.test.ts` AT-N10 |
| Seed | owner จาก secret ครั้งแรกเท่านั้น (ต้องเปลี่ยนรหัสตอน login แรก) · ข้อมูลตัวอย่างเฉพาะ `APP_TEST_MODE=1` หรือ `SEED_DEMO_DATA=1` | `ensureOwner`, `seedDemoData` | `security.test.ts` must-change gate |

static assets ไม่ผ่าน Worker (`run_worker_first` เฉพาะ `/api/*`) จึงต้องใส่ header ชุดเดียวกันใน `public/_headers` (Lead เป็นเจ้าของไฟล์)

