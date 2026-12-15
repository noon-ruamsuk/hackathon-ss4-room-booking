# คู่มือ deploy: ss4.zenesta.org

ระบบจองห้องรันบน **Cloudflare Workers (Free plan)** Worker ตัวเดียวเสิร์ฟทั้งหน้าเว็บ (Workers Static Assets) และ API ข้อมูลเก็บใน **Durable Object `BookingStore`** ที่ใช้ SQLite ไม่มี server หรือ VM ให้ดูแล ไม่มี port ที่ต้องเปิด HTTPS และใบรับรองจัดการโดย Cloudflare

| ส่วน | ค่า |
|---|---|
| URL | https://ss4.zenesta.org |
| Domain | `zenesta.org` จด Spaceship, nameserver อยู่ที่ Cloudflare |
| Worker | `ss4-room-booking` (ตั้งใน `wrangler.jsonc`) |
| CI/CD | GitHub Actions: `.github/workflows/ci.yml` (ตรวจ), `.github/workflows/deploy.yml` (ขึ้นระบบ) |
| ค่าใช้จ่าย | 0 บาทต่อเดือน (นอกจากค่า domain รายปี) |

## 1. สิ่งที่ต้องมี

- bun 1.4.5 และ Node ไม่จำเป็น (wrangler รันผ่าน `bunx`)
- บัญชี Cloudflare ที่ดูแล zone `zenesta.org`
- ถ้า deploy จากเครื่อง: `bunx wrangler login` หรือ environment `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
- API token ใช้สิทธิ์ต่ำสุด: Account › Workers Scripts: Edit, Zone (`zenesta.org`) › Workers Routes: Edit, Zone › DNS: Edit (ใช้ตอนผูก Custom Domain)

## 2. Build และทดสอบในเครื่อง

```bash
bun install --frozen-lockfile
cp .dev.vars.example .dev.vars          # ค่า dev เท่านั้น ห้าม commit
bun run typecheck && bun run lint:layers
bun run test                            # unit + integration ใน workerd
bun run test:e2e                        # E2E บน wrangler dev จริง (ใช้ค่า dummy ของตัวเอง)
bun run build                           # ได้ dist/web
bun run preview                         # build แล้วรัน wrangler dev ที่ http://localhost:8787
```

## 3. ค่าตั้ง (environment)

**ตัวแปรทั่วไป** อยู่ใน `wrangler.jsonc` › `vars` (ไม่ใช่ความลับ):

| ชื่อ | production | ความหมาย |
|---|---|---|
| `FEATURE_NOTIFICATIONS` | `1` | กระดิ่งแจ้งเตือน |
| `FEATURE_PUSH` | `1` | Web Push (ปิดตัวเองถ้าไม่มีกุญแจ VAPID) |
| `APP_TEST_MODE` | `0` | ต้องเป็น `0` บน production: route `/api/__test__/*` จะตอบ 404 |
| `SEED_DEMO_DATA` / `SEED_DEMO_STAFF` | `0` หรือ `1` | ข้อมูลตัวอย่างสำหรับ demo (ไม่มีข้อมูลลูกค้าจริง) |

**ความลับ** ตั้งด้วย `wrangler secret put` เก็บที่ Cloudflare เท่านั้น ไม่มีใน repo (`.dev.vars.example` มีแค่ชื่อและค่าตัวอย่าง):

```bash
openssl rand -base64 32 | bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put OWNER_USERNAME
bunx wrangler secret put OWNER_INITIAL_PASSWORD      # อย่างน้อย 12 ตัว ระบบบังคับเปลี่ยนตอนเข้าครั้งแรก
bunx web-push@4.0.0 generate-vapid-keys --json        # แล้วตั้ง 3 ค่าด้านล่าง
bunx wrangler secret put VAPID_PUBLIC_KEY
bunx wrangler secret put VAPID_PRIVATE_KEY
bunx wrangler secret put VAPID_SUBJECT               # https://ss4.zenesta.org
bunx wrangler secret list                            # ตรวจว่าครบ (แสดงเฉพาะชื่อ)
```

ถ้าไม่มี `SESSION_SECRET` API ฝั่งพนักงานจะปฏิเสธทุกคำขอ (fail closed) ถ้าไม่มีคู่ owner จะไม่มีบัญชีเจ้าของ

**ความลับของ CI** (GitHub › Settings › Secrets and variables › Actions): secret `CLOUDFLARE_API_TOKEN`, variable `CLOUDFLARE_ACCOUNT_ID`

## 4. ตั้งค่าครั้งแรก

1. **DNS:** ลบ record `ss4` เดิมใน zone `zenesta.org` ถ้ามี (Custom Domain สร้าง record ให้เองและจะชนกับ record ที่มีอยู่)
2. เปิด `routes` ใน `wrangler.jsonc`: `[{ "pattern": "ss4.zenesta.org", "custom_domain": true }]`
3. `bun run deploy` ครั้งแรกจากเครื่อง หรือรัน workflow `deploy` ด้วยมือ
4. ตั้งความลับตามข้อ 3 แล้ว deploy ซ้ำ 1 ครั้ง
5. Cloudflare › SSL/TLS: โหมด Full (strict), เปิด Always Use HTTPS, HSTS ส่งจาก Worker และ `public/_headers` อยู่แล้ว
6. เปิด https://ss4.zenesta.org/staff/login เข้าด้วยบัญชีเจ้าของ แล้วตั้งรหัสใหม่

## 5. ขึ้นระบบ (release)

```bash
git tag v1.0.0 && git push origin v1.0.0
```

`deploy.yml` จะ: รัน `ci.yml` ทั้งชุด → `vite build` → `wrangler deploy` (แนบข้อความ tag + commit) → เรียก `/api/healthz` ซ้ำได้ 10 ครั้ง → smoke test แบบอ่านอย่างเดียวบน production (`bun run test:smoke`) → ถ้าขั้นใดหลัง deploy ล้มเหลว จะ `wrangler rollback` กลับเวอร์ชันก่อนหน้าให้เอง

deploy จากเครื่องแทน CI ได้ด้วย `bun run deploy` แล้วตามด้วย `BASE_URL=https://ss4.zenesta.org bun run test:smoke`

## 6. Start, restart, rollback

Worker ไม่มี process ให้ start หรือ stop Cloudflare เปิดให้เองตามคำขอ

| ต้องการ | ทำอย่างไร |
|---|---|
| ดูเวอร์ชันที่ใช้อยู่ | `bunx wrangler deployments list` |
| "restart" หลังแก้ค่า | deploy ซ้ำ (`bun run deploy`) หรือแก้ secret ด้วย `wrangler secret put` ซึ่งสร้างเวอร์ชันใหม่ทันที |
| ย้อนเวอร์ชัน | `bunx wrangler rollback --message "<เหตุผล>"` (ย้อนโค้ด ไม่ย้อนข้อมูลใน Durable Object) |
| ดู log สด | `bunx wrangler tail ss4-room-booking --format pretty` (log ไม่มีรหัสผ่าน cookie หรือเบอร์เต็ม) |
| ปิดเว็บชั่วคราว | Cloudflare › Workers › `ss4-room-booking` › Domains › ถอด `ss4.zenesta.org` |

schema ของฐานข้อมูลอัปเกรดเองตอน Durable Object เริ่มทำงาน (`blockConcurrencyWhile` + ตาราง `schema_meta`) และ migration เขียนแบบเพิ่มอย่างเดียว rollback โค้ดจึงไม่ทำให้ข้อมูลพัง

## 7. ตรวจหลังขึ้นระบบ

- `curl -s https://ss4.zenesta.org/api/healthz` ต้องได้ `{"ok":true,...}`
- `bun run test:smoke` (ค่าเริ่มต้นชี้ production)
- ผลตรวจเต็ม (flow จอง, validation, หน้าพนักงาน) และภาพหน้าจออยู่ในหลักฐานของงาน SS5

## 8. ความปลอดภัยที่ตั้งไว้

- HTTPS อย่างเดียว + HSTS, ไม่มี port เปิด (ไม่มี server)
- ความลับอยู่ใน Cloudflare / GitHub Secrets เท่านั้น ตรวจ repo ด้วย gitleaks (`.gitleaksignore` มีแค่รหัสผ่านปลอมใน test)
- CI ใช้ `permissions: contents: read` และ token สิทธิ์ต่ำสุด
- รายการมาตรการแอปทั้งหมดอยู่ใน `docs/domain-contract.md` §6 Security baseline
