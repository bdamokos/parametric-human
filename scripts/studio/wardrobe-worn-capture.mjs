// node scripts/studio/wardrobe-worn-capture.mjs <frame directory> [item regexp]
// node scripts/studio/wardrobe-worn-capture.mjs <hero directory> --hero [outfit regexp]
// node scripts/studio/wardrobe-worn-capture.mjs <study directory> --study [study regexp]
// Load wardrobe-worn-light.py before wardrobe-render.py in Blender:
// blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
//   -P scripts/studio/wardrobe-worn-light.py -P scripts/studio/wardrobe-render.py -- <directory>
// For the catalog, run wardrobe-worn-plates.mjs on the rendered item frames.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { ClampToEdgeWrapping, Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveFingerGrasp } from 'parametric-human/solvers';
import { addTextileMaps } from './wardrobe-pbr.mjs';
import { hands, heroes, looks, studies, studyRecipe, views, width as sheetWidth, pixels as sheetPixels } from './wardrobe-worn.mjs';
import { eachSurface } from './surfaces.mjs';

const [, , out, option, pattern] = process.argv;
const hero = option === '--hero', study = option === '--study';
const select = new RegExp((hero || study ? pattern : option) ?? '.');
mkdirSync(join(out, 'maps'), { recursive: true });

const stored = new WeakMap();
function save(texture) {
  if (!texture) return;
  if (stored.has(texture)) return stored.get(texture);
  const { data, width, height } = texture.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  const file = join(out, 'maps', id);
  if (!existsSync(file)) writeFileSync(file, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  stored.set(texture, id);
  return id;
}

// Keep only vertices used by visible triangles. Garment fitting leaves
// unused vertices for hidden skin in the original attribute buffers.
function freeze(mesh) {
  const { geometry: g, material: m } = mesh;
  const { position, color } = g.attributes;
  const source = g.index?.array ?? Array.from({ length: position.count }, (_, i) => i);
  const remap = new Int32Array(position.count).fill(-1), indices = [];
  const p = new Vector3(), dye = new Color(), positions = [], colors = [], uv = [];
  const map = m.map, coords = map?.channel ? g.attributes['uv' + map.channel] : g.attributes.uv;
  for (const i of source) {
    if (remap[i] < 0) {
      remap[i] = positions.length / 3;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      positions.push(p.x, -p.z, p.y);
      if (m.vertexColors && color) {
        dye.fromBufferAttribute(color, i).multiply(m.color);
        colors.push(dye.r, dye.g, dye.b, m.transparent && color.itemSize > 3 ? color.getW(i) : 1);
      }
      if (map) uv.push(coords.getX(i), coords.getY(i));
    }
    indices.push(remap[i]);
  }
  const part = { positions, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness };
  if (map) {
    // The studio sampler repeats images. Keep clamped prints (Breton
    // uses uv1) half a texel inside the first and last stripe.
    for (const [k, key] of ['width', 'height'].entries()) {
      if ((k ? map.wrapT : map.wrapS) !== ClampToEdgeWrapping) continue;
      const edge = .5 / map.image[key];
      for (let j = k; j < uv.length; j += 2) uv[j] = Math.max(edge, Math.min(1 - edge, uv[j]));
    }
    part.maps = { color: save(map), normal: save(m.normalMap), rough: save(m.roughnessMap), uv,
      srgb: map.colorSpace === 'srgb', alpha: m.transparent, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest,
      fabric: m.bumpMap === map, bump: m.bumpScale };
  }
  return addTextileMaps(part, mesh, save, remap);
}

function subject(figure, name) {
  figure.setLOD(0);
  for (const [side, grasp] of Object.entries(hands)) solveFingerGrasp(figure.skeleton, side, grasp);
  figure.refinePaused();
  figure.root.updateMatrixWorld(true);
  const meshes = [];
  eachSurface(figure, mesh => meshes.push(freeze(mesh)));
  const present = material => meshes.some(m => m.material === material && m.indices.length);
  if (!(present('Garment_top') || present('Garment_outerwear')) || !present('Garment_bottom') || !present('Garment_feet')) {
    throw new Error('Incomplete outfit for ' + name);
  }
  let floor = Infinity, crown = 0;
  for (const { material, positions } of meshes) {
    if (material !== 'Garment_feet') continue;
    for (let i = 2; i < positions.length; i += 3) floor = Math.min(floor, positions[i]);
  }
  for (const { positions } of meshes) {
    for (let i = 2; i < positions.length; i += 3) crown = Math.max(crown, positions[i] -= floor);
  }

  return { meshes, floor, crown };
}

function fullLength({ meshes, crown }, { az, el, width = sheetWidth, pixels = sheetPixels }) {
  // Account for perspective at the toes, hands and hair with the studio's
  // 85 mm portrait lens. Keep at least 4% clear on each side.
  let height = crown * 1.14;
  const centre = [0, crown / 2, 0];
  const a = az * Math.PI / 180, b = el * Math.PI / 180;
  for (let pass = 0; pass < 3; pass++) {
    let edge = 0, top = 0, bottom = 0;
    const distance = height * 85 / 36;
    for (const { positions } of meshes) {
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 2] - centre[1], z = -positions[i + 1];
        const d = x * Math.sin(a) + z * Math.cos(a);
        const scale = distance / (distance - d * Math.cos(b) - y * Math.sin(b));
        const v = (y * Math.cos(b) - d * Math.sin(b)) * scale;
        top = Math.max(top, v);
        bottom = Math.min(bottom, v);
        edge = Math.max(edge, Math.abs(x * Math.cos(a) - z * Math.sin(a)) * scale);
      }
    }
    height = Math.max((top - bottom) / .91, 2 * edge / .92 * pixels / width);
    centre[1] += (top + bottom) / 2;
  }
  return { centre, width, pixels, az, el, height, meshes };
}

