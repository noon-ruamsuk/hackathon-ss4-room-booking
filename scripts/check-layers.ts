// Enforces the import table of docs/domain-contract.md §2.1 (+ §2.9.8). Run: `bun run lint:layers`.
// Exceptions live in scripts/layer-allowlist.json; every entry needs a reason, and an entry that no
// longer matches anything fails the check, so the allowlist can only shrink.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

type Layer = 'domain' | 'contracts' | 'data' | 'services' | 'infra' | 'store' | 'api' | 'web' | 'ui' | 'pages';

interface Rule {
  /** Layers this layer may import runtime values from. */
  values: readonly Layer[];
  /** Layers this layer may import types from (in addition to `values`). */
  types: readonly Layer[];
  /** Path prefixes (relative to src/) that may be imported as types only, e.g. a ports file. */
  typePaths?: readonly string[];
  /** Bare package specifiers allowed (exact name or prefix ending in '/'). */
  packages: readonly string[];
  /** Forbidden code patterns in this layer (purity rules). */
  forbidden?: readonly { re: RegExp; why: string }[];
  /** Type-only layer: no runtime exports at all. */
  typeOnly?: boolean;
}

const WEB_PACKAGES = ['react', 'react/', 'react-dom', 'react-dom/'];

const RULES: Record<Layer, Rule> = {
  domain: {
    values: ['domain'],
    types: [],
    packages: [],
    forbidden: [
      { re: /\bnew\s+Date\s*\(\s*\)/, why: 'new Date() without an argument reads the clock; pass now in' },
      { re: /\bDate\.now\s*\(/, why: 'Date.now() reads the clock; pass now in' },
      { re: /\bMath\.random\s*\(/, why: 'randomness is not pure; pass random bytes in' },
      { re: /(^|[^.\w])fetch\s*\(/, why: 'no I/O in domain' },
      { re: /\bcrypto\.(getRandomValues|subtle|randomUUID)\b/, why: 'no crypto/randomness in domain' },
    ],
  },
  contracts: { values: [], types: ['domain', 'contracts'], packages: [], typeOnly: true },
  data: { values: ['domain', 'data'], types: [], packages: [] },
  services: { values: ['domain', 'data', 'contracts', 'services'], types: [], packages: [] },
  infra: {
    values: ['domain', 'infra'],
    types: [],
    typePaths: ['services/notifications/ports'],
    packages: ['@block65/webcrypto-web-push'],
  },
  store: { values: ['domain', 'services', 'data', 'infra', 'store'], types: ['contracts'], packages: ['cloudflare:workers'] },
  api: { values: ['domain', 'contracts', 'api'], types: ['store'], packages: ['hono', 'hono/'] },
  web: { values: ['domain', 'contracts', 'ui', 'web', 'pages'], types: [], packages: WEB_PACKAGES },
  pages: { values: ['domain', 'contracts', 'ui', 'web', 'pages'], types: [], packages: WEB_PACKAGES },
  // ui owns the look, so the self-hosted brand font (CSS-only package) is imported here and nowhere else.
  ui: { values: ['domain', 'contracts', 'ui'], types: [], packages: [...WEB_PACKAGES, '@fontsource/'] },
};
const LAYERS = Object.keys(RULES) as Layer[];

interface AllowEntry {
  file: string; // path relative to repo root
  import: string; // the import specifier exactly as written
  reason: string;
}

interface ImportRef {
  spec: string;
  typeOnly: boolean;
  line: number;
}

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const ALLOWLIST_PATH = join(ROOT, 'scripts', 'layer-allowlist.json');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function layerOfPath(absPath: string): Layer | null {
  const rel = relative(SRC, absPath);
  if (rel.startsWith('..')) return null;
  const top = rel.split(sep)[0] as Layer;
  return LAYERS.includes(top) ? top : null;
}

/** Strips comments so commented-out imports and examples are ignored (keeps line numbers). */
function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, (_m, p1: string) => p1);
}

function lineOf(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

export function parseImports(code: string): ImportRef[] {
  const src = stripComments(code);
  const refs: ImportRef[] = [];
  // import x from '…' / import type x from '…' / export … from '…' / export type … from '…'
  const clause = String.raw`(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)`;
  const fromRe = new RegExp(String.raw`\b(import|export)\s+(type\s+)?` + clause + String.raw`\s*from\s*['"]([^'"]+)['"]`, 'g');
  for (const m of src.matchAll(fromRe)) {
    // `import { type A, type B } from` is also type-only
    const named = /^\{([\s\S]*)\}$/.exec((m[3] ?? '').trim());
    const allNamedTypes = named !== null && (named[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith('type '));
    refs.push({ spec: m[4] as string, typeOnly: m[2] !== undefined || allNamedTypes, line: lineOf(src, m.index ?? 0) });
  }
  // side-effect import '…'
  for (const m of src.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)) refs.push({ spec: m[1] as string, typeOnly: false, line: lineOf(src, m.index ?? 0) });
  // dynamic import('…')
  for (const m of src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) refs.push({ spec: m[1] as string, typeOnly: false, line: lineOf(src, m.index ?? 0) });
  return refs;
}

function packageAllowed(spec: string, rule: Rule): boolean {
  return rule.packages.some((p) => (p.endsWith('/') ? spec.startsWith(p) : spec === p));
}

export interface Violation {
  file: string;
  line: number;
  spec: string;
  message: string;
}

export function checkFile(absPath: string, code: string): Violation[] {
  const layer = layerOfPath(absPath);
  if (!layer) return [];
  const rule = RULES[layer];
  const file = relative(ROOT, absPath);
  const violations: Violation[] = [];

  for (const ref of parseImports(code)) {
    if (ref.spec.startsWith('.')) {
      const target = resolve(dirname(absPath), ref.spec);
      const targetLayer = layerOfPath(target);
      if (!targetLayer) {
        violations.push({ file, line: ref.line, spec: ref.spec, message: `${layer} imports outside src/` });
        continue;
      }
      if (rule.values.includes(targetLayer)) continue;
      if (ref.typeOnly && rule.types.includes(targetLayer)) continue;
      const relTarget = relative(SRC, target).split(sep).join('/').replace(/\.(ts|tsx)$/, '');
      if (ref.typeOnly && rule.typePaths?.some((p) => relTarget === p || relTarget.startsWith(`${p}/`))) continue;
      const kind = ref.typeOnly ? 'types' : 'values';
      violations.push({ file, line: ref.line, spec: ref.spec, message: `${layer} may not import ${kind} from ${targetLayer}` });
    } else if (!packageAllowed(ref.spec, rule)) {
      violations.push({ file, line: ref.line, spec: ref.spec, message: `${layer} may not import package "${ref.spec}"` });
    }
  }

  const stripped = stripComments(code);
  for (const f of rule.forbidden ?? []) {
    const m = f.re.exec(stripped);
    if (m) violations.push({ file, line: lineOf(stripped, m.index), spec: m[0].trim(), message: `${layer}: ${f.why}` });
  }
  if (rule.typeOnly) {
    const m = /\bexport\s+(const|let|var|function|class|enum|default)\b/.exec(stripped);
    if (m) violations.push({ file, line: lineOf(stripped, m.index), spec: m[0], message: `${layer} is type-only: no runtime exports` });
  }
  return violations;
}

function loadAllowlist(): AllowEntry[] {
  const raw = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8')) as { entries: AllowEntry[] };
  for (const e of raw.entries) {
    if (!e.file || !e.import || !e.reason || e.reason.trim().length < 10) {
      throw new Error(`layer-allowlist.json: every entry needs file, import and a real reason: ${JSON.stringify(e)}`);
    }
  }
  return raw.entries;
}

function main(): number {
  const allow = loadAllowlist();
  const used = new Set<AllowEntry>();
  const violations: Violation[] = [];
  for (const abs of walk(SRC)) {
    for (const v of checkFile(abs, readFileSync(abs, 'utf8'))) {
      const entry = allow.find((e) => e.file === v.file && e.import === v.spec);
      if (entry) used.add(entry);
      else violations.push(v);
    }
  }
  const stale = allow.filter((e) => !used.has(e));
  for (const v of violations) console.error(`✗ ${v.file}:${v.line}  ${v.message}  (${v.spec})`);
  for (const e of stale) console.error(`✗ stale allowlist entry (remove it): ${e.file} -> ${e.import}`);
  if (violations.length > 0 || stale.length > 0) {
    console.error(`\nlint:layers failed: ${violations.length} violation(s), ${stale.length} stale allowlist entr(y/ies).`);
    return 1;
  }
  console.log(`lint:layers ok (${walk(SRC).length} files, ${allow.length} allowlisted exception(s)).`);
  return 0;
}

if (import.meta.main) process.exit(main());
