# ระบบจองห้องประชุม Co-working Space (Hackathon SS4)

เว็บจองห้องประชุม 4 ห้องสำหรับลูกค้าและพนักงาน สร้างจาก requirement ของ Hackathon SS1 (SA-MR-001)

- **เว็บจริง:** https://ss4.zenesta.org (ลูกค้า `/book`, ตรวจสถานะ `/status`, พนักงาน `/staff/login`)
- **Stack:** Cloudflare Workers + Durable Object (SQLite) · Hono · React 19 + Vite · TypeScript · Bun
- **ขึ้นระบบ:** อ่านเริ่มที่ [เอกสารการขึ้นระบบ](#เอกสารการขึ้นระบบ)

## เอกสารการขึ้นระบบ

| เรื่อง | เอกสาร | มีอะไร |
|---|---|---|
| ระบบขึ้นใช้งานได้ | https://ss4.zenesta.org | เว็บจริง: ลูกค้า `/book`, ตรวจสถานะ `/status`, พนักงาน `/staff/login` |
| การตั้งค่าเพื่อขึ้นระบบ | [docs/setup.md](docs/setup.md) | build, environment และ secret, ขึ้นระบบครั้งแรก, start/restart/rollback, ดู log |
| CI/CD | [docs/cicd.md](docs/cicd.md) | flow ของ pipeline ตั้งแต่ push ถึงเว็บจริง แต่ละขั้นทำอะไร ด่านกั้น และประวัติ release |
| ตรวจหลังขึ้นระบบ | [docs/postdeploy/results.md](docs/postdeploy/results.md) | ผลทดสอบหน้าเว็บ, flow จอง, validation, หน้าพนักงาน และความปลอดภัยบนเว็บจริง พร้อมภาพหน้าจอ |
| ความปลอดภัยพื้นฐาน | [docs/security.md](docs/security.md) | secret, port, HTTPS, Cloudflare, security header, การล็อกอิน และวิธีตรวจ |

## รันในเครื่อง

ต้องมี [Bun](https://bun.sh) 1.4 ขึ้นไป ไม่ต้องมีบัญชี Cloudflare และไม่ต้องลงฐานข้อมูล (wrangler จำลอง Durable Object ในเครื่อง)

```bash
bun install
cp .dev.vars.example .dev.vars     # ค่าสำหรับเครื่องตัวเอง ห้าม commit
bun run dev                        # API: http://127.0.0.1:8787 · เว็บ: http://localhost:5173
```

- เปิด http://localhost:5173/book เพื่อจองแบบลูกค้า
- เปิด http://localhost:5173/staff/login แล้วเข้าด้วย `OWNER_USERNAME` / `OWNER_INITIAL_PASSWORD` จาก `.dev.vars` ระบบจะให้เปลี่ยนรหัสครั้งแรก
- ข้อมูลตัวอย่าง: ตั้ง `SEED_DEMO_DATA=1` (ใน `wrangler.jsonc` หรือ `.dev.vars`) ตอนฐานข้อมูลยังว่าง ระบบจะใส่การจองตัวอย่างให้ (`src/services/seed-demo.ts` ชื่อและเบอร์เป็นข้อมูลสมมติ)
- รันแบบเดียวกับ production (build แล้วเสิร์ฟจาก Worker): `bun run preview` แล้วเปิด http://127.0.0.1:8787

## โครงสร้าง

แยกเป็นชั้น และ `bun run lint:layers` บังคับทิศทางการ import ตาม [domain-contract.md](docs/domain-contract.md) §2.1

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `src/domain/` | กฎธุรกิจล้วน ไม่มี UI ไม่มี I/O: เวลาทำการ, slot 30 นาที, buffer ทำความสะอาด, จองล่วงหน้า 30 วัน, สถานะการจอง |
| `src/contracts/` | ชนิดข้อมูลของ API ที่ server และเว็บใช้ร่วมกัน |
| `src/data/`, `src/services/`, `src/store/` | SQL, use case และ Durable Object ที่ถือข้อมูลทั้งหมด |
| `src/api/` | Hono routes, auth, ความปลอดภัย (header, rate limit, ตรวจ origin) |
| `src/ui/` | component kit และ design token: ที่เดียวที่กำหนดหน้าตา |
| `src/pages/`, `src/web/` | หน้าจอ (layout + wiring) และ router/state ของเว็บ |
| `src/services/seed-demo.ts` | ข้อมูลตัวอย่าง (mock data) แยกจาก logic เปิดด้วย `SEED_DEMO_DATA=1` |

เอกสารประกอบ: [traceability.md](docs/traceability.md) (requirement → หน้าจอ/กฎ/เทสต์), [ux-flows.md](docs/ux-flows.md), [ux-guidelines.md](docs/ux-guidelines.md)

## การทดสอบ

| คำสั่ง | ตรวจอะไร |
|---|---|
| `bun run typecheck` | ชนิดข้อมูลของ server, web และไฟล์ทดสอบ |
| `bun run lint:layers` | กฎการ import ระหว่างชั้น (`docs/domain-contract.md` §2.1) |
| `bun run test` | unit และ integration (Vitest บน workerd) |
| `bun run test:smoke` | ตรวจเว็บจริงแบบอ่านอย่างเดียว (ใช้ใน pipeline หลัง deploy) |
| `bun run test:postdeploy` | ชุดตรวจหลังขึ้นระบบบนเว็บจริง (ดู `tests/postdeploy/`) |
| `bun run test:e2e` | Playwright บนระบบจริง: build แล้วเปิด `wrangler dev` 2 ตัว (`:8790` เปิดโหมดทดสอบ, `:8791` ปิด) |

- ก่อนรัน E2E ครั้งแรก: `bunx playwright install --with-deps chromium`
- E2E ไม่ใช้ `.dev.vars` และไม่ต้องมี secret จริง `tests/e2e/support/write-env.ts` เขียนค่าหลอกไว้ที่ `.wrangler/e2e/` (git ไม่เก็บ)
- ระหว่างแก้เทสต์ เปิด server เองแล้วรัน `E2E_REUSE=1 bunx playwright test <ไฟล์>` เพื่อไม่ต้อง build ใหม่ทุกรอบ
- ภาพหน้าจอเก็บที่ `../evidence/screenshots/{mobile,desktop}/` ถ้ามีโฟลเดอร์นั้น ไม่งั้นเก็บใน `test-results/screenshots/`
- หน้าเว็บไม่มีโหมดจำลอง API แล้ว ตอนพัฒนาใช้ `bun run dev` (Worker จริงกับ Vite) และ `tests/e2e/security.spec.ts` ตรวจว่า bundle ไม่มีโค้ดจำลอง
