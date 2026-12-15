# ระบบจองห้องประชุม Co-working Space (Hackathon SS4)

เว็บจองห้องประชุม 4 ห้องสำหรับลูกค้าและพนักงาน สร้างจาก requirement ของ Hackathon SS1 (SA-MR-001)

> สถานะ: กำลังพัฒนา วิธีติดตั้งและรันจะเพิ่มเมื่อโครงโปรเจกต์พร้อม

## การทดสอบ

| คำสั่ง | ตรวจอะไร |
|---|---|
| `bun run typecheck` | ชนิดข้อมูลของ server, web และไฟล์ทดสอบ |
| `bun run lint:layers` | กฎการ import ระหว่างชั้น (`docs/domain-contract.md` §2.1) |
| `bun run test` | unit และ integration (Vitest บน workerd) |
| `bun run test:e2e` | Playwright บนระบบจริง: build แล้วเปิด `wrangler dev` 2 ตัว (`:8790` เปิดโหมดทดสอบ, `:8791` ปิด) |

- ก่อนรัน E2E ครั้งแรก: `bunx playwright install --with-deps chromium`
- E2E ไม่ใช้ `.dev.vars` และไม่ต้องมี secret จริง `tests/e2e/support/write-env.ts` เขียนค่าหลอกไว้ที่ `.wrangler/e2e/` (git ไม่เก็บ)
- ระหว่างแก้เทสต์ เปิด server เองแล้วรัน `E2E_REUSE=1 bunx playwright test <ไฟล์>` เพื่อไม่ต้อง build ใหม่ทุกรอบ
- ภาพหน้าจอเก็บที่ `../evidence/screenshots/{mobile,desktop}/` ถ้ามีโฟลเดอร์นั้น ไม่งั้นเก็บใน `test-results/screenshots/`
- หน้าเว็บไม่มีโหมดจำลอง API แล้ว ตอนพัฒนาใช้ `bun run dev` (Worker จริงกับ Vite) และ `tests/e2e/security.spec.ts` ตรวจว่า bundle ไม่มีโค้ดจำลอง
