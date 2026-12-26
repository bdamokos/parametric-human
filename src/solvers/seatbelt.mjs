// A three-point belt over whoever sits there, whatever they wear. The band is as
// short as the body lets it be, so it finds its own way: over the middle of the
// collarbone, down between or over the breasts, and low across the pelvis. It lies
// on the outermost layer and spans hollows. Metres. Method: docs/vehicles.md.
import { Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { hand } from '../shared/vehicle.mjs';
import { kindOf } from '../shared/worn-surface.mjs';

const at = b => b.getWorldPosition(new Vector3());
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// Cloth that the band lies on gives way by nothing here: it keeps this far off.
const OFF = .0016;
const SAG = .012;
// Columns across the band, and stations along it after the last refinement.
const ACROSS = [-1, -.5, 0, .5, 1], ALONG = { shoulder: 8, lap: 6 }, ROUNDS = 4, ROWS = { shoulder: 101, lap: 81 };
const CELL = .03, REACH = .42;
// How far from its joint an upper arm counts as shoulder, by half the width between both.
const SHOULDER = .45;

// The triangles of skin and clothes on trunk, shoulders and thighs as they are
// posed now, sorted into cells. A ray asks for the last one it goes through.
export function outermost({ skeleton }) {
  const skip = skeleton.bones.map(b => /^(lowerarm|hand|thumb|index|middle|ring|pinky|head|foot|ball|calf)/.test(b.name)), arm = skeleton.bones.map(b => /^upperarm/.test(b.name)), corners = [], p = new Vector3();
  // The arms move in front of the band, so only their root counts as shoulder.
  const roots = ['l', 'r'].map(s => at(skeleton.bones.find(b => b.name === `upperarm_${s}`))), root = SHOULDER * roots[0].distanceTo(roots[1]) / 2;
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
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
  return (from, way, gap = Infinity) => {
    const hits = [];
    query++;
    for (let s = 0, last = null; s <= REACH; s += CELL / 3) {
      const id = key(cell(from.x + s * way.x), cell(from.y + s * way.y), cell(from.z + s * way.z));
      if (id === last) continue;
      last = id;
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
    let least = Infinity;
    for (const { a, d, dd } of lines) { near.copy(a).addScaledVector(d, clamp(p.clone().sub(a).dot(d) / dd, 0, 1)); const far = near.distanceToSquared(p); if (far < least) { least = far; spot.copy(near); } }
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

// Lays a flat band of a `width` along a tight string. It leans across the way so
// that it rests on what stands out most, and no point of the body comes through.
function band(core, ray, line, width, count, ends) {
  const mid = evenly(line, count), last = count - 1;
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
  const lean = soften(need.map(n => n.lean), 6), high = need.map((n, i) => Math.max(...[-1, 0, 1].map(d => { const m = need[clamp(i + d, 0, last)]; return m.rise + Math.abs(m.lean - lean[clamp(i + d, 0, last)]) * width / 2; }))), rise = soften(high.map((_, i) => Math.max(...[-2, -1, 0, 1, 2].map(d => high[clamp(i + d, 0, last)]))), 3);
  rise[0] = rise[last] = 0;
  const rows = mid.map((p, i) => ACROSS.map(s => p.clone().addScaledVector(need[i].across, s * width / 2).addScaledVector(normals[i], rise[i] + lean[i] * s * width / 2)));
  // One last look at the band itself, at its points and between them.
  for (let pass = 0; pass < 4; pass++) for (let i = 0; i < last; i++) for (let j = 0; j < ACROSS.length - 1; j++) for (const [u, v] of [[0, 0], [1, 0], [.5, .5], [.5, 0], [0, .5]]) {
    const corners = [[i, j, (1 - u) * (1 - v)], [i, j + 1, u * (1 - v)], [i + 1, j, (1 - u) * v], [i + 1, j + 1, u * v]].filter(c => c[2] && c[0] && c[0] < last), p = rows[i][j].clone().lerp(rows[i][j + 1], u).lerp(rows[i + 1][j].clone().lerp(rows[i + 1][j + 1], u), v), { way: n, by } = lifted(core, ray, p);
    if (by > 0) for (const [m, k] of corners) rows[m][k].addScaledVector(n, by);
  }
  return { rows, normals };
}

// Buckles the belt on for a seated driver. `lay()` lays it on the body and the
// clothes as they are at this moment, in the frame of the car.
export function fitSeatbelt(driver) {
  const { human, car } = driver, k = hand(car), { belt } = car, flip = ([x, y, z]) => new Vector3(k * x, y, z), guide = flip(belt.guide), anchor = flip(belt.anchor), buckle = flip(belt.buckle), slot = new Vector3(0, .93, .36).normalize(), end = buckle.clone().addScaledVector(slot, .041);
  function lay() {
    human.root.updateMatrixWorld(true);
    const ray = outermost(human), core = coreOf(human), { front, up, size, hips, neck, chest, shoulders } = core, near = shoulders[k > 0 ? 'left' : 'right'];
    // It stays above the shoulder and inside the arm, wherever that goes: how far
    // ahead of the neck, by how much of the way to the joint, and how far down.
    const outwards = near.clone().sub(neck).projectOnPlane(front), wide = outwards.length(), aside = outwards.projectOnPlane(up).normalize(), drop = near.clone().sub(neck).dot(up) / near.clone().sub(neck).dot(aside);
    // An arm that is lifted level pushes it in towards the neck.
    const raised = clamp((at(human.bones[k > 0 ? 'lowerarm_l' : 'lowerarm_r']).sub(near).normalize().y + .36) / .2, 0, 1), room = 1 - .35 * raised * raised * (3 - 2 * raised);
    core.keep = line => {
      for (const [deep, share, under] of [[-.03, 1, 0], [.03, .92, .05], [.08, .84, .13]]) {
        const ahead = p => p.clone().sub(neck).dot(front) - deep * size, i = line.findIndex((p, i) => i && ahead(p) >= 0);
        // With the trunk turned the pillar is ahead of the shoulder, and nothing holds the belt back.
        if (i < 1 || ahead(line[0]) >= 0) continue;
        const [a, b] = [ahead(line[i - 1]), ahead(line[i])], d = line[i - 1].clone().lerp(line[i], a / (a - b)).sub(neck), far = d.dot(aside), most = share * room * wide, out = Math.min(0, most - far), low = Math.max(0, drop * Math.min(far, most) - under * size - d.dot(up));
        for (const j of [i - 1, i]) if (j && j < line.length - 1) line[j].addScaledVector(aside, out).addScaledVector(up, low);
      }
    };
    // A first guess round the outside, then the string pulls itself in.
    const over = neck.clone().lerp(near, .5).addScaledVector(up, .06 * size).addScaledVector(front, .02 * size), breast = chest.clone().addScaledVector(front, .19 * size), waist = hips.clone().lerp(chest, .3).addScaledVector(front, .24 * size).addScaledVector(core.left, -k * .1 * size);
    const shoulder = tighten(core, ray, evenly([guide, over, breast, waist, end], ALONG.shoulder + 1), ROUNDS, 14);
    const crease = hips.clone().addScaledVector(up, .075 * size).addScaledVector(front, .16 * size), lap = tighten(core.lap, ray, evenly([end, hips.clone().lerp(end, .7).setY(crease.y).addScaledVector(front, .12), crease, hips.clone().lerp(anchor, .7).setY(crease.y).addScaledVector(front, .12), anchor], ALONG.lap + 1), ROUNDS, 14);
    const side = new Vector3(k, 0, 0), inner = side.clone().negate();
    const pelvis = band(core.lap, ray, lap, belt.width, ROWS.lap, [inner, side]);
    return { width: belt.width, thick: belt.thick, tongue: { position: end.clone(), up: slot.clone(), across: pelvis.rows[0].at(-1).clone().sub(pelvis.rows[0][0]) }, shoulder: band(core, ray, shoulder, belt.width, ROWS.shoulder, [new Vector3(0, .5, .86), inner]), lap: pelvis };
  }
  // The belt as it hangs beside an empty seat.
  const stow = () => {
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
