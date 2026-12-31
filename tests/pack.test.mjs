// Bases with less in them: what the loader accepts, and `parametric-human pack`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Float32BufferAttribute } from 'three';
import { assembleHuman } from 'parametric-human';
import { earShape } from 'parametric-human/ears';
import { eyeConditions } from 'parametric-human/eyes/conditions';
import { loadHuman, parseGLB, verifyAsset } from 'parametric-human/node';
import { contract } from '../src/contract.mjs';
import { createFamilyRegistry } from '../src/families.mjs';
import { chunks } from '../src/node/glb.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { atWork, strainTable, strainTexture, sumStrain } from '../src/skin/strain.mjs';
import { crying } from '../src/tears/index.mjs';
import { readConfig } from '../src/pack/config.mjs';
import { loadMeshopt, loadSharp, shrink } from '../src/pack/images.mjs';
import { check, run } from '../src/pack/index.mjs';
import { compare, compareImages, decodersFor } from '../src/pack/prove.mjs';
import { metaOf, planOf } from '../src/pack/select.mjs';
import { pack, readAccessor } from '../src/pack/write.mjs';
import { container, store } from '../src/export/store.mjs';
import { baseFile } from './support/base-file.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)), one = target => ({ targets: { hero: target } });
const tools = { meshopt: await loadMeshopt(), sharp: await loadSharp() }, options = { decoders: decodersFor(tools) };
const file = baseFile(), source = chunks(file), meta = verifyAsset(file);
async function packed(value) {
  const [target] = readConfig(one(value)).targets, plan = planOf({ name: 'female', meta }, target);
  return { target, plan, ...await pack(source, plan, target, { by: 'test', tools }) };
}
async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'pack-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('a wrong config says what is wrong and what to write instead', () => {
  for (const [config, error] of [
    [{}, /at least one target/],
    [{ ...one({}), colour: 1 }, /Unknown field colour in the config. Expected \$schema, input/],
    [one({ morph: 'all' }), /Unknown field morph in targets.hero. Expected lod, morphs/],
    [one({ morphs: 'some' }), /Expected all, basic, identity, none/],
    [one({ morphs: { identity: 'some' } }), /all, none or a list/],
    [one({ lod: 'crowd' }), /parametric-human\/crowd/],
    [one({ lod: 'progressive' }), /parametric-human\/crowd/],
    [one({ geometry: { precision: 'compact' } }), /compact is not available/],
    [one({ geometry: { compress: 'draco' } }), /order and the number of vertices.*meshopt/],
    [one({ geometry: { compress: 'KHR_mesh_quantization' } }), /32-bit floats/],
    [one({ textures: { format: 'ktx2', encoder: './e.mjs' } }), /makeup reads the pixels/],
    [one({ makeup: false, use: 'export', textures: { format: 'ktx2', encoder: './e.mjs' } }), /baked or exported/],
    [one({ makeup: false, textures: { format: 'ktx2' } }), /needs "encoder"/],
    [one({ textures: { format: 'webp', quality: 0 } }), /from 1 to 100/],
    [{ ...one({}), input: 'a', output: 'a/b' }, /separate folders/],
    [{ ...one({}), input: 'a/b', output: 'a' }, /separate folders/],
    [{ ...one({}), budget: { heros: '3MB' } }, /Unknown field heros in budget. Expected hero, total/],
    [{ ...one({}), budget: { hero: 'small' } }, /such as "30MB"/],
    [{ targets: { total: {} } }, /not "total"/],
  ]) assert.throws(() => readConfig(config), { name: 'PackError', code: 2, message: error }, JSON.stringify(config));
  const { bases, budget } = readConfig({ ...one({}), budget: { hero: '1.5 MiB', total: 7 } });
  assert.deepEqual([bases, budget], [['adults'], { hero: 1572864, total: 7 }]);
});

// An editor would accept a field that the command refuses, or the other way round.
test('the schema has the fields that the config reader knows', async () => {
  const { properties, $defs } = JSON.parse(await readFile(join(root, 'config.schema.json'), 'utf8')), known = config => {
    try { readConfig(config); } catch ({ message }) { return message.split('Expected ')[1].split(', ').sort(); }
  };
  const target = $defs.target.properties, names = ({ properties: own }) => Object.keys(own).sort();
  assert.deepEqual(known({ ...one({}), nope: 1 }), Object.keys(properties).sort());
  assert.deepEqual(known(one({ nope: 1 })), Object.keys(target).sort());
  assert.deepEqual(known(one({ geometry: { nope: 1 } })), names(target.geometry));
  assert.deepEqual(known(one({ textures: { nope: 1 } })), names(target.textures.oneOf[1]));
  assert.deepEqual(known(one({ textures: { normal: { nope: 1 } } })), names($defs.picture));
  assert.deepEqual(known(one({ morphs: { nope: 1 } })), names(target.morphs.oneOf[1]));
});

