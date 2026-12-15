# Domain Contract และ Technical Design: ระบบจองห้องประชุม (Hackathon SS4)

- **ผู้จัดทำ:** right-hand:sa (ขั้น 3 ของ plan.md)
- **อ้างอิง:** `requirements/SA-Meeting-Room-Handoff.md` (หัวข้อ 2, 4, 5, 7.2, 7.3), `plan.md` (D1–D5, H1–H22), `brief.md`, `app/docs/ux-flows.md`
- **สถานะ:** แบบฉบับรวม H1–H22 ที่ Lead รับแล้ว ไฟล์นี้เป็นแหล่งหลักของชื่อ error code ถ้า ux-flows.md ใช้ชื่อต่างจากนี้ ให้ยึดไฟล์นี้
- **ตรวจกับ:** Bun 1.4.5 (SQLite 3.51.0 ในตัว), hono 5.0.3, vite 8.4.3, react 19.3.1, @playwright/test 1.66.0, @axe-core/playwright 4.14.1 (15 ธ.ค. 2569)
- **เปลี่ยน runtime (15 ธ.ค., นูญสั่ง):** จาก Node 26 + `node:sqlite` เป็น **Bun** Lead รันพฤติกรรม SQLite ที่แบบนี้พึ่งพาบน `bun:sqlite` ซ้ำแล้ว ผลตรงกันทุกข้อ (ดูท้าย §2.0)

## 2.0 Stack

| ส่วน | เลือก | เหตุผล |
|---|---|---|
| Backend | **Hono 5.0.3** (adapter `hono/bun`) | routing, signed cookie, `serveStatic` จาก `hono/bun` server เปิดด้วย `export default { port, fetch: app.fetch }` ไม่ต้องมี @hono/node-server |
| Runtime | **Bun ≥ 1.4** · `bun src/api/main.ts` | Bun รัน `.ts` ได้เลย ไม่ต้อง build server ยังคงห้ามใช้ `enum`/namespace/parameter properties (`erasableSyntaxOnly`) เพื่อให้โค้ด domain ใช้ร่วมกับ Vite ได้ไม่ติด runtime |
| DB | `bun:sqlite` `Database` ไฟล์ `.data/room-booking.db` เปิดด้วย `{ strict: true }` | import ไว้ที่ `src/data/db/connection.ts` ไฟล์เดียว ใช้ `db.inTransaction` แทน `isTransaction` และ error มี `code` เป็นข้อความ (`SQLITE_CONSTRAINT_PRIMARYKEY`) กับ `errno` เป็นตัวเลข |
| Web | Vite 8.4 + React 19.3 + @vitejs/plugin-react 6 · รันผ่าน `bunx --bun vite` | ตามแผน D3 |
| Test | **`bun test`** (unit + integration, นาฬิกาปลอมด้วย `setSystemTime` จาก `bun:test`) · Playwright 1.66 + @axe-core/playwright 4.14 | ไม่ต้องใช้ Vitest; Playwright test runner ยังรันบน Node (`bunx playwright test` เรียก Node ที่ติดตั้งในเครื่อง) เพราะ Playwright รองรับ Node อย่างเป็นทางการเท่านั้น |
| Dev | สคริปต์ `dev` รัน api (`bun --watch`) กับ vite พร้อมกันด้วย `concurrently` | |
| Package manager | **bun + `bun.lock`** (ตัดสินแล้ว) | ผู้ตรวจต้องติดตั้ง Bun (`curl -fsSL https://bun.sh/install \| bash`) README ต้องเขียนไว้บนสุด |

ผลตรวจ `bun:sqlite` บน Bun 1.4.5 (Lead, 15 ธ.ค.):

