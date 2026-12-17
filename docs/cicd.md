# CI/CD: จาก push ถึงเว็บจริง

ทุก push ถูกตรวจโค้ด, ทดสอบ และสแกนช่องโหว่อัตโนมัติ ส่วนการขึ้นระบบเกิดเมื่อติด tag `v*` เท่านั้น และจะ deploy ได้ก็ต่อเมื่อการตรวจทุกขั้นผ่าน ถ้าเว็บจริงพังหลัง deploy ระบบจะ rollback กลับเวอร์ชันก่อนหน้าให้เอง

- **ที่รัน:** GitHub Actions ใน repo หลัก `noon-ruamsuk/hackathon-ss4-room-booking` (public) แล้วส่งโค้ดชุดเดียวกันขึ้น GitLab branch `develop` เพื่อส่งงาน
- **ปลายทาง:** Cloudflare Workers, Worker `ss4-room-booking` ที่ https://ss4.zenesta.org
- **ไฟล์ workflow:** `.github/workflows/`

| Workflow | รันเมื่อ | หน้าที่ |
|---|---|---|
| `ci.yml` | ทุก push ทุก branch, ทุก pull request และถูกเรียกจาก `deploy.yml` | ตรวจ type, กฎชั้น, unit/integration, build และ E2E |
| `security.yml` | ทุก push, ทุก pull request, ทุกวัน 08:00 (เวลาไทย), กดเอง และถูกเรียกจาก `deploy.yml` | สแกนช่องโหว่ของ library และความลับใน git แล้วแจ้งเตือน |
| `deploy.yml` | push tag `v*` หรือกดเอง | รอ CI + สแกนผ่าน แล้ว build, deploy, ตรวจเว็บจริง และ rollback ถ้าไม่ผ่าน |
| `port-scan.yml` | push branch `ops/port-scan` หรือกดเอง | สแกน port ของ `ss4.zenesta.org` จากภายนอก |

## ภาพรวม

```mermaid
flowchart TD
  A[นักพัฒนา push โค้ด] --> CI[ci.yml<br/>typecheck · lint:layers · test · build · E2E]
  A --> SEC[security.yml<br/>bun audit · OSV-Scanner · Gitleaks]
  T[นักพัฒนา push tag v*] --> D0[deploy.yml]
  D0 --> CHK[check = ci.yml ทั้งชุด]
  D0 --> SCN[security = security.yml]
  SCN -- เจอช่องโหว่หรือความลับ --> ALERT[เปิด issue security-alert<br/>GitHub ส่งอีเมลแจ้ง]
  CHK -- ผ่าน --> GATE{ผ่านทั้งคู่?}
  SCN -- ผ่าน --> GATE
  GATE -- ไม่ --> STOP[ไม่ deploy]
  GATE -- ใช่ --> B[vite build]
  B --> DEP[wrangler deploy<br/>ข้อความ = tag + commit]
  DEP --> H[Health check<br/>/api/healthz สูงสุด 10 ครั้ง]
  H --> S[Smoke test บนเว็บจริง<br/>4 ข้อ อ่านอย่างเดียว]
  S -- ผ่าน --> OK[เวอร์ชันใหม่ออนไลน์]
  H -- ไม่ผ่าน --> RB[wrangler rollback<br/>กลับเวอร์ชันก่อนหน้า]
  S -- ไม่ผ่าน --> RB
  OK --> PD[ชุดตรวจหลังขึ้นระบบ<br/>bun run test:postdeploy]
```

## ขั้นตอนทีละ workflow

### 1. `ci.yml`: ตรวจโค้ดและ build

รันบน `ubuntu-latest` ด้วย Bun 1.4.5 ถ้ามี push ใหม่เข้า branch เดิมระหว่างรัน รอบเก่าจะถูกยกเลิก (`concurrency` ต่อ branch)

