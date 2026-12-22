// Step hair physics on dressed figures through a head turn and tilt, and
// freeze every frame for style-render.py: a ponytail over a blazer collar,
// long hair over a hoodie and over the straps of a backpack.
//   node scripts/studio/hair-wrap-demo.mjs <out> [pattern] [looks] [rate] [family]
// Frames are named wrap-<look>-<nnn> at `rate` frames a second (default 24).
// `looks` lists look ids separated by commas.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers';
import { eachSurface } from './surfaces.mjs';

const [, , out, pattern = '.', list = 'blazer,hoodie,backpack', fps = '24', family = 'female'] = process.argv;
if (!out) throw new Error('Usage: hair-wrap-demo.mjs <out> [pattern] [looks] [rate] [family]');
mkdirSync(join(out, 'maps'), { recursive: true });
const select = new RegExp(pattern), rate = Number(fps);
if (!['female', 'male'].includes(family)) throw new Error('Expected female or male');
const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));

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

function freeze(name, h, camera) {
  const meshes = [];
  eachSurface(h, mesh => {
    const { geometry: g, material: m } = mesh;
    const v = new Vector3(), positions = [], colors = [], color = new Color();
    for (let i = 0; i < g.attributes.position.count; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, -v.z, v.y);
      if (m.vertexColors && g.attributes.color) {
        color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
        colors.push(color.r, color.g, color.b, 1);
      }
    }
    const surface = { positions, indices: Array.from(g.index.array), colors, material: m.name, rgb: m.color.toArray(),
      rough: m.roughness, metal: m.metalness, finish: m.userData.finish, opacity: m.transparent ? m.opacity : 1 };
    if (m.map) {
      surface.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap),
        srgb: m.map.colorSpace === 'srgb', alpha: m.transparent && !m.userData.finish, cutoff: m.alphaTest, bump: m.bumpScale,
        fabric: m.map.name === 'Cotton', uv: [...g.attributes.uv.array] };
    }
    // Give each moving ribbon a stable population of fibres. Measuring
    // its width after skinning would reshuffle the groom on every frame.
    if (g.userData.guide && m.name.endsWith('_cards')) {
      surface.rest = Array.from(g.attributes.position.array, x => Math.round(x * 1e6) / 1e6);
    }
    meshes.push(surface);
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ meshes, quality: h.quality, el: 8, height: .75, width: 640, pixels: 720, ...camera }));
  console.log(name);
}

// Keys are [seconds, head yaw, head tilt, head pitch] in degrees, eased from
// one to the next: a turn each way, a tilt to each shoulder, then a nod.
const keys = [
  [0, 0, 0, 0], [.2, 0, 0, 0], [.7, 50, 0, 4], [1.1, 50, 0, 4], [1.6, -45, 0, 0], [2, -45, 0, 0], [2.4, 0, 16, 0],
  [2.8, 0, -16, 0], [3.2, 0, 0, 20], [3.6, 0, 0, 0], [4.4, 0, 0, 0],
];
function pose(t) {
  const k = Math.max(1, keys.findIndex(key => key[0] >= t)), [start, ...a] = keys[k - 1], [end, ...b] = keys.at(k < 0 ? -1 : k);
  const [yaw, tilt, pitch] = a.map((value, i) => MathUtils.lerp(value, b[i], MathUtils.smootherstep(t, start, end)));
  const arm = { abduct: 12 }, elbow = { flex: 7 };
  return { surfaceY: 0, joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow, head: { yaw, tilt, pitch } } };
}

// Hairstyle, outfit and the side the camera stands on, in degrees from the front.
const looks = {
  blazer: { hair: { id: 'ponytail', color: '#33261f' }, az: 150,
    wardrobe: [{ id: 'oxford_shirt', color: '#f1ebdd' }, { id: 'blazer', color: '#3e5367', trim: '#2c4052' }, 'pleated_trousers'] },
  hoodie: { hair: { id: 'long', color: '#6b4a30' }, az: 160, wardrobe: [{ id: 'hoodie', color: '#7d8c6a' }, 'jeans'] },
  backpack: { hair: { id: 'long_straight', color: '#2a211d' }, az: 125, wardrobe: [{ id: 'basic_top', color: '#e4dfd3' }, 'jeans'],
    accessories: ['backpack'] },
  field: { hair: { id: 'ponytail', color: '#663f2c' }, az: 150,
    wardrobe: ['field_jacket', 'cargo_pants', 'hiking_boot'] },
  scarf: { hair: { id: 'shoulder_layers', color: '#34241c' }, az: 40,
    wardrobe: ['basic_top', 'jeans'], accessories: ['knit_scarf'] },
  crossbody: { hair: { id: 'shoulder_layers', color: '#694632' }, az: 24,
    wardrobe: ['basic_top', 'jeans'], accessories: [{ id: 'crossbody_bag', side: 'r' }] },
  headphones: { hair: { id: 'shoulder_layers', color: '#785737' }, az: 65,
    wardrobe: ['basic_top', 'jeans'], accessories: ['headphones_everyday'] },
  implant: { hair: { id: 'lob', color: '#79502e' }, az: 96,
    wardrobe: ['basic_top', 'jeans'], accessories: [{ id: 'cochlear_implant', socket: 'ear_l' }] },
};
for (const id of list.split(',')) {
  const { az, ...recipe } = looks[id];
  const frames = Math.round(keys.at(-1)[0] * rate);
  const names = Array.from({ length: frames }, (_, i) => 'wrap-' + id + '-' + String(i).padStart(3, '0'));
  const last = names.findLastIndex(name => select.test(name));
  if (last < 0) continue;
  const h = assembleHuman(base, { quality: 'standard', irisHex: '#70958a', skinHex: '#c28e72', pose: pose(0), ...recipe });
  const physics = createHairPhysics(h);
  physics.settle();
  const eyes = h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const centre = eyes.add(new Vector3(0, -.2, -.05)).toArray();
  // Several physics steps a frame, so a low frame rate shows the same motion.
  const per = Math.max(1, Math.round(60 / rate));
  for (const [i, name] of names.slice(0, last + 1).entries()) {
    for (let k = 1; i > 0 && k <= per; k++) {
      h.setPose(pose((i - 1 + k / per) / rate));
      physics.step(1 / (rate * per));
    }
    if (select.test(name)) freeze(name, h, { centre, az });
  }
  physics.dispose();
  h.dispose();
}
