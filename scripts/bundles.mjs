// Bundles the profiles of tests/bundles as an app would that loads parts when it needs them, and checks what is in them:
//
//   node scripts/bundles.mjs            sizes against tests/bundles/budgets.json, and nothing of minors for adults
//   node scripts/bundles.mjs --record   writes the sizes of today, plus 3%, as the new budgets
//
// `three` stays outside. Needs the dev dependency esbuild.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url)), file = root + 'tests/bundles/budgets.json';
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const options = { absWorkingDir: root, bundle: true, minify: true, format: 'esm', write: false, metafile: true, external: ['three', 'three/*'], logLevel: 'error' };

// Whoever loads one of these pages for adults gets no file and no name of a minor.
export const forAdults = ['core', 'adult-crowd', 'adult-full'];
export const ofMinors = /^src\/(minors|children|teenagers|babies)\/|^src\/props\/pram|^src\/node\/(children|babies)\.mjs$/;
const names = /\b(assembleChild|prepareChild|loadChild|drawChild|childBase|childOutfits|teenBases|teenGait|assembleTeenager|assembleBaby|loadBaby|drawBaby|babyOutfits|pushchair|carrycot)\b|(["'`])(child|baby|teenager|infant)\2/g;
// The solvers take a walk 'child' and push a 'pushchair', both by name.
const spoken = { 'adult-full': ["'child'", '"child"', 'pushchair'] };

const wrong = [], sizes = {}, rows = [];
for (const profile of ['core', 'adult-crowd', 'adult-full', 'default']) {
  const entry = 'tests/bundles/' + profile + '.mjs', { outputFiles, metafile: { inputs: all, outputs } } = await build({ ...options, entryPoints: [entry], splitting: true, outdir: 'out' });
  // What a page loads at once. The rest comes when something first needs it.
  const first = new Set();
  const load = path => {
    if (!outputs[path] || first.has(path)) return;
    first.add(path);
    for (const { kind, path: next } of outputs[path].imports) if (kind === 'import-statement') load(next);
  };
  load(Object.keys(outputs).find(path => outputs[path].entryPoint === entry));
  const files = Object.keys(outputs).map((path, n) => ({ inputs: outputs[path].inputs, contents: outputFiles[n].contents, text: outputFiles[n].text, now: first.has(path) })), now = files.filter(file => file.now), bytes = list => list.reduce((sum, { contents }) => sum + gzipSync(contents).length, 0);
  const inputs = Object.assign({}, ...now.map(({ inputs }) => inputs)), text = files.map(({ text }) => text).join('\n'), largest = Object.entries(inputs).sort(([, a], [, b]) => b.bytesInOutput - a.bytesInOutput).slice(0, 5);
  sizes[profile] = bytes(now);
  rows.push({ profile, modules: Object.keys(inputs).length - 1, minified: now.reduce((sum, { contents }) => sum + contents.length, 0), gzip: sizes[profile], later: bytes(files.filter(file => !file.now)), largest: largest.map(([path, { bytesInOutput }]) => path.replace('src/', '') + ' ' + Math.round(bytesInOutput / 1024) + ' KB') });
  if (!forAdults.includes(profile)) continue;
  for (const path of Object.keys(all)) if (ofMinors.test(path)) wrong.push(profile + ' contains ' + path);
  const found = [...new Set([...text.matchAll(names)].map(([name]) => name))].filter(name => !spoken[profile]?.includes(name));
  if (found.length) wrong.push(profile + ' names ' + found.join(', '));
}

// Every entry builds on its own, with nothing from outside but three, and in Node its built-ins and pngjs.
const { exports } = await read(root + 'package.json');
for (const node of [false, true]) {
  const entryPoints = [...new Set(Object.entries(exports).filter(([path, to]) => to.endsWith('.mjs') && node === path.startsWith('./node')).map(([, to]) => to))];
  await build({ ...options, entryPoints, outdir: 'out', ...node && { platform: 'node', external: [...options.external, 'pngjs', 'meshoptimizer', 'sharp'] } }).catch(({ errors }) => wrong.push(...errors.map(({ text, location }) => location?.file + ': ' + text)));
}

if (process.argv.includes('--record')) await writeFile(file, JSON.stringify(Object.fromEntries(Object.entries(sizes).map(([name, size]) => [name, Math.ceil(size * 1.03)])), null, 2) + '\n');
const budgets = await read(file).catch(() => ({})), kb = bytes => (bytes / 1024).toFixed(1) + ' KB';
for (const [profile, size] of Object.entries(sizes)) {
  const limit = budgets[profile];
  if (!limit) wrong.push(profile + ' has no budget. Run node scripts/bundles.mjs --record');
  else if (size > limit) wrong.push(`${profile} has ${kb(size)} with gzip, over its budget of ${kb(limit)}. Leave something out, or raise the budget in the same change`);
  // What was saved stays saved.
  else if (size < limit / 1.03 * .95) wrong.push(`${profile} shrank to ${kb(size)}. Lower its budget of ${kb(limit)}: node scripts/bundles.mjs --record`);
}
const table = ['| Page | Modules | Minified | With gzip | Budget | Loaded later | Largest modules |', '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ...rows.map(({ profile, modules, minified, gzip, later, largest }) => `| ${profile} | ${modules} | ${kb(minified)} | ${kb(gzip)} | ${budgets[profile] ? kb(budgets[profile]) : '-'} | ${later ? kb(later) : '-'} | ${largest.join(', ')} |`)].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, '## Bundles\n\n' + table + '\n' + wrong.map(line => '\n- ' + line).join('') + '\n');
if (wrong.length) {
  console.error('\n' + wrong.join('\n'));
  process.exitCode = 1;
}