test('a packed base is what its config asks for and nothing else changes', async () => {
  const full = await parseGLB(file), { identity, expression } = contract.targets;
  for (const [value, ids, faces, images] of [
    [{}, identity, expression, ['image/png']],
    [{ morphs: 'basic', geometry: { sparse: false } }, identity, ['blink', 'blink_l', 'blink_r', 'smile', 'jaw_open'], ['image/png']],
    [{ morphs: 'identity', clothes: false, geometry: { compress: 'meshopt' } }, identity, [], ['image/png']],
    [{ morphs: 'none', textures: false, geometry: { compress: 'meshopt' } }, [], [], null],
    [{ morphs: { identity: ['curvy', 'weight'], expression: ['smile', 'blink'] }, textures: { format: 'webp', size: 16 } }, ['weight', 'curvy'], ['blink', 'smile'], ['image/webp']],
  ]) {
    const { bytes, plan, target, pictures } = await packed(value), now = verifyAsset(bytes), label = JSON.stringify(value);
    assert.deepEqual([now.targets.identity, now.targets.expression, now.packed.images], [ids, faces, images], label);
    assert.deepEqual(Object.keys(now.jointOffsets), ids.includes('height_delta') ? ['height_delta'] : [], label);
    assert.ok(bytes.length < file.length, label);
    const base = await parseGLB(bytes, options);
    compare(full, base, plan, target.geometry);
    compareImages(base, pictures);
    assert.equal(base.scenes.length, value.clothes === false ? 1 : 2, label);
  }
});

test('the check of a packed base is as strict as that of a full one', async () => {
  const { bytes } = await packed({ morphs: 'basic', geometry: { compress: 'meshopt' }, textures: { format: 'webp' } });
  const changed = edit => {
    const { json, binary } = chunks(bytes);
    edit(json, metaOf(json));
    return container(json, binary.subarray(8));
  };
  verifyAsset(changed(() => {}));
  for (const [edit, error] of [
    [(json, m) => { delete m.packed; }, /Unexpected|Expected embedded PNGs/],
    [(json, m) => { m.packed.expression.pop(); }, /Unexpected expression targets in a packed base/],
    [(json, m) => { m.targets.identity.push('wings'); m.packed.identity.push('wings'); }, /Unexpected identity targets/],
    [(json, m) => { m.packed.compression = null; }, /compression/],
    [(json, m) => { m.packed.images = ['image/png']; }, /Unexpected images/],
    [(json, m) => { m.packed.levels = [1]; }, /both levels/],
    [json => { json.scenes.pop(); }, /Unexpected clothes/],
    [json => { json.meshes.find(({ name }) => name === 'LOD0_body').extras.targetNames.pop(); }, /Incomplete targets on LOD0_body/],
    [json => { json.nodes.find(({ name }) => name === 'LOD0_teeth').name = 'LOD0_tooth'; }, /Unexpected meshes/],
  ]) assert.throws(() => verifyAsset(changed(edit)), error);
  // A full base that merely lacks something never passes for a packed one.
  assert.throws(() => verifyAsset(baseFile({ change: ({ meta: m }) => { m.targets = { ...m.targets, expression: ['blink'] }; } })), /Unexpected expression targets/);
});

test('a base that needs a decoder names it', async () => {
  const { bytes: squeezed } = await packed({ geometry: { compress: 'meshopt' } }), { bytes: webp } = await packed({ textures: { format: 'webp' } }), { decoders } = options;
  await assert.rejects(parseGLB(squeezed), /MeshoptDecoder from 'meshoptimizer'/);
  await assert.rejects(parseGLB(webp), /image\/webp.*decoders/);
  await assert.rejects(parseGLB(webp, { decoders: { image: () => ({ width: 32, height: 32, data: new Uint8Array(3) }) } }), /four bytes per pixel/);
  await assert.rejects(parseGLB(file, { decoders: { draco: decoders.meshopt } }), /Unknown decoder draco/);
  await parseGLB(webp, { decoders: { image: decoders.image } });
});

