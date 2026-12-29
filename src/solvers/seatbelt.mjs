// A three-point belt over whoever sits there, whatever they wear. The band is as
// short as the body lets it be, so it finds its own way: over the middle of the
// collarbone, down between or over the breasts, and low across the pelvis. It lies
// on the outermost layer and spans hollows. Metres. Method: docs/vehicles.md.
import { Vector3 } from 'three';
import { contactSurfaces, drapes, simpleSurfaces } from '../shared/cloth.mjs';
import { hand } from '../shared/vehicle.mjs';
import { kindOf } from '../shared/worn-surface.mjs';
import { liftBelt, pressBelt, shoulderRadius } from './seatbelt-cloth.mjs';

const at = b => b.getWorldPosition(new Vector3());
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// Clearance above the compressed surface.
const OFF = .0016;
const SAG = .012;
// Columns across the band, and stations along it after the last refinement.
const ACROSS = [-1, -.5, 0, .5, 1], ALONG = { shoulder: 8, lap: 6 }, ROUNDS = 4, ROWS = { shoulder: 101, lap: 81 };
const CELL = .03, REACH = .42;

// The triangles of skin and clothes on trunk, shoulders and thighs as they are
// posed now, sorted into cells. A ray asks for the last one it goes through.
export function outermost({ skeleton }) {
  const skip = skeleton.bones.map(b => /^(lowerarm|hand|thumb|index|middle|ring|pinky|head|foot|ball|calf)/.test(b.name)), arm = skeleton.bones.map(b => /^upperarm/.test(b.name)), corners = [], p = new Vector3();
  // The arms move in front of the band, so only their root counts as shoulder.
  const roots = ['l', 'r'].map(s => at(skeleton.bones.find(b => b.name === `upperarm_${s}`))), root = shoulderRadius(...roots);
  const surfaces = drapes.get(skeleton)?.level() ? simpleSurfaces : contactSurfaces;
  for (const mesh of surfaces.get(skeleton) ?? []) {
    const kind = kindOf(mesh), { geometry } = mesh, { position, skinIndex, skinWeight } = geometry.attributes;
    if (kind !== 'skin' && kind !== 'cloth' || mesh.skeleton !== skeleton) continue;
    const points = new Float64Array(3 * position.count), out = new Uint8Array(position.count);
    for (let i = 0; i < position.count; i++) {
      let share = 0, upper = 0;
      for (let j = 0; j < 4; j++) { const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j); if (skip[b]) share += w; if (arm[b]) upper += w; }
      if (out[i] = share > .3) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(points, 3 * i);
      out[i] = upper + share > .4 && roots.every(r => r.distanceTo(p) > root);
    }
    const count = (geometry.index ?? position).count, index = geometry.index?.array;
    for (let k = 0; k < count; k += 3) {
      const [a, b, c] = index ? [index[k], index[k + 1], index[k + 2]] : [k, k + 1, k + 2];
      if (out[a] || out[b] || out[c]) continue;
      for (const i of [a, b, c]) corners.push(points[3 * i], points[3 * i + 1], points[3 * i + 2]);
    }
  }
  const T = Float64Array.from(corners), cells = new Map(), seen = new Int32Array(T.length / 9), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512, cell = v => Math.floor(v / CELL);
  for (let n = 0; n < seen.length; n++) {
    const o = 9 * n, low = [0, 1, 2].map(k => cell(Math.min(T[o + k], T[o + 3 + k], T[o + 6 + k]))), high = [0, 1, 2].map(k => cell(Math.max(T[o + k], T[o + 3 + k], T[o + 6 + k])));
    for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) { const id = key(x, y, z), list = cells.get(id); if (list) list.push(n); else cells.set(id, [n]); }
  }
  let query = 0;
  // How far along the ray the last surface is, or -1. With a `gap`, what the ray
  // enters after more air than that is another part of the body: a thigh below the chest, a sleeve.
  const ray = (from, way, gap = Infinity) => {
    const hits = [];
    query++;
    // Visit every cell crossed, even a sliver at a corner. A fixed step
    // can miss the whole of a placket or a hem that ends in that cell.
    let x = cell(from.x), y = cell(from.y), z = cell(from.z);
    const dx = Math.sign(way.x), dy = Math.sign(way.y), dz = Math.sign(way.z);
    const step = (o, d, i) => d ? ((i + (d > 0)) * CELL - o) / d : Infinity;
    let tx = step(from.x, way.x, x), ty = step(from.y, way.y, y), tz = step(from.z, way.z, z);
    for (let s = 0; s <= REACH;) {
      const id = key(x, y, z);
      s = Math.min(tx, ty, tz);
      if (s === tx) { x += dx; tx += CELL / Math.abs(way.x); }
      if (s === ty) { y += dy; ty += CELL / Math.abs(way.y); }
      if (s === tz) { z += dz; tz += CELL / Math.abs(way.z); }
      for (const n of cells.get(id) ?? []) {
        if (seen[n] === query) continue;
        seen[n] = query;
        const o = 9 * n, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
        const hx = way.y * vz - way.z * vy, hy = way.z * vx - way.x * vz, hz = way.x * vy - way.y * vx, det = ux * hx + uy * hy + uz * hz;
        if (Math.abs(det) < 1e-14) continue;
        const sx = from.x - T[o], sy = from.y - T[o + 1], sz = from.z - T[o + 2], a = (sx * hx + sy * hy + sz * hz) / det;
        if (a < -1e-6 || a > 1 + 1e-6) continue;
        const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, b = (way.x * qx + way.y * qy + way.z * qz) / det;
        if (b < -1e-6 || a + b > 1 + 1e-6) continue;
        const t = (vx * qx + vy * qy + vz * qz) / det;
        if (t >= 0 && t <= REACH) hits.push({ t, enters: det > 0 });
      }
    }
    if (!hits.length) return -1;
    hits.sort((a, b) => a.t - b.t);
    const next = hits.findIndex(({ t, enters }, i) => enters && t - (i && hits[i - 1].t) > gap);
    return next ? hits.at(next < 0 ? -1 : next - 1).t : -1;
  };
  // The last clearance check works on the actual triangular faces of the
  // band. Reuse the same grid to find cloth close to each face.
  ray.near = (a, b, c, visit) => {
    const low = (u, v, w) => cell(Math.min(u, v, w) - OFF), high = (u, v, w) => cell(Math.max(u, v, w) + OFF);
    const x1 = high(a.x, b.x, c.x), y1 = high(a.y, b.y, c.y), z1 = high(a.z, b.z, c.z);
    query++;
    for (let x = low(a.x, b.x, c.x); x <= x1; x++) for (let y = low(a.y, b.y, c.y); y <= y1; y++) for (let z = low(a.z, b.z, c.z); z <= z1; z++) {
      for (const n of cells.get(key(x, y, z)) ?? []) {
        if (seen[n] === query) continue;
        seen[n] = query;
        visit(T, 9 * n);
      }
    }
  };
  return ray;
}

