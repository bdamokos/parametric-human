// Shared tools for the parts that are worn on the skin for health: the fitted
// skin near a limb, lookups on it, and meshes that move with the body.
import {
  BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, NoColorSpace,
  RepeatWrapping, SkinnedMesh, SRGBColorSpace, Uint16BufferAttribute, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { takes } from '../shared/worn.mjs';
import { fittedPositions, skinBlender } from '../garment.mjs';
import { part } from './kit.mjs';

const { floor, hypot, max, min, round } = Math;
export const mod = (i, n) => ((i % n) + n) % n;
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, low = 0, high = 1) => max(low, min(high, v));
export const step = (v, from, to) => { const t = clamp((v - from) / (to - from)); return t * t * (3 - 2 * t); };

// A part of kit.mjs whose maker hands back a hook, such as { afterPose }.
export const worn = (id, sockets, make, settings) => {
  const { sockets: places, options } = part(id, sockets, make, settings);
  return { sockets: places, options, * install(context) {
    let hook;
    yield* part(id, sockets, given => { hook = make(given); }, settings).install(context);
    return hook;
  } };
};

const isSkin = mesh => mesh.material.name === contract.asset.materials.skin;

// The whole skin of a level as fitted, in metres, also where clothes hide it.
// Vertices that a seam of the texture doubles share their normal.
export function fittedSkin(figure, level) {
  const mesh = figure.lod[level].find(isSkin), points = fittedPositions(mesh), count = points.length / 3;
  const index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array, first = new Map(), own = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const key = round(1e6 * points[3 * i]) + ',' + round(1e6 * points[3 * i + 1]) + ',' + round(1e6 * points[3 * i + 2]);
    if (!first.has(key)) first.set(key, i);
    own[i] = first.get(key);
  }
  const surface = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3)).setIndex(new BufferAttribute(index.map(i => own[i]), 1));
  surface.computeVertexNormals();
  const normals = surface.attributes.normal.array;
  for (let i = 0; i < count; i++) if (own[i] !== i) normals.copyWithin(3 * i, 3 * own[i], 3 * own[i] + 3);
  // Whether joints with names like `pattern` carry most of a vertex.
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones } = mesh.skeleton;
  function carriedBy(pattern) {
    const set = bones.map(({ name }) => pattern.test(name));
    return i => {
      let sum = 0;
      for (let k = 0; k < 4; k++) if (set[skinIndex.getComponent(i, k)]) sum += skinWeight.getComponent(i, k);
      return sum;
    };
  }
  return { mesh, points, normals, index, carriedBy, blend: skinBlender(mesh.geometry.attributes) };
}

// Garments of a level that can lie over an arm, as cut, in metres.
export const sleevesOn = (figure, level) => figure.lod[level].filter(mesh => mesh.isSkinnedMesh && takes(mesh, 'top', 'outerwear')).map(mesh => fittedPositions(mesh));

// Triangles laid out flat by `project(i)`, which gives two coordinates of a
// vertex in millimetres or null. `find(u, v)` returns the corners of the
// triangle there with their shares, the outermost where several overlap.
export function flatMap({ index }, project, size = 4) {
  const flat = new Map(), cells = new Map(), at = i => {
    if (!flat.has(i)) flat.set(i, project(i));
    return flat.get(i);
  }, cell = v => floor(v / size) + 4096;
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]], [a, b, c] = ids.map(at);
    if (!a || !b || !c) continue;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9) continue;
    const face = { ids, a, b, c, area };
    for (let i = cell(min(a[0], b[0], c[0])); i <= cell(max(a[0], b[0], c[0])); i++) for (let j = cell(min(a[1], b[1], c[1])); j <= cell(max(a[1], b[1], c[1])); j++) {
      const key = i * 8192 + j;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(face);
    }
  }
  return (u, v) => {
    let best = null, high = -Infinity;
    for (const { ids, a, b, c, area } of cells.get(cell(u) * 8192 + cell(v)) ?? []) {
      const t = ((u - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (v - a[1])) / area, s = ((b[0] - a[0]) * (v - a[1]) - (u - a[0]) * (b[1] - a[1])) / area;
      if (t < -1e-6 || s < -1e-6 || t + s > 1 + 1e-6) continue;
      const shares = [1 - t - s, t, s], h = shares[0] * (a[2] ?? 0) + t * (b[2] ?? 0) + s * (c[2] ?? 0);
      if (h > high) [high, best] = [h, ids.map((i, k) => [i, shares[k]])];
    }
    return best;
  };
}

