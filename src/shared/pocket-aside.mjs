// What hangs over a pocket makes way for the arm. An open front is swept back
// and catches behind the wrist, a closed hem rides up on it. Both are worked
// out once in the pattern, where the wrist has a fixed place, and go along with
// the garment from there.
import { MathUtils } from 'three';
import { faceNormals, pocketsOf } from './pocket-cloth.mjs';

const { clamp, smoothstep } = MathUtils;
const { PI, abs, atan2, cos, hypot, max, min, sign, sin, sqrt } = Math;
const hung = new WeakMap(), closed = new WeakMap();
const bell = x => Math.exp(-x * x);

// A garment that hangs below the waist: level, mesh, faces (how many entries of
// the index belong to the outer cloth), belt, length, centre (the depth of the
// middle of the body), open (whether the front parts below the waist), joined
// (how far down it is closed in the middle) and quarters, the stitches of the
// two fronts: four numbers each, first the index and the way it opens. Cloth
// that no pattern of the layers knows brings its own: rest, the places of its
// stitches, trunk, which of them hang from the waist, and hold, which takes the
// cloth in the hand and lays it when its turn comes.
export function hangOver(figure, cover) {
  if (!hung.has(figure)) hung.set(figure, []);
  hung.get(figure).push(cover);
}

export const hangingOf = figure => hung.get(figure) ?? [];

// Workwear that lies over the pockets of all other clothes, by its id: an apron or a
// lab coat, which does not make way for an arm even when it is open. A hand gets into
// none of those pockets. Returns what takes it off again.
export function closeOver(figure, id) {
  if (!closed.has(figure)) closed.set(figure, new Set());
  closed.get(figure).add(id);
  return () => { closed.get(figure).delete(id); };
}

export function noPocket(figure, side) {
  const [id] = closed.get(figure) ?? [], beneath = id && pocketsOf(figure).some(p => p.side === side[0] || p.side === 'both');
  return new RangeError(beneath ? `The ${id} covers the pocket for the ${side} hand` : `These clothes have no pocket for the ${side} hand`);
}

const lowest = pocket => min(...pocket.mouth.map(p => p[1])), middle = ({ mouth }) => mouth[mouth.length >> 1][1];
// Room a closed hem can give.
const most = .13;

export const coversOf = (figure, pocket) => pocket.slot !== 'bottom' ? [] : hangingOf(figure)
  .filter(({ level, belt, length }) => level === pocket.level && belt - length < middle(pocket) + .055);

// A long closed coat leaves no way to a pocket below it.
export const reachable = (figure, pocket) => !closed.get(figure)?.size && coversOf(figure, pocket)
  .every(({ open, belt, length }) => open || lowest(pocket) + .05 - (belt - length) < most);