// The loader of three.js finds a KTX2 image only through the extension of its texture.
test('KTX2 comes from the encoder of the config, which has to keep its word', async () => {
  const asked = [], [target] = readConfig(one({ makeup: false, textures: { size: 16, format: 'ktx2', encoder: './e.mjs', data: { format: 'png' } } })).targets, plan = planOf({ name: 'female', meta }, target);
  const encoder = (width, more = 0) => ({ name, height, use }) => {
    const bytes = new Uint8Array(80), view = new DataView(bytes.buffer);
    bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
    view.setUint32(20, width, true);
    view.setUint32(24, height + more, true);
    asked.push([name, use]);
    return { mimeType: 'image/ktx2', bytes };
  };
  const { bytes, pictures } = await pack(source, plan, target, { by: 'test', tools: { encoder: encoder(16) } }), { json } = chunks(bytes);
  assert.deepEqual(verifyAsset(bytes).packed.images, ['image/ktx2', 'image/png']);
  assert.ok(asked.some(([name, use]) => name === 'normal' && use === 'normal') && !asked.some(([name]) => name === 'roughness'));
  assert.ok(json.extensionsRequired.includes('KHR_texture_basisu') && json.textures.some(({ source: at, extensions }) => at === undefined && extensions.KHR_texture_basisu));
  compareImages(await parseGLB(bytes, options), pictures);
  await assert.rejects(pack(source, plan, target, { by: 'test', tools: { encoder: encoder(16, 1) } }), /no KTX2 image of 16 × 16 pixels/);
});

test('a base of a family of its own passes with its registry', async t => {
  const own = createFamilyRegistry({ elf: { ...contract.families.female, identity: contract.targets.identity } }), elf = baseFile({ change: ({ meta: m }) => { m.family = 'elf'; } }), path = join(await folder(t), 'elf.glb');
  assert.throws(() => verifyAsset(elf), /Wrong stage for elf/);
  assert.equal(verifyAsset(elf, { registry: own }).family, 'elf');
  await writeFile(path, elf);
  assert.ok((await loadHuman(path, { registry: own })).scene);
});

// The width of the table is that from the first target to the last, of which there are none.
test('a face without expressions has a strain table that a shader can bind', () => {
  const { geometry } = syntheticHuman().scene.children.find(({ name }) => name === 'LOD0_eyes');
  for (const mesh of [{ geometry }, { geometry, morphTargetDictionary: {} }]) {
    geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array(2 * geometry.attributes.position.count), 2));
    const table = finish(strainTable(mesh, contract.targets.expression)), { texture, release } = strainTexture(table);
    assert.ok(texture.image.width > 0 && texture.image.data.length === 4 * texture.image.width * texture.image.height);
    assert.ok(sumStrain(table, []).every(v => v === 0));
    assert.deepEqual([...atWork(table, [], new Float32Array(4))], [0, 0, 0, 0]);
    release();
  }
});

test('smaller images keep the light of a colour and the length of a normal', () => {
  const image = four => ({ width: 2, height: 2, data: Uint8Array.from(four.flat()) }), clear = [0, 0, 0, 0];
  // Black and white in equal parts look as bright as 188, not 128.
  assert.deepEqual([...shrink(image([[0, 0, 0, 255], [255, 255, 255, 255], [0, 0, 0, 255], [255, 255, 255, 255]]), 'color', 1).data], [188, 188, 188, 255]);
  // What cannot be seen has no colour to add.
  assert.deepEqual([...shrink(image([[200, 100, 50, 255], clear, clear, clear]), 'color', 1).data], [200, 100, 50, 64]);
  const [x, , z] = shrink(image([[255, 128, 128, 255], [128, 128, 255, 255], [255, 128, 128, 255], [128, 128, 255, 255]]), 'normal', 1).data;
  assert.ok(Math.abs(Math.hypot(x / 127.5 - 1, z / 127.5 - 1) - 1) < .01);
});

test('the output is replaced only by a run that succeeds', async t => {
  const at = await folder(t), input = join(at, 'build'), output = join(at, 'people'), config = { ...one({}), input: 'build', output: 'people' };
  await mkdir(input);
  await writeFile(join(input, 'female_base.glb'), file);
  await writeFile(join(input, 'child_07.glb'), baseFile({ change: ({ meta: m }) => { Object.assign(m, { kind: 'child', stage: 'child', age: 7, outfits: ['hoodie'] }); } }));
  // Minors stay out unless a config names them.
  const dry = await run(config, { folder: at, dry: true });
  assert.deepEqual(dry.targets[0].files.map(({ base }) => base), ['female']);
  assert.deepEqual((await run({ ...config, bases: ['female', 'child_07'] }, { folder: at, dry: true })).targets[0].files.map(({ base }) => base), ['female', 'child_07']);
  await assert.rejects(run({ ...config, budget: { hero: '1KB' } }, { folder: at, dry: true }), { code: 3 });
  await assert.rejects(run({ ...config, bases: ['femail'] }, { folder: at }), { code: 2, message: /Unknown base femail.*female, child_07|Unknown base femail.*child_07, female/ });
  await assert.rejects(run({ ...config, ...one({ outfits: ['hoody'] }) }, { folder: at }), { code: 2, message: /Unknown outfit hoody/ });
  await assert.rejects(run(config, { folder: at, only: ['villain'] }), { code: 2 });
  assert.deepEqual(await readdir(at), ['build']);
  await mkdir(output);
  await writeFile(join(output, 'notes.txt'), 'mine');
  await assert.rejects(run(config, { folder: at }), { code: 2, message: /notes\.txt/ });
  // The stand-in has no face to assemble, so its proof fails after the file is made.
  await rm(join(output, 'notes.txt'));
  await assert.rejects(run(config, { folder: at }), { code: 1, message: /hero\/female failed its proof/ });
  assert.deepEqual([await readdir(output), (await readdir(at)).sort()], [[], ['build', 'people']]);
  assert.deepEqual(await readFile(join(input, 'female_base.glb')), file);
});

