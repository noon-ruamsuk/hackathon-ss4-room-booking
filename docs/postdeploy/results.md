# ผลตรวจหลังขึ้นระบบ (post-deploy test)

ผลรอบล่าสุดหลังขึ้น `v1.4.0` บน https://ss4.zenesta.org: **ผ่าน 26 ข้อ ไม่ผ่าน 0 ข้อ** ข้าม 10 ข้อที่ต้องใช้บัญชีพนักงาน (ดูหัวข้อ "หน้าพนักงาน" ท้ายไฟล์)

ชุดตรวจอยู่ที่ `tests/postdeploy/` แบ่ง 5 กลุ่ม:
1. **pages:** หน้า /book, /book/details, /status, /staff/login และหน้า 404 เปิดได้ ไม่มี error ใน console และไม่มีปัญหา accessibility ร้ายแรง (axe) ทั้งจอ desktop และมือถือ
2. **flow:** จองจริงตั้งแต่เลือกวัน ห้อง เวลา กรอกข้อมูล จนได้รหัสการจอง แล้วค้นสถานะด้วยรหัส + เลข 4 ตัวท้าย
3. **validation:** ช่องบังคับ, เบอร์ผิดรูปแบบ, วันอาทิตย์ปิด, เกิน 30 วัน, วันที่ผ่านมาแล้ว, จองช่องเดียวกันซ้อน และ API ปฏิเสธคำขอผิดรูปแบบ
4. **staff:** หน้าพนักงาน (รันเมื่อมีบัญชี)
5. **security & ops:** http → https, security header, route ทดสอบปิด, healthz และไม่มี CSP violation

ภาพหน้าจอแต่ละข้ออยู่ใน [screens/](screens/) และกดลิงก์ในคอลัมน์ "หลักฐาน" ได้ ตารางข้างล่างสร้างด้วย `bun run postdeploy:summary docs/postdeploy/results.md`

| รายการ | ค่า |
|---|---|
| เวลาเริ่ม | 2026-12-17T05:23:02.039Z (UTC) |
| ใช้เวลา | 32.1 วินาที |
| URL | https://ss4.zenesta.org |
| commit ที่ขึ้นระบบ | `dd63b65` (จากข้อความ deployment ของ Cloudflare) |
| commit ของชุดทดสอบ | `dd63b65f58978f27bb5a81169f9ee0af76d34abe` |
| Cloudflare version id | `f09e843e-839f-4059-8698-f591c0ab2afa` |
| ผล | ผ่าน 26 · ไม่ผ่าน 0 · ข้าม 10 · flaky 0 |
| คำสั่ง | `bun run test:postdeploy` (รายงาน HTML: `playwright-report-postdeploy/`) |

## ผลรายการทดสอบ

