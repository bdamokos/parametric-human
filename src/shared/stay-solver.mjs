// Holds the stiff pieces of the clothes in a pose, see `stays.mjs`.
import { MathUtils, Matrix4, Quaternion, Triangle, Vector3 } from 'three';
import { triangleCells } from './closest.mjs';
import { drafts, stiffGarments } from './stays.mjs';

const { smoothstep } = MathUtils;

// How far beside a piece the shell still follows it, and how far a crest of the shell
// may stand into the piece.
const beside = .016, give = .0008, most = 8;
// How far a piece takes the cloth around it along at most. A button in the crease of a
// lap would pull the coat through itself.
const along = .012, held = .003;
// How far a button rises at most over cloth that comes together under it.
const highest = .012;
// How much a piece stretches or gathers at most along itself.
const yielding = .12;
const kernel = q => q < 1 ? (1 - q * q) ** 2 : 0;

// The garment as it was cut, all meshes in one list of stitches.
function layOut({ shells, stays }, cut, drafted) {
  const meshes = shells.map(({ mesh, faces }) => ({ mesh, faces, hung: cut.get(mesh), ...drafted.get(mesh) }));
  const starts = [0];
  for (const { rest } of meshes) starts.push(starts.at(-1) + rest.length / 3);
  const count = starts.at(-1), rest = new Float64Array(3 * count), normals = new Float64Array(3 * count), hung = new Float64Array(3 * count), hungNormals = new Float64Array(3 * count), used = new Uint8Array(count), stayOf = new Int16Array(count).fill(-1);
  const cloth = [], all = [];
  meshes.forEach(({ mesh, faces, rest: points, normals: facing, hung: at, hungNormals: lit }, m) => {
    rest.set(points, 3 * starts[m]);
    hung.set(at, 3 * starts[m]);
    hungNormals.set(lit, 3 * starts[m]);
    normals.set(facing, 3 * starts[m]);
    const { index, userData } = mesh.geometry, { array } = userData.sewnIndex ?? userData.fullIndex ?? index;
    for (let k = 0; k < array.length; k++) {
      const i = starts[m] + array[k];
      used[i] = 1;
      all.push(i);
      if (k < faces) cloth.push(i);
    }
  });
  stays.forEach(({ mesh, first, end, edge }, n) => {
    const m = meshes.findIndex(part => part.mesh === mesh);
    // The smaller piece on top comes later in the list.
    for (let i = first; i < end; i++) if (!edge || edge(i - first)) stayOf[starts[m] + i] = n;
  });
  // The lip of an opened front was cut from a piece after that was made.
  for (let pass = 0; pass < 2; pass++) for (let k = 0; k < all.length; k += 3) {
    const face = [all[k], all[k + 1], all[k + 2]], own = Math.max(...face.map(i => stayOf[i]));
    if (own < 0) continue;
    const m = meshes.findIndex(part => part.mesh === stays[own].mesh);
    for (const i of face) if (stayOf[i] < 0 && i >= starts[m] + made(stays, stays[own].mesh)) stayOf[i] = own;
  }
  return { meshes, starts, count, rest, normals, hung, hungNormals, used, stayOf, cloth, all };
}
const made = (stays, mesh) => Math.max(...stays.filter(stay => stay.mesh === mesh).map(stay => stay.end));

// A stitch in the closed pattern and as the opened one hangs. Two are as far apart as
// they get in either, so the fronts of an open coat are not neighbours.
const spotOf = ({ rest, hung }) => i => [rest[3 * i], rest[3 * i + 1], rest[3 * i + 2], hung[3 * i], hung[3 * i + 1], hung[3 * i + 2]];
const apart = (p, q) => Math.max(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(p[3] - q[3], p[4] - q[4], p[5] - q[5]));