const tau = 2 * PI, columns = 180, rowsPer = .01;
export function asideCloth({ mesh, faces, belt, length, centre, open, joined, quarters, rest, trunk }, way, { origin, points }, cut) {
  const { position, normal } = mesh.geometry.attributes, base = rest ?? cut.get(mesh), { array: index } = mesh.geometry.userData.sewnIndex ?? mesh.geometry.index;
  const count = position.count, angle = new Float32Array(count), radius = new Float32Array(count), front = new Int8Array(count);
  for (let i = 0; i < count; i++) {
    const x = way * base[3 * i], z = base[3 * i + 2] - centre;
    angle[i] = atan2(x, z);
    radius[i] = hypot(x, z);
    front[i] = angle[i] > 0 ? 1 : -1;
  }
  for (let k = 0; k < (quarters?.length ?? 0); k += 4) if (quarters[k + 1]) front[quarters[k]] = way * sign(quarters[k + 1]);
  // The outer face of the garment as a radius over the angle and the height.
  const rows = Math.ceil((length + .06) / rowsPer), skin = new Float32Array(columns * rows);
  const cell = (a, y) => [clamp((a / tau + .5) * columns, 0, columns - 1.001), clamp((belt + .03 - y) / rowsPer, 0, rows - 1.001)];
  for (let k = 0; k < faces; k += 3) {
    const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
    if (trunk && !(trunk[a] && trunk[b] && trunk[c])) continue;
    // What is sewn in above the waist does not count.
    if (abs(angle[a] - angle[b]) > 1 || abs(angle[a] - angle[c]) > 1 || max(base[3 * a + 1], base[3 * b + 1], base[3 * c + 1]) > belt + 1e-3) continue;
    for (let u = 0; u <= 6; u++) for (let v = 0; v <= 6 - u; v++) {
      const s = u / 6, t = v / 6, w = 1 - s - t, [i, j] = cell(s * angle[a] + t * angle[b] + w * angle[c], s * base[3 * a + 1] + t * base[3 * b + 1] + w * base[3 * c + 1]);
      const n = (i | 0) * rows + (j | 0);
      skin[n] = max(skin[n], s * radius[a] + t * radius[b] + w * radius[c]);
    }
  }
  // Fill what the triangles missed, then take the steps off.
  for (let i = 0; i < columns; i++) for (let j = 1; j < rows; j++) skin[i * rows + j] ||= skin[i * rows + j - 1];
  for (let i = 0; i < columns; i++) for (let j = rows - 2; j >= 0; j--) skin[i * rows + j] ||= skin[i * rows + j + 1];
  for (let j = 0; j < rows; j++) for (let i = 1; i < columns; i++) skin[i * rows + j] ||= skin[(i - 1) * rows + j];
  for (let pass = 0; pass < 3; pass++) {
    const old = skin.slice(), at = (i, j) => old[clamp(i, 0, columns - 1) * rows + clamp(j, 0, rows - 1)];
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) skin[i * rows + j] = (2 * at(i, j) + at(i - 1, j) + at(i + 1, j) + at(i, j - 1) + at(i, j + 1)) / 6;
  }
  function face(a, y) {
    const [i, j] = cell(a, y), u = i % 1, v = j % 1, k = (i | 0) * rows + (j | 0);
    return (1 - u) * ((1 - v) * skin[k] + v * skin[k + 1]) + u * ((1 - v) * skin[k + rows] + v * skin[k + rows + 1]);
  }

  // The wrist on the same map: its middle and its rear side.
  let rear = -Infinity, wrist = 0, near = 0;
  for (let k = 0; k < points.length; k += 3) {
    if (abs(points[k + 1] - origin.y) > .02) continue;
    const a = atan2(way * points[k], points[k + 2] - centre);
    rear = max(rear, a);
    wrist += a;
    near++;
  }
  wrist = near ? .4 * wrist / near + .6 * rear : 0;

  // How much of the way each stitch goes along with the wrist, not the leg.
  const held = new Float32Array(count), moved = base.slice(), hook = origin.y + .012, last = min(PI - .1, rear + 1.75);
  // The edge starts where the fronts part.
  const sweep = max(0, rear - .10);
  function swept(i) {
    const a = angle[i], y = base[3 * i + 1], u = clamp(a / last, 0, 1);
    // Below the last button in the middle, from the waist at the side.
    const top = belt - joined * (1 - u) ** 3, d = top - y, drop = max(.03, top - hook);
    if (front[i] < 0 || a > last || d <= 0) return;
    const far = sweep * (1 - u) ** 1.5, travel = .16 * far, stretch = hypot(1, travel / drop);
    // The way to the wrist and down again is longer than straight down.
    const h = d < stretch * drop ? d / stretch : d - (stretch - 1) * drop, t = min(1, h / drop), s = sin(PI / 2 * t ** 1.45);
    const to = a + far * s, tight = 1 - s * sweep * 1.5 * sqrt(1 - u) / last;
    // The cloth that this gathers stands up in folds, flat under the wrist.
    const full = .011 * min(1, sqrt(max(0, 1 / max(.2, tight) - 1))) * (1 - .6 * bell((h - drop) / .05) * bell((to - rear) / .3));
    held[i] = s * min(1, 1.6 * (1 - u));
    // Room for the edge of the pocket beneath.
    const fold = full * (.5 - .5 * cos(tau * a / .34)) + .006 * s * bell((to - rear) / .5);
    return [to, top - h, radius[i] - face(a, y) + fold];
  }
  function hitched(i) {
    const a = angle[i], y = base[3 * i + 1], v = clamp((belt - y) / length, 0, 1);
    const share = bell((a - wrist) / .62), lift = max(0, origin.y + .058 - (belt - length)) * share;
    if (!v || lift < 1e-4) return;
    held[i] = share * v;
    const t = v ** 1.4, ridges = .5 - .5 * cos(tau * 2.5 * v);
    return [a, y + lift * t, radius[i] - face(a, y) + .16 * lift * ridges * smoothstep(v, 0, .3)];
  }
  for (let i = 0; i < count; i++) {
    const to = !trunk || trunk[i] ? (open ? swept : hitched)(i) : null;
    if (!to) continue;
    const r = face(to[0], to[1]) + to[2];
    moved[3 * i] = way * r * sin(to[0]);
    moved[3 * i + 1] = to[1];
    moved[3 * i + 2] = centre + r * cos(to[0]);
  }
  const ids = [], shift = [], tilt = [], before = faceNormals(base, index, count), after = faceNormals(moved, index, count);
  for (let i = 0; i < count; i++) {
    const k = 3 * i;
    if (![0, 1, 2].some(c => abs(moved[k + c] - base[k + c]) > 1e-5 || abs(after[k + c] - before[k + c]) > 1e-3)) continue;
    ids.push(k);
    for (let c = 0; c < 3; c++) { shift.push(moved[k + c] - base[k + c]); tilt.push(after[k + c] - before[k + c]); }
  }
  const at = Uint32Array.from(ids), by = Float32Array.from(shift), turn = Float32Array.from(tilt), hold = Float32Array.from(ids, k => held[k / 3]);
  const saved = new Float32Array(by.length), shaded = new Float32Array(by.length);
  let laid = false;
  return {
    mesh, at, by,
    // `wrist` is how far the wrist has gone from its place in the pattern, and
    // `much` how far the cloth has made way.
    lay(wrist, much = 1) {
      if (laid) return;
      laid = true;
      const p = position.array, l = normal.array;
      for (let n = 0, k = 0; n < at.length; n++, k += 3) {
        const i = at[n];
        saved[k] = p[i]; saved[k + 1] = p[i + 1]; saved[k + 2] = p[i + 2];
        shaded[k] = l[i]; shaded[k + 1] = l[i + 1]; shaded[k + 2] = l[i + 2];
        const h = much * hold[n], own = 1 - h;
        p[i] = base[i] + own * (p[i] - base[i]) + much * by[k] + h * wrist.x;
        p[i + 1] = base[i + 1] + own * (p[i + 1] - base[i + 1]) + much * by[k + 1] + h * wrist.y;
        p[i + 2] = base[i + 2] + own * (p[i + 2] - base[i + 2]) + much * by[k + 2] + h * wrist.z;
        const x = l[i] + much * turn[k], y = l[i + 1] + much * turn[k + 1], z = l[i + 2] + much * turn[k + 2], s = 1 / (sqrt(x * x + y * y + z * z) || 1);
        l[i] = s * x; l[i + 1] = s * y; l[i + 2] = s * z;
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
    lift() {
      if (!laid) return;
      laid = false;
      for (let n = 0, k = 0; n < at.length; n++, k += 3) for (let c = 0; c < 3; c++) {
        position.array[at[n] + c] = saved[k + c];
        normal.array[at[n] + c] = shaded[k + c];
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}