| พฤติกรรมที่แบบนี้พึ่งพา | ผล |
|---|---|
| UPDATE ที่ version ไม่ตรง | `changes: 0` ไม่ throw (ต้องเช็ก `changes === 1` เอง) |
| PK ซ้ำใน `room_slot_claims` (`WITHOUT ROWID`) | `code SQLITE_CONSTRAINT_PRIMARYKEY`, `errno 1555`, transaction ยังเปิดอยู่ |
| FK แบบ deferred ล้มตอน COMMIT | `code SQLITE_CONSTRAINT_FOREIGNKEY`, `errno 787`, `inTransaction` ยังเป็น `true` จึงต้อง ROLLBACK ใน catch |
| connection ที่สอง `BEGIN IMMEDIATE` ระหว่างอีกฝั่งถือ lock | `code SQLITE_BUSY`, `errno 5` |
| `db.transaction(fn)` throw กลางทาง | rollback ครบ (มี `.immediate()` ให้ใช้ แต่แบบนี้ยังใช้ `inWriteTransaction` ของเราเพื่อคุม error mapping) |
| `setSystemTime` ใน `bun test` | `new Date()` คืนเวลาที่ตั้งไว้ |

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
    grid.ts            buildScheduleSnapshot
  contracts/           [Lead; software+web ต้องตกลงกันก่อนแก้] api-types.ts (DTO, envelope)
  data/                [software] db/{connection,schema.sql,migrate,transaction,seed,invariants}.ts, repos/*
  services/            [software] use case ละไฟล์ + clock.ts, idempotency.ts, faults.ts
  api/                 [software] app.ts, main.ts, auth.ts, error-mapping.ts, projections.ts, routes/{public,staff,session,test-only}.ts
  web/                 [web] main.tsx, App.tsx, api-client/, state/, copy/messages.th.ts (ข้อความไทยต่อ ReasonCode)
  ui/                  [web] component kit + theme/tokens.css
  pages/               [web] customer/*, staff/*
scripts/               [software] db-reset.ts, check-layers.ts
tests/unit | tests/integration  [software]      tests/e2e  [qa]
```

กฎการ import (บังคับด้วย `bun run lint:layers` ข้อยกเว้นอยู่ใน allowlist พร้อมเหตุผล):

| layer | import ได้ | ห้าม |
|---|---|---|
| domain | domain | `node:*`, `bun:*`, react, fetch, `new Date()`/`Date.now()` ที่ไม่มีอาร์กิวเมนต์ |
| contracts | `import type` จาก domain | ค่า runtime |
| data | domain, `bun:sqlite` | services, api, web |
| services | domain, data, contracts | api, web, hono |
| api | services, domain, contracts, hono | data (ยกเว้น `main.ts`) |
| web/ui/pages | domain, contracts, ui | data, services, api |

tsconfig แยกเป็นสองไฟล์ ทั้งสองไฟล์มี `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`
- `tsconfig.server.json`: `module: esnext`, `moduleResolution: bundler`, `types: ["bun"]` (ติดตั้ง `@types/bun`)
- `tsconfig.web.json`: bundler + `react-jsx` + DOM

package.json scripts (เรียกด้วย `bun run <ชื่อ>`):

```json
{
  "dev": "concurrently -k -n api,web \"bun --watch src/api/main.ts\" \"bunx --bun vite\"",
  "typecheck": "tsc -p tsconfig.server.json && tsc -p tsconfig.web.json",
  "build": "bun run typecheck && bunx --bun vite build",
  "start": "bun src/api/main.ts",
  "test": "bun test tests/unit tests/integration",
  "test:e2e": "bunx playwright test",
  "db:reset": "bun scripts/db-reset.ts",
  "lint:layers": "bun scripts/check-layers.ts"
}
```

Vite dev proxy ส่ง `/api` ไปที่ `127.0.0.1:8787` ส่วน `start` เสิร์ฟ `dist/web`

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
| `RATE_LIMITED` | ใส่ PIN ผิดเกิน 5 ครั้งใน 5 นาที | – |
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
| `BUSY`, `INTERNAL` | `SERVER_ERROR` (503 + `details.retryable: true` หรือ 500) |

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
  shopContact: { phone: '02-000-0000', line: '@example-cowork', isSample: true },  // H22 ค่าตัวอย่าง ติดป้าย "ตัวอย่าง"
  maxPartySize: 50, nameMaxLength: 100, notesMaxLength: 500, lineMaxLength: 100,  // ค่าที่ SA ตั้ง
  assumptionIds: ['H1','H2','H3','H4','H5','H6','H7','H8','H9','H10','H11','H12','H13',
                  'H14','H15','H16','H17','H18','H19','H20','H21','H22'],   // ใช้ทำป้าย "สมมติฐาน" ผ่าน /meta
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
| `checkConfirm(b, now)` | ACTIVE + UNCONFIRMED ไม่งั้น `INVALID_STATE` · approval = PENDING ได้ `INVALID_STATE{reason:'APPROVAL_PENDING'}` (H19) · `now < endsAt` ไม่งั้น `INVALID_STATE` | |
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
- `isApprovalOverdue(b, now, closedDates)` = `businessMinutesBetween(b.createdAt, now, closedDates) > 120` (H7)
- `businessMinutesBetween(from, to, closedDates, cfg)` (H21):
  - วนทีละวันท้องถิ่นจาก `localDateOf(from)` ถึง `localDateOf(to)`
  - ข้ามวันอาทิตย์และวันใน `closedDates`
  - แต่ละวันนับ `overlap([from, to), [day 08:00, day 20:00))` เป็นนาที แล้วรวม

  ตัวอย่าง: สร้างเสาร์ 19:00 ตรวจจันทร์ 09:30 ได้ 60 + 90 = 150 นาที จึงเกินกำหนด

**grid.ts**: `buildScheduleSnapshot(date, rooms, claims, bookingsById, closedBy, audience)`
- `audience = 'PUBLIC'`: ตัด `bookingId` ออก และรวม PENDING_APPROVAL เข้ากับ BOOKED
- ฟังก์ชันนี้ไม่ใช้ `now`

## 2.5 SQLite DDL

DDL ทดสอบรันแล้วบน SQLite 3.55.0 (SA) และพฤติกรรม transaction/constraint ทวนซ้ำบน Bun 1.4.5 + SQLite 3.51.0 (Lead) ใช้ฟีเจอร์ที่มีตั้งแต่ SQLite 3.37 (`STRICT`) จึงใช้ได้ทั้งสองเวอร์ชัน

ตอนเปิดการเชื่อมต่อ:
- `new Database(path, { create: true, strict: true })` แล้ว `PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;` (bun:sqlite ไม่เปิด foreign keys ให้เอง)
- `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;`
- `PRAGMA user_version` เก็บเวอร์ชัน schema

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
  password_hash TEXT NOT NULL,              -- Bun.password.hash (argon2id) ไม่เก็บรหัสจริง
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
  FOREIGN KEY (booking_id, room_id) REFERENCES bookings (booking_id, room_id) DEFERRABLE INITIALLY DEFERRED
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

กติกาที่ต้องเป็นจริงเสมอ (`data/db/invariants.ts` ตรวจท้าย seed และใน `afterEach`):
- ACTIVE มี claim ตรงกับ `expandSlots` ทุกช่อง
- ไม่ ACTIVE มี claim 0 แถว
- ห้องของ claim ตรงกับห้องของ booking

**Seed** (`bun run db:reset`; `D0` = วันนี้ ถ้าเป็นอาทิตย์ใช้วันเปิดถัดไป, `D±n` = นับเฉพาะวันเปิด, รับ `SEED_NOW` ได้)

| ข้อมูล | ค่า |
|---|---|
| rooms | A 4 · B 6 · C 8 · D 12 คน (H10) |
| staff | เจ้าของ 1 บัญชีจาก env `OWNER_USERNAME` + `OWNER_INITIAL_PASSWORD` (ถ้ามีบัญชีอยู่แล้วไม่ทับ) · โหมด demo (`SEED_DEMO_STAFF=1`) เพิ่ม `staff-morning` "พนักงานกะเช้า" และ `staff-afternoon` "พนักงานกะบ่าย" รหัสจาก env `DEMO_STAFF_PASSWORD` · ไม่มีรหัสใดอยู่ใน repo |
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

**H15:** middleware เก็บ `c.var.receivedAt = clock.now()` ทันทีที่รับคำขอ service ใช้ค่านี้เป็นทั้ง `now` ของกฎทุกข้อและ `requested_at_utc` ส่วน `recorded_at_utc` คือเวลาตอน commit

**สาธารณะ (NFR06: response สร้างจาก allowlist ใน `api/projections.ts`)**

| Method Path | Request | Response 2xx |
|---|---|---|
| `GET /api/public/meta` | – | `{ serverNow, today, timeZone, rules:{...ตัวเลขจาก config}, rooms:[{roomId,displayName,capacity}], assumptionIds, shopContact:{phone,line,isSample}, payment:{onSite:true, deposit:false} }` |
| `GET /api/public/schedule?date=` | – | `{ serverNow, schedule: ScheduleSnapshot(PUBLIC) }` |
| `POST /api/public/bookings` | `{ roomId, date, start, end, customerName, phone, partySize, lineContact?, notes? }` field อื่นได้ `INVALID_FIELD` | `201 { serverNow, booking: PublicBookingView, capacityWarning, replayed }` |
| `GET /api/public/bookings/:publicRef` (ทางเลือก) | – | `{ serverNow, booking: PublicBookingView }` |

`PublicBookingView = { publicRef, roomId, roomName, date, start, end, partySize, customerNameMasked, status:{lifecycle, approval, confirmation} }`

ห้ามออกจาก `/api/public/*`:
- bookingId และ publicRef ของรายอื่น
- ชื่อ, เบอร์, LINE, หมายเหตุ, จำนวนคน, source, สถานะ 4 มิติของรายอื่น (PENDING แสดงเป็น BOOKED)
- createdBy และชื่อพนักงาน, event ทั้งหมด
- ข้อความเหตุผลของวันปิด (ส่งเฉพาะ `closedBy`)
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
| `POST /api/staff/me/password` | `{ currentPassword, newPassword }` | `204` · รหัสใหม่ยาว ≥ 10 ตัว · `session_version + 1` แล้วออก cookie ใหม่ |
| `GET /api/staff/users` (OWNER) | – | `{ serverNow, users:[{staffId, username, displayName, role, isActive}] }` |
| `POST /api/staff/users` (OWNER) | `{ username, displayName, temporaryPassword }` | `201` · role เป็น STAFF เสมอ · `must_change_password = 1` |
| `PATCH /api/staff/users/:id` (OWNER) | `{ displayName?, isActive?, temporaryPassword? }` | `200` · ปิดบัญชีตัวเองไม่ได้ (`INVALID_STATE`) |

- เก็บรหัสด้วย `Bun.password.hash(pw, 'argon2id')` ตรวจด้วย `Bun.password.verify` ถ้าไม่พบ username ให้ verify กับ hash หลอกด้วย เพื่อให้เวลาตอบเท่ากัน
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
| `GET /api/staff/schedule?date=` (getSchedule) | – | `{ serverNow, schedule: ScheduleSnapshot(STAFF), closed:{date,reason}\|null, bookings:[StaffBookingView], counts:{callQueue, approvalQueue} }` |
| `GET /api/staff/queues` (getWorkQueues) | – | `{ serverNow, callQueue:[StaffBookingView & {releasable}], approvalQueue:[StaffBookingView & {overdue, businessMinutesWaiting}] }` |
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
export function inWriteTransaction<T>(db: Database, fn: () => T): T {   // Database จาก bun:sqlite
  db.exec('BEGIN IMMEDIATE');                    // จองสิทธิ์เขียนทันที ไม่มี lock upgrade จึงไม่มี deadlock
  try { const r = fn(); db.exec('COMMIT'); return r; }   // fn ต้อง sync ห้าม await
  catch (err) {
    if (db.inTransaction) db.exec('ROLLBACK');   // ตรวจแล้ว: COMMIT ที่ล้มเพราะ FK แบบ deferred ทำให้ transaction ยังเปิดค้าง
    throw mapSqliteError(err);                   // 1555/2067 บน claims → SLOT_CONFLICT · 5 → SERVER_ERROR(503, retryable)
  }
}
function updateWithVersion(id, expectedVersion, patch) {
  const r = db.prepare(`UPDATE bookings SET ..., version = version + 1, updated_at_utc = ?
                        WHERE booking_id = ? AND version = ?`).run(..., id, expectedVersion);
  if (r.changes !== 1) throw err('STALE_VERSION', { current: bookings.get(id) });   // ไม่ปล่อยผ่านเงียบเมื่อ 0 แถว
}
function loadForUpdate(id, v) {
  const b = bookings.get(id) ?? throw err('NOT_FOUND');
  if (b.version !== v) throw err('STALE_VERSION', { current: b });
  return b;
}
function idempotent(scope, key, payload, run) {   // เรียกใน tx · ผลเดิมคืน replay · hash ต่างได้ IDEMPOTENCY_KEY_REUSED
  ...
}
```

SQLite มีผู้เขียนได้ทีละรายทั้งไฟล์ ทุกคำสั่งข้างล่างจึงทำงานตามลำดับ และอ่าน `closed_dates` กับ claims ที่ commit แล้วภายใน lock เสมอ (IT05 และ §5.5 กรณีที่ยังไม่มีแถวของวันนั้น) ทุกคำสั่งใช้ `now = receivedAt` (H15)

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
  COMMIT ตรวจ FK แบบ deferred (ห้องของ claim ต้องตรงกับ booking)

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

การอ่านหลาย query (schedule, queues, detail) ห่อด้วย `BEGIN`…`COMMIT` แบบอ่านอย่างเดียว เพื่อให้ทุก query เห็นข้อมูลชุดเดียวกัน

## 2.8 แผนทดสอบ

**การปลอมนาฬิกา**
- Domain รับ `now` เป็นอาร์กิวเมนต์
- Service inject `createFixedClock(iso)` ที่มี `.set()`/`.advance()` และ middleware ใช้ clock ตัวเดียวกันสร้าง `receivedAt`
- E2E: server เปิดด้วย `APP_TEST_MODE=1 DB_PATH=.data/e2e.db` แต่ละ test เรียก `/api/__test__/reset {now}`
- UI ใช้ `serverNow` จาก response จึงไม่พึ่งนาฬิกาเบราว์เซอร์ ส่วน `page.clock.setFixedTime` ใช้แค่ให้ข้อความบนจอตรงกัน เพราะ `page.clock` ไม่กระทบ server

**การทำงานพร้อมกัน:** ยิง `Promise.all` ผ่าน `app.request`, ทดสอบ BUSY ข้ามสอง connection และเรียก `assertInvariants` ใน `afterEach`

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
| IT05 | – | ทั้งสองลำดับ + BUSY | – |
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

## 5. ความเสี่ยงและเรื่องที่ต้องตัดสินใจ

1. **ตัดสินแล้ว: plan.md มีข้อมูลใหม่ครบ** H18–H22 อยู่ใน plan.md แล้ว (บรรทัด 41–45) README และป้าย "สมมติฐาน" ใช้ `assumptionIds` จาก config ซึ่งตรงกับ plan.md
2. **ส่วนเพิ่ม 7 รหัสต้องได้รับการยอมรับจาก UX** UX ต้องเขียนข้อความไทยให้ทั้ง 7 รหัสใน `messages.th.ts` และยอมรับว่า `VALIDATION` แยกเป็นสี่รหัสต่อช่อง ถ้า UX ไม่รับ `INVALID_FIELD` กรณีวันที่ผิดรูปหรือชื่อยาวเกินจะไม่มีรหัสรองรับ
3. **ตัดสินแล้ว: ห้ามเช็กอินรายการ PENDING** ห้ามตามคำแนะนำ ได้ `INVALID_STATE{reason:'APPROVAL_PENDING'}` และ DB มี CHECK กันอีกชั้น หลังเวลาเริ่มให้ใช้ปล่อยห้อง (H17)
4. **ตัดสินแล้ว: ลบวันปิดของวันนี้ได้** ลบแถวจริงและเก็บประวัติใน `closed_date_events` วันที่ก่อนวันนี้ลบไม่ได้ (`PAST_TIME`) UI มี dialog ยืนยัน (H20)
5. **`getStartOptions` ต้องได้ snapshot ที่ใหม่** reason จะตรงกับ server ก็ต่อเมื่อ snapshot ยังไม่ล้าสมัย ถ้ามีคนจองตัดหน้า server ยังคืน `SLOT_CONFLICT` ได้ (§4.1) UI ต้องโหลด schedule ใหม่หลังได้ 409
6. **ตัดสินแล้ว: runtime + lockfile** ใช้ Bun + `bun.lock` (นูญสั่ง 15 ธ.ค.) ความเสี่ยงที่เหลือ: ผู้ตรวจต้องติดตั้ง Bun ก่อน และ Playwright ยังต้องมี Node ในเครื่อง
7. **ค้างจากรอบก่อน:**
   - TypeScript 7.0.2 กับ tsconfig ชุดนี้ยังไม่ได้ลองรัน แนะนำให้ Lead รัน `typecheck` บนโครงเปล่าก่อน ถ้ามีปัญหาให้ตรึงเวอร์ชันที่ผ่าน
   - `app.request` และ middleware `csrf` ของ Hono v5 ยังไม่ได้ตรวจ ดีไซน์นี้ใช้ SameSite=Strict + JSON content-type แทน `csrf`
   - seed ที่ขึ้นกับเวลาสาธิต: ใช้ `SEED_NOW` หรือ `APP_TEST_MODE` + `/__test__/clock`
   - ห้ามมี `await` ใน transaction: บังคับด้วย type ของ `inWriteTransaction` และ lint
   - ใช้ offset +7 คงที่ ซึ่งถูกเพราะไทยไม่มี DST และไม่ใช้ `Temporal` ใน domain เพราะยังไม่ได้ตรวจว่าเบราว์เซอร์เป้าหมายรองรับ
   - เบอร์และ LINE ของร้านใน config เป็นค่าตัวอย่าง (H22) ต้องเปลี่ยนก่อนใช้งานจริง
