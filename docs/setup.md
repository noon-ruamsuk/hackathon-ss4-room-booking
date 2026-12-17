# การตั้งค่าเพื่อขึ้นระบบ: ss4.zenesta.org

คู่มือนี้บอกวิธี build, ตั้งค่า environment, ขึ้นระบบครั้งแรก และ start/restart/rollback ระบบจองห้อง ทำตามลำดับหัวข้อได้เลย

ระบบรันบน **Cloudflare Workers (Free plan)**:
- Worker ตัวเดียวเสิร์ฟทั้งหน้าเว็บ (Workers Static Assets) และ API
- ข้อมูลเก็บใน **Durable Object `BookingStore`** ซึ่งใช้ SQLite
- ไม่มี server หรือ VM ให้ดูแล และไม่มี port ที่ต้องเปิดเอง Cloudflare จัดการ HTTPS และใบรับรองให้

| ส่วน | ค่า |
|---|---|
| URL | https://ss4.zenesta.org |
| Domain | `zenesta.org` จดที่ Spaceship, nameserver อยู่ที่ Cloudflare |
| Worker | `ss4-room-booking` (ตั้งใน `wrangler.jsonc`) ผูกด้วย Worker route `ss4.zenesta.org/*` |
| CI/CD | GitHub Actions ดูขั้นตอนทั้งหมดใน [cicd.md](cicd.md) |
| ค่าใช้จ่าย | 0 บาทต่อเดือน (นอกจากค่า domain รายปี) |

## 1. สิ่งที่ต้องมี

