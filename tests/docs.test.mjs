// The examples of the documentation, taken as a stranger would copy them.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as files from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, posix, resolve } from 'node:path';
import test from 'node:test';
import { parse } from 'acorn';
import * as three from 'three';
import * as main from 'parametric-human';
import * as babies from 'parametric-human/babies';
import * as children from 'parametric-human/children';
import * as crowd from 'parametric-human/crowd';
import * as offline from 'parametric-human/export';
import * as formats from 'parametric-human/export/formats';
import * as jewellery from 'parametric-human/examples/jewellery';
import * as makeup from 'parametric-human/makeup';
import * as tattoo from 'parametric-human/examples/tattoo';
import * as dentition from 'parametric-human/mouth/dentition';
import * as mouthBraces from 'parametric-human/mouth/braces';
import * as eyeConditions from 'parametric-human/eyes/conditions';
import * as tears from 'parametric-human/tears';
import * as ears from 'parametric-human/ears';
import * as handWear from 'parametric-human/hands/wear';
import * as hairline from 'parametric-human/hair/hairline';
import * as sunburn from 'parametric-human/sunburn';
import * as node from 'parametric-human/node';
import * as population from 'parametric-human/population';
import * as bodies from 'parametric-human/population/bodies';
import * as countries from 'parametric-human/population/countries';
import * as dining from 'parametric-human/props/dining';
import * as objects from 'parametric-human/props/objects';
import * as aids from 'parametric-human/props/aids';
import * as holds from 'parametric-human/props/holds';
import * as luggage from 'parametric-human/props/luggage';
import * as phones from 'parametric-human/props/phones';
import * as physiology from 'parametric-human/physiology';
import * as solvers from 'parametric-human/solvers';
import * as sweat from 'parametric-human/sweat';
import bsl from 'parametric-human/signs/bsl';
import { syntheticHuman } from './support/synthetic.mjs';

const root = new URL('../', import.meta.url), read = path => files.readFile(new URL(path, root), 'utf8');
const pages = ['README.md', 'CONTRACT.md', ...(await files.readdir(new URL('docs/', root))).filter(name => name.endsWith('.md')).map(name => 'docs/' + name)];
// What every page may take for granted.
const standing = ['base', 'bases', 'human', 'recipe', 'scene', 'camera', 'renderer'], browser = ['document', 'window', 'requestAnimationFrame', 'AudioContext'];

const bound = p => !p ? [] : p.type === 'Identifier' ? [p.name]
  : (p.properties ?? p.elements ?? [p.left ?? p.argument]).flatMap(item => bound(item?.type === 'Property' ? item.value : item));
const declaration = node => /^(Function|Class)Declaration$/.test(node.type) ? bound(node.id) : node.type === 'VariableDeclaration' ? node.declarations.flatMap(d => bound(d.id)) : [];

// The blocks of a page: their code, the names that they define for the blocks
// below, and the names that they take from elsewhere.
function examples(text) {
  return [...text.matchAll(/^```js\n([\s\S]*?)^```/gm)].map(({ index, 1: code }) => {
    const line = text.slice(0, index).split('\n').length, own = new Set(), used = new Set();
    let tree;
    try { tree = parse(code, { ecmaVersion: 'latest', sourceType: 'module' }); } catch ({ message }) { return { line, code, fault: message }; }
    const imports = tree.body.filter(node => node.type === 'ImportDeclaration'), body = tree.body.filter(node => !imports.includes(node)).map(node => node.declaration ?? node);
    const imported = imports.flatMap(({ source, specifiers }) => specifiers.map(s => ({ from: source.value, name: s.imported?.name, local: s.local.name })));
    (function visit(at) {
      if (Array.isArray(at)) return at.forEach(visit);
      if (typeof at?.type !== 'string') return;
      if (at.type === 'Identifier') return void used.add(at.name);
      for (const name of [...declaration(at), ...[at.param, ...at.params ?? []].flatMap(bound)]) own.add(name);
      for (const [key, value] of Object.entries(at)) if (at.computed || !(key === 'property' || key === 'key')) visit(value);
    })(body);
    for (const { local } of imported) own.add(local);
    return { line, code, body, imported, defines: [...imported.map(({ local }) => local), ...body.flatMap(declaration)], takes: [...used].filter(name => !own.has(name)) };
  });
}

