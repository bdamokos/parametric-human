// MIT code · CC0 1.0 procedural. Dust, scuffs and rubbed rubber on a model of an
// aid, the same for the same seed.
import { BufferGeometry, Color, Float32BufferAttribute, MathUtils, Matrix4, SRGBColorSpace, Vector3 } from 'three';
import { repeating } from './aid-grain.mjs';
import { isWheel } from './aid-tyres.mjs';

const { clamp, smoothstep, lerp } = MathUtils;
const dust = new Color('#9f988c'), rubbed = new Color('#777573');
const GAIN = 4; // how much lighter than its material a scratch can be
const SIZE = 512, TILE = .256; // metres under an image
const woven = /^(piping|seam|thread|weave|sling_edge|seat_mesh|airknit|Thing_(fabric|lining))$/, padding = /^(vinyl|trim|head_pad|Thing_cushion)$/;
const rubber = /^(tyre|tread|caster_tyre|Thing_tyre)$/, scuffed = /^(plastic|motor_shell|rubber|black|Thing_(plastic|rubber))$/;

// Smooth noise from 0 to 1. `period` lets it repeat.
function noise(seed, period = 0) {
  const value = (x, y, z) => {
    if (period) { x = (x + period) % period; y = (y + period) % period; }
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed + 1, 1103515245);
    h = Math.imul(h ^ h >>> 13, 1274126177);
    return ((h ^ h >>> 16) >>> 0) / 2 ** 32;
  };
  return (x, y, z = 0) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), ease = t => t * t * (3 - 2 * t), u = ease(x - i), v = ease(y - j), w = ease(z - k);
    const row = (b, c) => lerp(value(i, b, c), value(i + 1, b, c), u), sheet = c => lerp(row(j, c), row(j + 1, c), v);
    return z === k ? sheet(k) : lerp(sheet(k), sheet(k + 1), w);
  };
}

// Smudges as roughness, and scratches as roughness and colour.
function images(wear, seed) {
  const cloud = noise(seed, 8), fine = noise(seed + 1, 32), random = noise(seed + 2), scratches = new Float32Array(SIZE * SIZE);
  for (let i = 0, count = Math.round(260 * wear); i < count; i++) {
    const [x, y, turn, long, strong] = [0, 1, 2, 3, 4].map(k => random(i, k, 7)), length = 12 + 150 * long ** 3, bend = (random(i, 5, 7) - .5) * .02;
    // Most run the same way, as a shoe or a kerb drags along.
    let a = (turn < .7 ? .5 * turn - .17 : 9 * turn), px = x * SIZE, py = y * SIZE;
    for (let t = 0; t < length; t += .5) {
      const s = (.25 + .75 * strong ** 2) * Math.sin(Math.PI * t / length) ** .6 * (.5 + .5 * fine(t / 9, i));
      const at = ((Math.floor(py) % SIZE + SIZE) % SIZE) * SIZE + (Math.floor(px) % SIZE + SIZE) % SIZE;
      scratches[at] = Math.max(scratches[at], s);
      px += .5 * Math.cos(a); py += .5 * Math.sin(a); a += bend * .5;
    }
  }
  const color = new Uint8Array(4 * SIZE * SIZE), smooth = color.slice(), rough = color.slice();
  for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i++) {
    const smudge = .6 * cloud(8 * x / SIZE, 8 * y / SIZE) + .4 * fine(32 * x / SIZE, 32 * y / SIZE), cut = scratches[i];
    const light = 1 / GAIN * (1 + (GAIN - 1) * clamp(cut * .8 + wear * .10 * smoothstep(smudge, .45, .8), 0, 1));
    const shade = 255 * (light <= .0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - .055);
    for (let k = 0; k < 4; k++) {
      color[4 * i + k] = k === 3 ? 255 : shade;
      smooth[4 * i + k] = k === 3 ? 255 : 255 * clamp(.72 + .6 * wear * (smudge - .45), 0, 1);
      rough[4 * i + k] = k === 3 ? 255 : 255 * clamp(.72 + .9 * wear * (smudge - .45) + .25 * cut, 0, 1);
    }
  }
  const maps = { color: repeating(color, SIZE, TILE), smooth: repeating(smooth, SIZE, TILE), rough: repeating(rough, SIZE, TILE) };
  maps.color.colorSpace = SRGBColorSpace;
  return maps;
}

