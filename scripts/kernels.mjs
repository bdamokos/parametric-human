// The compiled loops of the cloth solvers: kernels/*.blood makes src/shared/kernels.wasm. The
// solvers that call them, src/shared/kernel-solvers.mjs, are those in JavaScript with every line
// behind a `//|` switched on.
//
//   node scripts/kernels.mjs             checks that both belong to their sources, without a compiler
//   node scripts/kernels.mjs --solvers   writes the solvers anew, without a compiler: after a change in one of them
//   node scripts/kernels.mjs --build     makes both anew with the `blood` on the PATH, see docs/kernels.md
//   node scripts/kernels.mjs --same      builds and checks that the same module comes out
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// The solvers, each one function that needs nothing from outside.
const works = { lapWork: 'src/shared/lap-solver.mjs', netWork: 'src/shared/cloth-net.mjs', trunkWork: 'src/wardrobe/trunk-solver.mjs', shoulderWork: 'src/wardrobe/shoulder-shell.mjs' };
const root = fileURLToPath(new URL('../', import.meta.url)), twins = root + 'src/shared/kernel-solvers.mjs', made = root + 'src/shared/kernels.wasm', record = root + 'kernels/built.json';
const hash = (...parts) => parts.reduce((sum, part) => sum.update(part), createHash('sha256')).digest('hex');
const sources = () => hash(...readdirSync(root + 'kernels').filter(name => name.endsWith('.blood')).sort().flatMap(name => [name + '\0', readFileSync(root + 'kernels/' + name)]));
// A solver from its first line to the brace that closes it, with the marked lines switched on.
function twin([name, path]) {
  const [text] = readFileSync(root + path, 'utf8').match(new RegExp(`^(export )?function ${name}\\([^]*?^}$`, 'm')) ?? [];
  if (!text?.includes('//| ')) throw new Error(`${path} has no marked lines in ${name}`);
  return `// From ${path}.\n${text.replace(/^export /, '').replace(/^( *)\/\/\| ?/gm, '$1').replace(/^function/, 'export function')}\n`;
}
const solvers = () => '// Made by scripts/kernels.mjs from the solvers in JavaScript. Change those.\n\n' + Object.entries(works).map(twin).join('\n');
const run = (...args) => {
  const { status, stdout, stderr, error } = spawnSync('blood', args, { cwd: root + 'kernels', encoding: 'utf8' });
  if (status !== 0) throw new Error(error?.message ?? stdout + stderr);
  return stdout.trim();
};
function build() {
  const home = mkdtempSync(join(tmpdir(), 'kernels-'));
  try {
    run('build', 'human-kernels', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--opt', '2', '-o', home + '/out.wasm');
    return readFileSync(home + '/out.wasm');
  } finally { rmSync(home, { recursive: true }); }
}

if (process.argv.includes('--build') || process.argv.includes('--solvers')) writeFileSync(twins, solvers());
if (process.argv.includes('--build')) {
  const bytes = build();
  writeFileSync(made, bytes);
  writeFileSync(record, JSON.stringify({ compiler: run('--version'), sources: sources(), module: hash(bytes) }, null, 2) + '\n');
}
const { compiler, sources: of, module } = JSON.parse(readFileSync(record, 'utf8')), bytes = readFileSync(made), wrong = [];
if (readFileSync(twins, 'utf8') !== solvers()) wrong.push('src/shared/kernel-solvers.mjs is not what the solvers give: node scripts/kernels.mjs --solvers');
if (of !== sources()) wrong.push('kernels/*.blood changed since the module was made: node scripts/kernels.mjs --build');
if (module !== hash(bytes)) wrong.push('src/shared/kernels.wasm is not the module that was made');
if (process.argv.includes('--same') && !build().equals(bytes)) wrong.push(`${run('--version')} makes another module than ${compiler}`);
if (wrong.length) {
  console.error(wrong.join('\n'));
  process.exitCode = 1;
} else console.log(`${compiler}: ${(bytes.length / 1024).toFixed(0)} KB, ${(gzipSync(bytes).length / 1024).toFixed(0)} KB with gzip`);
