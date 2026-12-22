// Step hair physics through head turns, a nod and a twist of the shoulders and
// freeze every frame for style-render.py.
//   node scripts/studio/hair-physics-demo.mjs <out> [pattern] [styles]
// Frames are named physics-<style>-<nnn> at 24 frames a second. The motion is
// deterministic, so a pattern can render the clip in batches. `styles` lists
// hairstyle ids separated by commas.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers';
import { eachSurface } from './surfaces.mjs';

const [, , out, pattern = '.', styles = 'ponytail,braid,long'] = process.argv;
if (!out) throw new Error('Usage: hair-physics-demo.mjs <out> [pattern] [styles]');
mkdirSync(join(out, 'maps'), { recursive: true });
const select = new RegExp(pattern), rate = 24;
const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', 'female_base.glb'));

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
    meshes.push(surface);
  });
  writeFileSync(join(out, name + '.json'), JSON.stringify({ meshes, quality: h.quality, el: 6, height: .8, width: 640, pixels: 720, ...camera }));
  console.log(name);
}

// Keys are [seconds, head yaw, head pitch, spine twist] in degrees, eased
// from one to the next. Quick turns, a nod, a twist, then time to settle.
const keys = [
  [0, 0, 0, 0], [.25, 0, 0, 0], [.7, 50, 2, 0], [1.15, 50, 2, 0], [1.75, -48, 0, 0], [2.2, -48, 0, 0], [2.65, 0, 24, 0],
  [3.1, 0, -12, 0], [3.5, 0, 0, 0], [3.9, 0, 0, 24], [4.35, 0, 0, -18], [4.75, 0, 0, 0], [6, 0, 0, 0],
];
function pose(t) {
  const k = Math.max(1, keys.findIndex(key => key[0] >= t)), [start, ...a] = keys[k - 1], [end, ...b] = keys.at(k < 0 ? -1 : k);
  const [yaw, pitch, twist] = a.map((value, i) => MathUtils.lerp(value, b[i], MathUtils.smootherstep(t, start, end)));
  const arm = { abduct: 12 }, elbow = { flex: 7 };
  return { surfaceY: 0, joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow, head: { yaw, pitch }, spine: { twist } } };
}

// Hair colour and the side the camera stands on, in degrees from the front.
const looks = { ponytail: ['#33261f', 118], braid: ['#8b6a45', 152] };
for (const id of styles.split(',')) {
  const [color, az] = looks[id] ?? ['#4a3023', 146];
  const frames = Math.round(keys.at(-1)[0] * rate);
  const names = Array.from({ length: frames }, (_, i) => 'physics-' + id + '-' + String(i).padStart(3, '0'));
  if (!names.some(name => select.test(name))) continue;
  const h = assembleHuman(base, { quality: 'standard', irisHex: '#70958a', skinHex: '#c28e72', hair: { id, color }, pose: pose(0),
    wardrobe: [{ id: 'basic_top', color: '#e4dfd3' }, { id: 'basic_shorts', color: '#1d2636' }] });
  const physics = createHairPhysics(h);
  physics.settle();
  const eyes = h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const centre = eyes.add(new Vector3(0, -.19, -.06)).toArray();
  for (const [i, name] of names.entries()) {
    h.setPose(pose(i / rate));
    physics.step(i ? 1 / rate : 0);
    if (select.test(name)) freeze(name, h, { centre, az });
  }
  physics.dispose();
  h.dispose();
}