// Lines through the middle of the body. Whatever lies further out than they do, in
// the direction from the nearest of them, is outside.
function coreOf({ bones }) {
  const [hl, hr, kl, kr, waist, chest, neck, al, ar] = ['thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'spine_02', 'spine_03', 'neck_01', 'upperarm_l', 'upperarm_r'].map(n => at(bones[n]));
  const hips = hl.clone().lerp(hr, .5), up = neck.clone().sub(waist).normalize(), left = al.clone().sub(ar).normalize(), front = left.clone().cross(up).normalize(), size = neck.distanceTo(hips) / .52;
  waist.addScaledVector(front, .06 * size); chest.addScaledVector(front, .045 * size);
  const root = neck.clone().addScaledVector(front, .01 * size).addScaledVector(up, -.05 * size), tip = p => p.clone().addScaledVector(up, -.045 * size).lerp(root, .12);
  const lines = [[hl, hr], [hl, kl], [hr, kr], [hips.clone().addScaledVector(up, .03 * size), waist], [waist, chest], [chest, root], [root, tip(al)], [root, tip(ar)]].map(([a, b]) => ({ a, d: b.clone().sub(a), dd: b.distanceToSquared(a) }));
  const near = new Vector3(), spot = new Vector3(), core = { gap: .06, front, up, left, size, hips, neck, chest, shoulders: { left: al, right: ar }, from(p) {
    // At the armpit the chest takes over from the shoulder. Otherwise
    // a ray from a raised arm can run down the coat to the lap, reporting
    // the thigh as cloth protruding through the diagonal.
    const shoulder = clamp((near.subVectors(p, neck).dot(up) / size + .22) / .11, 0, 1);
    let least = Infinity;
    for (const { a, d, dd } of lines) {
      const t = clamp(near.subVectors(p, a).dot(d) / dd, 0, a === root ? shoulder : 1);
      near.copy(a).addScaledVector(d, t);
      const far = near.distanceToSquared(p);
      if (far < least) { least = far; spot.copy(near); }
    }
    const way = p.clone().sub(spot), far = way.length();
    return { from: spot.clone(), way: far > 1e-6 ? way.divideScalar(far) : front.clone(), far };
  } };
  // Round the pelvis the way out is ahead and up between the thighs and the belly,
  // and sideways at the hips. `down` is how a lap belt slides into that crease.
  const ahead = new Vector3(0, .64, .77), down = new Vector3(0, -.77, .64), wide = hl.distanceTo(hr) / 2;
  core.lap = { ...core, gap: Infinity, down, low: -.03 * size, from(p) {
    const x = p.x - hips.x, w = clamp((Math.abs(x) - 1.05 * wide) / (1.3 * wide), 0, 1), side = w * w * (3 - 2 * w), way = ahead.clone().multiplyScalar(1 - side).add(new Vector3(Math.sign(x) * side, 0, 0)).normalize(), far = p.clone().sub(hips).dot(way);
    return { from: p.clone().addScaledVector(way, -far), way, far };
  } };
  return core;
}

// How far a point has to come out along the way from the core, and that way.
function lifted(core, ray, p) {
  const { from, way, far } = core.from(p), out = ray(from, way, core.gap);
  return { way, by: out < 0 ? -1 : out + OFF - far };
}

// A string from the first point to the last, pulled tight over the body. A lap
// belt also slides down into the crease of the hips.
function tighten(core, ray, points, rounds, passes) {
  let line = points.map(p => p.clone());
  for (let round = 0; round < rounds; round++) {
    if (round) line = line.flatMap((p, i) => i ? [line[i - 1].clone().lerp(p, .5), p] : [p]);
    for (let pass = 0; pass < passes; pass++) for (let odd = 1; odd <= 2; odd++) {
      if (pass < passes - 2) core.keep?.(line);
      for (let i = odd; i < line.length - 1; i += 2) {
        const p = line[i].lerp(line[i - 1].clone().lerp(line[i + 1], .5), .9);
        if (core.down) p.addScaledVector(core.down, clamp(core.low - p.clone().sub(core.hips).dot(core.down), 0, SAG / 2 ** round));
        const { way, by } = lifted(core, ray, p);
        if (by > 0) p.addScaledVector(way, by);
      }
    }
  }
  return line;
}
// Even steps along a line.
function evenly(line, count) {
  const long = [0];
  for (let i = 1; i < line.length; i++) long.push(long[i - 1] + line[i].distanceTo(line[i - 1]));
  return Array.from({ length: count }, (_, k) => { const s = long.at(-1) * k / (count - 1); let i = long.findIndex(l => l >= s - 1e-12); i = Math.max(1, i); return line[i - 1].clone().lerp(line[i], clamp((s - long[i - 1]) / (long[i] - long[i - 1] || 1), 0, 1)); });
}
const soften = (list, times) => { for (let n = 0; n < times; n++) list = list.map((v, i) => i && i < list.length - 1 ? (list[i - 1] + 2 * v + list[i + 1]) / 4 : v); return list; };
const softly = (list, times) => { for (let n = 0; n < times; n++) list = list.map((v, i) => i && i < list.length - 1 ? list[i - 1].clone().add(list[i + 1]).addScaledVector(v, 2).normalize() : v); return list; };

// A fold can pass between every pair of sample points. Clip its triangle
// to the prism over a face of the band. The highest point of the overlap
// is a corner of the clipped polygon, even on a narrow seam.
function protrusion(ray, a, b, c, out) {
  const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const edges = [a, b, c].map((p, i, face) => {
    const inward = normal.clone().cross(face[(i + 1) % 3].clone().sub(p));
    return { inward, start: p.dot(inward) };
  });
  if (normal.dot(out) < 0) normal.negate();
  const base = normal.dot(a), points = [new Vector3(), new Vector3(), new Vector3()];
  let rise = -Infinity;
  ray.near(a, b, c, (triangles, offset) => {
    for (let j = 0; j < 3; j++) points[j].fromArray(triangles, offset + 3 * j);
    if (points.every(p => p.dot(normal) < base - OFF)) return;
    let polygon = points;
    for (const { inward, start } of edges) {
      let u = polygon.at(-1), du = u.dot(inward) - start;
      const next = [];
      for (const v of polygon) {
        const dv = v.dot(inward) - start;
        if ((du >= 0) !== (dv >= 0)) next.push(u.clone().lerp(v, du / (du - dv)));
        if (dv >= 0) next.push(v);
        u = v; du = dv;
      }
      if (!next.length) return;
      polygon = next;
    }
    // A separate surface above the strap (a sleeve, for instance) exerts
    // no outward pressure. Only a fold meeting the webbing can raise it.
    if (polygon.every(p => p.dot(normal) > base + OFF)) return;
    for (const p of polygon) rise = Math.max(rise, p.dot(normal) - base);
  });
  return rise;
}

function clearance(ray, rows, normals) {
  const lift = rows.map(() => 0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i], b = rows[i + 1];
    for (let j = 0; j < a.length - 1; j++) {
      const by = Math.max(protrusion(ray, a[j], a[j + 1], b[j + 1], normals[i]), protrusion(ray, a[j], b[j + 1], b[j], normals[i]));
      lift[i] = Math.max(lift[i], by + OFF);
      lift[i + 1] = Math.max(lift[i + 1], by + OFF);
    }
  }
  return lift;
}

