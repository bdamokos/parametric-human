// Freeze one studio frame per view of every hairstyle and accessory in the
// catalogs, for render.py by way of style-render.py.
//   node scripts/studio/style-capture.mjs <out> [pattern] [shots.json]
// With a list of shots, { name, family, recipe, pose, az, el, height, ... },
// it captures those instead of the catalogs.
// Frames are named hair-<id>-<front|side|back>, acc-<id>[-<n>],
// beard-<id>-<front|side> and hero-<id>.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessoryCatalog } from '../../src/accessories.mjs';
import { hairCatalog } from '../../src/hair.mjs';
import { heroes } from './style-heroes.mjs';
import { eachSurface } from './surfaces.mjs';

const [, , out, pattern = '.', list] = process.argv;
if (!out) throw new Error('Usage: style-capture.mjs <out> [pattern]');
mkdirSync(join(out, 'maps'), { recursive: true });
const select = new RegExp(pattern), bases = {};
const base = async family => bases[family] ??= await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));

const stored = new WeakMap();
function save(texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  const path = join(out, 'maps', id);
  if (!existsSync(path)) writeFileSync(path, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}

// The strands of a groom as one file: float32 xyz per point, radius per point
// and RGB per strand, then uint32 points per strand.
export function saveStrands(folder, name, { points, radius, color, counts, roughness }) {
  mkdirSync(join(folder, 'strands'), { recursive: true });
  const file = join('strands', name + '.bin');
  writeFileSync(join(folder, file), Buffer.concat([points, radius, color, counts].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
  return { file, points: radius.length, strands: counts.length, roughness };
}

const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });
const relaxed = { ...both('shoulder', { abduct: 12 }), ...both('elbow', { flex: 7 }) };
export const poses = {
  standing: { surfaceY: 0, joints: relaxed },
  turned: { surfaceY: 0, joints: { ...relaxed, head: { yaw: 35, pitch: 4 } } },
  // The left forearm lifts in front of the body for watches and rings.
  wrist: { surfaceY: 0, joints: { ...relaxed, shoulder_l: { abduct: 18, raise: 38 }, elbow_l: { flex: 62 } } },
  raised: { surfaceY: 0, joints: { ...relaxed, shoulder_l: { raise: 150 }, elbow_l: { flex: 25 } } },
};
const ink = '#1d2636', sneakers = { id: 'shoes', color: '#eae2d0', trim: ink };
export const outfits = {
  tee: [{ id: 'basic_top', color: '#d9d3c6' }, { id: 'basic_shorts', color: ink }, sneakers],
  long: [{ id: 'long_sleeve', color: '#3b3d42', trim: '#26282c' }, { id: 'trousers', color: '#2b3340' }, sneakers],
  jacket: [{ id: 'jacket', color: '#565a44', trim: '#2e3026' }, { id: 'trousers', color: '#2b3340' }, sneakers],
};
const skins = ['#d7aa83', '#c28e72', '#8a5a3f', '#e3c0a0', '#a9744f', '#5e3d2c'];
let sitter = 0;

function capture(name, family, recipe, { pose = 'standing', at = 'eyes', offset = [0, 0, 0], plugins, ...camera }) {
  const h = assembleHuman(family, { quality: 'studio', irisHex: '#70958a', ...recipe, pose: poses[pose] ?? pose }, { plugins });
  h.setLOD(camera.lod ?? h.detail.lod);
  h.refinePaused();
  h.root.updateMatrixWorld(true);
  const world = bone => h.bones[bone].getWorldPosition(new Vector3());
  const anchor = at === 'eyes' ? world('eye_l').lerp(world('eye_r'), .5)
    : h.bones[at] ? world(at) : h.socket(at).getWorldPosition(new Vector3());
  const meshes = [];
  eachSurface(h, mesh => {
    const { geometry: g, material: m } = mesh;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, m.transparent && g.attributes.color.itemSize > 3 ? g.attributes.color.getW(i) : 1);
      }
    }
    const indices = g.index ? Array.from(g.index.array) : Array.from({ length: positions.length / 3 }, (_, i) => i);
    const surface = { positions, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness,
      finish: m.userData.finish, opacity: m.transparent ? m.opacity : 1 };
    const strands = mesh.userData.film?.strands?.(h);
    if (strands) surface.strands = saveStrands(out, name + '-' + meshes.length, strands);
    if (m.map) {
      surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent && !m.userData.finish, cutoff: m.alphaTest, bump: m.bumpScale,
        fabric: m.map.name === 'Cotton' || ['knit', 'felt', 'fabric', 'leather'].includes(m.userData.finish), uv: [...g.attributes.uv.array] };
    }
    meshes.push(surface);
  });
  const frame = { centre: anchor.add(new Vector3(...offset)).toArray(), meshes, quality: h.quality, az: 0, el: 3,
    height: .5, width: 640, pixels: 720, ...camera };
  writeFileSync(join(out, name + '.json'), JSON.stringify(frame));
  h.dispose();
  console.log(name);
}