// The shell as a graph over which a node looks for its cloth. The other front of an
// open coat is near in the closed pattern, but not on this way.
function shellOf({ count, rest, hung, cloth }) {
  const area = new Float64Array(count), first = new Map(), place = new Int32Array(count).fill(-1), around = new Map();
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (const i of cloth) if (place[i] < 0) {
    const key = [rest, hung].flatMap(at => [0, 1, 2].map(k => Math.round(at[3 * i + k] * 2e4))).join();
    if (!first.has(key)) first.set(key, i);
    place[i] = first.get(key);
  }
  for (let k = 0; k < cloth.length; k += 3) {
    const face = [cloth[k], cloth[k + 1], cloth[k + 2]];
    a.fromArray(rest, 3 * face[0]);
    const size = b.fromArray(rest, 3 * face[1]).sub(a).cross(c.fromArray(rest, 3 * face[2]).sub(a)).length() / 6;
    face.forEach((i, n) => {
      area[place[i]] += size;
      const from = place[i], to = place[face[(n + 1) % 3]];
      for (const [x, y] of [[from, to], [to, from]]) {
        if (!around.has(x)) around.set(x, new Set());
        around.get(x).add(y);
      }
    });
  }
  const points = [...around.keys()].filter(i => area[i] > 0), cells = new Map(), side = .01, cell = (x, y, z) => (x * 512 + y) * 512 + z;
  const away = (i, p) => apart(at(i), p), at = spotOf({ rest, hung });
  for (const i of points) {
    const key = cell(...[0, 1, 2].map(k => Math.floor(rest[3 * i + k] / side)));
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  // The cloth beneath a place of the pattern, which hangs near it as well.
  function beneath(p) {
    const [x, y, z] = p.map(v => Math.floor(v / side));
    let near = points[0], least = Infinity;
    for (let ring = 0; ring < 40 && (ring - 1) * side < least; ring++) for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
      const step = Math.max(Math.abs(i), Math.abs(j)) === ring ? 1 : 2 * ring || 1;
      for (let k = -ring; k <= ring; k += step) for (const n of cells.get(cell(x + i, y + j, z + k)) ?? []) {
        const d = away(n, p);
        if (d < least) { least = d; near = n; }
      }
    }
    return { near, least };
  }
  // All the cloth that hangs together with `from` as far as `within` goes.
  function patch(from, within) {
    const seen = new Set(from);
    for (const i of seen) for (const j of around.get(i)) if (!seen.has(j) && within(j)) seen.add(j);
    return seen;
  }
  return {
    beneath: i => place[i] >= 0 && around.has(place[i]) ? place[i] : place[i] = beneath(at(i)).near,
    patch,
    least: p => beneath(p).least,
    look(p, reach) {
      const { near, least } = beneath(p);
      for (let far = Math.max(reach, .8 * least); ; far *= 1.4) {
        const found = [...patch([near], j => away(j, p) < far)];
        if (found.length < 7 && far < .2) continue;
        return found.map(i => ({ i, w: area[i] * kernel(away(i, p) / far) + 1e-12 }));
      }
    },
  };
}

// The zip of the chest goes on in that of the skirt, on another mesh. Both are one piece,
// or it would break at the waist when the skirt lies on the lap.
const touching = .012;
function join(stays, owned, rest) {
  for (let n = 0; n < stays.length; n++) for (let m = 0; m < stays.length; m++) {
    if (n === m || stays[n].rigid || stays[m].rigid || stays[n].mesh === stays[m].mesh || !owned[n].length || !owned[m].length) continue;
    const edge = Math.min(...owned[n].map(i => rest[3 * i + 1])), top = Math.max(...owned[m].map(i => rest[3 * i + 1]));
    const upper = owned[n].filter(i => rest[3 * i + 1] < edge + touching), lower = owned[m].filter(i => rest[3 * i + 1] > top - touching);
    const met = upper.filter(i => lower.some(j => Math.hypot(rest[3 * i] - rest[3 * j], rest[3 * i + 1] - rest[3 * j + 1], rest[3 * i + 2] - rest[3 * j + 2]) < touching));
    if (met.length < Math.max(4, .2 * upper.length)) continue;
    owned[n].push(...owned[m]);
    owned[m] = [];
  }
}

// A band that was sewn on while the coat was closed runs along both fronts. Each front
// has its own, with the cloth `under` it. Whatever hangs from other cloth is not of it.
function partsOf(stays, garment, cloth) {
  const { rest, used, stayOf, count } = garment, room = .03, parts = [], owned = stays.map(() => []);
  for (let i = 0; i < count; i++) if (used[i] && stayOf[i] >= 0) owned[stayOf[i]].push(i);
  join(stays, owned, rest);
  stays.forEach((stay, n) => {
    const own = owned[n];
    if (!own.length) return;
    const low = [0, 1, 2].map(k => Math.min(...own.map(i => rest[3 * i + k])) - room), high = [0, 1, 2].map(k => Math.max(...own.map(i => rest[3 * i + k])) + room);
    const below = own.map(cloth.beneath), found = [];
    for (const i of below) if (!found.some(({ under }) => under.has(i))) {
      const under = cloth.patch([i], j => [0, 1, 2].every(k => rest[3 * j + k] > low[k] && rest[3 * j + k] < high[k])), mine = own.filter((_, k) => under.has(below[k]));
      found.push({ stay, own: mine, under });
    }
    found.sort((a, b) => b.own.length - a.own.length);
    // A button holds to one of them.
    parts.push(...stay.rigid ? [{ ...found[0], own }] : found);
  });
  stayOf.fill(-1);
  parts.forEach(({ own }, n) => { for (const i of own) stayOf[i] = n; });
  return parts;
}

