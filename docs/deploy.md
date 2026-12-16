# คู่มือ deploy: ss4.zenesta.org

ระบบจองห้องรันบน **Cloudflare Workers (Free plan)** Worker ตัวเดียวเสิร์ฟทั้งหน้าเว็บ (Workers Static Assets) และ API ข้อมูลเก็บใน **Durable Object `BookingStore`** ที่ใช้ SQLite ไม่มี server หรือ VM ให้ดูแล ไม่มี port ที่ต้องเปิด HTTPS และใบรับรองจัดการโดย Cloudflare

| ส่วน | ค่า |
|---|---|
| URL | https://ss4.zenesta.org |
| Domain | `zenesta.org` จด Spaceship, nameserver อยู่ที่ Cloudflare |
| Worker | `ss4-room-booking` (ตั้งใน `wrangler.jsonc`) ผูกด้วย Worker route `ss4.zenesta.org/*` |
| CI/CD | GitHub Actions: `.github/workflows/ci.yml` (ตรวจ), `.github/workflows/deploy.yml` (ขึ้นระบบ) |
| ค่าใช้จ่าย | 0 บาทต่อเดือน (นอกจากค่า domain รายปี) |

## 1. สิ่งที่ต้องมี

- bun 1.4.5 และ Node ไม่จำเป็น (wrangler รันผ่าน `bunx`)
- บัญชี Cloudflare ที่ดูแล zone `zenesta.org`
- ถ้า deploy จากเครื่อง: `bunx wrangler login` หรือ environment `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
- API token ใช้สิทธิ์ต่ำสุด: Account › Workers Scripts: Edit · Zone (`zenesta.org`) › Workers Routes: Edit · Zone › Zone: Read (ไม่ต้องมีสิทธิ์ DNS)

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

1. **DNS:** zone `zenesta.org` มี wildcard record `*` แบบ proxied อยู่แล้ว `ss4.zenesta.org` จึงวิ่งผ่าน Cloudflare และใช้ใบรับรอง Universal SSL ของ `*.zenesta.org` ได้เลย ถ้า zone ไม่มี wildcard ให้สร้าง record `ss4` แบบ proxied (เช่น AAAA `100::`)
2. `routes` ใน `wrangler.jsonc`: `[{ "pattern": "ss4.zenesta.org/*", "zone_name": "zenesta.org" }]` (ใช้ route แทน Custom Domain เพราะ Custom Domain ต้องการให้ไม่มี record ชื่อนี้อยู่ก่อน)
3. `bun run deploy` ครั้งแรกจากเครื่อง หรือรัน workflow `deploy` ด้วยมือ
4. ตั้งความลับตามข้อ 3 แล้ว deploy ซ้ำ 1 ครั้ง
5. Cloudflare › SSL/TLS: โหมด Full (strict), เปิด Always Use HTTPS, HSTS ส่งจาก Worker และ `public/_headers` อยู่แล้ว
6. เปิด https://ss4.zenesta.org/staff/login เข้าด้วยบัญชีเจ้าของ แล้วตั้งรหัสใหม่

## 5. ขึ้นระบบ (release)

```bash
git tag v1.0.0 && git push origin v1.0.0
```

`deploy.yml` จะ: รัน `ci.yml` ทั้งชุดและ `security.yml` (สแกนช่องโหว่) คู่กัน → `vite build` → `wrangler deploy` (แนบข้อความ tag + commit) → เรียก `/api/healthz` ซ้ำได้ 10 ครั้ง → smoke test แบบอ่านอย่างเดียวบน production (`bun run test:smoke`) → ถ้าขั้นใดหลัง deploy ล้มเหลว จะ `wrangler rollback` กลับเวอร์ชันก่อนหน้าให้เอง

### สแกนช่องโหว่ก่อน deploy (`security.yml`)

| ตัวสแกน | ตรวจอะไร | ล้มเมื่อ |
|---|---|---|
| `bun audit` | ทุก package ใน `bun.lock` เทียบฐาน advisory ของ npm | พบช่องโหว่ทุกระดับ |
| OSV-Scanner 2.7.1 | `bun.lock` เทียบฐาน OSV.dev (รวม GitHub Security Advisories) | พบช่องโหว่ใดก็ได้ |
| Gitleaks 8.30.1 | ความลับใน git history ทั้งหมด | พบความลับที่ไม่ได้อยู่ใน `.gitleaksignore` |

- **ห้าม deploy:** job `deploy` ต้องรอทั้ง `check` และ `security` ผ่าน ถ้าสแกนเจออะไร job `deploy` จะไม่เริ่มเลย
- **แจ้งเตือน:** job `alert` เปิด GitHub issue ป้าย `security-alert` (หรือ comment ต่อใน issue ที่เปิดอยู่) GitHub ส่งอีเมลแจ้งเจ้าของ repo ผลสแกนแต่ละรอบดูได้ในหน้า summary ของ run
- **รันเมื่อ:** ทุก push, ทุก pull request, ทุกวัน 08:00 (เวลาไทย, เพราะช่องโหว่ใหม่ประกาศได้โดยที่โค้ดไม่เปลี่ยน), กดเองได้ และทุกครั้งที่ deploy
- **ปิดเตือน:** รอบตั้งเวลาหรือรอบบน `main` ที่ไม่พบปัญหาจะปิด issue ให้เอง
- **วิธีแก้เมื่อเจอ:** อัปเดต package (`bun update <ชื่อ>`) ให้พ้นเวอร์ชันที่มีช่องโหว่ ถ้ายังไม่มีเวอร์ชันแก้และประเมินแล้วว่าไม่กระทบ ให้บันทึกเหตุผลและวันหมดอายุไว้ใน `osv-scanner.toml` (`[[IgnoredVulns]]` + `ignoreUntil`) ห้ามปิดตัวสแกน
- สแกนในเครื่อง: `bun audit && osv-scanner scan source -L bun.lock && gitleaks git . --no-banner`

deploy จากเครื่องแทน CI ได้ด้วย `bun run deploy` แล้วตามด้วย `BASE_URL=https://ss4.zenesta.org bun run test:smoke`

## 6. Start, restart, rollback

Worker ไม่มี process ให้ start หรือ stop Cloudflare เปิดให้เองตามคำขอ

| ต้องการ | ทำอย่างไร |
|---|---|
| ดูเวอร์ชันที่ใช้อยู่ | `bunx wrangler deployments list` |
| "restart" หลังแก้ค่า | deploy ซ้ำ (`bun run deploy`) หรือแก้ secret ด้วย `wrangler secret put` ซึ่งสร้างเวอร์ชันใหม่ทันที |
| ย้อนเวอร์ชัน | `bunx wrangler rollback --message "<เหตุผล>"` (ย้อนโค้ด ไม่ย้อนข้อมูลใน Durable Object) |
| ดู log สด | `bunx wrangler tail ss4-room-booking --format pretty` (log ไม่มีรหัสผ่าน cookie หรือเบอร์เต็ม) |
| ปิดเว็บชั่วคราว | Cloudflare › Workers › `ss4-room-booking` › Settings › Domains & Routes › ลบ route `ss4.zenesta.org/*` |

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
