// Generates supabase/functions/api/app/ from services/api/src so the Edge Function runs the same
// code as the Express API. Only module syntax changes (require → import); the logic is untouched.
// Run: npm run build:edge --workspace=api   (re-run after any change in services/api/src)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const FN = path.resolve(HERE, '../../../supabase/functions/api');
const OUT = path.join(FN, 'app');
const OVERRIDES = path.join(FN, 'overrides');

// Not ported: the Express app/server wiring (replaced by index.ts) and the legacy /admin/* router (route table: D).
const SKIP = [/^app\.js$/, /^server\.js$/, /^routes\//];

// The only behaviour changes, each tied to exact source text so a later edit to the Express code fails the build
// instead of silently dropping the patch.
const PATCHES = [
  {
    file: 'lib/proofReading.js',
    find: 'readAndSaveProof(table, id).catch(() => {});',
    replace: 'runInBackground(readAndSaveProof(table, id).catch(() => {}));',
    addImport: "import { runInBackground } from '../../runtime.js';",
  },
  {
    // Short log lines: Edge Function logs count toward the free plan's quota.
    file: 'middleware/errorHandler.js',
    find: '  console.error(err);',
    replace: "  console.error(`[api] ${err.status || 500} ${err.code ?? ''} ${err.message}`);",
  },
];

const NODE_BUILTINS = new Set(['crypto', 'buffer', 'url', 'path', 'fs', 'util', 'events']);
// From the lockfile, so the build also works without `npm install` (e.g. in the deploy workflow).
const PSGC_VERSION = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../../package-lock.json'), 'utf8'))
  .packages['node_modules/psgc'].version;

function walk(dir, acc = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

function specifier(spec) {
  if (spec.startsWith('.')) return /\.(js|json)$/.test(spec) ? spec : `${spec}.js`;
  if (NODE_BUILTINS.has(spec)) return `node:${spec}`;
  if (spec.startsWith('psgc/')) return `npm:psgc@${PSGC_VERSION}/${spec.slice(5)}`;
  return spec; // resolved by deno.json's import map (@supabase/supabase-js, express, dotenv)
}

const withType = (spec) => (spec.endsWith('.json') ? ` with { type: 'json' }` : '');

function importLine(binding, spec) {
  const s = specifier(spec);
  if (binding.startsWith('{')) {
    const names = binding.slice(1, -1).split(',').map((n) => n.trim()).filter(Boolean)
      .map((n) => n.replace(/^(\w+)\s*:\s*(\w+)$/, '$1 as $2'));
    return `import { ${names.join(', ')} } from '${s}'${withType(s)};`;
  }
  return `import ${binding} from '${s}'${withType(s)};`;
}

function convert(rel, code) {
  const imports = [];
  const seen = new Set();
  const addImport = (line) => { if (!seen.has(line)) { seen.add(line); imports.push(line); } };

  // const X = require('m');  /  const { a, b: c } = require('m');  — top level or inside a function (hoisted).
  code = code.replace(
    /^([ \t]*)const\s+(\{[^}]*\}|\w+)\s*=\s*require\(\s*'([^']+)'\s*\);?[ \t]*\r?\n/gm,
    (_, _indent, binding, spec) => { addImport(importLine(binding.replace(/\s+/g, ' '), spec)); return ''; },
  );
  if (/\brequire\(/.test(code.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''))) throw new Error(`${rel}: a require() the converter can't handle`);

  // module.exports = { a, b, c: d };  →  default object + named exports
  code = code.replace(/^module\.exports\s*=\s*(\{[\s\S]*?\n?\});?\s*$/m, (_, obj) => {
    // Each entry is `name` or `key: name` — re-export the existing binding rather than redeclaring it.
    const named = obj.slice(1, -1).replace(/\/\/.*$/gm, '').split(',').map((k) => k.trim()).filter(Boolean).map((k) => {
      const m = k.match(/^(\w+)$/) || k.match(/^(\w+)\s*:\s*(\w+)$/);
      if (!m) throw new Error(`${rel}: module.exports entry "${k}" is not a plain name`);
      return m[2] ? `${m[2]} as ${m[1]}` : m[1];
    });
    return `const __exports = ${obj};\nexport default __exports;\nexport { ${named.join(', ')} };\n`;
  });
  code = code.replace(/^module\.exports\s*=\s*(\w+);?\s*$/m, 'export default $1;');
  if (/module\.exports|exports\.\w+\s*=/.test(code)) throw new Error(`${rel}: an export the converter can't handle`);

  if (/\bprocess\./.test(code)) addImport("import process from 'node:process';");
  if (/\bBuffer\./.test(code)) addImport("import { Buffer } from 'node:buffer';");

  for (const p of PATCHES.filter((x) => x.file === rel)) {
    if (!code.includes(p.find)) throw new Error(`${rel}: patch target not found — update PATCHES in build-edge.mjs`);
    code = code.replace(p.find, p.replace);
    if (p.addImport) addImport(p.addImport);
  }

  return `// GENERATED from services/api/src/${rel} by services/api/scripts/build-edge.mjs — do not edit.\n${imports.join('\n')}\n${code}`;
}

fs.rmSync(OUT, { recursive: true, force: true });
let count = 0;
for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file).split(path.sep).join('/');
  if (SKIP.some((re) => re.test(rel))) continue;
  const dest = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (rel.endsWith('.js')) fs.writeFileSync(dest, convert(rel, fs.readFileSync(file, 'utf8')));
  else fs.copyFileSync(file, dest);
  count++;
}
const unusedPatches = PATCHES.filter((p) => !fs.existsSync(path.join(OUT, p.file)));
if (unusedPatches.length) throw new Error(`patched files missing: ${unusedPatches.map((p) => p.file).join(', ')}`);

// Hand-written replacements for files that differ on Edge (e.g. config/env.js reads Supabase's own secrets).
for (const file of fs.existsSync(OVERRIDES) ? walk(OVERRIDES) : []) {
  const rel = path.relative(OVERRIDES, file);
  fs.copyFileSync(file, path.join(OUT, rel));
  count++;
}
console.log(`build-edge: wrote ${count} files to ${path.relative(process.cwd(), OUT)}`);