// A button on a band or a flap holds to that and not to the coat below. On a front that
// carries on under the other one there is no coat below it at all.
function sewnTo(p, own, reach, garment, shell, bands) {
  const at = spotOf(garment), { hungNormals: up } = garment, out = [0, 1, 2].map(k => own.reduce((sum, i) => sum + up[3 * i + k], 0));
  let on = null, least = Math.max(.012, shell.least(p) + .004);
  for (const band of bands) for (const i of band.own) {
    const d = apart(at(i), p);
    if (d < least) { least = d; on = band; }
  }
  // Its face, without the lining.
  const face = on?.own.filter(i => out[0] * up[3 * i] + out[1] * up[3 * i + 1] + out[2] * up[3 * i + 2] > 0) ?? [];
  if (face.length < 12) return null;
  for (let far = reach; ; far *= 1.4) {
    const found = face.map(i => ({ i, w: kernel(apart(at(i), p) / far) })).filter(({ w }) => w);
    if (found.length > 11 || far > .2) return found;
  }
}

// The cloth or the band beneath a button and round it: the corners of a triangle and how much of each,
// how high it lies in the coat as it hangs, and how far the rim is on that side.
function groundOf(place, own, { all, stayOf }, shell, bands, rest, [across, up, out]) {
  const spot = new Vector3(), share = new Vector3(), at = i => new Vector3().fromArray(rest, 3 * i);
  const points = own.map(at), middle = points.reduce((sum, p) => sum.addScaledVector(p, 1 / own.length), new Vector3()), rim = Math.max(...points.map(p => p.distanceTo(middle))), around = [];
  const wide = new Set(shell.look(place, 2.2 * rim).map(({ i }) => i));
  const soft = new Set([-1, ...bands.map(({ n }) => n)]);
  for (let k = 0; k < all.length; k += 3) {
    const ids = [all[k], all[k + 1], all[k + 2]];
    if (at(ids[0]).distanceTo(middle) < 4 * rim && ids.every(i => soft.has(stayOf[i])) && ids.some(i => wide.has(shell.beneath(i)))) around.push({ ids, face: new Triangle(...ids.map(at)) });
  }
  const under = p => {
    let least = Infinity, best;
    for (const { ids, face } of around) {
      const d = face.closestPointToPoint(p, spot).distanceTo(p);
      if (d < least && face.getBarycoord(spot, share)) { least = d; best = { ids, shares: share.toArray(), high: spot.clone().sub(middle).dot(out) }; }
    }
    return best;
  };
  const list = [under(middle)];
  for (let n = 0; n < 8; n++) {
    const way = across.clone().multiplyScalar(Math.cos(n * Math.PI / 4)).addScaledVector(up, Math.sin(n * Math.PI / 4));
    const [edge, ...beyond] = [1, 1.35, 1.7].map(far => under(middle.clone().addScaledVector(way, far * rim)));
    // Cloth that slides in under the rim lies no higher there than what was under it.
    list.push(edge, ...beyond.map(spot => ({ ...spot, high: edge.high })));
  }
  return { rim, middle: middle.toArray(), list };
}

// Everything about one stay that no pose changes. A node holds, for each stitch of the
// shell around it, what that adds to the middle of the node and to the best linear
// map from the pattern to the pose.
function nodesOf(stay, own, garment, shell, bands) {
  const { rest, normals } = stay.asHung ? { rest: garment.hung, normals: garment.hungNormals } : garment, at = spotOf(garment);
  const low = [0, 1, 2].map(k => Math.min(...own.map(i => rest[3 * i + k]))), high = [0, 1, 2].map(k => Math.max(...own.map(i => rest[3 * i + k])));
  const middle = own.reduce((sum, i) => at(i).map((v, k) => sum[k] + v / own.length), Array(6).fill(0)), { rigid } = stay, reach = rigid ? Math.max(.012, .6 * Math.hypot(...high.map((v, k) => v - low[k]))) : stay.reach;
  const centres = [];
  if (rigid) centres.push(middle);
  // Spread them evenly: always where the piece is furthest from the ones there are.
  else for (let next = own.reduce((best, i) => apart(at(i), middle) > apart(at(best), middle) ? i : best, own[0]), room = own.map(() => Infinity); ;) {
    centres.push(at(next));
    let far = 0;
    own.forEach((i, k) => {
      room[k] = Math.min(room[k], apart(at(i), centres.at(-1)));
      if (room[k] > room[far]) far = k;
    });
    if (room[far] < .55 * reach || centres.length > 200) break;
    next = own[far];
  }
  const starts = [0], ids = [], maps = [], mean = [], frames = [], a = new Vector3(), b = new Vector3(), c = new Vector3();
  let ground = null;
  for (const p of centres) {
    const band = rigid && sewnTo(p, own, reach, garment, shell, bands), cloth = band || shell.look(p, rigid ? reach : 1.2 * reach), total = cloth.reduce((sum, { w }) => sum + w, 0), X = [0, 0, 0], N = [0, 0, 0];
    for (const s of cloth) {
      s.w /= total;
      for (let k = 0; k < 3; k++) { X[k] += s.w * rest[3 * s.i + k]; N[k] += s.w * normals[3 * s.i + k]; }
    }
    // Normals count as cloth standing up from the shell. They tell a flat patch how it
    // turns, and one on a bend how much of its height is bend.
    let spread = 0;
    for (const { i, w } of cloth) spread += w * ((rest[3 * i] - X[0]) ** 2 + (rest[3 * i + 1] - X[1]) ** 2 + (rest[3 * i + 2] - X[2]) ** 2);
    const up = spread / 2, m = new Float64Array(9);
    for (const { i, w } of cloth) for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) {
      m[3 * r + s] += w * ((rest[3 * i + r] - X[r]) * (rest[3 * i + s] - X[s]) + up * normals[3 * i + r] * normals[3 * i + s]);
    }
    for (let k = 0; k < 3; k++) m[4 * k] += 1e-3 * up + 1e-12;
    const inverse = new Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1).invert();
    for (const { i, w } of cloth) {
      ids.push(i);
      a.set(rest[3 * i] - X[0], rest[3 * i + 1] - X[1], rest[3 * i + 2] - X[2]).applyMatrix4(inverse).multiplyScalar(w);
      b.set(normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]).applyMatrix4(inverse).multiplyScalar(w * up);
      maps.push(w, a.x, a.y, a.z, b.x, b.y, b.z);
    }
    starts.push(ids.length);
    mean.push(...X);
    // The pattern at the node: two ways in the cloth and the one out of it.
    c.fromArray(N).normalize();
    a.set(Math.abs(c.y) < .8 ? 0 : 1, Math.abs(c.y) < .8 ? 1 : 0, 0).addScaledVector(c, -(Math.abs(c.y) < .8 ? c.y : c.x)).normalize();
    b.crossVectors(c, a);
    frames.push(...a.toArray(), ...b.toArray(), ...c.toArray());
    if (rigid && !band) ground = groundOf(p, own, garment, shell, bands, rest, [a, b, c]);
  }
  return { own, centres, reach, rigid, ground, asHung: stay.asHung, starts: Uint32Array.from(starts), ids: Uint32Array.from(ids), maps: Float64Array.from(maps), mean: Float64Array.from(mean), frames: Float64Array.from(frames) };
}