test('every example parses, imports what exists and says where its names come from', async () => {
  const { exports } = JSON.parse(await read('contract.json')), wrong = [];
  for (const page of pages) {
    const known = new Set([...standing, ...browser, ...Object.getOwnPropertyNames(globalThis)]);
    for (const { line, fault, imported = [], defines = [], takes = [] } of examples(await read(page))) {
      const unknown = [...imported.filter(({ from, name }) => name && !(from === 'three' ? name in three : from.startsWith('parametric-human') ? exports[from.replace('parametric-human', '.')]?.includes(name) : true)).map(({ from, name }) => name + ' from ' + from),
        ...takes.filter(name => !known.has(name))];
      if (fault || unknown.length) wrong.push(page + ':' + line + ' ' + (fault ?? 'where is ' + unknown.join(', ') + ' from?'));
      for (const name of defines) known.add(name);
    }
  }
  assert.deepEqual(wrong, []);
});

test('every link leads to a file and a heading in it, and the README links every guide', async () => {
  const wrong = [], linked = await read('README.md'), anchors = text => new Set([...text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#+ (.*)$/gm)].map(([, title]) =>
    title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')));
  for (const page of [...pages, 'CHANGELOG.md', 'LICENSE-ASSETS.md']) for (const [, link] of (await read(page)).matchAll(/\]\((?!\w+:)([^)\s]+)\)/g)) {
    const [path, anchor] = link.split('#'), target = path ? posix.join(posix.dirname(page), path) : page;
    if (!fs.existsSync(new URL(target, root)) || anchor && target.endsWith('.md') && !anchors(await read(target)).has(anchor)) wrong.push(page + ' → ' + link);
  }
  for (const page of pages.slice(1)) if (!linked.includes('](' + page)) wrong.push('README.md has no link to ' + page);
  assert.deepEqual(wrong, []);
});

// Detail, fine steps in time, ways to use the hands, fitting a body and baking a
// dressed person take long and have tests of their own, so the examples do without.
const assembleHuman = (base, recipe, options) => main.assembleHuman(base, { ...recipe, level: 'crowd' }, options);
const assembleChild = (base, options) => children.assembleChild(base, { ...options, level: 'crowd' });
const fitPerson = () => ({ recipe: {}, measured: {}, residuals: {}, beyond: [] });
const assembleBaby = (base, baby, options) => babies.assembleBaby(base, { ...baby, level: 'crowd' }, options);
const bakePerson = (human, options) => crowd.bakePerson(assembleHuman(syntheticHuman()), { ...options, levels: [{ triangles: 300, texels: 64, reach: .06, samples: 1 }], size: .06 });
const bakeClip = (human, rig, motion, options) => formats.bakeClip(human, rig, motion, { ...options, fps: 5 });
const planArmMotion = (skeleton, targets, options) => solvers.planArmMotion(skeleton, targets, { ...options, step: .2 });
const planStanding = (human, { uses, ...options } = {}) => solvers.planStanding(human, { ...options, uses: Array.isArray(uses) ? uses : 0 });
const loadHuman = async path => syntheticHuman({ family: path.includes('female') ? 'female' : 'male' }), loadChild = path => node.loadChild(join(folder, basename(path))), loadBaby = () => node.loadBaby(babyBase);
const modules = { three, 'node:fs': fs, 'node:fs/promises': files, 'parametric-human': { ...main, assembleHuman }, 'parametric-human/babies': { ...babies, assembleBaby }, 'parametric-human/children': { ...children, assembleChild }, 'parametric-human/crowd': { ...crowd, bakePerson }, 'parametric-human/export': offline,
  'parametric-human/export/formats': { ...formats, bakeClip }, 'parametric-human/examples/jewellery': jewellery, 'parametric-human/examples/tattoo': tattoo, 'parametric-human/sunburn': sunburn,
  'parametric-human/mouth/dentition': dentition, 'parametric-human/mouth/braces': mouthBraces, 'parametric-human/eyes/conditions': eyeConditions, 'parametric-human/tears': tears,
  'parametric-human/ears': ears, 'parametric-human/hands/wear': handWear, 'parametric-human/hair/hairline': hairline,
  'parametric-human/makeup': makeup, 'parametric-human/props/dining': dining, 'parametric-human/props/objects': objects,
  'parametric-human/node': { ...node, loadHuman, loadChild, loadBaby }, 'parametric-human/population': population, 'parametric-human/population/bodies': { ...bodies, fitPerson }, 'parametric-human/population/countries': countries,
  'parametric-human/props/aids': aids, 'parametric-human/props/holds': holds, 'parametric-human/props/luggage': luggage, 'parametric-human/props/phones': phones,
  'parametric-human/physiology': physiology, 'parametric-human/signs/bsl': { default: bsl }, 'parametric-human/sweat': sweat };