| ลำดับ | ขั้นตอน | คำสั่ง | ล้มเมื่อ |
|---|---|---|---|
| 1 | ติดตั้ง dependency ตาม lockfile | `bun install --frozen-lockfile` | lockfile ไม่ตรงกับ `package.json` |
| 2 | Typecheck | `bun run typecheck` | type ผิดใน server, เว็บ หรือไฟล์ทดสอบ |
| 3 | กฎชั้นของโค้ด | `bun run lint:layers` | import ข้ามชั้นผิดทิศ (เช่น domain import UI) |
| 4 | Unit + integration | `bun run test` | เทสต์ Vitest บน workerd ไม่ผ่าน |
| 5 | Build | `bunx vite build` | build หน้าเว็บไม่ผ่าน |
| 6 | E2E | `bunx playwright install --with-deps chromium` แล้ว `bun run test:e2e` | flow ใน browser จริงไม่ผ่าน (จอ desktop และมือถือ) |
| 7 | เก็บรายงาน | `actions/upload-artifact` (รันเสมอ แม้ขั้นก่อนหน้าล้ม) | ไม่ล้ม |

E2E รันกับ Worker จริงผ่าน `wrangler dev` 2 ตัว (ตัวหนึ่งเปิดโหมดทดสอบเพื่อล็อกนาฬิกา อีกตัวปิด) และใช้ค่าหลอก ไม่ใช้ secret จริง

### 2. `security.yml`: สแกนช่องโหว่และความลับ

| ลำดับ | ขั้นตอน | ตรวจอะไร | ล้มเมื่อ |
|---|---|---|---|
| 1 | ติดตั้งตัวสแกน | OSV-Scanner 2.7.1 และ Gitleaks 8.30.1 แบบ pin เวอร์ชันและตรวจ checksum | checksum ไม่ตรง |
| 2 | `bun audit` | ทุก package ใน `bun.lock` เทียบฐาน advisory ของ npm | พบช่องโหว่ทุกระดับ |
| 3 | OSV-Scanner | `bun.lock` เทียบฐาน OSV.dev (รวม GitHub Security Advisories) | พบช่องโหว่ใดก็ได้ |
| 4 | Gitleaks | ความลับใน git history ทั้งหมด | พบความลับที่ไม่ได้ยกเว้นใน `.gitleaksignore` |
| 5 | สรุปผล | เขียนผลแต่ละตัวสแกนลงหน้า summary ของ run | ตัวใดตัวหนึ่งล้ม |

job `alert` รันต่อจาก `scan` ทุกครั้ง (ยกเว้น pull request):
- **สแกนเจอ:** เปิด GitHub issue ป้าย `security-alert` หรือ comment ต่อใน issue ที่เปิดอยู่ GitHub ส่งอีเมลแจ้งเจ้าของ repo
- **สแกนผ่าน (รอบตั้งเวลาหรือบน `main`):** ปิด issue ให้เอง
- **ทำไมสแกนทุกวัน:** ช่องโหว่ใหม่ประกาศได้แม้โค้ดไม่เปลี่ยน

วิธีแก้เมื่อสแกนเจอ: อัปเดต package (`bun update <ชื่อ>`) ให้พ้นเวอร์ชันที่มีช่องโหว่ ถ้ายังไม่มีเวอร์ชันแก้และประเมินแล้วว่าไม่กระทบ ให้บันทึกเหตุผลและวันหมดอายุใน `osv-scanner.toml` (`[[IgnoredVulns]]` + `ignoreUntil`) ห้ามปิดตัวสแกน

สแกนในเครื่องด้วยคำสั่งเดียวกัน: `bun audit && osv-scanner scan source -L bun.lock && gitleaks git . --no-banner`

### 3. `deploy.yml`: ขึ้นระบบ

เริ่มเมื่อ push tag `v*` เช่น `git tag -a v1.3.0 -m "..." && git push origin v1.3.0` deploy ทีละรอบเท่านั้น รอบใหม่จะรอรอบเก่าจบก่อน (`concurrency: deploy-production`, ไม่ยกเลิกรอบที่กำลังรัน)