// The turn and the shift that bring a rigid piece closest to where it hangs.
function placed(own, { rest, normals, hung, hungNormals }) {
  const from = [0, 0, 0], to = [0, 0, 0], m = Array.from({ length: 4 }, () => [0, 0, 0, 0]), p = new Vector3(), q = new Vector3();
  for (const i of own) for (let k = 0; k < 3; k++) { from[k] += rest[3 * i + k] / own.length; to[k] += hung[3 * i + k] / own.length; }
  const add = (a, b, w) => {
    const s = (i, j) => w * a.getComponent(i) * b.getComponent(j), xx = s(0, 0), yy = s(1, 1), zz = s(2, 2);
    m[0][0] += xx + yy + zz; m[1][1] += xx - yy - zz; m[2][2] += yy - xx - zz; m[3][3] += zz - xx - yy;
    m[0][1] += s(1, 2) - s(2, 1); m[0][2] += s(2, 0) - s(0, 2); m[0][3] += s(0, 1) - s(1, 0);
    m[1][2] += s(0, 1) + s(1, 0); m[1][3] += s(2, 0) + s(0, 2); m[2][3] += s(1, 2) + s(2, 1);
  };
  const middle = new Vector3(...from), heart = new Vector3(...to);
  let size = 0;
  for (const i of own) size += p.fromArray(rest, 3 * i).sub(middle).lengthSq() / own.length;
  for (const i of own) {
    add(p.fromArray(rest, 3 * i).sub(middle), q.fromArray(hung, 3 * i).sub(heart), 1);
    add(p.fromArray(normals, 3 * i), q.fromArray(hungNormals, 3 * i), .2 * size);
  }
  for (let r = 0; r < 4; r++) for (let c = 0; c < r; c++) m[r][c] = m[c][r];
  // The quaternion that fits best is the main axis of this matrix (Horn 1987).
  const lift = Math.max(...m.map(row => row.reduce((sum, x) => sum + Math.abs(x), 0)));
  let v = [1, .01, .01, .01];
  for (let pass = 0; pass < 200; pass++) {
    v = m.map((row, r) => row.reduce((sum, x, c) => sum + x * v[c], lift * v[r]));
    const long = Math.hypot(...v) || 1;
    v = v.map(x => x / long);
  }
  const turn = new Quaternion(v[1], v[2], v[3], v[0]);
  return (i, places, facing, o) => {
    p.fromArray(rest, 3 * i).sub(middle).applyQuaternion(turn).add(heart).toArray(places, o);
    p.fromArray(normals, 3 * i).applyQuaternion(turn).toArray(facing, o);
  };
}

