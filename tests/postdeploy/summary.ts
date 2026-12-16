// Markdown summary of the last post-deploy run (SS5 evidence "ตรวจหลังขึ้นระบบ").
// Reads test-results-postdeploy/results.json (Playwright JSON reporter) and .postdeploy/state.json (refs ledger).
// Usage: bun tests/postdeploy/summary.ts [out.md]
// env: CF_VERSION_ID and DEPLOYED_COMMIT (from `wrangler deployments list`; healthz exposes neither)
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Attachment { name: string; path?: string }
interface Result { status: string; duration: number; startTime: string; attachments: Attachment[]; errors: { message?: string }[] }
interface PwTest { projectName: string; status: string; annotations: { type: string; description?: string }[]; results: Result[] }
interface Spec { title: string; file: string; tests: PwTest[] }
interface Suite { title: string; specs?: Spec[]; suites?: Suite[] }
interface Report { suites: Suite[]; stats: { startTime: string; duration: number; expected: number; unexpected: number; skipped: number; flaky: number } }
interface Ledger { created: { ref: string; date: string; roomId: string; start: string; end: string; createdAt: string; via: string }[]; cleaned: { ref: string; at: string; how: string }[] }

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(process.argv[2] ?? resolve(APP, '../../ss5-deploy/evidence/deploy/02-postdeploy-results.md'));
const report = JSON.parse(readFileSync(resolve(APP, 'test-results-postdeploy/results.json'), 'utf8')) as Report;
const ledgerPath = process.env['POSTDEPLOY_STATE'] ?? resolve(APP, '.postdeploy/state.json');
const ledger: Ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : { created: [], cleaned: [] };
const sha = execSync('git rev-parse HEAD', { cwd: APP }).toString().trim();
const baseUrl = process.env['BASE_URL'] ?? 'https://ss4.zenesta.org';

const rows: { group: string; title: string; project: string; status: string; secs: string; shots: string[]; notes: string[] }[] = [];
function walk(s: Suite, path: string[]): void {
  for (const spec of s.specs ?? []) {
    for (const t of spec.tests) {
      const r = t.results.at(-1);
      const titlePath = [...path, spec.title].filter(Boolean);
      const group = /\[(\d)[^\]]*\]/.exec(titlePath.join(' '))?.[0] ?? '';
      const shots = (r?.attachments ?? []).filter((a) => a.name.startsWith('evidence:') && a.path).map((a) => `screens/${basename(a.path!)}`);
      const notes = t.annotations.filter((a) => a.type !== 'skip').map((a) => `${a.type}: ${a.description ?? ''}`);
      const skip = t.annotations.find((a) => a.type === 'skip');
      if (skip) notes.push(`skipped: ${skip.description ?? ''}`);
      if (r?.errors.length) notes.push(`error: ${(r.errors[0]?.message ?? '').split('\n')[0]?.replace(/\u001b\[\d+m/g, '').slice(0, 160)}`);
      const status = t.status === 'expected' ? 'PASS' : t.status === 'skipped' ? 'SKIP' : t.status === 'flaky' ? 'FLAKY' : 'FAIL';
      rows.push({ group, title: spec.title, project: t.projectName, status, secs: ((r?.duration ?? 0) / 1000).toFixed(1), shots, notes });
    }
  }
  for (const c of s.suites ?? []) walk(c, [...path, c.title]);
}
for (const s of report.suites) walk(s, []);