// Aim slightly ahead of the spine, midway between collar and hem.
// The blazer needs extra room below the belt for its pockets and vents.
function detail(figure, { meshes, floor }, { detailAz, belowWaist }) {
  const neck = figure.bones.neck_01.getWorldPosition(new Vector3());
  const waist = figure.bones.spine_01.getWorldPosition(new Vector3());
  const top = neck.y + .058, bottom = waist.y - belowWaist;
  const target = neck.lerp(waist, .5);
  target.y = (top + bottom) / 2 - floor;
  target.z += .092;
  return { centre: target.toArray(), width: 900, pixels: 1300, az: detailAz, el: 4, height: top - bottom, meshes };
}

function write(name, frame) {
  if (!(frame.height > 0) || !Number.isFinite(frame.height)) throw new Error('Invalid frame ' + name);
  console.log(name, frame.width + 'x' + frame.pixels, 'height', frame.height.toFixed(3), 'm');
  writeFileSync(join(out, name + '.json'), JSON.stringify(frame, (_, v) =>
    typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
}

for (const family of views) {
  const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));
  if (study) {
    for (const { id, family: fit, at, az, el = 6, span } of studies) {
      if (family !== fit || !select.test(id)) continue;
      const figure = assembleHuman(base, studyRecipe(id));
      const { meshes, floor } = subject(figure, id);
      const target = figure.bones.neck_01.getWorldPosition(new Vector3());
      target.addScaledVector(new Vector3(...at), figure.root.scale.y);
      target.y -= floor;
      write(id, { centre: target.toArray(), width: 1600, pixels: 1440, az, el, height: .9 * span, meshes });
      figure.dispose();
    }
    continue;
  }
  for (const { id, back, recipes, cameras } of hero ? heroes : looks) {
    if (!select.test(id) || !recipes[family]) continue;
    const figure = assembleHuman(base, recipes[family]);
    const name = id + '-' + family;
    const camera = cameras[family], model = subject(figure, name);
    write(name + (hero ? '-full' : ''), fullLength(model, camera));
    if (hero) write(name + '-detail', detail(figure, model, camera));
    if (back) write(name + '-back', fullLength(model, { ...camera, az: 180 + camera.az }));
    figure.dispose();
  }
}
