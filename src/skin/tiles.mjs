// Marks of a millimetre or two, such as the holes of piercings. On the parts of the map that
// veins and scars take they would be smaller than a texel, so each gets a small tile of its own,
// a few millimetres wide. The tiles share layers of the picture that the other marks are in.
import { DataArrayTexture, Vector4 } from 'three';
import { edit } from '../shared/shader-edit.mjs';
import { layerTexture } from './layers.mjs';
import { raster } from './raster.mjs';

const { ceil, hypot, max, min, sqrt } = Math;
// Texels along a tile, tiles beside each other in a picture that has nothing else, and how many
// pairs of layers they fill at most, which takes 2 MB. When there are more they get smaller.
const WIDE = 96, SIDE = 3, SHEETS = 3;
// A tile that isn't in use lies off the map.
const away = () => new Vector4(9, 9, 1, 0);

/**
 * Room for the small ones among these items of paint, or null. The holes come later, so it goes
 * by the `spots`: a hole on a seam of the map lies in two places. `sheets` is how many pairs
 * of layers they take. The picture has a `width` already if there is something else in it.
 */
export function planTiles(items, width = 0) {
  const small = items.filter(item => item.small), spots = small.reduce((sum, item) => sum + item.spots.length, 0);
  if (!spots) return null;
  const wanted = ceil(1.5 * spots), usual = width ? Math.floor(width / 85) : min(SIDE, ceil(sqrt(wanted))), side = usual + (wanted > SHEETS * usual ** 2 ? 1 : 0), count = min(wanted, SHEETS * side ** 2);
  return { small, count, side, sheets: ceil(count / side ** 2), width: width || WIDE * usual, parts: Array.from({ length: count }, away) };
}

// The windows round one hole: one for each piece of the map that it lies on.
function windowsOf({ point, reach, faces }) {
  const parent = new Map(), root = i => parent.get(i) === i ? i : root(parent.get(i)), boxes = new Map(), steps = 8;
  const touched = faces.map(({ ids, corners, flat }) => {
    const seen = [];
    for (let i = 0; i <= steps; i++) for (let j = 0; i + j <= steps; j++) {
      const share = [i / steps, j / steps, 1 - (i + j) / steps], on = k => share.reduce((sum, s, c) => sum + s * corners[c].getComponent(k), 0);
      if (hypot(on(0) - point.x, on(1) - point.y, on(2) - point.z) < reach) seen.push([0, 1].map(k => share.reduce((sum, s, c) => sum + s * flat[c][k], 0)));
    }
    if (!seen.length) return null;
    for (const id of ids) if (!parent.has(id)) parent.set(id, id);
    parent.set(root(ids[1]), root(ids[0]));
    parent.set(root(ids[2]), root(ids[0]));
    return { id: ids[0], seen };
  });
  for (const one of touched) if (one) {
    const key = root(one.id), box = boxes.get(key) ?? { u: 9, v: 9, right: -9, top: -9, seen: 0 };
    for (const [u, v] of one.seen) Object.assign(box, { u: min(box.u, u), v: min(box.v, v), right: max(box.right, u), top: max(box.top, v), seen: box.seen + 1 });
    boxes.set(key, box);
  }
  return [...boxes.values()].map(({ u, v, right, top, seen }) => {
    const size = 1.12 * max(right - u, top - v, 1e-4);
    return { u: (u + right - size) / 2, v: (v + top - size) / 2, size, seen };
  });
}

/**
 * The picture of `layers` with the tiles of `plan` behind it. Each small item has `close`, a list of
 * { point, reach, faces, paint }: the faces of the finished skin round a hole, as { ids, corners,
 * normal, flat }. `raised` lists more places like that, which have no hole. What else is on the skin there goes into the tile too.
 */