const esc = (x: string) => x.replace(/\|/g, '\\|');
const st = report.stats;
const cleaned = new Map(ledger.cleaned.map((c) => [c.ref, c]));
const lines = [
  '# ผลตรวจหลังขึ้นระบบ (post-deploy test)',
  '',
  '| รายการ | ค่า |',
  '|---|---|',
  `| เวลาเริ่ม | ${st.startTime} (UTC) |`,
  `| ใช้เวลา | ${(st.duration / 1000).toFixed(1)} วินาที |`,
  `| URL | ${baseUrl} |`,
  `| commit ที่ขึ้นระบบ | ${process.env['DEPLOYED_COMMIT'] ? `\`${process.env['DEPLOYED_COMMIT']}\` (จากข้อความ deployment ของ Cloudflare)` : 'ไม่ได้ระบุ'} |`,
  `| commit ของชุดทดสอบ | \`${sha}\` |`,
  `| Cloudflare version id | ${process.env['CF_VERSION_ID'] ? `\`${process.env['CF_VERSION_ID']}\`` : 'ไม่ได้ระบุ (healthz ไม่เปิดเผย)'} |`,
  `| ผล | ผ่าน ${st.expected} · ไม่ผ่าน ${st.unexpected} · ข้าม ${st.skipped} · flaky ${st.flaky} |`,
  `| คำสั่ง | \`bun run test:postdeploy\` (รายงาน HTML: \`playwright-report-postdeploy/\`) |`,
  '',
  '## ผลรายการทดสอบ',
  '',
  '| กลุ่ม | การทดสอบ | project | ผล | วินาที | หลักฐาน | หมายเหตุ |',
  '|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${esc(r.group)} | ${esc(r.title)} | ${r.project} | ${r.status} | ${r.secs} | ${r.shots.map((s) => `[${basename(s, '.png')}](${s})`).join('<br>') || 'trace ใน HTML report'} | ${esc(r.notes.join('; '))} |`),
  '',
  '## กรณีที่ไม่ได้ทดสอบบน production',
  '',
  '| กรณี | ทดสอบที่ไหน | เหตุผล |',
  '|---|---|---|',
  '| เวลาที่ผ่านไปแล้ว (PAST_TIME) และเวลาที่สั้นกว่า lead time 1 ชั่วโมง (LEAD_TIME_TOO_SHORT) | ชุด E2E ในเครื่องที่ล็อกนาฬิกา server ไว้: `tests/e2e/customer.spec.ts` › "server re-checks at submit: lead time, past time, closed date (UI could not know)" และ "picker blocks invalid choices with a reason: lead time, closed Sunday, closed date, beyond 30 days" | production ไม่มีทางล็อกนาฬิกา (APP_TEST_MODE=0) ผลจะขึ้นกับเวลาที่รัน เจ้าของตัดสินให้ตัดออกจากชุดนี้ · หมายเหตุ: ชุด E2E ล็อกนาฬิกาผ่าน route ทดสอบ `/api/__test__/reset` และ `/api/__test__/clock` (APP_TEST_MODE=1) ไม่ได้ใช้ `SEED_NOW` |',
  '| กลุ่ม 4 หน้าพนักงาน | รันเมื่อมี `STAFF_USERNAME` และ `STAFF_PASSWORD` | ต้องใช้รหัสเจ้าของร้าน ซึ่งไม่เก็บลงไฟล์ |',
  '| `*.workers.dev` ไม่เปิดให้ใช้ | รันเมื่อมี `WORKERS_DEV_URL` | หา subdomain ของบัญชีจากภายนอกไม่ได้ ใน `wrangler.jsonc` ตั้ง `"workers_dev": false` |',
  '',
  '## การจองที่ชุดทดสอบสร้างบน production',
  '',
  ledger.created.length ? '| ref | วัน · ห้อง · เวลา | สร้างเมื่อ (UTC) | สร้างโดย | เก็บกวาด |' : 'ไม่มี',
  ...(ledger.created.length ? ['|---|---|---|---|---|'] : []),
  ...ledger.created.map((c) => {
    const k = cleaned.get(c.ref);
    return `| \`${c.ref}\` | ${c.date} · ห้อง ${c.roomId} · ${c.start}–${c.end} | ${c.createdAt} | ${c.via} | ${k ? `ยกเลิกแล้ว ${k.at} (${k.how})` : '**ยังไม่ยกเลิก** ให้พนักงานยกเลิกด้วยเหตุผล "อื่น ๆ"'} |`;
  }),
  '',
];
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, lines.join('\n'));
console.log(`wrote ${out} (${rows.length} rows)`);