| กลุ่ม | การทดสอบ | project | ผล | วินาที | หลักฐาน | หมายเหตุ |
|---|---|---|---|---|---|---|
| [1 pages] | /book renders with h1, no console errors, no serious axe violations | pages-desktop | PASS | 1.8 | [evidence-pages-book-pages-desktop-736a4fa5fa0f92fe8b4e04191d466f26db630c00](screens/evidence-pages-book-pages-desktop-736a4fa5fa0f92fe8b4e04191d466f26db630c00.png) |  |
| [1 pages] | /book renders with h1, no console errors, no serious axe violations | pages-mobile | PASS | 1.5 | [evidence-pages-book-pages-mobile-19c1c8999116231a715e151cdb2ad725bdf9914b](screens/evidence-pages-book-pages-mobile-19c1c8999116231a715e151cdb2ad725bdf9914b.png) |  |
| [1 pages] | /book/details renders with h1, no console errors, no serious axe violations | pages-desktop | PASS | 1.6 | [evidence-pages-book-details-guard-pages-desktop-10c6e2a56433d1a37eeed945a687be467821186c](screens/evidence-pages-book-details-guard-pages-desktop-10c6e2a56433d1a37eeed945a687be467821186c.png) |  |
| [1 pages] | /book/details renders with h1, no console errors, no serious axe violations | pages-mobile | PASS | 1.2 | [evidence-pages-book-details-guard-pages-mobile-51777dc283d6f695e54c75c29fa8853d07c3233f](screens/evidence-pages-book-details-guard-pages-mobile-51777dc283d6f695e54c75c29fa8853d07c3233f.png) |  |
| [1 pages] | /status renders with h1, no console errors, no serious axe violations | pages-desktop | PASS | 1.4 | [evidence-pages-status-pages-desktop-6ce5ab886c48f5e8f690e0177757d8a30427e4ac](screens/evidence-pages-status-pages-desktop-6ce5ab886c48f5e8f690e0177757d8a30427e4ac.png) |  |
| [1 pages] | /status renders with h1, no console errors, no serious axe violations | pages-mobile | PASS | 1.3 | [evidence-pages-status-pages-mobile-da97da8af0f49981a2db1f3dd56903891695cf4e](screens/evidence-pages-status-pages-mobile-da97da8af0f49981a2db1f3dd56903891695cf4e.png) |  |
| [1 pages] | /staff/login renders with h1, no console errors, no serious axe violations | pages-desktop | PASS | 1.4 | [evidence-pages-staff-login-pages-desktop-13b1c5d2efc0dbed9f2efded5c98c163b6f58671](screens/evidence-pages-staff-login-pages-desktop-13b1c5d2efc0dbed9f2efded5c98c163b6f58671.png) |  |
| [1 pages] | /staff/login renders with h1, no console errors, no serious axe violations | pages-mobile | PASS | 2.2 | [evidence-pages-staff-login-pages-mobile-4e61009a3a015727cc19dbe1e1bbb285af136b7e](screens/evidence-pages-staff-login-pages-mobile-4e61009a3a015727cc19dbe1e1bbb285af136b7e.png) |  |
| [1 pages] | /no-such-page-qa renders with h1, no console errors, no serious axe violations | pages-desktop | PASS | 1.4 | [evidence-pages-404-pages-desktop-2226dbd5704b0e8d902fbb0d8350fe97ad95ed0b](screens/evidence-pages-404-pages-desktop-2226dbd5704b0e8d902fbb0d8350fe97ad95ed0b.png) |  |
| [1 pages] | /no-such-page-qa renders with h1, no console errors, no serious axe violations | pages-mobile | PASS | 1.3 | [evidence-pages-404-pages-mobile-2990769ccfe03df811d72265e06639221fe6c330](screens/evidence-pages-404-pages-mobile-2990769ccfe03df811d72265e06639221fe6c330.png) |  |
| [2 flow] | pick date (week paging), room, start, duration → details → submit → done page with ref and status | customer | PASS | 4.3 | [evidence-flow-1-picker-c569391263b25e5d8288cf90ab23e3f337cae6d8](screens/evidence-flow-1-picker-c569391263b25e5d8288cf90ab23e3f337cae6d8.png)<br>[evidence-flow-2-details-0e6397ff5aedd4e5c620e8a18e29dd6ac8c1fce6](screens/evidence-flow-2-details-0e6397ff5aedd4e5c620e8a18e29dd6ac8c1fce6.png)<br>[evidence-flow-3-done-9296b38bb1134afa0ad0fb6a4a6817895cbe3d14](screens/evidence-flow-3-done-9296b38bb1134afa0ad0fb6a4a6817895cbe3d14.png) | serial: ; slot: 2027-01-12 ห้อง D 15:00–16:00; created-ref: HS59R2DPRS |
| [2 flow] | [3 validation] SLOT_CONFLICT: the rival submits the slot just booked and sees the conflict, form kept | customer | PASS | 0.4 | [evidence-validation-slot-conflict-fe05d7c0370e0dd7ccf3f829dd3ba82a7e48d0f9](screens/evidence-validation-slot-conflict-fe05d7c0370e0dd7ccf3f829dd3ba82a7e48d0f9.png) | serial:  |
| [2 flow] | /status lookup: ref + last 4 digits finds it; a wrong phone and an unknown ref give the same not-found | customer | PASS | 1.0 | [evidence-flow-4-status-found-d53f98c7116914c0ec908b9ee611c82518f72fcb](screens/evidence-flow-4-status-found-d53f98c7116914c0ec908b9ee611c82518f72fcb.png)<br>[evidence-flow-5-status-wrong-phone-ef30e9c97d66e2074a04b38a10a5d5aa42c55a19](screens/evidence-flow-5-status-wrong-phone-ef30e9c97d66e2074a04b38a10a5d5aa42c55a19.png) | serial:  |
| [3 validation] | required fields: summary lists each error, takes focus, links to the field; invalid phone | customer | PASS | 1.8 | [evidence-validation-required-fields-2197bff236a7472d9ad783dd1364ceb1f0058c9d](screens/evidence-validation-required-fields-2197bff236a7472d9ad783dd1364ceb1f0058c9d.png)<br>[evidence-validation-invalid-phone-01604d431d87604756d7cb06815caf0bb52b0108](screens/evidence-validation-invalid-phone-01604d431d87604756d7cb06815caf0bb52b0108.png) |  |
| [3 validation] | Sunday is closed: not selectable in the strip, manual date shows the reason | customer | PASS | 0.8 | [evidence-validation-sunday-closed-aef339f790dff428f5d64e06eb60109728bc89bf](screens/evidence-validation-sunday-closed-aef339f790dff428f5d64e06eb60109728bc89bf.png) |  |
| [3 validation] | beyond 30 days is rejected via the manual date input; the last web day is accepted | customer | PASS | 0.6 | [evidence-validation-beyond-30-days-6fde521b5f484fc6c0fa96d8ae47635d9165d807](screens/evidence-validation-beyond-30-days-6fde521b5f484fc6c0fa96d8ae47635d9165d807.png) |  |
| [3 validation] | no date before today: strip starts at today with "previous" disabled; manual input refuses yesterday | customer | PASS | 1.3 | [evidence-validation-no-date-before-today-ddfbcca175dcea4c9b0a92c42b1e71c6f0798fb2](screens/evidence-validation-no-date-before-today-ddfbcca175dcea4c9b0a92c42b1e71c6f0798fb2.png) |  |
| [3 validation] | unknown field → 400 INVALID_FIELD naming the field | api-ops | PASS | 0.2 | trace ใน HTML report |  |
| [3 validation] | wrong content type → 415 (booking create and lookup) | api-ops | PASS | 0.1 | trace ใน HTML report |  |
| [3 validation] | cross-origin write → 403 (Origin header and Sec-Fetch-Site: cross-site) | api-ops | PASS | 0.2 | trace ใน HTML report |  |
| [3 validation] | no session cookie on /api/staff/* → 401 (reads and writes) | api-ops | PASS | 0.4 | trace ใน HTML report |  |
| [5 security & ops] | http:// redirects to https:// (same host and path) | api-ops | PASS | 0.1 | trace ใน HTML report |  |
| [5 security & ops] | HSTS, CSP, nosniff and frame-ancestors on the SPA (/) and the API (/api/*) | api-ops | PASS | 0.2 | trace ใน HTML report |  |
| [5 security & ops] | test-only routes are off: /api/__test__/* → 404 | api-ops | PASS | 0.1 | trace ใน HTML report |  |
| [5 security & ops] | healthz is ok and the server clock is sane | api-ops | PASS | 0.1 | trace ใน HTML report | healthz: {"ok":true,"version":"0.1.0","serverNow":"2026-12-17T05:23:31Z"} |
| [5 security & ops] | no CSP violation on page load: nothing injected that the policy blocks (e.g. Cloudflare Web Analytics beacon) | api-ops | PASS | 2.8 | [evidence-ops-csp-violations-f949d82d1b234d483b4382cbae69180739486730](screens/evidence-ops-csp-violations-f949d82d1b234d483b4382cbae69180739486730.png) |  |
| [5 security & ops] | *.workers.dev is not serving the app | api-ops | SKIP | 0.0 | trace ใน HTML report | skipped: cannot determine the workers.dev URL from outside (set WORKERS_DEV_URL to check); wrangler.jsonc has "workers_dev": false |
| [4 staff] | login (OWNER, password already changed) | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | board shows today | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | booking detail of the suite's own booking | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | queues page | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | bell opens the notification panel (read-only: nothing marked read) | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | closed dates page (view only) | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | users page (owner, view only) | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | confirm then cancel (reason OTHER) the suite's booking: cleanup | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |
| [4 staff] | logout ends the session | staff | SKIP | 0.0 | trace ใน HTML report | serial: ; skipped: staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed) |

## กรณีที่ไม่ได้ทดสอบบน production

| กรณี | ทดสอบที่ไหน | เหตุผล |
|---|---|---|
| เวลาที่ผ่านไปแล้ว (PAST_TIME) และเวลาที่สั้นกว่า lead time 1 ชั่วโมง (LEAD_TIME_TOO_SHORT) | ชุด E2E ในเครื่องที่ล็อกนาฬิกา server ไว้: `tests/e2e/customer.spec.ts` › "server re-checks at submit: lead time, past time, closed date (UI could not know)" และ "picker blocks invalid choices with a reason: lead time, closed Sunday, closed date, beyond 30 days" | production ไม่มีทางล็อกนาฬิกา (APP_TEST_MODE=0) ผลจะขึ้นกับเวลาที่รัน เจ้าของตัดสินให้ตัดออกจากชุดนี้ · หมายเหตุ: ชุด E2E ล็อกนาฬิกาผ่าน route ทดสอบ `/api/__test__/reset` และ `/api/__test__/clock` (APP_TEST_MODE=1) ไม่ได้ใช้ `SEED_NOW` |
| กลุ่ม 4 หน้าพนักงาน | รันเมื่อมี `STAFF_USERNAME` และ `STAFF_PASSWORD` | ต้องใช้รหัสเจ้าของร้าน ซึ่งไม่เก็บลงไฟล์ |
| `*.workers.dev` ไม่เปิดให้ใช้ | รันเมื่อมี `WORKERS_DEV_URL` | หา subdomain ของบัญชีจากภายนอกไม่ได้ ใน `wrangler.jsonc` ตั้ง `"workers_dev": false` |

## การจองที่ชุดทดสอบสร้างบน production

| ref | วัน · ห้อง · เวลา | สร้างเมื่อ (UTC) | สร้างโดย | เก็บกวาด |
|---|---|---|---|---|
| `Z5A74AWH38` | 2027-01-11 · ห้อง D · 18:00–19:00 | 2026-12-16T00:39:01.893Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:35.126Z (staff API sweep (cancel, OTHER)) |
| `JHCP8BEYPS` | 2027-01-11 · ห้อง D · 16:30–17:30 | 2026-12-16T00:41:04.206Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.819Z (staff API sweep (cancel, OTHER)) |
| `ZYB66YFQNS` | 2027-01-11 · ห้อง D · 15:00–16:00 | 2026-12-16T00:56:47.264Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.607Z (staff API sweep (cancel, OTHER)) |
| `A7KX6YK478` | 2027-01-11 · ห้อง D · 13:30–14:30 | 2026-12-16T00:58:40.763Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.424Z (staff API sweep (cancel, OTHER)) |
| `ZV4YKS3K32` | 2027-01-11 · ห้อง C · 18:00–19:00 | 2026-12-16T01:04:19.567Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:35.045Z (staff API sweep (cancel, OTHER)) |
| `5KYF78W6G5` | 2027-01-11 · ห้อง C · 16:30–17:30 | 2026-12-16T04:13:59.279Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.723Z (staff API sweep (cancel, OTHER)) |
| `CV8S5BSCCH` | 2027-01-11 · ห้อง C · 15:00–16:00 | 2026-12-16T04:16:18.352Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.526Z (staff API sweep (cancel, OTHER)) |
| `FTG2AZWDGZ` | 2027-01-11 · ห้อง C · 13:30–14:30 | 2026-12-16T04:18:42.130Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:30.584Z (staff UI: confirm then cancel (OTHER)) |
| `PGFPNSTWBW` | 2027-01-11 · ห้อง B · 18:00–19:00 | 2026-12-16T04:25:57.715Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-16T04:29:34.897Z (staff API sweep (cancel, OTHER)) |
| `6MGVR8BFFJ` | 2027-01-11 · ห้อง D · 18:00–19:00 | 2026-12-16T04:35:22.535Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:05.107Z (staff API sweep (cancel, OTHER)) |
| `FGBRY92NXV` | 2027-01-11 · ห้อง D · 16:30–17:30 | 2026-12-16T04:41:11.025Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.859Z (staff API sweep (cancel, OTHER)) |
| `JPV8EQWJ5H` | 2027-01-11 · ห้อง D · 15:00–16:00 | 2026-12-16T05:49:17.274Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.732Z (staff API sweep (cancel, OTHER)) |
| `5M3X2EMTVC` | 2027-01-11 · ห้อง D · 13:30–14:30 | 2026-12-16T06:45:45.881Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.565Z (staff API sweep (cancel, OTHER)) |
| `E8ZPY8CTFX` | 2027-01-11 · ห้อง C · 18:00–19:00 | 2026-12-16T06:45:58.141Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:05.024Z (staff API sweep (cancel, OTHER)) |
| `HM967FSS6C` | 2027-01-11 · ห้อง C · 16:30–17:30 | 2026-12-16T06:47:05.087Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.795Z (staff API sweep (cancel, OTHER)) |
| `WV2B5XVD76` | 2027-01-11 · ห้อง C · 15:00–16:00 | 2026-12-16T06:48:01.567Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.655Z (staff API sweep (cancel, OTHER)) |
| `23XZ8H3MN2` | 2027-01-11 · ห้อง C · 13:30–14:30 | 2026-12-16T06:48:43.168Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.480Z (staff API sweep (cancel, OTHER)) |
| `JY2FF5BT5R` | 2027-01-11 · ห้อง B · 18:00–19:00 | 2026-12-16T07:00:00.957Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:04.929Z (staff API sweep (cancel, OTHER)) |
| `FW9KG23GJQ` | 2027-01-12 · ห้อง D · 18:00–19:00 | 2026-12-17T04:57:57.567Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:05.368Z (staff API sweep (cancel, OTHER)) |
| `CCTXH96DNK` | 2027-01-12 · ห้อง D · 16:30–17:30 | 2026-12-17T05:02:03.808Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:05.280Z (staff API sweep (cancel, OTHER)) |
| `HS59R2DPRS` | 2027-01-12 · ห้อง D · 15:00–16:00 | 2026-12-17T05:23:22.572Z | web UI (booking.spec) | ยกเลิกแล้ว 2026-12-17T05:43:05.171Z (staff API sweep (cancel, OTHER)) |

การจองทดสอบทุกรายการ (ชื่อ "ทดสอบระบบ (QA)" เบอร์ `0999999999`) ถูกยกเลิกด้วยเหตุผล "อื่น ๆ" ครบแล้วเมื่อ 17 ธ.ค. 2569 ไม่มีรายการค้างบน production

## หน้าพนักงาน (กลุ่ม 4)

กลุ่มนี้ต้องใช้รหัสเจ้าของร้าน ซึ่งไม่เก็บลงไฟล์ จึงข้ามในรอบที่ไม่มีบัญชี กลุ่มนี้รันด้วยบัญชีเจ้าของจริงบน production เมื่อ 16 ธ.ค. 2569 และผ่านครบ 9/9 ข้อ ได้แก่ ล็อกอิน, ตารางวันนี้, รายละเอียดการจอง, คิว, กระดิ่งแจ้งเตือน, วันปิด, ผู้ใช้, ยืนยันแล้วยกเลิกการจองของชุดทดสอบ และออกจากระบบ

หน้าพนักงานในเวอร์ชันถัดมา (`v1.1.0`–`v1.4.0`) ถูกตรวจด้วยชุด E2E ใน CI ก่อน deploy ทุกครั้ง (ดู [../cicd.md](../cicd.md))