| ลำดับ | Job / ขั้นตอน | ทำอะไร | ถ้าล้ม |
|---|---|---|---|
| 1 | `check` | เรียก `ci.yml` ทั้งชุด | ไม่ deploy |
| 1 | `security` | เรียก `security.yml` ทั้งชุด (รันคู่กับ `check`) | ไม่ deploy และเปิด issue `security-alert` |
| 2 | `deploy` › Build | `bunx vite build` | ไม่ deploy |
| 3 | `deploy` › Deploy | `bunx wrangler deploy --message "<tag> <commit 7 ตัว>"` ด้วย `CLOUDFLARE_API_TOKEN` จาก GitHub Secrets | ไม่มีอะไรเปลี่ยนบนเว็บจริง |
| 4 | `deploy` › Health check | เรียก `https://ss4.zenesta.org/api/healthz` สูงสุด 10 ครั้ง ห่างกัน 6 วินาที ต้องได้ `"ok":true` | rollback |
| 5 | `deploy` › Smoke test | `bun run test:smoke` 4 ข้อบนเว็บจริง แบบอ่านอย่างเดียว ไม่สร้างข้อมูล | rollback |
| 6 | `deploy` › Rollback | รันเฉพาะเมื่อขั้น 4–5 ล้มหลัง deploy สำเร็จ: `wrangler rollback` กลับเวอร์ชันก่อนหน้า | แจ้งใน run ว่าล้ม |

smoke test 4 ข้อ (`tests/smoke/smoke.spec.ts`):
1. `/api/healthz` และตารางห้องสาธารณะตอบ
2. หน้าจองแสดงห้อง
3. หน้าตรวจสถานะและหน้าเข้าสู่ระบบพนักงานแสดงผล
4. security header, การบังคับ login และ route ทดสอบปิดอยู่

job `deploy` ผูกกับ GitHub environment `production` หน้า Deployments ของ repo จึงแสดงประวัติการขึ้นระบบพร้อมลิงก์เว็บ

### 4. หลังขึ้นระบบ

pipeline ตรวจแค่ smoke test เพื่อให้เร็วและไม่สร้างข้อมูลบน production หลัง deploy ผู้ดูแลรันชุดตรวจเต็มเอง:

```bash
bun run test:postdeploy                     # หน้าเว็บ, flow จอง, validation, ความปลอดภัย
STAFF_USERNAME=... STAFF_PASSWORD=... bun run test:postdeploy   # รวมหน้าพนักงาน
bun run postdeploy:summary docs/postdeploy/results.md          # สร้างรายงาน
```

ผลรอบล่าสุดอยู่ที่ [postdeploy/results.md](postdeploy/results.md)

### 5. `port-scan.yml`: สแกน port จากภายนอก

รันจาก GitHub runner ซึ่งเป็นเครือข่ายกลาง เพราะเครือข่ายบริษัทดัก port บางช่อง ผลจากในบริษัทจึงคลาดเคลื่อน

1. ติดตั้ง `nmap`
2. ตรวจตัวควบคุม: สแกน IP ทดสอบที่ไม่มีเครื่องอยู่ (TEST-NET) ต้องไม่เจอ port เปิด ถ้าเจอแปลว่าเครือข่ายดักการเชื่อมต่อ ผลจะเชื่อไม่ได้
3. สแกน 1000 port ยอดนิยมของ `ss4.zenesta.org` (`nmap -Pn -T3 --top-ports 1000`)
4. เก็บผลเป็น artifact ของ run

ผลล่าสุด: ตอบ 4 port (80, 443, 8080, 8443) ทั้งหมดเป็น Cloudflare edge ไม่มี origin server รายละเอียดใน [security.md](security.md)

## ส่งโค้ดขึ้น GitLab

GitLab ของบริษัทเป็นที่ส่งงาน ไม่ได้รัน pipeline หลัง CI บน GitHub ผ่าน ผู้ดูแลรัน `../sync-gitlab.sh feat/app develop` (สคริปต์อยู่นอกโฟลเดอร์ `app/`) เพื่อส่งไฟล์ชุดเดียวกันขึ้น branch `develop` โดยไม่ merge เข้า `main`

## ประวัติการขึ้นระบบ