// Lays a flat band of a `width` along a tight string. It leans across the way so
// that it rests on what stands out most, and no point of the body comes through.
function band(core, ray, line, width, count, ends) {
  const mid = evenly(line, count), last = count - 1;
  // The string can turn on a single seam. Round that turn over a few
  // centimetres before finding the facing and clearance of the full band.
  for (let pass = 0; pass < 12; pass++) for (let i = 1; i < last; i++) {
    mid[i].lerp(mid[i - 1].clone().lerp(mid[i + 1], .5), .64);
  }
  const way = mid.map((_, i) => mid[Math.min(last, i + 1)].clone().sub(mid[Math.max(0, i - 1)]).normalize());
  let out = mid.map((p, i) => { const { way: n, by } = lifted(core, ray, p); return { n: n.projectOnPlane(way[i]).normalize(), on: by > -.02 }; });
  // Where the band hangs free it turns evenly from one end to the other.
  const faces = out.map(({ n }) => n);
  ends.forEach((n, e) => { if (!n) return; const step = e ? -1 : 1, first = e ? last : 0; let i = first; while (i >= 0 && i <= last && !out[i].on) i += step; const span = Math.abs(i - first); for (let j = 0; j < span; j++) { const u = j / span, m = first + step * j, w = u * u * (3 - 2 * u); faces[m] = n.clone().lerp(faces[clamp(i, 0, last)], w).projectOnPlane(way[m]).normalize(); } });
  const normals = softly(faces, 6).map((n, i) => n.projectOnPlane(way[i]).normalize());
  const need = mid.map((p, i) => {
    const across = way[i].clone().cross(normals[i]), rises = ACROSS.map(s => { const q = p.clone().addScaledVector(across, s * width / 2), { way: n, by } = lifted(core, ray, q); return by < -.05 ? -1 : by * Math.max(.35, n.dot(normals[i])); });
    let best = { cost: Infinity };
    for (let lean = -.45; lean <= .4501; lean += .05) { const rise = Math.max(...rises.map((r, j) => r - lean * ACROSS[j] * width / 2)), cost = Math.max(0, rise) + .004 * lean * lean; if (cost < best.cost) best = { cost, lean, rise: Math.max(0, rise) }; }
    return { across, ...best };
  });
  // The rise of the neighbours as well, so that the band stays smooth and clear.
  const lean = soften(need.map(n => n.lean), 6), high = need.map((n, i) => Math.max(...[-1, 0, 1].map(d => { const m = need[clamp(i + d, 0, last)]; return m.rise + Math.abs(m.lean - lean[clamp(i + d, 0, last)]) * width / 2; }))), rise = soften(high.map((_, i) => Math.max(...[-1, 0, 1].map(d => high[clamp(i + d, 0, last)]))), 3);
  rise[0] = rise[last] = 0;
  const rows = mid.map((p, i) => ACROSS.map(s => p.clone().addScaledVector(need[i].across, s * width / 2).addScaledVector(normals[i], rise[i] + lean[i] * s * width / 2)));
  // Lift a whole row at a time so a button does not pull a point out
  // of the webbing. Spread the pressure into the neighbouring rows.
  for (let pass = 0; pass < 12; pass++) {
    const lift = clearance(ray, rows, normals);
    if (!lift.some(h => h > .0001)) break;
    for (let i = 1; i < last; i++) {
      const by = Math.max(lift[i], .6 * lift[i - 1], .6 * lift[i + 1]);
      if (by > 0) for (const p of rows[i]) p.addScaledVector(normals[i], by);
    }
  }
  return { rows, normals };
}

