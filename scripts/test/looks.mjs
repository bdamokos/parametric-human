// What everything in the library looks like, in few enough numbers to compare two versions of the code.
//
//   node scripts/test/looks.mjs <k> <n>   prints every n-th item from the k-th on, one line of JSON each
//
// Runs inside the checkout it describes. `differences` compares two such lists.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = parts => { const hash = createHash('sha1'); for (const part of parts) hash.update(ArrayBuffer.isView(part) ? new Uint8Array(part.buffer, part.byteOffset, part.byteLength) : String(part)); return hash.digest('base64url').slice(0, 10); };
const SAMPLES = 64;

// Everything on a material that is not a function or a map, and the shader it asks for.
function finish(material, ShaderLib) {
  const parts = [];
  for (const [key, value] of Object.entries(material)) {
    if (['uuid', 'id', 'name', 'version'].includes(key) || key.startsWith('_') || value?.isTexture || typeof value === 'function') continue;
    parts.push(key, JSON.stringify(value, function (k, v) { return this[k]?.isTexture || k === 'uuid' ? undefined : v; }));
  }
  const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {}, defines: {} };
  if (material.onBeforeCompile) material.onBeforeCompile(shader, null);
  return digest([...parts, shader.vertexShader, shader.fragmentShader]);
}
const maps = material => digest(Object.keys(material).filter(key => material[key]?.isTexture).sort().flatMap(key => {
  const { image, repeat, offset } = material[key];
  return [key, image?.width, image?.height, ...repeat, ...offset, image?.data ?? ''];
}));

function look(object, ShaderLib, pattern = /./) {
  const out = {};
  object.updateMatrixWorld?.(true);
  object.traverse(mesh => {
    if (!mesh.isMesh || !pattern.test([mesh.material].flat()[0].name)) return;
    const { attributes, index, morphAttributes } = mesh.geometry, { position } = attributes, at = [];
    for (let i = 0; i < SAMPLES; i++) for (let k = 0; k < 3; k++) at.push(Number((position.getComponent(Math.floor(i * position.count / SAMPLES), k) || 0).toPrecision(6)));
    const arrays = [...Object.keys(attributes).sort().flatMap(name => [name, attributes[name].array ?? attributes[name].data.array]), ...Object.values(morphAttributes).flat().map(a => a.array), index?.array ?? ''];
    const material = [mesh.material].flat();
    let name = mesh.name || material[0].name;
    while (out[name]) name += "'";
    out[name] = { count: position.count, at, shape: digest([...arrays, ...mesh.matrixWorld.elements]), finish: material.map(m => finish(m, ShaderLib)).join(), maps: material.map(maps).join() };
  });
  return out;
}

