// node scripts/studio/wardrobe-motion-capture.mjs <directory> [CBS|K] [samples]
// Generates only indexed, dressed surfaces. One static mesh table per take,
// followed by a compact delta stream of posed XYZ coordinates in Blender axes.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { Color, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { addTextileMaps } from './wardrobe-pbr.mjs';
import { heroes, looks } from './wardrobe-worn.mjs';
import { choreography, fps, takes } from './wardrobe-motion.mjs';
import { eachSurface } from './surfaces.mjs';

const [, , out, ids = 'CBS', mode] = process.argv;
mkdirSync(join(out, 'maps'), { recursive: true });

// Leave a filtering border around only the sampled parts of the skin atlas.
// A difference image keeps the work proportional to pixels + triangle count.
function maskSkin(uv, faces, { width: w, height: h, data }) {
  const grid = new Int32Array((w + 1) * (h + 1));
  for (let k = 0; k < faces.length; k += 3) {
    const [a, b, c] = faces.slice(k, k + 3).map(i => 2 * i);
    const x0 = Math.max(0, Math.floor(Math.min(uv[a], uv[b], uv[c]) * w) - 5);
    const x1 = Math.min(w, Math.floor(Math.max(uv[a], uv[b], uv[c]) * w) + 6);
    const y0 = Math.max(0, Math.floor(Math.min(uv[a + 1], uv[b + 1], uv[c + 1]) * h) - 5);
    const y1 = Math.min(h, Math.floor(Math.max(uv[a + 1], uv[b + 1], uv[c + 1]) * h) + 6);
    for (const [x, sign] of [[x0, 1], [x1, -1]]) {
      grid[y0 * (w + 1) + x] += sign;
      grid[y1 * (w + 1) + x] -= sign;
    }
  }
  const pixels = Buffer.from(data);
  let kept = 0;
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      const k = y * (w + 1) + x;
      if (y) grid[k] += grid[k - w - 1];
      count += grid[k];
      const i = 4 * (y * w + x);
      if (count) kept++;
      else pixels.fill(0, i, i + 4);
    }
  }
  if (!(kept > 0 && kept < w * h * .72)) throw Error('Unexpected skin UV coverage');
  return pixels;
}

function bind(mesh) {
  const { material: m, geometry: g } = mesh;
  const { position, color } = g.attributes;
  const ids = [], remap = new Int32Array(position.count).fill(-1), indices = [], colors = [], uv = [];
  const coords = g.attributes[m.map?.channel ? 'uv' + m.map.channel : 'uv'], dye = new Color();
  for (let k = 0; k < (g.index ?? position).count; k++) {
    const i = g.index ? g.index.getX(k) : k;
    if (remap[i] < 0) {
      remap[i] = ids.length;
      ids.push(i);
      if (m.vertexColors && color) {
        dye.fromBufferAttribute(color, i).multiply(m.color);
        colors.push(dye.r, dye.g, dye.b, m.transparent && color.itemSize > 3 ? color.getW(i) : 1);
      }
      if (m.map) uv.push(coords.getX(i), coords.getY(i));
    }
    indices.push(remap[i]);
  }
  function save(texture) {
    if (!texture) return;
    const { width, height, data } = texture.image;
    const pixels = m.name === 'Human_skin' ? maskSkin(uv, indices, texture.image) : Buffer.from(data);
    const id = createHash('sha256').update(pixels).digest('hex') + '.png';
    const file = join(out, 'maps', id);
    if (!existsSync(file)) writeFileSync(file, PNG.sync.write({ width, height, data: pixels }, { deflateLevel: 3 }));
    return id;
  }
  const part = { count: ids.length, indices, colors, material: m.name, rgb: m.color.toArray(), rough: m.roughness, metal: m.metalness };
  if (m.map) part.maps = { color: save(m.map), normal: save(m.normalMap), rough: save(m.roughnessMap), uv,
    srgb: m.map.colorSpace === 'srgb', alpha: m.transparent, opacity: m.transparent ? m.opacity : 1, cutoff: m.alphaTest,
    fabric: m.bumpMap === m.map, bump: m.bumpScale };
  return { mesh, ids, part: addTextileMaps(part, mesh, save, remap) };
}