| เวอร์ชัน | สิ่งที่เปลี่ยน | ผล pipeline |
|---|---|---|
| v1.0.0 | ขึ้นระบบครั้งแรก | ผ่าน [run 49682363714](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49682363714) |
| v1.0.1 | หยุด Cloudflare ฝัง beacon ที่ CSP บล็อก (`Cache-Control: no-transform`) | ผ่าน |
| v1.0.2 | เก็บฟอนต์บนเว็บเราเอง และ CSP เหลือแค่ `'self'` | ไม่ได้ deploy: CI ซ้อนกันจน check ถูกยกเลิก |
| v1.0.3 | แก้ CI ที่ซ้อนกัน แล้วปล่อย v1.0.2 ซ้ำ | ผ่าน [run 49719557841](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49719557841) |
| v1.1.0 | หน้าพนักงานอัปเดตแบบ realtime (WebSocket) | ผ่าน [run 49728730429](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49728730429) |
| v1.2.0 | ธีม ERP, ช่องวันที่ พ.ศ., แนะนำชื่อลูกค้าเก่า, ช่องจำนวนคนเป็นตัวเลข | ผ่าน [run 49736784626](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49736784626) |
| v1.3.0 | การจองที่เกินเวลา: ป้าย "เกินเวลา · ปล่อยห้องได้" และปุ่มหลักเปลี่ยนเป็น "ปล่อยห้อง" | ผ่าน [run 49978995286](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49978995286) (ตรวจ 4.5 นาที, deploy + ตรวจเว็บจริง 1 นาที) |
| v1.4.0 | หน้า "ประวัติรายการ" (ยืนยัน ปล่อยห้อง เลื่อน เช็กอิน ย้อนหลัง) พร้อมตัวกรองและส่งออก CSV สำหรับเจ้าของร้าน | ผ่าน [run 49982471559](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49982471559) |
| v1.4.1 | แก้ค้นหาข้อความยาว (ภาษาไทยตั้งแต่ 17 ตัวอักษร) ที่ทำให้ประวัติรายการ, CSV และรายชื่อลูกค้าแนะนำตอบ 500, กล่อง "ช่วงเวลานี้เพิ่งมีคนจองไป" ค้างหลังเลือกช่วงอื่น, วันที่ที่ไม่มีจริงไม่ขึ้นเตือน, focus ไม่กลับหลังปิดหน้าต่างด้วย Escape และข้อความเล็กน้อย | ผ่าน [run 50003460803](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/50003460803) |
| v1.4.2 | ไม่ได้ขึ้นระบบ: E2E ใน CI พบตารางประวัติรายการล้นจอ 4px ที่ 1280px (ฟอนต์ Linux) pipeline หยุดก่อน deploy | ไม่ผ่าน [run 50019506019](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/50019506019) |
| v1.4.3 | เก็บงานหน้าตาจากการตรวจเว็บจริง: หัวเว็บบนมือถือ, เมนูลูกค้าบอกหน้าปัจจุบัน, ลิงก์ห้องหรือเวลาที่ไม่ถูกต้อง, เหตุผลปุ่มที่กดไม่ได้บอกวันที่, ระยะแจ้งล่วงหน้าเป็นวัน, ซ่อน "ร้านปิดวันนั้น" ในวันที่ร้านเปิด, ตารางประวัติรายการไม่ล้นจอ, ไอคอนดาวน์โหลด CSV, หน้า 404 ฝั่งพนักงาน, บัญชีตัวเองเปลี่ยนรหัสผ่านแทนการตั้งรหัสชั่วคราว | ผ่าน [run 50020522894](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/50020522894) |

## ทดสอบว่าด่านกั้นทำงานจริง

- **สแกนเจอแล้วไม่ deploy:** ใส่ `lodash@4.17.20` ที่มีช่องโหว่ชั่วคราว สแกนเจอ 4 รายการ job `deploy` ถูกข้าม ([run 49685077400](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/actions/runs/49685077400)) และเปิด [issue #1](https://github.com/noon-ruamsuk/hackathon-ss4-room-booking/issues/1)
- **check ไม่ผ่านแล้วไม่ deploy:** v1.0.2 check ถูกยกเลิก pipeline จึงไม่ deploy เวอร์ชันนั้น