const moduleOf = path => modules[path] ?? (path.startsWith('parametric-human/solvers') ? { ...solvers, planArmMotion, planStanding } : {});
// These need a browser, a file from elsewhere or another package.
const elsewhere = /AudioContext|\bfetch\(|setAnimationLoop|measureDevice|createPhoneScreen|GLTFLoader|meshoptimizer|\.\/support\//;
// An example's functions are called once, with something for each parameter.
const given = { seconds: .5, t: .5, dt: 1 / 60, delta: 1 / 60, exertion: .2, facePixels: 200, bob: [0, 0, 0], headSway: { yaw: 0, pitch: 0, tilt: 0 },
  expressions: {}, movingPoint: [.3, 1.6, 1], pose: { surfaceY: 0 }, carrier: new three.Group(), camera: new three.PerspectiveCamera() };

const folder = process.env.HUMAN_BASES && resolve(process.env.HUMAN_BASES), home = process.cwd(), work = fs.mkdtempSync(join(tmpdir(), 'human-docs-'));
// The baby base lies beside the adult bases, or where BABY_BASE says.
const babyBase = [folder && join(folder, 'baby.glb'), process.env.BABY_BASE && resolve(process.env.BABY_BASE)].find(file => file && fs.existsSync(file));
process.chdir(work);
// Not in `after`, which Node may call before the page when a pattern leaves out the others.
process.on('exit', () => { process.chdir(home); fs.rmSync(work, { recursive: true }); });

for (const page of pages) {
  const blocks = examples(await read(page));
  // Ages, chests, faces, ears, teeth, piercings, fingers, feet, fat, signs, touch, phones and buttons in a hand and children need the skin of a built base, and rims the length of real arms.
  const built = /README|accessories|ageing|body-fat|chest|ears|mouth|drape|feet|hands|signing|touch|anthropometry|babies|children|manipulation|dining|driving|passengers|wheelchair/.test(page), young = page === 'docs/children.md' && folder && !fs.existsSync(join(folder, 'child_07.glb'));
  const skip = built && !folder && 'Set HUMAN_BASES to a folder with the adult bases' || young && 'HUMAN_BASES has no child bases';
  const unborn = page === 'docs/babies.md' && !babyBase && 'set HUMAN_BASES to a folder with baby.glb, or BABY_BASE';
  if (blocks.length) test(page + ' runs as it is written', { skip: skip || unborn }, async () => run(page, blocks, built && await node.loadHuman(join(folder, 'female_base.glb'))));
}

async function run(page, blocks, built) {
  const base = built || syntheticHuman();
  const child = page === 'docs/children.md' && await loadChild('child_07.glb');
  const bases = { female: base, male: base, ...Object.fromEntries(children.childAges.map(age => [age, child])) }, missing = new Set(), log = console.log;
  const scope = { bases, base, recipe: {}, scene: new three.Scene(), camera: given.camera, renderer: { render() {} } };
  const release = names => { for (const name of names) scope[name]?.dispose?.(); };
  for (const { line, code, body, imported, defines, takes } of blocks) {
    if (elsewhere.test(code) || takes.some(name => missing.has(name))) {
      for (const name of defines) missing.add(name);
      continue;
    }
    for (const name of defines) missing.delete(name);
    release(defines);
    if (!scope.human && takes.includes('human')) scope.human = assembleHuman(base, { hair: 'ponytail', wardrobe: ['basic_top'] });
    const values = { ...scope, ...Object.fromEntries(imported.map(({ from, name, local }) => [local, moduleOf(from)[name ?? 'default']])) };
    if (built && values.loadHuman) values.loadHuman = async () => built;
    for (const name of body.flatMap(declaration)) delete values[name];
    const calls = body.filter(({ type, params }) => type === 'FunctionDeclaration' && params.flatMap(bound).every(name => name in given || name in scope))
      .map(({ id, params }) => 'await ' + id.name + '(' + params.flatMap(bound).map(name => '$given.' + name) + ');');
    const text = [...body.map(({ start, end }) => code.slice(start, end)), ...calls, 'return { ' + body.flatMap(declaration) + ' };'].join('\n'), names = Object.keys(values);
    console.log = () => {};
    try {
      Object.assign(scope, values, await new (async () => {}).constructor('$given', ...names, text)({ ...scope, ...given }, ...Object.values(values)));
    } catch (error) {
      throw new Error(page + ':' + line + ' stops with: ' + error.message, { cause: error });
    } finally {
      console.log = log;
    }
  }
  release(Object.keys(scope).reverse());
}