// Buckles the belt on for a seated driver. `lay()` lays it on the body and the
// clothes as they are at this moment, in the frame of the car.
export function fitSeatbelt(driver) {
  const { human, car } = driver, k = hand(car), { belt } = car, flip = ([x, y, z]) => new Vector3(k * x, y, z), guide = flip(belt.guide), anchor = flip(belt.anchor), buckle = flip(belt.buckle), slot = new Vector3(0, .93, .36).normalize(), end = buckle.clone().addScaledVector(slot, .041);
  function lay() {
    liftBelt(human);
    human.root.updateMatrixWorld(true);
    let ray = outermost(human);
    const core = coreOf(human), { front, up, size, hips, neck, chest, shoulders } = core, near = shoulders[k > 0 ? 'left' : 'right'];
    // It stays above the shoulder and inside the arm, wherever that goes: how far
    // ahead of the neck, by how much of the way to the joint, and how far down.
    const outwards = near.clone().sub(neck).projectOnPlane(front), wide = outwards.length(), aside = outwards.projectOnPlane(up).normalize(), drop = near.clone().sub(neck).dot(up) / near.clone().sub(neck).dot(aside);
    core.keep = line => {
      // Guide the strap across the collarbone towards the breastbone.
      // As the elbow rises and falls, the strap must not switch from
      // one side of the lapel to the other. Let go below the shoulder.
      for (let i = 1; i < line.length - 1; i++) {
        const d = line[i].clone().sub(neck), high = d.dot(up), deep = d.dot(front);
        const hold = clamp((high / size + .235) / .13, 0, 1) * clamp((deep / size + .14) / .1, 0, 1);
        const across = .65 * wide - .54 * deep + .39 * high;
        line[i].addScaledVector(aside, (across - d.dot(aside)) * hold / 3);
      }
      for (const [deep, share, under] of [[-.03, .75, 0], [.03, .69, .05], [.08, .63, .13]]) {
        const ahead = p => p.clone().sub(neck).dot(front) - deep * size, i = line.findIndex((p, i) => i && ahead(p) >= 0);
        // With the trunk turned the pillar is ahead of the shoulder, and nothing holds the belt back.
        if (i < 1 || ahead(line[0]) >= 0) continue;
        const [a, b] = [ahead(line[i - 1]), ahead(line[i])], d = line[i - 1].clone().lerp(line[i], a / (a - b)).sub(neck);
        const far = d.dot(aside), across = Math.min(far, share * wide);
        const out = across - far, low = Math.max(0, drop * across - under * size - d.dot(up));
        for (const j of [i - 1, i]) if (j && j < line.length - 1) line[j].addScaledVector(aside, out).addScaledVector(up, low);
      }
    };
    // A first guess round the outside, then the string pulls itself in.
    const over = neck.clone().lerp(near, .5).addScaledVector(up, .06 * size).addScaledVector(front, .02 * size), breast = chest.clone().addScaledVector(front, .19 * size), waist = hips.clone().lerp(chest, .3).addScaledVector(front, .24 * size).addScaledVector(core.left, -k * .1 * size);
    const start = evenly([guide, over, breast, waist, end], ALONG.shoulder + 1);
    const crease = hips.clone().addScaledVector(up, .075 * size).addScaledVector(front, .16 * size), low = evenly([end, hips.clone().lerp(end, .7).setY(crease.y).addScaledVector(front, .12), crease, hips.clone().lerp(anchor, .7).setY(crease.y).addScaledVector(front, .12), anchor], ALONG.lap + 1);
    // Find the narrow tracks under tension, then settle the full width on
    // the compressed clothes. Both tracks share one impression at the buckle.
    const tracks = () => {
      const line = tighten(core, ray, start, ROUNDS, 14);
      // A tight string can ride right up to the neck. Give the inner
      // edge of the full-width strap space as it crosses the clavicle.
      const collar = at(human.bones[k > 0 ? 'clavicle_l' : 'clavicle_r']);
      for (const p of line) {
        const d = p.clone().sub(neck), high = clamp((p.y - near.y + .09 * size) / (.09 * size), 0, 1);
        const along = (p.z - collar.z) / (.12 * size);
        const out = Math.max(0, .34 * wide - d.dot(aside)) * high * Math.max(0, 1 - along * along) ** 2;
        if (out > 0) p.addScaledVector(aside, out);
      }
      return [line, tighten(core.lap, ray, low, ROUNDS, 14)];
    };
    let [shoulder, lap] = tracks();
    const sleeves = pressBelt(human, belt.width, [[core, shoulder], [core.lap, lap]]);
    if (sleeves) {
      ray = outermost(human);
      [shoulder, lap] = tracks();
    }
    const side = new Vector3(k, 0, 0), inner = side.clone().negate();
    const pelvis = band(core.lap, ray, lap, belt.width, ROWS.lap, [inner, side]);
    const diagonal = band(core, ray, shoulder, belt.width, ROWS.shoulder, [new Vector3(0, .5, .86), inner]);
    sleeves?.([pelvis, diagonal]);
    return { width: belt.width, thick: belt.thick, tongue: { position: end.clone(), up: slot.clone(), across: pelvis.rows[0].at(-1).clone().sub(pelvis.rows[0][0]) }, shoulder: diagonal, lap: pelvis };
  }
  // The belt as it hangs beside an empty seat.
  const stow = () => {
    liftBelt(human);
    const line = Array.from({ length: ROWS.shoulder }, (_, i) => { const u = i / (ROWS.shoulder - 1); return guide.clone().lerp(anchor, u).add(new Vector3(-k * .02 * Math.sin(Math.PI * u), 0, .015 * Math.sin(Math.PI * u))); }), n = new Vector3(-k, 0, 0), across = new Vector3(0, 0, 1);
    return { width: belt.width, thick: belt.thick, tongue: { position: line[38].clone(), up: new Vector3(0, 1, 0), across: across.clone(), stowed: true }, shoulder: { rows: line.map(p => ACROSS.map(s => p.clone().addScaledVector(across, s * belt.width / 2))), normals: line.map(() => n.clone()) }, lap: null };
  };
  return { lay, stow };
}

// How far the skin and the clothes come through a band, and how far off it lies, in
// metres: { through, off } over a fine net of its points.
export function checkSeatbelt({ human }, worn) {
  const ray = outermost(human), core = coreOf(human);
  let through = 0, touching = 0, count = 0;
  for (const strip of [worn.shoulder, worn.lap]) for (let i = 1; i < strip.rows.length - 1; i++) for (let j = 0; j < 4; j++) for (let u = 0; u < 1; u += .25) for (let v = 0; v < 1; v += .25) {
    const [a, b] = [strip.rows[i], strip.rows[i + 1]], p = a[j].clone().lerp(a[j + 1], u).lerp(b[j].clone().lerp(b[j + 1], u), v), { by } = lifted(strip === worn.lap ? core.lap : core, ray, p);
    count++;
    through = Math.max(through, by - OFF);
    if (by > -.006) touching++;
  }
  return { through, touching: touching / count };
}