- [Bun](https://bun.sh) 1.4.5 ขึ้นไป ไม่ต้องลง Node เพราะ wrangler รันผ่าน `bunx`
- บัญชี Cloudflare ที่ดูแล zone `zenesta.org`
- ถ้าจะ deploy จากเครื่อง: รัน `bunx wrangler login` หรือตั้ง environment `CLOUDFLARE_API_TOKEN` และ `CLOUDFLARE_ACCOUNT_ID`
- API token ให้สิทธิ์ต่ำสุดเท่าที่ใช้:
  - Account › Workers Scripts: Edit
  - Zone (`zenesta.org`) › Workers Routes: Edit
  - Zone › Zone: Read
  - ไม่ต้องให้สิทธิ์แก้ DNS

## 2. Build และทดสอบในเครื่อง

```bash
bun install --frozen-lockfile
cp .dev.vars.example .dev.vars          # ค่าสำหรับเครื่องตัวเองเท่านั้น ห้าม commit
bun run typecheck && bun run lint:layers
bun run test                            # unit + integration ใน workerd
bun run test:e2e                        # E2E บน wrangler dev จริง (ใช้ค่าหลอกของตัวเอง)
bun run build                           # ได้ dist/web
bun run preview                         # build แล้วรัน wrangler dev ที่ http://localhost:8787
```

ก่อนรัน E2E ครั้งแรกให้ติดตั้ง browser: `bunx playwright install --with-deps chromium`

## 3. ตั้งค่า environment

### ตัวแปรทั่วไป

อยู่ใน `wrangler.jsonc` › `vars` ค่าเหล่านี้ไม่ใช่ความลับ:

| ชื่อ | ค่าบน production | ความหมาย |
|---|---|---|
| `FEATURE_NOTIFICATIONS` | `1` | เปิดกระดิ่งแจ้งเตือนฝั่งพนักงาน |
| `FEATURE_PUSH` | `1` | Web Push (ปิดตัวเองถ้าไม่มีกุญแจ VAPID) |
| `APP_TEST_MODE` | `0` | ต้องเป็น `0` บน production เพื่อให้ route ทดสอบ `/api/__test__/*` ตอบ 404 |
| `SEED_DEMO_DATA` / `SEED_DEMO_STAFF` | `0` หรือ `1` | ใส่ข้อมูลตัวอย่างสำหรับ demo (ไม่มีข้อมูลลูกค้าจริง) |

### ความลับ

ตั้งด้วย `wrangler secret put` ค่าจะเก็บที่ Cloudflare เท่านั้น ไม่มีใน repo ไฟล์ `.dev.vars.example` มีแค่ชื่อตัวแปรและค่าตัวอย่าง

```bash
openssl rand -base64 32 | bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put OWNER_USERNAME
bunx wrangler secret put OWNER_INITIAL_PASSWORD      # อย่างน้อย 12 ตัว ระบบบังคับเปลี่ยนตอนเข้าครั้งแรก
bunx web-push@4.0.0 generate-vapid-keys --json        # แล้วตั้ง 3 ค่าด้านล่าง
bunx wrangler secret put VAPID_PUBLIC_KEY
bunx wrangler secret put VAPID_PRIVATE_KEY
bunx wrangler secret put VAPID_SUBJECT               # https://ss4.zenesta.org
bunx wrangler secret list                            # ตรวจว่าครบ (แสดงเฉพาะชื่อ ไม่แสดงค่า)
```

- ถ้าไม่มี `SESSION_SECRET` API ฝั่งพนักงานจะปฏิเสธทุกคำขอ (fail closed)
- ถ้าไม่มีคู่ `OWNER_USERNAME` / `OWNER_INITIAL_PASSWORD` ระบบจะไม่สร้างบัญชีเจ้าของร้าน

### ความลับของ CI

ตั้งที่ GitHub › Settings › Secrets and variables › Actions:
- secret `CLOUDFLARE_API_TOKEN` (token ตามข้อ 1)
- variable `CLOUDFLARE_ACCOUNT_ID`

## 4. ขึ้นระบบครั้งแรก

1. **DNS:** zone `zenesta.org` มี wildcard record `*` แบบ proxied อยู่แล้ว `ss4.zenesta.org` จึงวิ่งผ่าน Cloudflare และใช้ใบรับรอง Universal SSL ของ `*.zenesta.org` ได้ทันที ถ้า zone ไม่มี wildcard ให้สร้าง record `ss4` แบบ proxied (เช่น AAAA `100::`)
2. **Route:** ใน `wrangler.jsonc` ตั้ง `routes` เป็น `[{ "pattern": "ss4.zenesta.org/*", "zone_name": "zenesta.org" }]` ที่ใช้ route แทน Custom Domain เพราะ Custom Domain ต้องไม่มี DNS record ชื่อนี้อยู่ก่อน
3. **Deploy ครั้งแรก:** รัน `bun run deploy` จากเครื่อง หรือรัน workflow `deploy` ด้วยมือใน GitHub Actions
4. **ความลับ:** ตั้งตามข้อ 3 แล้ว deploy ซ้ำ 1 ครั้ง
5. **SSL/TLS ใน Cloudflare:** เลือกโหมด Full (strict) และเปิด Always Use HTTPS ส่วน HSTS ไม่ต้องเปิดใน Cloudflare เพราะ Worker ส่ง header เองอยู่แล้ว
6. **บัญชีเจ้าของร้าน:** เปิด https://ss4.zenesta.org/staff/login เข้าด้วยบัญชีเจ้าของ แล้วตั้งรหัสใหม่ตามที่ระบบบังคับ
7. **ตรวจ:** `curl -s https://ss4.zenesta.org/api/healthz` ต้องได้ `{"ok":true,...}` แล้วรันชุดตรวจตาม [postdeploy/results.md](postdeploy/results.md)

## 5. ขึ้นเวอร์ชันใหม่

ปกติให้ CI เป็นคน deploy: ติด tag แล้ว push

```bash
git tag -a v1.3.0 -m "v1.3.0: <สิ่งที่เปลี่ยน>"
git push origin v1.3.0
```

ขั้นตอนที่ pipeline ทำหลังจากนั้นอยู่ใน [cicd.md](cicd.md)

ถ้าต้อง deploy จากเครื่อง (เช่น CI ใช้ไม่ได้): `bun run deploy` แล้วตามด้วย `BASE_URL=https://ss4.zenesta.org bun run test:smoke`

## 6. Start, restart, rollback

Worker ไม่มี process ให้ start หรือ stop Cloudflare เปิดให้เองเมื่อมีคำขอเข้ามา

| ต้องการ | ทำอย่างไร |
|---|---|
| ดูเวอร์ชันที่ใช้อยู่ | `bunx wrangler deployments list` |
| "restart" หลังแก้ค่า | deploy ซ้ำ (`bun run deploy`) หรือแก้ secret ด้วย `wrangler secret put` ซึ่งสร้างเวอร์ชันใหม่ทันที |
| ย้อนเวอร์ชัน | `bunx wrangler rollback --message "<เหตุผล>"` (ย้อนโค้ดเท่านั้น ไม่ย้อนข้อมูลใน Durable Object) |
| ดู log สด | `bunx wrangler tail ss4-room-booking --format pretty` (log ไม่มีรหัสผ่าน, cookie หรือเบอร์โทรเต็ม) |
| ปิดเว็บชั่วคราว | Cloudflare › Workers › `ss4-room-booking` › Settings › Domains & Routes › ลบ route `ss4.zenesta.org/*` |

schema ของฐานข้อมูลอัปเกรดเองตอน Durable Object เริ่มทำงาน (`blockConcurrencyWhile` + ตาราง `schema_meta`) และ migration เขียนแบบเพิ่มอย่างเดียว การ rollback โค้ดจึงไม่ทำให้ข้อมูลพัง

## 7. เอกสารที่เกี่ยวข้อง

- [cicd.md](cicd.md): ขั้นตอนของ pipeline ตั้งแต่ push จนถึงเว็บจริง
- [security.md](security.md): การตั้งค่าความปลอดภัยของ Cloudflare, แอป และ CI
- [postdeploy/results.md](postdeploy/results.md): ผลตรวจหลังขึ้นระบบรอบล่าสุด