export function paintTiles(layers, plan, width, raise) {
  const { side, sheets, parts } = plan, under = layers.windows.length ? layerTexture(layers, width, raise) : null, tile = Math.floor(width / side);
  const close = plan.small.flatMap(item => [...item.close ?? [], ...item.raised ?? []]).map(({ faces, ...hole }) => {
    const flat = faces.flatMap(face => face.flat);
    return { ...hole, faces, uv: { getX: i => flat[i][0], getY: i => flat[i][1] }, index: flat.map((_, i) => i) };
  });
  // The largest pieces first, should there be more than tiles.
  const windows = close.flatMap(windowsOf).sort((a, b) => b.seen - a.seen).slice(0, parts.length), p = new Float64Array(3), n = new Float64Array(3);
  const scan = (window, wide, visit) => {
    const sums = new Map();
    layers.scan(window, wide, (at, out, bare) => { sums.set(at, bare ? new Float64Array(9) : Float64Array.from(out)); }, true);
    for (const { faces, uv, index, paint } of close) {
      // Faces beside a texel reach over it, and the last one counts.
      const own = new Map();
      raster(uv, index, window, wide, (at, t, w) => {
        const { corners, normal } = faces[t[0] / 3];
        for (let k = 0; k < 3; k++) {
          p[k] = w[0] * corners[0].getComponent(k) + w[1] * corners[1].getComponent(k) + w[2] * corners[2].getComponent(k);
          n[k] = normal.getComponent(k);
        }
        const out = new Float64Array(9);
        paint(p, n, out);
        own.set(at, out);
      });
      for (const [at, out] of own) {
        if (!sums.has(at)) sums.set(at, new Float64Array(9));
        const sum = sums.get(at);
        for (let k = 0; k < 9; k++) sum[k] += out[k];
      }
    }
    for (const [at, out] of sums) visit(at, out, false);
  };
  const small = windows.length ? layerTexture({ windows, scan }, tile, raise) : null, first = under?.texture.image.data.length ?? 0, data = new Uint8Array(first + 8 * width * width * sheets);
  if (under) data.set(under.texture.image.data);
  // Skin without a mark, as layerTexture writes it.
  for (let at = first; at < data.length; at++) data[at] = ((at - first) / (4 * width * width) | 0) % 2 ? (at % 4 < 2 ? 128 : 0) : at % 4 === 2 ? 0 : 128;
  windows.forEach(({ u, v, size }, i) => {
    parts[i].set(u, v, 1 / size, small.slopes[i]);
    const cell = i % side ** 2, left = cell % side * tile, low = (cell / side | 0) * tile, sheet = i / side ** 2 | 0;
    for (const half of [0, 1]) for (let row = 0; row < tile; row++) {
      const from = 4 * tile * ((2 * i + half) * tile + row), to = first + 4 * width * ((2 * sheet + half) * width + low + row) + 4 * left;
      data.set(small.texture.image.data.subarray(from, from + 4 * tile), to);
    }
  });
  const made = under?.texture ?? small?.texture, texture = new DataArrayTexture(data, width, width, data.length / (4 * width * width));
  if (made) for (const key of ['format', 'magFilter', 'minFilter', 'generateMipmaps', 'anisotropy']) texture[key] = made[key];
  texture.needsUpdate = true;
  return { texture, slopes: under?.slopes ?? [], share: tile / width };
}

/** Let the skin shader look in the tiles first. `picture()` paints them, and tells what share of a layer one has. */
export function tileShader(shader, { count, side, parts, sheets }, picture) {
  const all = shader.uniforms.skinParts.value.length;
  shader.uniforms.skinTiles = { get value() { return picture() && parts; } };
  shader.uniforms.skinTileShare = { get value() { return picture(); } };
  const head = 'void readOwn(vec2 at, vec2 gx, vec2 gy) {\n', loop = '  for (int i = 0; i < SKIN_OWN; i++) {\n    vec4 part = skinParts[i];', from = shader.fragmentShader.indexOf(loop), end = shader.fragmentShader.indexOf('\n  }\n}\n#endif', from);
  if (from < 0 || end < 0) throw new Error('The tiles do not fit this skin shader');
  const body = shader.fragmentShader.slice(from, end + 4), tiles = body.replace('i < SKIN_OWN', `i < ${count}`).replace('skinParts[i]', 'skinTiles[i]')
    .replaceAll('gx * part.z, gy * part.z', 'gx * part.z * skinTileShare, gy * part.z * skinTileShare')
    // Half a texel off the edge, where the next tile begins.
    .replaceAll('vec3(q, float(2 * i', `vec3((vec2(float(i % ${side}), float(i % ${side ** 2} / ${side})) + clamp(q, 0.01, 0.99)) * skinTileShare, float(${2 * (all - sheets)} + 2 * (i / ${side ** 2})`);
  shader.fragmentShader = '' + edit('the tiles of the skin', shader.fragmentShader).replace(head, () => `uniform vec4 skinTiles[${count}]; uniform float skinTileShare;\n` + head + tiles + '\n');
}
/** Entries for the layers with tiles in the list of parts, where the ink counts on. They match no place. */
export const sheetParts = plan => Array.from({ length: plan?.sheets ?? 0 }, away);