// A mix of vertices as a point or a direction.
export function mixed(array, parts, target = new Vector3()) {
  target.set(0, 0, 0);
  for (const [i, share] of parts) {
    target.x += share * array[3 * i];
    target.y += share * array[3 * i + 1];
    target.z += share * array[3 * i + 2];
  }
  return target;
}

// Collects a surface with the joints that carry it. Points are in metres.
export function surface() {
  const position = [], normal = [], uv = [], color = [], joints = [], weights = [], index = [];
  return {
    index,
    get size() { return position.length / 3; },
    add(p, n, skin, [u, v] = [0, 0], shade = null) {
      position.push(p.x, p.y, p.z);
      normal.push(n.x, n.y, n.z);
      uv.push(u, v);
      if (shade) color.push(...shade);
      for (let j = 0; j < 4; j++) {
        joints.push(skin[j]?.[0] ?? 0);
        weights.push(skin[j]?.[1] ?? 0);
      }
      return position.length / 3 - 1;
    },
    // Rows of vertices that begin at `from`, joined by triangles.
    grid(from, rows, columns, { closed = false, flip = false } = {}) {
      for (let i = 0; i + 1 < rows; i++) for (let j = 0; j < columns - (closed ? 0 : 1); j++) {
        const a = from + i * columns + j, b = from + i * columns + (j + 1) % columns, c = a + columns, d = b + columns;
        index.push(...flip ? [a, c, b, b, c, d] : [a, b, c, b, d, c]);
      }
    },
    build({ smooth = false } = {}) {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
      geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
      geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
      if (color.length) geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3 * color.length / position.length));
      geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
      geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(weights), 4));
      geometry.setIndex(index);
      if (smooth) geometry.computeVertexNormals();
      return geometry;
    },
  };
}

// Add a surface to the figure as one draw that moves with its joints. In the
// place of a look it takes the material of another mesh.
export function wear({ addMesh, own, socket }, id, name, geometry, { kind, ...look }, lod = [0, 1]) {
  const label = 'Accessory_' + id + '_' + name;
  const material = look.like ?? own(new MeshStandardMaterial({ name: label, vertexColors: Boolean(geometry.attributes.color), ...look }));
  for (const texture of new Set(Object.values(look))) if (texture?.isTexture) own(texture);
  if (kind) material.userData.finish = kind;
  const mesh = new SkinnedMesh(own(geometry), material);
  mesh.name = label + '_' + socket;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  addMesh(mesh, { lod });
  mesh.userData.contact = false;
  return mesh;
}

// A picture of `shade(u, v)`: sRGB bytes or one number for grey. `data` keeps
// the numbers as they are, for normals and roughness.
export function picture(name, width, height, shade, { data = false, repeat } = {}) {
  const pixels = new Uint8Array(4 * width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = shade((x + .5) / width, (y + .5) / height), at = 4 * (y * width + x);
    for (let k = 0; k < 3; k++) pixels[at + k] = clamp(round(value[k] ?? value), 0, 255);
    pixels[at + 3] = 255;
  }
  const map = new DataTexture(pixels, width, height);
  map.name = name;
  map.colorSpace = data ? NoColorSpace : SRGBColorSpace;
  if (repeat) {
    map.wrapS = map.wrapT = RepeatWrapping;
    map.repeat.set(...repeat);
  }
  Object.assign(map, { magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
  return map;
}

// The normals of a tile of `height(u, v)`, which repeats. `relief` is the
// height of 1 as a share of the width of the tile.
export function reliefTile(name, size, height, relief, repeat) {
  const heights = Float32Array.from({ length: size * size }, (_, i) => height((i % size + .5) / size, (floor(i / size) + .5) / size));
  const at = (x, y) => heights[mod(y, size) * size + mod(x, size)];
  return picture(name, size, size, (u, v) => {
    const x = floor(u * size), y = floor(v * size), k = .5 * relief * size;
    const a = k * (at(x - 1, y) - at(x + 1, y)), b = k * (at(x, y - 1) - at(x, y + 1)), long = hypot(a, b, 1);
    return [a, b, 1].map(n => 127.5 + 127.5 * n / long);
  }, { data: true, repeat });
}

// Smooth noise from 0 to 1. With `period` it repeats after so many units.
export function noise(seed) {
  const value = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return s - floor(s);
  };
  return (x, y = 0, px = 0, py = 0) => {
    const i = floor(x), j = floor(y), s = step(x - i, 0, 1), t = step(y - j, 0, 1), wrap = (n, p) => p ? mod(n, p) : n;
    const at = (a, b) => value(wrap(a, px), wrap(b, py));
    return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t);
  };
}