if (list) {
  for (const { name, family = 'female', recipe, ...shot } of JSON.parse(readFileSync(list))) {
    if (select.test(name)) capture(name, await base(family), recipe, shot);
  }
  process.exit();
}

// Three views of each hairstyle on a plain top. `frame` in the catalog entry
// overrides { height, drop, back } for long or tall styles.
for (const entry of hairCatalog) {
  const { height = .5, drop = .07, back = .07, pose } = entry.frame ?? {};
  const recipe = { skinHex: skins[sitter++ % skins.length], hair: { id: entry.id, color: entry.color }, wardrobe: outfits[entry.outfit ?? 'tee'],
    ...entry.recipe };
  for (const [view, az, el] of [['front', 24, 2], ['side', 92, 3], ['back', 158, 6]]) {
    const name = 'hair-' + entry.id + '-' + view;
    if (select.test(name)) capture(name, await base(entry.family), recipe, { az, el, height, pose, offset: [0, -drop, view === 'front' ? -.03 : -back] });
  }
}

// One or more close-ups of each accessory. `shot` (or a list in `shots`) is
// { at, offset, az, el, height, pose, outfit, hair, socket, options, wear }.
// `at` is 'eyes', a bone or a socket. `wear` lists further accessories.
for (const entry of accessoryCatalog) {
  for (const [i, shot] of (entry.shots ?? [entry.shot]).entries()) {
    const name = 'acc-' + entry.id + (i ? '-' + (i + 1) : '');
    if (!select.test(name)) continue;
    const { outfit = 'tee', hair = { id: 'bun', color: '#3a2620' }, socket, options, wear = [], ...camera } = shot;
    const recipe = { skinHex: skins[sitter++ % skins.length], hair, wardrobe: outfits[outfit],
      accessories: [{ id: entry.id, ...(socket ? { socket } : {}), ...options }, ...wear], ...entry.recipe };
    capture(name, await base(entry.family), recipe, { height: .2, ...camera });
  }
}

// Two views of each facial hair style of the example plugin.
const beards = await import('parametric-human/examples/facial-hair');
for (const { id, color } of beards.styles ?? []) {
  const recipe = { skinHex: skins[sitter++ % skins.length], hair: { id: 'short', color: color ?? '#382321' }, wardrobe: outfits.tee };
  for (const [view, az] of [['front', 20], ['side', 78]]) {
    const name = 'beard-' + id + '-' + view;
    if (select.test(name)) capture(name, await base('male'), recipe,
      { plugins: [beards.facialHair({ style: id, color })], az, el: 0, height: .34, offset: [0, -.035, -.03] });
  }
}

// Larger portraits wearing several pieces at once.
for (const hero of heroes) {
  const name = 'hero-' + hero.id;
  if (!select.test(name)) continue;
  const recipe = { skinHex: hero.skinHex, hair: hero.hair, wardrobe: outfits[hero.outfit], accessories: hero.accessories };
  capture(name, await base(hero.family), recipe, { pose: hero.pose, ...hero.camera });
}
