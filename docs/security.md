# ความปลอดภัยพื้นฐาน

สรุปการตั้งค่าความปลอดภัยของระบบ แยกตามชั้น และบอกวิธีตรวจแต่ละข้อ

- **ไม่มีความลับจริงใน repo:** ทุกค่าอยู่ใน Cloudflare secrets หรือ GitHub Secrets
- **HTTPS อย่างเดียว:** http ถูกส่งต่อไป https และเว็บส่ง HSTS
- **ไม่มี port ที่เปิดเอง:** ระบบไม่มี server หรือ VM มีแค่ Cloudflare edge ที่รับคำขอ

## 1. ความลับและ environment variables

| ความลับ | เก็บที่ | ใช้ทำอะไร |
|---|---|---|
| `SESSION_SECRET` | Cloudflare secret | เซ็น cookie ของพนักงาน ถ้าไม่มี API พนักงานปฏิเสธทุกคำขอ (fail closed) |
| `OWNER_USERNAME`, `OWNER_INITIAL_PASSWORD` | Cloudflare secret | สร้างบัญชีเจ้าของร้านครั้งแรก ระบบบังคับเปลี่ยนรหัสเมื่อเข้าครั้งแรก |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Cloudflare secret | Web Push |
| `CLOUDFLARE_API_TOKEN` | GitHub Secret | ให้ CI deploy ใช้สิทธิ์ต่ำสุด (ดู [setup.md](setup.md) ข้อ 1) |

- `.dev.vars.example` มีแค่ชื่อตัวแปรและค่าตัวอย่าง ไฟล์ `.dev.vars` จริงอยู่ใน `.gitignore`
- Gitleaks สแกน git history ทุก push ใน CI (ดู [cicd.md](cicd.md)) `.gitleaksignore` ยกเว้นแค่รหัสผ่านปลอมในไฟล์ทดสอบ
- ตรวจว่าตั้งครบ: `bunx wrangler secret list` (แสดงเฉพาะชื่อ)

## 2. เครือข่ายและ port

| Port | ใครตอบ | เหตุผล |
|---|---|---|
| 80 | Cloudflare edge | ส่งต่อไป https (301) |
| 443 | Cloudflare edge | เว็บจริง |
| 8080, 8443 | Cloudflare edge | port สำรองที่ Cloudflare เปิดให้ทุก domain ที่ผ่าน proxy วิ่งเข้า Worker ตัวเดียวกันและใช้นโยบาย HTTPS เดียวกัน |

- สแกน 1000 port ยอดนิยมจาก GitHub runner: ตอบ 4 port ข้างบน อีก 996 port ไม่ตอบ ([run 49721835281](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49721835281))
- ไม่มี origin server: ไม่มี VM, SSH หรือฐานข้อมูลให้เข้าจากภายนอก ข้อมูลอยู่ใน Durable Object ที่เรียกได้จาก Worker เท่านั้น
- `workers_dev: false` ใน `wrangler.jsonc` แอปจึงไม่เปิดที่โดเมน `*.workers.dev`
- ปิด 8080/8443 ได้ถ้าต้องการ: สร้าง WAF custom rule ใน zone `zenesta.org` บล็อก `cf.edge.server_port` ที่ไม่ใช่ 80 หรือ 443 (ยังไม่ได้ทำ เพราะกระทบทั้ง zone)

## 3. Cloudflare (zone `zenesta.org`)

| การตั้งค่า | ค่า |
|---|---|
| ใบรับรอง | Universal SSL `*.zenesta.org` สถานะ Active |
| Always Use HTTPS | เปิด |
| TLS 1.3 | เปิด |
| Automatic HTTPS Rewrites | เปิด |
| HSTS | ไม่ได้เปิดที่ zone เพราะ Worker ส่ง header เอง (ข้อ 4) |
| Minimum TLS Version | 1.0 (ค่าเริ่มต้นของ zone) ควรปรับเป็น 1.2 แต่เป็นค่าระดับ zone ที่กระทบ subdomain อื่นด้วย จึงยังไม่เปลี่ยน |
| Security rules | custom rules ของ zone, rate limiting rule และ Cloudflare default protection |

## 4. แอป

**HTTP header** (ส่งจาก Worker ทุก response, `src/api/security.ts` และ `public/_headers`):

| Header | ค่า |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Content-Security-Policy` | หน้าเว็บโหลดได้จาก `'self'` เท่านั้น, `frame-ancestors 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | ปิดกล้อง, ไมค์, ตำแหน่ง, การจ่ายเงิน, USB |

**การเข้าสู่ระบบและ API:**
- cookie ของพนักงานเป็น `HttpOnly`, `Secure`, `SameSite=Strict` อายุ 12 ชั่วโมง
- รหัสผ่านเก็บแบบ PBKDF2-SHA256 100,000 รอบ + salt สุ่ม และบังคับยาวอย่างน้อย 12 ตัว (100,000 รอบคือเพดานของ Cloudflare Workers production)
- จำกัดการล็อกอิน 5 ครั้งต่อ 5 นาที ต่อ IP + ชื่อผู้ใช้ และจำกัดการค้นสถานะการจอง 10 ครั้งต่อ 10 นาที ต่อ IP
- คำขอที่แก้ข้อมูลต้องมาจาก origin เดียวกัน (ตรวจ `Origin` และ `Sec-Fetch-Site`) ไม่งั้นได้ 403
- ตรวจ `Content-Type` (ผิดได้ 415), จำกัดขนาด body 16 KB และปฏิเสธ field ที่ไม่รู้จัก (400)
- route ทดสอบ `/api/__test__/*` ตอบ 404 บน production (`APP_TEST_MODE=0`)
- log ไม่มีรหัสผ่าน, cookie หรือเบอร์โทรเต็ม

**Library:** `bun audit` และ OSV-Scanner สแกน dependency ทุก push, ทุกวัน และก่อน deploy ถ้าเจอช่องโหว่จะไม่ deploy (ดู [cicd.md](cicd.md))

## 5. วิธีตรวจ

```bash
curl -sI http://ss4.zenesta.org/ | head -3          # 301 ไป https
curl -sI https://ss4.zenesta.org/ | grep -iE "strict-transport|content-security|x-content-type|referrer|permissions"
curl -s -o /dev/null -w "%{http_code}\n" https://ss4.zenesta.org/api/__test__/reset   # 404
```

ชุดตรวจหลังขึ้นระบบมีกลุ่ม "security & ops" ที่ตรวจข้อเหล่านี้อัตโนมัติ ผลอยู่ใน [postdeploy/results.md](postdeploy/results.md)