// How much dust lies on a point, from 0 to 1, by where it is on the aid.
function onWheel(kind, x, r, shape, spots) {
  const s = (r - shape.rim) / (shape.radius - shape.rim);
  if (!rubber.test(kind)) return .02 + .16 * spots * spots;
  if (r > shape.radius - .0012 - .10 * x * x / shape.wide) return [.22 + .30 * spots, rubbed];
  if (s > .80) return .22 + .55 * spots;
  return .02 + .20 * spots * spots + .12 * smoothstep(s, .5, .9);
}
function onFrame(kind, y, up, spots) {
  const low = Math.exp(-Math.max(0, y) / .16);
  return (.22 * low + (up > .5 ? .16 * smoothstep(up, .5, 1) : 0)) * (.1 + 1.3 * spots * spots) * (woven.test(kind) || padding.test(kind) ? .35 : 1);
}

function paint(mesh, root, wheel, shape, wear, spots) {
  const { attributes: { position, normal } } = mesh.geometry, kind = mesh.material.name, base = mesh.material.color, colors = new Float32Array(3 * position.count);
  const place = new Matrix4(), p = new Vector3(), n = new Vector3();
  for (let o = mesh; o !== (wheel ?? root); o = o.parent) { o.updateMatrix(); place.premultiply(o.matrix); }
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(place);
    n.fromBufferAttribute(normal, i).transformDirection(place);
    const patch = smoothstep(.6 * spots(p.x * 14, p.y * 14, p.z * 14) + .4 * spots(p.x * 70, p.y * 70, p.z * 70), .25, .75);
    const found = wheel ? onWheel(kind, p.x, Math.hypot(p.y, p.z), shape, patch) : onFrame(kind, p.y, n.y, patch);
    const [much, tint] = [found].flat(), a = clamp(much * wear, 0, .9), to = tint ?? dust;
    for (const [k, c] of ['r', 'g', 'b'].entries()) colors[3 * i + k] = 1 - a + a * to[c] / Math.max(base[c], .004);
  }
  return new Float32BufferAttribute(colors, 3);
}

function size(wheel) {
  const shape = { radius: 0, rim: Infinity, wide: 0 };
  wheel.traverse(o => {
    if (!o.isMesh || !rubber.test(o.material.name)) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getY(i), p.getZ(i));
      shape.radius = Math.max(shape.radius, r); shape.rim = Math.min(shape.rim, r); shape.wide = Math.max(shape.wide, Math.abs(p.getX(i)));
    }
  });
  return shape;
}

const clean = new WeakMap(); // the geometry and material of a mesh as it left the factory

// `wear` runs from 0, as in a showroom, to 1, after years in the street. Works
// for the light models and for built ones, and starts afresh each time.
export function wearAid(root, { wear = .35, seed = 1 } = {}) {
  if (!(wear >= 0 && wear <= 1)) throw new RangeError('wear should be from 0 to 1; it is ' + wear);
  root.userData.worn?.forEach(o => o.dispose());
  const worn = root.userData.worn = [], meshes = [], materials = new Map(), shapes = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    if (clean.has(o)) Object.assign(o, clean.get(o));
    clean.set(o, { geometry: o.geometry, material: o.material });
    if (!o.material.transparent && !o.material.emissive?.getHex()) meshes.push(o);
  });
  if (!wear) return root;
  const spots = noise(seed + 3), maps = meshes.some(o => o.geometry.attributes.uv) ? images(wear, seed) : {};
  worn.push(...Object.values(maps));
  for (const mesh of meshes) {
    let wheel = null, foot = false;
    for (let o = mesh; o && o !== root; o = o.parent) { if (isWheel(o.name)) wheel = o; foot ||= /^footplate/.test(o.name); }
    if (wheel && !shapes.has(wheel)) shapes.set(wheel, size(wheel));
    const { geometry, material } = mesh, mapped = Boolean(geometry.attributes.uv) && !woven.test(material.name), hit = mapped && scuffed.test(material.name) && (wheel || foot || /rubber$/.test(material.name));
    const g = mesh.geometry = new BufferGeometry();
    Object.assign(g.attributes, geometry.attributes);
    g.setIndex(geometry.index).userData = geometry.userData;
    g.setAttribute('color', paint(mesh, root, wheel, shapes.get(wheel), wear, spots));
    const key = material.uuid + mapped + hit;
    if (!materials.has(key)) {
      const m = material.clone();
      m.vertexColors = true;
      if (m.clearcoat) m.clearcoatRoughness = Math.min(1, m.clearcoatRoughness + .12 * wear);
      if (mapped) {
        m.roughness = Math.min(1, m.roughness / .72);
        m.roughnessMap = hit ? maps.rough : maps.smooth;
        if (hit && !m.map) { m.map = maps.color; m.color.multiplyScalar(GAIN); }
      }
      materials.set(key, m);
      worn.push(m);
    }
    mesh.material = materials.get(key);
    worn.push(g);
  }
  return root;
}