test('the command ends with the code of what went wrong', async t => {
  const at = await folder(t), call = (...words) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'bin/parametric-human.mjs'), ...words], { cwd: at, encoding: 'utf8' });
    return [status, stdout + stderr];
  };
  const says = ([status, text], code, words) => { assert.equal(status, code, text); assert.match(text, words); };
  says(call('pack', '--nope'), 2, /--dry-run/);
  says(call('pack'), 2, /--init/);
  await mkdir(join(at, 'build'));
  await writeFile(join(at, 'build/female_base.glb'), file);
  says(call('pack', '--init'), 0, /Wrote/);
  says(call('pack', '--init'), 2, /exists already/);
  const [status, text] = call('pack', '--dry-run', '--json');
  assert.equal(status, 0, text);
  assert.equal(JSON.parse(text).targets[0].files[0].base, 'female');
  says(call('pack', '--check'), 1, /No people\.manifest\.json/);
});

// The raised arms of an adult base are stored this way. Their points were read from the start of the file.
test('targets that list only the points that move are read from their place in the file', () => {
  const out = store(), moves = new Float32Array(30);
  moves.set([1, 2, 3], 12);
  out.accessor(Float32Array.of(9, 9, 9), 3);
  const at = out.sparse(moves, 3);
  assert.ok(out.json.accessors[at].sparse);
  assert.deepEqual(readAccessor(out.json, Buffer.from(out.finish().bytes), at).array, moves);
});

const real = process.env.HUMAN_BASES, there = real ? await readdir(real) : [];
if (!there.includes('female_base.glb')) test('packed bases of real figures', { skip: 'set HUMAN_BASES to a folder with generated bases' }, () => {});
else test('packed bases of real figures pass their proof, assemble and match their manifest', async t => {
  const at = await folder(t), output = join(at, 'people'), minors = ['child_07', 'baby'].filter(name => there.includes(name + '.glb'));
  const config = { input: real, output, bases: ['female', ...minors], targets: {
    talk: { textures: { size: 1024, format: 'webp' }, geometry: { compress: 'meshopt' }, ...minors.length && { outfits: ['hoodie', 'swaddle'] } }, still: { morphs: 'none', textures: { size: 512 }, clothes: false }, far: { morphs: 'identity', textures: false } } };
  const guessed = await run(config, { dry: true }), { targets, total } = await run(config), before = await check(output);
  assert.equal(before, 3 * config.bases.length);
  for (const { files } of targets) for (const { bytes, before: size } of files) assert.ok(bytes < .65 * size, bytes + ' of ' + size);
  assert.ok(Math.abs(guessed.total / total - 1) < .15, 'a dry run says ' + guessed.total + ' for ' + total);
  // One target alone, and the other stays.
  await run(config, { only: ['still'] });
  assert.equal(await check(output), before);
  const file = (await readdir(join(output, 'still'))).find(name => name.startsWith('female')), path = join(output, 'still', file), bytes = await readFile(path);
  // What reads the targets of a face finds none, on the figure or on its base.
  const base = await loadHuman(path), figure = assembleHuman(base, { age: 45, level: 'live', face: { nose_width: .3 }, chest: { size: .3 }, bodyFat: { distribution: .4 }, wardrobe: ['basic_top', 'basic_shorts'] },
    { plugins: [crying(), eyeConditions({ bloodshot: .5, circles: .5 }), earShape({ size: .5 })] });
  figure.setPose({ joints: { hip_l: { raise: 40 }, elbow_l: { flex: 60 } }, tears: { level: 1, time: 2 } });
  figure.dispose();
  base.scene.traverse(mesh => assert.ok(!mesh.isMesh || mesh.morphTargetDictionary === undefined));
  bytes[bytes.length - 9] ^= 1;
  await writeFile(path, bytes);
  await assert.rejects(check(output), /has changed/);
});