async function items() {
  const { ShaderLib, Vector3 } = await import('three'), { assembleHuman, library } = await import('parametric-human');
  // The comparison runs this script against both revisions. Earlier revisions
  // may include these patterns in their default library or lack them entirely.
  async function optional(path) {
    try { return await import(path); }
    catch (error) {
      if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error;
      return {};
    }
  }
  const { registerAdaptive } = await optional('parametric-human/wardrobe/adaptive');
  const { registerCultural } = await optional('parametric-human/wardrobe/cultural');
  const { registerWorld } = await optional('parametric-human/wardrobe/world');
  const { registerHeadwraps } = await optional('parametric-human/accessories/headwear');
  const { enableFootwearResponse } = await optional('parametric-human/wardrobe/footwear');
  const { enableSeatedFolds } = await optional('parametric-human/wardrobe/seated-folds');
  registerAdaptive?.(library);
  registerCultural?.(library);
  registerWorld?.(library);
  registerHeadwraps?.(library);
  enableSeatedFolds?.();
  enableFootwearResponse?.();
  const { syntheticHuman } = await import('../../tests/support/synthetic.mjs'), { createPhone, PHONE_MODELS } = await import('parametric-human/props/phones'), { samplePeople } = await import('parametric-human/population');
  const base = syntheticHuman(), list = [];
  const worn = (label, recipe, pattern) => list.push([label, () => {
    const human = assembleHuman(base, recipe), all = look(human.root, ShaderLib, pattern);
    human.dispose();
    return all;
  }]);
  for (const level of ['live', 'crowd']) worn('body at ' + level, { level }, /./);
  for (const id of library.hair.ids()) worn('hair ' + id, { hair: id }, /Hair/i);
  for (const id of library.wardrobe.ids()) worn('wardrobe ' + id, { wardrobe: [id] }, /Garment/i);
  for (const id of library.accessories.ids()) worn('accessory ' + id, { accessories: [id] }, /Accessory/i);
  for (const id of PHONE_MODELS) list.push(['phone ' + id, () => look(createPhone(id).root ?? createPhone(id), ShaderLib)]);
  list.push(['people', () => ({ sample: { count: 100, at: [], shape: digest([JSON.stringify(samplePeople({ count: 100, seed: 1 }))]), finish: '', maps: '' } })]);
  const poses = { hanging: {}, walking: { joints: { hip_l: { raise: 35 }, knee_l: { flex: 40 }, hip_r: { raise: -15 }, elbow_r: { flex: 30 } } },
    seated: { joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 }, shoulder_l: { raise: 30 }, elbow_l: { flex: 60 } } },
    turned: { joints: { head: { yaw: 40, pitch: -15 }, spine: { twist: 20, lean: 10 }, shoulder_r: { raise: 120 } }, gaze: [.5, 1.5, 1] } };
  for (const [name, pose] of Object.entries(poses)) list.push(['pose ' + name, () => {
    const human = assembleHuman(base, { wardrobe: ['hoodie', 'trousers'], pose });
    human.root.updateMatrixWorld(true);
    const at = human.skeleton.bones.flatMap(bone => bone.matrixWorld.elements.slice(12, 15)), all = digest(human.skeleton.bones.flatMap(bone => bone.matrixWorld.elements));
    human.dispose();
    return { skeleton: { count: at.length / 3, at, shape: all, finish: '', maps: '' } };
  }]);
  // Skin shader, mouth, lids and tears need the maps and the face of a built base.
  if (process.env.HUMAN_BASES) {
    const { loadHuman, loadChild } = await import('parametric-human/node'), { assembleChild } = await import('parametric-human/children').catch(() => ({}));
    // Each process loads only the figures it draws.
    const files = new Map(), file = name => join(process.env.HUMAN_BASES, name + '.glb'), built = (name, load = loadHuman) => files.get(name) ?? files.set(name, load(file(name))).get(name);
    if (existsSync(file('male_base'))) list.push(['male_base at rest', async () => {
      const human = assembleHuman(await built('male_base'), { level: 'live', wardrobe: ['basic_top', 'basic_shorts'] }), out = look(human.root, ShaderLib);
      human.dispose();
      return out;
    }]);
    if (existsSync(file('child_07'))) list.push(['child_07 at rest', async () => {
      const child = assembleChild(await built('child_07', loadChild)), out = look(child.root, ShaderLib);
      child.dispose();
      return out;
    }]);
    const faces = { resting: {}, speaking: { morphs: { jaw_open: .5, smile: .4 } }, blinking: { morphs: { blink: .6 }, joints: { head: { yaw: 20 } }, gaze: [.4, 1.2, 1] }, seated: poses.seated };
    for (const level of ['live', 'crowd']) for (const [name, pose] of Object.entries(level === 'live' ? faces : { resting: {} })) list.push([`built figure at ${level}, ${name}`, async () => {
      const human = assembleHuman(await built('female_base'), { level, wardrobe: ['basic_top', 'basic_shorts'], pose }), p = new Vector3(), out = look(human.root, ShaderLib);
      human.root.traverse(mesh => {
        if (!mesh.isMesh) return;
        const { count } = mesh.geometry.attributes.position, places = [];
        for (let i = 0; i < count; i += 5) places.push(...mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray());
        const at = Array.from({ length: SAMPLES }, (_, i) => places.slice(3 * Math.floor(i * places.length / 3 / SAMPLES)).slice(0, 3)).flat();
        out[mesh.name + ' in place'] = { count, at, shape: digest([Float64Array.from(places)]), finish: '', maps: '' };
      });
      human.dispose();
      return out;
    }]);
  }
  return list;
}

// `was` and `now` map items to their meshes. Returns [item, what changed] pairs.
export function differences(was, now) {
  const out = [];
  for (const item of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const a = was[item], b = now[item];
    if (!a || !b) { out.push([item, a ? 'is gone' : 'is new']); continue; }
    if (a.error || b.error) { out.push([item, !b.error ? 'works now, failed before' : (a.error ? 'cannot be compared, fails before and now: ' : 'fails: ') + b.error]); continue; }
    const kinds = new Set();
    let most = 0;
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = a[name], q = b[name];
      if (!p || !q) { kinds.add((p ? 'without ' : 'with ') + name); continue; }
      if (p.count !== q.count) kinds.add('other triangles');
      else if (p.shape !== q.shape) { kinds.add('shape'); for (let i = 0; i < p.at.length; i += 3) most = Math.max(most, Math.hypot(...[0, 1, 2].map(k => p.at[i + k] - q.at[i + k])) * 1000); }
      if (p.finish !== q.finish) kinds.add('material');
      if (p.maps !== q.maps) kinds.add('texture');
    }
    if (kinds.size) out.push([item, [...kinds].slice(0, 5).join(', ') + (most >= .05 ? ' (up to ' + most.toFixed(1) + ' mm)' : '')]);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [k, n] = process.argv.slice(2).map(Number), list = await items();
  for (let i = k; i < list.length; i += n) {
    const [name, make] = list[i];
    let result;
    try { result = await make(); } catch (error) { result = { error: error.message.slice(0, 200) }; }
    process.stdout.write(JSON.stringify([name, result]) + '\n');
  }
}
