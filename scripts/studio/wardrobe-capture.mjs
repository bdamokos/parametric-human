// Product photography on two adult fits. Only indexed clothing and its
// swatches enter the studio frames, with skinning baked at the chosen pose.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { ClampToEdgeWrapping, Color, Vector3 } from 'three';
import { assembleHuman, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { addTextileMaps } from './wardrobe-pbr.mjs';
import { sections } from './wardrobe-catalog.mjs';

const [, , out, pattern = '.'] = process.argv;
const select = new RegExp(pattern);
mkdirSync(join(out, 'maps'), { recursive: true });

function swatch(map) {
  const { data, width, height } = map.image;
  const id = createHash('sha256').update(data).digest('hex') + '.png';
  const file = join(out, 'maps', id);
  if (!existsSync(file)) writeFileSync(file, PNG.sync.write({ width, height, data: Buffer.from(data) }));
  return id;
}

function freeze(mesh) {
  const { material: m, geometry: g } = mesh;
  const p = new Vector3(), color = new Color(), positions = [], colors = [];
  for (let i = 0; i < g.attributes.position.count; i++) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    positions.push(p.x, -p.z, p.y);
    if (m.vertexColors && g.attributes.color) {
      color.fromBufferAttribute(g.attributes.color, i).multiply(m.color);
      colors.push(color.r, color.g, color.b, 1);
    }
  }
  const part = { positions, indices: [...g.index.array], colors, material: m.name,
    rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness };
  if (m.map) {
    const coords = m.map.channel ? g.attributes['uv' + m.map.channel] : g.attributes.uv;
    const uv = [...coords.array];
    // The studio sampler repeats images. Keep a clamped print half a texel
    // inside its edge, including the first stripe on a turned hem.
    for (const [k, key] of ['width', 'height'].entries()) {
      if ((k ? m.map.wrapT : m.map.wrapS) !== ClampToEdgeWrapping) continue;
      const edge = .5 / m.map.image[key];
      for (let i = k; i < uv.length; i += 2) uv[i] = Math.max(edge, Math.min(1 - edge, uv[i]));
    }
    part.maps = { color: swatch(m.map), srgb: m.map.colorSpace === 'srgb', uv,
      fabric: m.bumpMap === m.map, bump: m.bumpScale };
  }
  return addTextileMaps(part, mesh, swatch);
}

// Centre the visible silhouette in the film plane, not the origin of the rig.
function frame(meshes, width, pixels, az, el) {
  const angle = az * Math.PI / 180, pitch = el * Math.PI / 180;
  const view = new Vector3(Math.sin(angle), 0, Math.cos(angle));
  const right = new Vector3(view.z, 0, -view.x);
  const up = view.clone().multiplyScalar(-Math.sin(pitch)).setY(Math.cos(pitch));
  const forward = right.clone().cross(up), p = new Vector3(), centre = new Vector3();
  const extents = [right, up, forward].map(axis => {
    let lo = Infinity, hi = -Infinity;
    for (const { positions } of meshes) {
      for (let i = 0; i < positions.length; i += 3) {
        const d = p.set(positions[i], positions[i + 2], -positions[i + 1]).dot(axis);
        lo = Math.min(d, lo);
        hi = Math.max(d, hi);
      }
    }
    centre.addScaledVector(axis, (hi + lo) / 2);
    return hi - lo;
  });
  const height = 1.15 * Math.max(extents[1], extents[0] * pixels / width);
  if (!(height > 0) || !Number.isFinite(height)) throw new Error('Empty or invalid garment');
  return { centre: centre.toArray(), meshes, orthographic: true, az, el, width, pixels, height };
}

for (const family of ['female', 'male']) {
  const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));
  for (const { ids, width, pixels, back } of sections) for (const id of ids) {
    if (!select.test(id)) continue;
    const slots = library.wardrobe.get(id).slots, feet = slots.includes('feet');
    const outfit = [id];
    if (!feet && !slots.includes('bottom')) outfit.push('trousers');
    if (!feet && !slots.includes('top') && !slots.includes('outerwear')) outfit.push('basic_top');
    const pose = { surfaceY: 0, joints: Object.fromEntries(['l', 'r'].flatMap(s => [
      ['shoulder_' + s, { abduct: 14 }], ['elbow_' + s, { flex: 7 }],
    ])) };
    const h = assembleHuman(base, { quality: 'studio', wardrobe: outfit, pose });
    h.setLOD(0);
    h.root.updateMatrixWorld(true);
    const meshes = h.lod[0].filter(m => m.visible && slots.some(s => m.material.name === 'Garment_' + s)).map(freeze);
    const first = family === 'female';
    const az = feet ? (first ? -34 : 69) : first ? -6 : 38;
    const shot = frame(meshes, width, pixels, az, feet ? (first ? 24 : 14) : 6);
    const name = id + '-' + family;
    console.log(name, meshes.length, 'meshes');
    const save = (key, data) => writeFileSync(join(out, key + '.json'), JSON.stringify(data, (_, v) =>
      typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
    save(name, shot);
    if (back === id) save(name + '-back', frame(meshes, width, pixels, first ? 175 : 143, 8));
    h.dispose();
  }
}