// The stitches that go along, how much, and with which nodes.
function carried({ own, centres, reach, rigid, asHung }, n, garment, isCloth, cloth, under) {
  const { rest, used, stayOf, count, all } = garment, at = spotOf(garment);
  const corners = [];
  for (let k = 0; k < all.length; k += 3) if (stayOf[all[k]] === n && stayOf[all[k + 1]] === n && stayOf[all[k + 2]] === n) {
    for (let j = 0; j < 3; j++) corners.push(rest[3 * all[k + j]], rest[3 * all[k + j] + 1], rest[3 * all[k + j] + 2]);
  }
  const width = rigid ? .004 : beside, close = .004, size = .02, cells = triangleCells(Float64Array.from(corners), size), limit = { least: Infinity };
  const visit = (_, spot) => { limit.least = Math.min(limit.least, Math.hypot(spot[0] - p[0], spot[1] - p[1], spot[2] - p[2])); };
  const low = [0, 1, 2].map(k => Math.min(...own.map(i => rest[3 * i + k])) - width - close), high = [0, 1, 2].map(k => Math.max(...own.map(i => rest[3 * i + k])) + width + close);
  const ids = [], shares = [], starts = [0], near = [], weights = [], shell = [];
  let p;
  for (let i = 0; i < count; i++) {
    if (!used[i]) continue;
    p = [rest[3 * i], rest[3 * i + 1], rest[3 * i + 2]];
    let share = 1;
    if (stayOf[i] !== n) {
      if (p.some((v, k) => v < low[k] || v > high[k])) continue;
      limit.least = Infinity;
      cells.begin();
      for (let ring = 0; (ring - 1) * size <= Math.min(limit.least, width + close); ring++) cells.ring(p[0], p[1], p[2], ring, limit, visit);
      share = 1 - smoothstep(limit.least, close, close + width);
      if (!share || !under.has(cloth.beneath(i))) continue;
    }
    // The nearest node always counts, so that nobody is left without one.
    const spot = at(i), to = centres.map((c, j) => ({ j, d: apart(c, spot) })).sort((a, b) => a.d - b.d).slice(0, most);
    const wide = Math.max(reach, 1.3 * to[0].d), w = to.map(({ d }) => rigid ? 1 : kernel(d / wide)), sum = w.reduce((a, b) => a + b);
    ids.push(i);
    shares.push(share);
    shell.push(isCloth[i] && stayOf[i] !== n ? share : 0);
    // What counts for less than a fiftieth is left out.
    const kept = w.map(x => x > .02 * sum ? x : 0), whole = kept.reduce((a, b) => a + b);
    to.forEach(({ j }, k) => { if (kept[k]) { near.push(j); weights.push(kept[k] / whole); } });
    starts.push(near.length);
  }
  // Where the stitches start from. Whoever opened the front has put a button in its
  // place, perhaps by pulling it out of shape: the place counts, and the shape of before.
  const { normals, hung, hungNormals } = garment, places = new Float64Array(3 * ids.length), facing = new Float64Array(3 * ids.length), fit = rigid && placed(own, garment);
  ids.forEach((i, v) => {
    if (fit && stayOf[i] === n) return fit(i, places, facing, 3 * v);
    for (let k = 0; k < 3; k++) {
      places[3 * v + k] = (asHung ? hung : rest)[3 * i + k];
      facing[3 * v + k] = (asHung ? hungNormals : normals)[3 * i + k];
    }
  });
  return { ids: Uint32Array.from(ids), mine: Uint8Array.from(ids, i => +(stayOf[i] === n)), places, facing, shares: Float64Array.from(shares), shell: Float64Array.from(shell), starts: Uint32Array.from(starts), near: Uint16Array.from(near), weights: Float64Array.from(weights) };
}