function sample(parts, data, track = new Vector3()) {
  const v = new Vector3();
  let j = 0, floor = Infinity, seat = Infinity, crown = 0;
  for (const { mesh, ids, part } of parts) {
    const shoe = part.material === 'Garment_feet', cloth = /^Garment_(bottom|outerwear)$/.test(part.material);
    for (const i of ids) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).sub(track);
      data[j++] = v.x;
      data[j++] = -v.z;
      data[j++] = v.y;
      if (shoe) floor = Math.min(floor, v.y);
      if (cloth && v.z < -.146 && Math.abs(v.x) < .24) seat = Math.min(seat, v.y);
      crown = Math.max(crown, v.y);
    }
  }
  if (Math.abs(floor) > .003 || !Number.isFinite(floor)) throw Error('Lost floor contact ' + floor);
  for (let i = 2; i < j; i += 3) data[i] -= floor;
  return { seat: seat - floor, crown: crown - floor };
}

// Quantise absolute positions at four microns, well below a projected pixel.
// Difference twice in time and once along the mesh, then group byte planes.
// A normal compressed archive can now share repeated values across frames.
// Cumulative reconstruction in integer space avoids floating-point drift.
function deltaStream(file, length) {
  const prior = new Int32Array(length), speed = new Int32Array(length);
  const bytes = Buffer.alloc(length * 4);
  return data => {
    let k = 0;
    for (let axis = 0; axis < 3; axis++) {
      let last = 0;
      for (let i = axis; i < length; i += 3) {
        if (!Number.isFinite(data[i])) throw Error('Non-finite skinned vertex');
        const p = Math.round(data[i] * 250000);
        const v = p - prior[i], a = v - speed[i], delta = a - last;
        prior[i] = p;
        speed[i] = v;
        last = a;
        for (let j = 0; j < 4; j++) bytes[k + j * length] = delta >>> (8 * j);
        k++;
      }
    }
    let written = 0;
    while (written < bytes.length) written += writeSync(file, bytes, written);
  };
}

for (const { id, outfit = id, family, frames, samples } of takes) {
  if (!ids.includes(id)) continue;
  const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));
  const look = heroes.find(h => h.id === outfit) ?? looks.find(h => h.id === outfit);
  const figure = assembleHuman(base, look.recipes[family]);
  figure.setLOD(0);
  const parts = [];
  eachSurface(figure, mesh => parts.push(bind(mesh)));
  const meshes = parts.map(p => p.part), names = new Set(meshes.map(m => m.material));
  if (!(names.has('Garment_top') || names.has('Garment_outerwear')) ||
      !names.has('Garment_bottom') || !names.has('Garment_feet') || !names.has('Human_skin')) throw Error('Incomplete outfit');
  const data = new Float32Array(parts.reduce((n, p) => n + p.part.count * 3, 0));
  const animate = choreography(figure, id), shots = [];
  const file = openSync(join(out, id + '.delta'), 'w');
  const encode = deltaStream(file, data.length);
  for (let tick = -24; tick < frames * 2; tick++) {
    const { track, ...camera } = animate(tick);
    const frame = tick / 2;
    if (tick < 0 || tick % 2 || (mode === 'samples' && !samples.includes(frame))) continue;
    figure.refinePaused();
    // Film parts such as the eyes move when they are asked for.
    eachSurface(figure, () => {});
    const { seat, crown } = sample(parts, data, track);
    if (frame % 15 === 0 || mode === 'samples') console.log(id, frame, 'crown', crown.toFixed(3));
    shots.push({ frame, ...camera });
    if (id === 'S') shots.at(-1).clearance = Number.isFinite(seat) ? seat : null;
    encode(data);
  }
  closeSync(file);
  writeFileSync(join(out, id + '.json'), JSON.stringify({ id, fps, meshes, shots },
    (_, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
  figure.dispose();
}