function stiffen(garment, cut, drafted, { read, blend }) {
  const laid = layOut(garment, cut, drafted), { meshes, starts, count } = laid, cloth = shellOf(laid), isCloth = new Uint8Array(count);
  for (const i of laid.cloth) isCloth[i] = 1;
  // The broad pieces first. A button then takes the band as it lies.
  const parts = partsOf(garment.stays, laid, cloth), bands = parts.filter(({ stay }) => !stay.rigid);
  const stays = parts.map((part, n) => ({ ...part, n })).sort((a, b) => a.stay.rigid - b.stay.rigid || b.stay.reach - a.stay.reach)
    .map(({ stay, own, under, n }) => { const nodes = nodesOf(stay, own, laid, cloth, bands); return { ...nodes, moved: carried(nodes, n, laid, isCloth, cloth, under) }; });
  if (!stays.length) return null;
  // Only these stitches are posed, and of them only those that moved go back.
  const active = new Uint8Array(count), moving = new Uint8Array(count);
  for (const { ids, ground, moved } of stays) {
    for (const i of [...ids, ...ground?.list.flatMap(({ ids }) => ids) ?? []]) active[i] = 1;
    for (const i of moved.ids) active[i] = moving[i] = 1;
  }
  const lists = meshes.map((_, m) => Uint32Array.from({ length: starts[m + 1] - starts[m] }, (_, i) => i).filter(i => active[starts[m] + i]));
  const sets = meshes.map((_, m) => lists[m].filter(i => moving[starts[m] + i]));
  const points = new Float64Array(3 * count), facing = new Float64Array(3 * count), before = new Float64Array(3 * count), lit = new Float64Array(3 * count);
  const saved = sets.map(ids => ({ points: new Float32Array(3 * ids.length), normals: new Float32Array(3 * ids.length) }));
  const frame = new Float64Array(12 * Math.max(...stays.map(s => s.centres.length))), lift = new Float64Array(frame.length / 12), ways = new Float64Array(frame.length / 4);
  const goal = new Float64Array(3 * Math.max(...stays.map(s => s.moved.ids.length))), turned = new Float64Array(goal.length), m = new Float64Array(12);
  let on = false;

  // How the shell around each node lies: where its middle is, and the map of the
  // pattern to it. What stands up from the cloth keeps its height.
  function settle({ starts: from, ids, maps, mean, frames, rigid, ground }) {
    for (let n = 0; n < from.length - 1; n++) {
      let x = 0, y = 0, z = 0;
      const f = m.fill(0);
      for (let s = from[n]; s < from[n + 1]; s++) {
        const i = 3 * ids[s], k = 7 * s, w = maps[k], a = maps[k + 1], b = maps[k + 2], c = maps[k + 3], d = maps[k + 4], e = maps[k + 5], g = maps[k + 6];
        const px = points[i], py = points[i + 1], pz = points[i + 2], nx = facing[i], ny = facing[i + 1], nz = facing[i + 2];
        x += w * px; y += w * py; z += w * pz;
        f[0] += a * px + d * nx; f[1] += a * py + d * ny; f[2] += a * pz + d * nz;
        f[3] += b * px + e * nx; f[4] += b * py + e * ny; f[5] += b * pz + e * nz;
        f[6] += c * px + g * nx; f[7] += c * py + g * ny; f[8] += c * pz + g * nz;
      }
      const o = 9 * n, u = [0, 0, 0], v = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        u[k] = f[k] * frames[o] + f[3 + k] * frames[o + 1] + f[6 + k] * frames[o + 2];
        v[k] = f[k] * frames[o + 3] + f[3 + k] * frames[o + 4] + f[6 + k] * frames[o + 5];
      }
      // A stiff piece gives a little in its own plane, a rigid one keeps its shape.
      const wide = Math.hypot(...u) || 1, high = Math.hypot(...v) || 1, to = rigid ? 1 / wide : (1 + yielding * Math.tanh((wide - 1) / yielding)) / wide;
      const up = rigid ? 1 / high : (1 + yielding * Math.tanh((high - 1) / yielding)) / high;
      for (let k = 0; k < 3; k++) { u[k] *= to; v[k] *= up; }
      // Right-handed like the pattern.
      let p = u[1] * v[2] - u[2] * v[1], q = u[2] * v[0] - u[0] * v[2], r = u[0] * v[1] - u[1] * v[0];
      const long = 1 / (Math.sqrt(p * p + q * q + r * r) || 1), t = 12 * n;
      p *= long; q *= long; r *= long;
      const out = [p, q, r];
      if (rigid) { v[0] = q * u[2] - r * u[1]; v[1] = r * u[0] - p * u[2]; v[2] = p * u[1] - q * u[0]; }
      for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) frame[t + 3 * j + k] = u[k] * frames[o + j] + v[k] * frames[o + 3 + j] + out[k] * frames[o + 6 + j];
      // As one map: the middle of the pattern there goes to where it is now.
      const X = mean[3 * n], Y = mean[3 * n + 1], Z = mean[3 * n + 2];
      frame[t + 9] = x - frame[t] * X - frame[t + 3] * Y - frame[t + 6] * Z;
      frame[t + 10] = y - frame[t + 1] * X - frame[t + 4] * Y - frame[t + 7] * Z;
      frame[t + 11] = z - frame[t + 2] * X - frame[t + 5] * Y - frame[t + 8] * Z;
      ways[3 * n] = p; ways[3 * n + 1] = q; ways[3 * n + 2] = r;
      // In the crease of a lap the cloth beside a button stands higher than the mean of it
      // and comes closer. The button lies on that, and does not sink in.
      if (ground) {
        const { rim, middle, list } = ground, heart = [0, 1, 2].map(k => frame[t + k] * middle[0] + frame[t + 3 + k] * middle[1] + frame[t + 6 + k] * middle[2] + frame[t + 9 + k]);
        let rise = 0;
        for (const { ids: [a, b, c], shares: [A, B, C], high } of list) {
          let over = 0, far = 0;
          for (let k = 0; k < 3; k++) {
            const d = A * points[3 * a + k] + B * points[3 * b + k] + C * points[3 * c + k] - heart[k];
            over += out[k] * d; far += d * d;
          }
          far = Math.sqrt(Math.max(0, far - over * over));
          rise = Math.max(rise, (over - high) * (1 - MathUtils.smoothstep(far, rim, 1.25 * rim)));
        }
        rise = highest * Math.tanh(rise / highest);
        for (let k = 0; k < 3; k++) frame[t + 9 + k] += rise * out[k];
      }
      lift[n] = 0;
    }
  }
  function lay({ rigid, moved: { ids, places, facing: up, shares, shell, starts: from, near, weights, mine } }) {
    for (let v = 0, o = 0; v < ids.length; v++, o += 3) {
      const X = places[o], Y = places[o + 1], Z = places[o + 2], A = up[o], B = up[o + 1], C = up[o + 2];
      let m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0, m8 = 0, m9 = 0, m10 = 0, m11 = 0;
      for (let k = from[v]; k < from[v + 1]; k++) {
        const w = weights[k], t = 12 * near[k];
        m0 += w * frame[t]; m1 += w * frame[t + 1]; m2 += w * frame[t + 2]; m3 += w * frame[t + 3];
        m4 += w * frame[t + 4]; m5 += w * frame[t + 5]; m6 += w * frame[t + 6]; m7 += w * frame[t + 7];
        m8 += w * frame[t + 8]; m9 += w * frame[t + 9]; m10 += w * frame[t + 10]; m11 += w * frame[t + 11];
      }
      goal[o] = m0 * X + m3 * Y + m6 * Z + m9; goal[o + 1] = m1 * X + m4 * Y + m7 * Z + m10; goal[o + 2] = m2 * X + m5 * Y + m8 * Z + m11;
      const a = m0 * A + m3 * B + m6 * C, b = m1 * A + m4 * B + m7 * C, c = m2 * A + m5 * B + m8 * C, s = 1 / (Math.sqrt(a * a + b * b + c * c) || 1);
      turned[o] = s * a; turned[o + 1] = s * b; turned[o + 2] = s * c;
      if (rigid || !shell[v]) continue;
      // A crest of the shell lifts the piece over it.
      const i = 3 * ids[v], x = points[i] - goal[o], y = points[i + 1] - goal[o + 1], z = points[i + 2] - goal[o + 2];
      for (let k = from[v]; k < from[v + 1]; k++) {
        const n = near[k], high = (x * ways[3 * n] + y * ways[3 * n + 1] + z * ways[3 * n + 2] - give) * shell[v] * Math.min(1, 3 * weights[k]);
        if (high > lift[n]) lift[n] = high;
      }
    }
    for (let v = 0, o = 0; v < ids.length; v++, o += 3) {
      const i = 3 * ids[v], share = shares[v];
      let x = goal[o], y = goal[o + 1], z = goal[o + 2];
      if (!rigid) for (let k = from[v]; k < from[v + 1]; k++) {
        const n = near[k], w = weights[k] * lift[n];
        x += w * ways[3 * n]; y += w * ways[3 * n + 1]; z += w * ways[3 * n + 2];
      }
      if (!mine[v]) {
        const far = Math.hypot(x - points[i], y - points[i + 1], z - points[i + 2]), room = rigid ? held : along, k = far > 1e-9 ? room * Math.tanh(far / room) / far : 1;
        x = points[i] + k * (x - points[i]); y = points[i + 1] + k * (y - points[i + 1]); z = points[i + 2] + k * (z - points[i + 2]);
      }
      goal[o] = points[i] + share * (x - points[i]); goal[o + 1] = points[i + 1] + share * (y - points[i + 1]); goal[o + 2] = points[i + 2] + share * (z - points[i + 2]);
      for (let k = 0; k < 3; k++) facing[i + k] += share * (turned[o + k] - facing[i + k]);
    }
    for (let v = 0, o = 0; v < ids.length; v++) for (let i = 3 * ids[v], end = i + 3; i < end; i++, o++) points[i] = goal[o];
  }

  // Whoever opened the front may have shifted a band over the cloth. Where a piece lies in
  // the hanging garment as a whole stays as it is; only its shape comes from the pattern.
  function keepPlace({ asHung, centres, moved: { ids, places, starts: from, near, weights, mine } }) {
    if (asHung) return;
    const off = new Float64Array(4 * centres.length);
    for (let v = 0; v < ids.length; v++) if (mine[v]) {
      const X = places[3 * v], Y = places[3 * v + 1], Z = places[3 * v + 2], at = [0, 0, 0];
      for (let k = from[v]; k < from[v + 1]; k++) for (let c = 0; c < 3; c++) {
        const t = 12 * near[k] + c;
        at[c] += weights[k] * (frame[t] * X + frame[t + 3] * Y + frame[t + 6] * Z + frame[t + 9]);
      }
      for (let k = from[v]; k < from[v + 1]; k++) {
        const o = 4 * near[k];
        for (let c = 0; c < 3; c++) off[o + c] += weights[k] * (points[3 * ids[v] + c] - at[c]);
        off[o + 3] += weights[k];
      }
    }
    for (let v = 0; v < ids.length; v++) if (mine[v]) for (let k = from[v]; k < from[v + 1]; k++) {
      const o = 4 * near[k], t = 12 * near[k], w = weights[k] / off[o + 3];
      for (let c = 0; c < 3; c++) places[3 * v + c] += w * (frame[t + 3 * c] * off[o] + frame[t + 3 * c + 1] * off[o + 1] + frame[t + 3 * c + 2] * off[o + 2]);
    }
  }
  points.set(laid.hung);
  facing.set(laid.hungNormals);
  for (const stay of stays) {
    settle(stay);
    keepPlace(stay);
  }

  function release() {
    if (!on) return;
    on = false;
    sets.forEach((ids, s) => {
      const { position, normal } = meshes[s].mesh.geometry.attributes;
      for (let v = 0, k = 0; v < ids.length; v++) for (let i = 3 * ids[v], end = i + 3; i < end; i++, k++) {
        position.array[i] = saved[s].points[k];
        normal.array[i] = saved[s].normals[k];
      }
      position.needsUpdate = normal.needsUpdate = true;
    });
  }
  function pose({ geometry: { attributes: { position: { array: p }, normal: { array: l }, skinIndex, skinWeight } } }, list, bones, first) {
    for (const id of list) {
      const i = 3 * id, o = 3 * first + i, x = p[i], y = p[i + 1], z = p[i + 2], u = l[i], v = l[i + 1], w = l[i + 2];
      blend(m, bones, skinIndex.array, skinWeight.array, id);
      points[o] = m[0] * x + m[3] * y + m[6] * z + m[9];
      points[o + 1] = m[1] * x + m[4] * y + m[7] * z + m[10];
      points[o + 2] = m[2] * x + m[5] * y + m[8] * z + m[11];
      const a = m[0] * u + m[3] * v + m[6] * w, b = m[1] * u + m[4] * v + m[7] * w, c = m[2] * u + m[5] * v + m[8] * w, s = 1 / (Math.sqrt(a * a + b * b + c * c) || 1);
      facing[o] = s * a; facing[o + 1] = s * b; facing[o + 2] = s * c;
    }
  }
  function hang() {
    release();
    const bones = read();
    meshes.forEach(({ mesh }, s) => pose(mesh, lists[s], bones, starts[s]));
    before.set(points);
    lit.set(facing);
    for (const stay of stays) {
      settle(stay);
      lay(stay);
    }
    on = true;
    sets.forEach((ids, s) => {
      const { position, normal, skinIndex, skinWeight } = meshes[s].mesh.geometry.attributes, p = position.array, l = normal.array;
      for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
        const i = 3 * ids[v], j = 3 * starts[s] + i;
        for (let c = 0; c < 3; c++) { saved[s].points[k + c] = p[i + c]; saved[s].normals[k + c] = l[i + c]; }
        const x = points[j] - before[j], y = points[j + 1] - before[j + 1], z = points[j + 2] - before[j + 2];
        const u = facing[j], w = facing[j + 1], r = facing[j + 2];
        if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 2e-5 && Math.abs(u - lit[j]) + Math.abs(w - lit[j + 1]) + Math.abs(r - lit[j + 2]) < .01) continue;
        // Back through the blend of the joints into the pattern.
        blend(m, bones, skinIndex.array, skinWeight.array, ids[v]);
        const [a, b, c, d, e, f, g, h, q] = m, A = e * q - h * f, B = h * c - b * q, C = b * f - e * c, det = a * A + d * B + g * C;
        if (Math.abs(det) < .02) continue;
        const D = g * f - d * q, E = a * q - g * c, F = d * c - a * f, G = d * h - g * e, H = g * b - a * h, L = a * e - d * b;
        p[i] += (A * x + D * y + G * z) / det; p[i + 1] += (B * x + E * y + H * z) / det; p[i + 2] += (C * x + F * y + L * z) / det;
        const n0 = (A * u + D * w + G * r) / det, n1 = (B * u + E * w + H * r) / det, n2 = (C * u + F * w + L * r) / det, long = 1 / (Math.sqrt(n0 * n0 + n1 * n1 + n2 * n2) || 1);
        l[i] = long * n0; l[i + 1] = long * n1; l[i + 2] = long * n2;
      }
      position.needsUpdate = normal.needsUpdate = true;
    });
  }
  return { hang, release };
}

// The stays of a figure. `cut` has the clothes as they were cut, and `skin` reads the
// joints, blends them for a stitch and poses a list of stitches.
export function figureStays(figure, cut, skin) {
  const drafted = new Map(), made = new Map();
  let garments = [];
  return {
    // Before the first pose folds anything.
    prepare() {
      if (garments.length) return;
      garments = stiffGarments(figure);
      for (const { shells } of garments) for (const { mesh } of shells) {
        const { attributes } = mesh.geometry, [rest, normals] = drafts.map(([name]) => attributes[name].array);
        for (const [name] of drafts) mesh.geometry.deleteAttribute(name);
        drafted.set(mesh, { rest, normals, hungNormals: attributes.normal.array.slice() });
      }
      if (!cut.size) garments = [];
    },
    hang(level) {
      for (const garment of garments) if (garment.level === level) {
        if (!made.has(garment)) made.set(garment, stiffen(garment, cut, drafted, skin));
        made.get(garment)?.hang();
      }
    },
    release(level) { for (const [garment, stays] of [...made].reverse()) if (garment.level === level) stays?.release(); },
  };
}
