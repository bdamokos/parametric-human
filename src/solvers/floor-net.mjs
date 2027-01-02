// Clothes that hang from the hips as coarse nets. A net is sewn to the waist and
// falls over the posed legs, over the nets below it and on to the floor, as in
// cloth-net.mjs. The drawn cloth rides on it with its own pleats, pockets and hems.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { asCut, wornLevels } from '../shared/cloth.mjs';
import { AROUND, BETWEEN, CAUGHT, OFF, OVER, RIM, ROOM, ROW, clamp, columnsOf, ease, netOf, surface, wrap } from '../shared/cloth-net.mjs';
import { weightOf } from '../shared/gravity.mjs';
import { cornersOf } from './floor-corners.mjs';

const { abs, atan2, sqrt, min, max, exp, floor, ceil, round, PI } = Math;
// How much of its hold on the waistband a thigh gives up.
const LETS = .85;
// Room between the cloth and a hand that passes, and how near cloth counts for it.
// How much of a step aside takes it out of the cloth, at least.
const AIR = .006, BESIDE = .14, SLANT = .4;
// How deep in a leg cloth may be for a last touch, in metres.
const TOUCH = [.02, .04];
// How deep that is where legs swing. From there on it goes the way of the fold.
const SHALLOW = .035;
// How far from the middle of a hand cloth goes down with it.
const REACH = .16;
// How steeply cloth comes up beside a hand that presses it down, and how near it is
// right under it.
const SLOPE = 1.2, UNDER = .009, MORE = .008;
// How little cloth beside a hand faces away from the leg.
const HANGS = .1;
// How high cloth is that lies on the floor, how near a hand that lies on it, and how
// flat its weight presses that.
const FLOOR = .05, BED = .012, FLAT = .0025;
// How high over a hand cloth is that this presses down, or else that falls on it.
const LAID = .03, TENT = .12;
// How far drawn cloth may stick out through what lies on it.
const THROUGH = .03;
// How near two layers of one net press each other flat.
const LAYERS = .045;
// How far a net keeps off the edges of a seat for the folds of what lies under it.
const STACK = .014;
// How much further apart than they are cut the sides of a slit may get on a seat.
const SLIT = .012;
// Cloth on a lap comes up to a hand that is no more than so far over it.
const LIFTS = [.01, .022];
// How much of the points that folds make in a hem goes on a lap. The rest is hidden by the
// folds themselves, which stand out over it.
const LEVEL = .7;
// How often folds are ironed out that lie under another net.
const IRON = 8;
// How often cloth that cuts a corner is taken out of a leg.
const CLEAR = 3;
// How near to a seat a node shows on which side of it the cloth is, and how far that takes a thread at most.
const BY = .04, PAST = .08;
// Cloth that slips over an edge so fast, in metres a second, cuts it for a picture or two. It
// would else be thrown from one side of it to the other.
const SLIPS = [.4, .9];

// What is left of pleats and folds, out of the net and into it, where it lies on
// something, for a press of 1, and between that and a hand, for one of 2.
const proudAt = press => (1 - .5 * min(1, press)) * (1 - .7 * max(0, press - 1)), deepAt = press => (1 - .8 * min(1, press)) * (1 - .7 * max(0, press - 1));

// Each node is a plane fitted to the cloth round it, so the net runs through
// the middle of pleats and folds and still ends right at the hem. A node with all
// of that on one side is not tilted further than `EVEN` lets it.
const EVEN = .01;
function weave(count, rows, u, v, apart) {
  const near = Array.from({ length: (rows + 1) * AROUND }, () => []);
  for (let n = 0; n < count; n++) for (let j = max(0, ceil(v[n] - 2)); j <= min(rows, v[n] + 2); j++) for (let i = ceil(u[n] - 2); i <= u[n] + 2; i++) {
    if (apart(n, i, j)) continue;
    const x = u[n] - i, y = v[n] - j;
    near[j * AROUND + wrap(i)].push([n, x, y, exp(-(x * x + y * y))]);
  }
  const start = new Uint32Array(near.length + 1), ids = [], weights = [];
  near.forEach((found, k) => {
    let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
    for (const [, x, y, w] of found) { a += w; b += w * x; c += w * y; d += w * x * x; e += w * x * y; f += w * y * y; }
    d += EVEN * a; f += EVEN * a;
    // First row of the inverse of the normal matrix: the value at the node itself.
    const p = d * f - e * e, q = c * e - b * f, r = b * e - c * d, det = a * p + b * q + c * r;
    for (const [n, x, y, w] of found) { ids.push(n); weights.push(w * (p + q * x + r * y) / det); }
    start[k + 1] = ids.length;
  });
  return { start, ids: Uint32Array.from(ids), weights: Float32Array.from(weights) };
}

function gather({ start, ids, weights }, from, out) {
  for (let k = 0; k + 1 < start.length; k++) {
    let x = 0, y = 0, z = 0;
    for (let m = start[k]; m < start[k + 1]; m++) {
      const w = weights[m], n = 3 * ids[m];
      x += w * from[n]; y += w * from[n + 1]; z += w * from[n + 2];
    }
    out[3 * k] = x; out[3 * k + 1] = y; out[3 * k + 2] = z;
  }
  return out;
}

// One drawn mesh: where on the net each vertex lies, and how far off it.
const at = new Float64Array(12);
function rider(mesh, { cloth, belt, centre }, { wide, at: column }, rows, place, rest, scale, [from, to]) {
  const count = cloth.length, base = new Uint32Array(count), cells = new Uint32Array(4 * count), next = new Uint32Array(count), taps = new Float32Array(8 * count), offset = new Float32Array(3 * count), normals = new Float32Array(3 * count), own = new Float32Array(count), slants = new Float32Array(count);
  const ids = Uint32Array.from(cloth, ({ id }) => id), full = Float32Array.from(asCut(mesh) ?? mesh.geometry.attributes.position.array);
  // Place and axes of the surface under a vertex.
  function under({ p, out, down }, n) {
    const b = base[n], t = 8 * n;
    let x = 0, y = 0, z = 0;
    for (let r = 0, k = 3 * b; r < 4; r++, k += 3 * wide) {
      const v = taps[t + 4 + r], a = v * taps[t], c = v * taps[t + 1], d = v * taps[t + 2], e = v * taps[t + 3];
      x += a * p[k] + c * p[k + 3] + d * p[k + 6] + e * p[k + 9];
      y += a * p[k + 1] + c * p[k + 4] + d * p[k + 7] + e * p[k + 10];
      z += a * p[k + 2] + c * p[k + 5] + d * p[k + 8] + e * p[k + 11];
    }
    const k = 3 * (b + wide + 1), q = k + 3 * wide, fu = share[2 * n], fv = share[2 * n + 1], a = (1 - fu) * (1 - fv), c = fu * (1 - fv), d = (1 - fu) * fv, e = fu * fv;
    let nx = a * out[k] + c * out[k + 3] + d * out[q] + e * out[q + 3], ny = a * out[k + 1] + c * out[k + 4] + d * out[q + 1] + e * out[q + 4], nz = a * out[k + 2] + c * out[k + 5] + d * out[q + 2] + e * out[q + 5];
    let dx = a * down[k] + c * down[k + 3] + d * down[q] + e * down[q + 3], dy = a * down[k + 1] + c * down[k + 4] + d * down[q + 1] + e * down[q + 4], dz = a * down[k + 2] + c * down[k + 5] + d * down[q + 2] + e * down[q + 5];
    let r = 1 / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-9);
    nx *= r; ny *= r; nz *= r;
    const along = dx * nx + dy * ny + dz * nz;
    dx -= along * nx; dy -= along * ny; dz -= along * nz;
    r = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
    dx *= r; dy *= r; dz *= r;
    at[0] = x; at[1] = y; at[2] = z;
    at[3] = ny * dz - nz * dy; at[4] = nz * dx - nx * dz; at[5] = nx * dy - ny * dx;
    at[6] = dx; at[7] = dy; at[8] = dz; at[9] = nx; at[10] = ny; at[11] = nz;
  }
  // How far the surface under a vertex goes down, from where `under` has put its axes, for
  // each metre across: what is folded to one side of its place goes along, or a hem that is
  // pulled askew would break up into steps, one for each pleat.
  function slant({ p }, n) {
    const f = share[2 * n], g = share[2 * n + 1], by = [-(1 - f) * (1 - f), f * (3 * f - 4), 1 + f * (2 - 3 * f), f * f];
    let x = 0, y = 0, z = 0;
    for (let c = 0, k = 3 * (base[n] + wide), q = k + 3 * wide; c < 4; c++, k += 3, q += 3) {
      x += by[c] * ((1 - g) * p[k] + g * p[q]); y += by[c] * ((1 - g) * p[k + 1] + g * p[q + 1]); z += by[c] * ((1 - g) * p[k + 2] + g * p[q + 2]);
    }
    const along = max(0, x * at[3] + y * at[4] + z * at[5]), down = x * at[6] + y * at[7] + z * at[8];
    // Less where the cloth is folded so tight that there is hardly any way across.
    return along * down / (along * along + .09 * down * down + 1e-12);
  }
  const share = new Float32Array(2 * count), spline = (f, o) => { const g = 1 - f; taps[o] = g * g * g / 6; taps[o + 1] = (3 * f * f * f - 6 * f * f + 4) / 6; taps[o + 2] = (3 * g * g * g - 6 * g * g + 4) / 6; taps[o + 3] = f * f * f / 6; };
  // Normals of the cloth laid out in the frame that the pattern is drawn in.
  const flat = new Float32Array(full.length), light = new Float32Array(full.length), { index } = mesh.geometry;
  for (let i = 0; i < full.length; i += 3) { flat[i] = full[i]; flat[i + 1] = full[i + 1] - belt; flat[i + 2] = full[i + 2] - centre; }
  for (const { id, x, d, z } of cloth) { flat[3 * id] = x; flat[3 * id + 1] = -d; flat[3 * id + 2] = z; }
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    a.fromArray(flat, 3 * tri[0]); b.fromArray(flat, 3 * tri[1]).sub(a); c.fromArray(flat, 3 * tri[2]).sub(a); b.cross(c);
    for (const i of tri) { light[3 * i] += b.x; light[3 * i + 1] += b.y; light[3 * i + 2] += b.z; }
  }
  cloth.forEach((stitch, n) => {
    const { u, v, side } = place(stitch), j = min(rows - 1, floor(v));
    // Past the edge of a vent a stitch keeps its distance from there.
    const i = side ? side.right ? max(side.i, floor(u)) : min(side.i, floor(u)) : floor(u), f = clamp(u - i, 0, 1), edge = side && i === side.i;
    base[n] = j * wide + (edge && side.right ? column[wrap(i + 1)] - 2 : column[wrap(i)] - 1);
    // The nodes round it, on its own side of a vent.
    const near = edge ? side.right ? i + 1 : i : f > .5 ? i + 1 : i, other = edge ? near : i;
    cells.set([j * AROUND + wrap(other), j * AROUND + wrap(near), min(rows, j + 1) * AROUND + wrap(other), min(rows, j + 1) * AROUND + wrap(near)], 4 * n);
    next[n] = j * AROUND + wrap(edge ? near : i + 1);
    spline(f, 8 * n); spline(v - j, 8 * n + 4);
    share[2 * n] = f; share[2 * n + 1] = v - j;
    own[n] = ease(stitch.d, from, to);
    under(rest, n);
    slants[n] = slant(rest, n);
    a.set(stitch.x - at[0], -stitch.d - at[1], stitch.z - at[2]);
    b.fromArray(light, 3 * stitch.id).normalize();
    for (let e = 0; e < 3; e++) {
      offset[3 * n + e] = scale * (a.x * at[3 + 3 * e] + a.y * at[4 + 3 * e] + a.z * at[5 + 3 * e]);
      normals[3 * n + e] = b.x * at[3 + 3 * e] + b.y * at[4 + 3 * e] + b.z * at[5 + 3 * e];
    }
  });
  for (let i = 0; i < light.length; i += 3) a.fromArray(light, i).normalize().toArray(light, i);
  const mine = new Set(ids);
  return { mesh, full, light, ids, above: [...new Set(index.array)].filter(id => !mine.has(id)), count, base, cells, next, share, own, offset, normals, under, slant, slants, copy: {}, band: [] };
}

const point = [0, 0, 0], way = [0, 0, 0, 0], place = new Vector3(), blend = new Matrix4(), back = new Matrix4(), joints = new Matrix3();

// `panels` are the meshes of one garment as { mesh, level, cloth, belt, centre },
// with { id, a, d, x, z } for each stitch of the cloth: the angle round the hips
// from the front, the depth below the belt, and where that is. The net runs from
// the depth `top` to the hem, its first rows down to `sewn` hang on the pelvis, and
// between the depths `own` the drawn cloth goes over to it. `vents` are { a, start },
// and `sideOf` may tell on which side of one a stitch is. `turned` is the angle of a
// place above the net. `below` are the nets that
// it lies on, and `sewnOn` the meshes as { mesh, level } that it goes on into
// above. Where a thigh lifts an `open` front its facing goes with the seam.
// In short steps.
export function* makingNet(human, body, floorY, { panels, sewnOn = [], top, length: given, sewn: sewnTo, own, vents = [], sideOf, turned = (x, d, z) => atan2(x, z), lets = false, lifts = true, open = false, below = [], threads: threadsOf, bend = [0, 0] }) {
  const chair = body.seat, { skeleton } = human, weight = weightOf(human), worn = wornLevels.get(skeleton), scale = skeleton.getBoneByName('pelvis').getWorldScale(new Vector3()).y, main = panels.find(p => p.level === 0) ?? panels[0], { cloth, belt } = main;
  // Vents fall between two threads.
  const turn = vents.length ? .5 : 0, net = a => { const u = ((a / (2 * PI) + .5) * AROUND - turn) % AROUND; return u < 0 ? u + AROUND : u; };
  const length = given ?? cloth.reduce((most, { d }) => max(most, d), 0), rows = ceil((length - top) / ROW), count = (rows + 1) * AROUND, high = (length - top) / rows;
  const breaks = vents.map(({ a, start }) => ({ a, start, i: wrap(round(net(a) - .5)), row: start < top ? 0 : max(2, ceil((start - top) / high)) })).sort((a, b) => a.i - b.i), columns = columnsOf(breaks);
  // On which side of a vent a stitch is, if it is near one.
  function near(stitch) {
    const u = net(stitch.a);
    for (const vent of breaks) {
      let from = u - vent.i - .5;
      from -= AROUND * round(from / AROUND);
      const side = sideOf?.(stitch, vent) || (from < 0 ? -1 : 1);
      if (abs(from) < 5 && stitch.d >= vent.start - .001) return { i: vent.i, row: vent.row, right: side > 0, u: vent.i + .5 + from };
    }
    return null;
  }
  // The last row follows the hem, which may be cut in a curve.
  const hem = new Float32Array(AROUND), sides = cloth.map(near);
  cloth.forEach(({ a, d }, n) => { const s = sides[n], u = s ? s.u : net(a); for (let i = floor(u) - 1; i < floor(u) + 3; i++) if (!s || (i > s.i) === s.right) hem[wrap(i)] = max(hem[wrap(i)], d); });
  function spot(stitch, side = near(stitch)) {
    const u = side ? side.u : net(stitch.a), i = floor(u), f = u - i, a = hem[wrap(i)], b = hem[wrap(i + 1)];
    const low = !side ? a * (1 - f) + b * f : side.right ? i <= side.i ? hem[wrap(side.i + 1)] : a * (1 - f) + b * f : i >= side.i ? hem[wrap(side.i)] : a * (1 - f) + b * f;
    return { u, v: clamp((stitch.d - top) / (low - top), 0, 1) * rows, side };
  }
  const spots = cloth.map((stitch, n) => spot(stitch, sides[n])), u = Float32Array.from(spots, ({ u }) => u), v = Float32Array.from(spots, ({ v }) => v);
  yield;
  const map = weave(cloth.length, rows, u, v, (n, i, j) => { const s = sides[n]; return s && j >= s.row && (i > s.i) !== s.right; });
  const rest = gather(map, Float32Array.from(cloth.flatMap(({ x, d, z }) => [x, -d, z])), new Float32Array(3 * count));
  const plain = surface(rows, columns);
  plain.fit(rest);
  const riders = [];
  for (const p of panels) {
    yield;
    riders.push(worn.quietly(() => ({ level: p.level, ...rider(p.mesh, p, columns, rows, spot, plain, scale, own) })));
  }
  yield;

  // Between which threads of the net a vertex right above it is. Cuffs hang there too.
  const arms = Uint8Array.from(skeleton.bones, ({ name }) => /arm|hand/.test(name));
  const edgeOf = (mesh, full, ids) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    return Array.from(ids, id => { 
      const x = full[3 * id], u = net(turned(x, belt - full[3 * id + 1], full[3 * id + 2] - main.centre)), i = floor(u), split = breaks.some(vent => !vent.row && vent.i === wrap(i));
      return { id, a: wrap(i), b: wrap(i + 1), f: split ? x < 0 ? 0 : 1 : u - i };
    })
      .filter(({ id }) => full[3 * id + 1] < belt + RIM && ![0, 1, 2, 3].some(k => arms[skinIndex.getComponent(id, k)] && skinWeight.getComponent(id, k)));
  };
  // An open front goes with what it is sewn to, and so do its first stitches, which hang
  // on the net with no share yet. The facing behind the waist goes into the seam where
  // that leaves it, or it would stand out beside the front.
  const spotAt = (full, id) => [0, 1, 2].map(e => round(2000 * full[3 * id + e])).join(), seams = open && new Set(worn.quietly(() => sewnOn.flatMap(({ mesh }) => { const full = asCut(mesh) ?? mesh.geometry.attributes.position.array; return Array.from({ length: full.length / 3 }, (_, id) => spotAt(full, id)); })));
  for (const rider of riders) {
    if (!open) { rider.edge = edgeOf(rider.mesh, rider.full, rider.above); continue; }
    const spots = Array.from({ length: rider.full.length / 3 }, (_, id) => spotAt(rider.full, id)), isSeam = id => seams.has(spots[id]), seam = edgeOf(rider.mesh, rider.full, rider.above.filter(isSeam)), index = rider.mesh.geometry.index.array;
    // Along the cloth, as the fronts lie over each other.
    const loose = new Set(rider.above.map(id => spots[id])), threads = [], ends = new Map(seam.map(({ id }) => [spots[id], id]));
    for (let k = 0; k < index.length; k++) { const a = spots[index[k]], b = spots[index[k % 3 === 2 ? k - 2 : k + 1]]; if (loose.has(a) && loose.has(b)) threads.push([a, b], [b, a]); }
    for (let size = 0; size < ends.size;) {
      size = ends.size;
      for (const [b, id] of threads.filter(([a, b]) => ends.has(a) && !ends.has(b)).map(([a, b]) => [b, ends.get(a)])) if (!ends.has(b)) ends.set(b, id);
    }
    rider.edge = [...seam, ...edgeOf(rider.mesh, rider.full, rider.ids.filter((_, n) => !rider.own[n])), ...edgeOf(rider.mesh, rider.full, rider.above.filter(id => !isSeam(id))).map(facing => ({ ...facing, to: ends.get(spots[facing.id]) }))];
  }
  if (chair && !chair.quick) for (const rider of riders) { rider.clear = cornersOf(rider); rider.world = new Float64Array(3 * rider.count); }
  const rims = worn.quietly(() => sewnOn.map(({ mesh, level }) => {
    const full = asCut(mesh) ?? mesh.geometry.attributes.position.array;
    return { mesh, level, copy: {}, edge: edgeOf(mesh, full, Uint32Array.from({ length: full.length / 3 }, (_, id) => id)) };
  }));

  yield;
  // A waistband belongs to the pelvis. A thigh that comes up right to it takes
  // hardly any of it along, or the band would fold over itself in front of the hip.
  const thighs = Uint8Array.from(skeleton.bones, ({ name }) => /^thigh/.test(name)), hips = skeleton.bones.findIndex(({ name }) => name === 'pelvis');
  const keeps = d => lets ? 1 - LETS * (1 - ease(d, .10, .14)) : 1;
  // What of a mesh is waistband, with how much a thigh may still move it.
  if (lets) for (const rider of riders) {
    const { skinIndex, skinWeight } = rider.mesh.geometry.attributes, depth = new Map(panels.find(p => p.mesh === rider.mesh).cloth.map(({ id, d }) => [id, d]));
    for (let id = 0; id < skinIndex.count; id++) {
      const by = keeps(depth.get(id) ?? belt - rider.full[3 * id + 1]);
      if (by < 1 && [0, 1, 2, 3].some(k => thighs[skinIndex.getComponent(id, k)] && skinWeight.getComponent(id, k))) rider.band.push([id, by]);
    }
  }

  yield;
  // How deep folds and pleats go inwards at a node, how far out, and how much cloth they hold.
  const deep = new Float32Array(count), proud = new Float32Array(count), rough = new Float32Array(count);
  {
    const { offset } = riders.find(r => r.mesh === main.mesh), sum = new Float32Array(count), n = new Float32Array(count);
    cloth.forEach((_, k) => {
      const node = min(rows, floor(v[k] + .5)) * AROUND + wrap(floor(u[k] + .5)), o = offset[3 * k + 2];
      deep[node] = max(deep[node], -o); proud[node] = max(proud[node], o); sum[node] += o * o; n[node]++;
    });
    for (let k = 0; k < count; k++) rough[k] = sqrt(sum[k] / max(1, n[k]));
  }
  const held = min(rows - 2, max(1, floor((sewnTo - top) / high))), sewn = (held + 1) * AROUND;
  // Whether a vent lies between two columns of a row.
  const parted = (i, di, j) => breaks.some(({ i: b, row }) => j >= row && wrap(b - min(i, i + di)) < abs(di));

  yield;
  // The cut is measured on a figure of ordinary height, the threads on this one.
  const far = (a, b) => scale * sqrt((rest[3 * a] - rest[3 * b]) ** 2 + (rest[3 * a + 1] - rest[3 * b + 1]) ** 2 + (rest[3 * a + 2] - rest[3 * b + 2]) ** 2);
  // `threads` lays the threads of each node, from one place beside it to another:
  // how much longer and shorter one may get, and how hard it is pulled back from there.
  const ends = [], sizes = [], pull = [], push = [];
  const lay = threadsOf({ rows, held, high, rest, rough });
  for (let j = 0; j <= rows; j++) for (let i = 0; i < AROUND; i++) lay(j * AROUND + i, j, i, (di, dj, ei, ej, give, least, tight, loose) => {
    if (max(j + dj, j + ej) > rows || parted(i + min(di, ei), abs(ei - di), j + max(dj, ej))) return;
    const a = (j + dj) * AROUND + wrap(i + di), b = (j + ej) * AROUND + wrap(i + ei), r = far(a, b);
    ends.push(a, b); sizes.push(r * give, r * least); pull.push(tight); push.push(loose);
  });
  // On a seat a slit gapes no wider than its overlap covers. A front that is open all the way does.
  if (chair) for (const { i, row } of breaks) if (row) for (let j = max(row, held + 1); j <= rows; j++) { ends.push(j * AROUND + i, j * AROUND + wrap(i + 1)); sizes.push(far(j * AROUND + i, j * AROUND + wrap(i + 1)) + SLIT, 0); pull.push(.5); push.push(0); }
  const E = Uint32Array.from(ends, k => 3 * k), S = Float32Array.from(sizes), tight = Float32Array.from(pull), loose = Float32Array.from(push), threads = tight.length;
  // How far down its thread a node hangs from the last row that is sewn.
  const hangs = new Float32Array(count);
  for (let k = sewn; k < count; k++) hangs[k] = hangs[k - AROUND] + 1.015 * far(k, k - AROUND);

  yield;
  // Folds that stand out are cut longer, so that the hem is level on somebody who stands. On a
  // lap each of them would end in a point. How far down every stitch goes for one line.
  const levels = [];
  if (chair && lets) for (const { ids, cells, share, offset, slants } of riders) { levels.push(level({ ids, cells, share, offset, slants })); yield; }
  function level({ ids, cells, share, offset, slants }) {
    const deepest = new Map(), step = Array.from({ length: AROUND }, (_, i) => far(rows * AROUND + i, (rows - 1) * AROUND + i)).reduce((sum, v) => sum + v) / AROUND;
    const spot = n => ({ u: cells[4 * n] % AROUND + share[2 * n], v: floor(cells[4 * n] / AROUND) + share[2 * n + 1] });
    ids.forEach((_, n) => { const { u, v } = spot(n), key = round(20 * u); if (v > rows - 3 && !(deepest.get(key)?.v >= v)) deepest.set(key, { u, v, low: v * step + offset[3 * n + 1] - offset[3 * n] * slants[n] }); });
    const rim = [...deepest.values()].sort((a, b) => a.u - b.u), count = rim.length;
    if (count < 8) return null;
    const past = (a, b) => a - b - AROUND * round((a - b) / AROUND);
    // Its own line runs through the middle of the folds within three threads.
    const off = rim.map(({ u, low }) => { let sum = 0, all = 0; for (const other of rim) { const w = max(0, 1 - abs(past(other.u, u)) / 6); sum += w * other.low; all += w; } return sum / all - low; });
    return Float32Array.from(ids, (_, n) => {
      const { u, v } = spot(n);
      let k = rim.findIndex(place => place.u >= u);
      if (k < 0) k = 0;
      const a = (k + count - 1) % count, wide = past(rim[k].u, rim[a].u) || 1, f = clamp(past(u, rim[a].u) / wide, 0, 1);
      return ((1 - f) * off[a] + f * off[k]) * (v / rows) ** 2;
    });
  }

  const points = new Float32Array(3 * cloth.length), whole = new Float32Array(3 * count);
  // How many threads the widest faces of the drawn cloth reach to both sides, by level.
  const broad = riders.reduce((all, { mesh, ids, cells, share, level }) => {
    const { array } = mesh.geometry.index, u = new Map(Array.from(ids, (id, n) => [id, cells[4 * n] % AROUND + share[2 * n]]));
    for (let k = 0; k < array.length; k++) {
      const a = u.get(array[k]), b = u.get(array[k % 3 < 2 ? k + 1 : k - 2]);
      if (a >= 0 && b >= 0) all[level] = max(all[level] ?? 1, ceil((AROUND / 2 - abs(abs(a - b) - AROUND / 2)) / 2));
    }
    return all;
  }, []), aside = new Float32Array(4 * count), squeezed = new Uint8Array(count), hurry = new Float32Array(count), lain = new Float32Array(count), other = [0, 0, 0];
  // In the fold between trunk and thigh the waist holds the cloth, not the leg.
  const free = Float32Array.from({ length: rows + 1 }, (_, j) => .08 + .92 * ease(top + j * high, sewnTo + .015, sewnTo + .165));

  // The skin matrix of a vertex, with `by` as the share its thighs keep.
  const palette = skeleton.bones.map(() => new Matrix4());
  function weigh(sum, { skinIndex, skinWeight }, id, by) {
    let spare = 0;
    sum.fill(0);
    for (let k = 0; k < 4; k++) {
      const i = skinIndex.getComponent(id, k);
      let w = skinWeight.getComponent(id, k);
      if (thighs[i]) { spare += w * (1 - by); w *= by; }
      if (w) for (let e = 0; e < 16; e++) sum[e] += w * palette[i].elements[e];
    }
    if (spare) for (let e = 0; e < 16; e++) sum[e] += spare * palette[hips].elements[e];
  }
  function readPalette(mesh) { skeleton.bones.forEach((bone, i) => palette[i].multiplyMatrices(bone.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix)); }
  // The nodes as the drawn cloth stands now, or as its cut hangs on the joints.
  function skinned(array, upTo) {
    const { mesh } = main;
    readPalette(mesh);
    cloth.forEach(({ id, d }, n) => {
      if (d > upTo) return;
      weigh(blend.elements, mesh.geometry.attributes, id, keeps(d));
      place.fromArray(array, 3 * id).applyMatrix4(blend).toArray(points, 3 * n);
    });
    return gather(map, points, whole);
  }
  const cut = riders.find(r => r.mesh === main.mesh).full, upTo = top + (held + 3) * high;

  yield;
  // The net itself, and how it falls.
  const data = { kind: lets ? 'skirt' : 'tails', floorY, weight, length, rows, held, top, high, belt, turn, breaks: breaks.map(({ i, row }) => ({ i, row })), scale, bend, rest, E, S, tight, loose, hangs, free, deep, proud };
  const core = netOf(data, body, below), { posed, folds, seek, outOf, rests, deepest, beneath, homes } = core;
  // The stitches of an open front that can turn over on the way, and their faces.
  if (open) for (const sheet of [...riders, ...rims]) {
    const { array } = sheet.mesh.geometry.index, { ids = [], cells } = sheet;
    sheet.turns = new Set([...sheet.edge.map(({ id }) => id), ...Array.from(ids).filter((_, n) => cells[4 * n] < folds)]);
    sheet.faces = Uint32Array.from(array).filter((_, k) => { const a = k - k % 3; return [a, a + 1, a + 2].some(c => sheet.turns.has(array[c])); });
  }
  // The nodes of the nets above this one which each of its own nodes lies under.
  const above = [], over = beneath.map(({ inner }) => { const covers = new Int32Array(inner.count); inner.above.push({ get net() { return cloths; }, covers }); return { covers }; });

  // ---- What is drawn: the net between two moments, and the hands on it

  const nodes = new Float32Array(4 * count);
  // Where the net is folded tighter than its nodes can follow, it is smoothed a
  // little and pleats lie flat, or they would stick out through each other. Under
  // another net nobody sees its folds, and they give way altogether.
  const tightness = new Float32Array(count), before = new Float32Array(4 * count);
  function crumple() {
    tightness.fill(0);
    const under = above.reduce((most, { net }) => max(most, net.belt - belt + net.length), -Infinity);
    smooth(rows, () => .6, .5);
    for (let pass = 0; pass < IRON && above.length; pass++) {
      posed.fit(nodes, 4);
      smooth(min(rows - 1, floor((under - top) / high)), j => ease(under - top - j * high, .03, .09), 0);
    }
    if (chair) { folded.set(tightness); layered(); }
  }
  // On a seat cloth comes to lie on itself. Its pleats are pressed flat between two such
  // layers, or one would show through the other.
  const folded = new Float32Array(count);
  function layered() {
    const { out, of } = posed, cells = new Map(), key = (x, y, z) => (floor(x / LAYERS) * 4001 + floor(y / LAYERS)) * 4001 + floor(z / LAYERS);
    posed.fit(nodes, 4);
    for (let n = sewn; n < count; n++) { const k = key(nodes[4 * n], nodes[4 * n + 1], nodes[4 * n + 2]); cells.get(k)?.push(n) ?? cells.set(k, [n]); }
    for (let n = sewn; n < count; n++) {
      const X = nodes[4 * n], Y = nodes[4 * n + 1], Z = nodes[4 * n + 2], o = of(n), row = floor(n / AROUND), i = n % AROUND;
      let near = LAYERS;
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const m of cells.get(key(X + a * LAYERS, Y + b * LAYERS, Z + c * LAYERS)) ?? []) {
        if (abs(floor(m / AROUND) - row) < 4 && abs(wrap(m - i + 48) - 48) < 5) continue;
        const x = nodes[4 * m] - X, y = nodes[4 * m + 1] - Y, z = nodes[4 * m + 2] - Z, off = x * out[o] + y * out[o + 1] + z * out[o + 2];
        if (x * x + y * y + z * z - off * off < 3e-4) near = min(near, abs(off));
      }
      tightness[n] = max(tightness[n], 1 - ease(near, .4 * LAYERS, LAYERS));
    }
  }
  // With what is beside a node counting for so much, and else what is above and below it.
  function smooth(until, share, aside) {
    const { out, of } = posed;
    before.set(nodes);
    for (let j = held + 1; j <= until; j++) for (let i = 0, by = share(j); i < AROUND; i++) {
      const n = j * AROUND + i, k = 4 * n, low = j < rows, l = parted(i, -1, j) ? n : j * AROUND + wrap(i - 1), r = parted(i, 1, j) ? n : j * AROUND + wrap(i + 1), a = n - AROUND, b = low ? n + AROUND : n, o = of(n);
      let least = 1;
      for (const m of [l, r, a, b]) { const q = of(m); least = min(least, out[o] * out[q] + out[o + 1] * out[q + 1] + out[o + 2] * out[q + 2]); }
      const fold = ease(1 - least, .25, .9);
      tightness[n] = max(tightness[n], fold);
      if (fold && low && l !== n && r !== n) for (let e = 0; e < 3; e++) nodes[k + e] += by * fold * (aside * (before[4 * l + e] + before[4 * r + e]) / 2 + (1 - aside) * (before[4 * a + e] + before[4 * b + e]) / 2 - before[k + e]);
    }
  }

  // How thick it is under a hand.
  const thick = n => BETWEEN + deepAt(2) * deep[n] + proudAt(2) * proud[n];

  let kept = [];
  function undo() {
    if (!kept.length) return;
    worn.quietly(() => { for (const { position, normal, copy } of kept) { position.array.set(copy.P); normal.array.set(copy.N); position.needsUpdate = normal.needsUpdate = true; } });
    kept = [];
  }

  // How deep in a hand a place on the cloth is, that faces along x, y, z there. It
  // gets out straight down, or into the cloth where that turns away on the side of
  // the leg: `way`, with how much of it counts.
  let hands = [], legs = null;
  function depthIn({ points, centre, to, share, most }, X, Y, Z, x, y, z, under, way) {
    if ((X - centre.x) ** 2 + (Y - centre.y) ** 2 + (Z - centre.z) ** 2 > REACH ** 2) return -1;
    const inwards = -(x * to.x + y * to.y + z * to.z), off = (X - centre.x) * x + (Y - centre.y) * y + (Z - centre.z) * z, hangs = inwards < HANGS;
    let dx = to.x - x, dy = to.y - y, dz = to.z - z, deepest = -1, far = 0;
    // Cloth that hangs beside a hand gets out on the side where most of that is not.
    if (hangs) { const s = off < 0 ? -1 : 1; dx = s * x; dy = s * y; dz = s * z; }
    const l = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
    dx *= l; dy *= l; dz *= l;
    for (let q = 0; q < points.length; q += 3) {
      const a = points[q] - X, b = points[q + 1] - Y, c = points[q + 2] - Z, t = a * dx + b * dy + c * dz;
      if (t <= deepest) continue;
      const depth = t - SLOPE * max(0, sqrt(max(0, a * a + b * b + c * c - t * t)) - under);
      if (depth > deepest) { deepest = depth; far = t; }
    }
    way[0] = dx; way[1] = dy; way[2] = dz; way[3] = share * (hangs ? ease(HANGS - inwards, 0, .15) * ease(abs(off), 0, .012) : ease(inwards, HANGS, .3)) * (1 - ease(far, most, 2 * most));
    return deepest;
  }

  // But not into the legs that it lies on.
  function outside(legs, room) {
    const met = legs.against(point[0], point[1], point[2], room, true);
    for (let h = 0; h < met.count; h++) if (met[h].leg && !met[h].shut) { point[0] += met[h].depth * met[h].x; point[1] += met[h].depth * met[h].y; point[2] += met[h].depth * met[h].z; }
  }

  // The way for `point` out of what it is sat on. A thread over a thin tube may be past the
  // middle of that already, and still goes back to the side where its node is.
  function outOfSeat(n, room) {
    const on = chair.against(...point, room);
    if (!on || !chair.quick) return on;
    const own = { ...on }, side = chair.against(nodes[4 * n], nodes[4 * n + 1], nodes[4 * n + 2], room + BY);
    if (!side || side.x * own.x + side.y * own.y + side.z * own.z > -.2) return own;
    const way = { x: side.x, y: side.y, z: side.z, depth: PAST };
    for (let by = PAST / 2; by > 2e-4; by /= 2) if (!chair.against(point[0] + (way.depth - by) * way.x, point[1] + (way.depth - by) * way.y, point[2] + (way.depth - by) * way.z, room)) way.depth -= by;
    return way;
  }

  // ---- The fold of the lap. The belt holds the cloth right below it in the thigh.

  // In front that comes out between the thigh and the belly, elsewhere on its own
  // side. The place alone tells which, so that all layers go the same way. How far
  // each of the upper nodes goes is part of a snapshot, and shows the way to all that
  // is sewn to them.
  const raised = new Float32Array(3 * folds);
  // Moves `point` the way of x, y, z as far as it is still in a leg as that is drawn,
  // and what is left a little in there straight out, but not through the floor.
  function slipOut(x, y, z) {
    let met = deepest(legs, point);
    if (!met) return false;
    const long = sqrt(x * x + y * y + z * z), [X, Y, Z] = point, first = met.depth;
    for (let far = 0; met && far < long - 1e-4; met = deepest(legs, point)) {
      const by = min(.03, long - far, 1e-4 + met.depth / max(.25, (x * met.x + y * met.y + z * met.z) / long));
      far += by;
      point[0] += by * x / long; point[1] += by * y / long; point[2] += by * z / long;
    }
    // On a leg that swings that may lead right along it, so what is not deep in there comes out straight.
    const short = chair?.quick ? 1 - ease(first, 0, SHALLOW) : 0;
    if (short) { point[0] += short * (X - point[0]); point[1] += short * (Y - point[1]); point[2] += short * (Z - point[2]); met = deepest(legs, point); }
    // Not at once as the fold begins.
    const by = met ? max(short, (1 - ease(met.depth, ...TOUCH)) * (chair ? ease(long, 0, .015) : 1)) : 0;
    for (let pass = 0; by && met && pass < 3; pass++, met = deepest(legs, point)) { point[0] += by * met.depth * met.x; point[1] += by * met.depth * met.y; point[2] += by * met.depth * met.z; }
    point[1] = onFloor(point[1]);
    return true;
  }

  // What would hang below the floor lies on it, pressed thin in the order in which it hung.
  function onFloor(y) {
    const deep = floorY + .0045 - y;
    return deep > 0 ? floorY + .0045 - .0035 * deep / (deep + .0035) : y;
  }

  const cloths = {
    ...core, below, riders, nodes, tightness, folded, above, end: Uint8Array.from({ length: count }, (_, n) => { const j = floor(n / AROUND); return j === rows || parted(n % AROUND, 1, j) || parted(n % AROUND, -1, j) ? 1 : 0; }),
    meshes: new Set(riders.map(({ mesh }) => mesh)),
    // What of a mesh the net moves.
    moves: mesh => { const { ids, own } = riders.find(rider => rider.mesh === mesh); return new Set(ids.filter((_, n) => own[n])); },
    // Where the cloth stands now, as it is drawn, and its waist, as it is cut.
    * stand() {
      const whole = worn.quietly(() => skinned(main.mesh.geometry.attributes.position.array, Infinity)).slice();
      yield;
      return { whole, pin: Float64Array.from(skinned(cut, upTo).subarray(0, 3 * sewn)) };
    },
    // Where its waist is in this pose, and on legs that are straight all of its cut.
    hold(straight) {
      const now = skinned(cut, straight ? Infinity : upTo);
      return { pin: Float64Array.from(now.subarray(0, 3 * sewn)), hung: straight ? now.slice() : null };
    },
    // The net at `u` of the way from one snapshot to the next.
    spread({ x, z, c, s }, a, b, u) {
      for (let k = 0; k < 4 * count; k += 4) {
        const X = a[k] + (b[k] - a[k]) * u, Z = a[k + 2] + (b[k + 2] - a[k + 2]) * u;
        nodes[k] = x + c * X - s * Z; nodes[k + 1] = floorY + a[k + 1] + (b[k + 1] - a[k + 1]) * u; nodes[k + 2] = z + s * X + c * Z; nodes[k + 3] = a[k + 3] + (b[k + 3] - a[k + 3]) * u;
      }
      for (let n = 0; n < folds; n++) {
        const k = 4 * count + 3 * n, X = a[k] + (b[k] - a[k]) * u, Z = a[k + 2] + (b[k + 2] - a[k + 2]) * u;
        nodes[4 * n] += raised[3 * n] = c * X - s * Z; nodes[4 * n + 1] += raised[3 * n + 1] = a[k + 1] + (b[k + 1] - a[k + 1]) * u; nodes[4 * n + 2] += raised[3 * n + 2] = s * X + c * Z;
      }
      posed.fit(nodes, 4);
      hands = []; squeezed.fill(0);
    },
    // How fast its nodes go at `u` of the way from the second to the third of four snapshots that
    // are so many seconds apart.
    hasten([a, b, c, d], u, seconds) {
      const v = 1 - u, p = -v * v / 2, q = (3 * u * u - 4 * u) / 2, r = (4 * v - 3 * v * v) / 2, s = u * u / 2;
      for (let n = 0; n < count; n++) {
        const way = e => p * a[4 * n + e] + q * b[4 * n + e] + r * c[4 * n + e] + s * d[4 * n + e];
        hurry[n] = ease(sqrt(way(0) ** 2 + way(1) ** 2 + way(2) ** 2) / seconds, ...SLIPS);
      }
    },
    // How thick the cloth is so far below the waist, pressed flat on a leg.
    thickAt(depth) {
      const j = round((depth - top) / high);
      let sum = 0;
      if (j <= rows) for (let i = 0, n = max(held, j) * AROUND; i < AROUND; i++, n++) sum += thick(n) + (below.length ? 0 : .5 * ROOM - BETWEEN);
      return sum / AROUND;
    },
    // How many points of a hand on the floor it falls over, if that goes aside so far.
    falls(points, x, z) {
      return points.reduce((sum, q) => {
        for (let n = sewn; n < count; n++) {
          const high = nodes[4 * n + 1] - q.y;
          if (high > LAID && high < TENT && (q.x + x - nodes[4 * n]) ** 2 + (q.z + z - nodes[4 * n + 2]) ** 2 < BED * BED) return sum + 1;
        }
        return sum;
      }, 0);
    },
    // How thick it is under a hand that leans on the floor, if it lies there.
    bed(points) {
      let most = 0;
      for (let n = sewn; n < count; n++) if (nodes[4 * n + 1] < floorY + FLOOR) for (let q = 0; q < points.length; q++) {
        if ((points[q].x - nodes[4 * n]) ** 2 + (points[q].z - nodes[4 * n + 2]) ** 2 > BED * BED) continue;
        most = min(FLAT, max(most, thick(n) + OVER - BETWEEN));
        break;
      }
      return most;
    },
    // Goes down with a hand that lies on it, with its `points` all over it, in the
    // direction `to` and as far as `most`, by a `share`. It stays `above` what is
    // between them and out of the legs, with room for the nets `below` it.
    pressed(hand) {
      const { out, of } = posed, { above, below: lower, legs } = hand, way = [0, 0, 0, 0];
      let thickest = 0;
      for (let n = sewn; n < count; n++) {
        const k = 4 * n, o = of(n), deepest = depthIn(hand, nodes[k], nodes[k + 1], nodes[k + 2], out[o], out[o + 1], out[o + 2], UNDER, way);
        if (deepest < -.02) continue;
        nodes[k + 3] = max(nodes[k + 3], 2 - 2 * ease(-deepest, 0, .02));
        thickest = max(thickest, thick(n));
        let by = (deepest + above + proudAt(2) * proud[n]) * way[3];
        if (chair && by < 0) by *= (1 - ease(above - by, ...LIFTS)) * ease(-(out[o] * hand.to.x + out[o + 1] * hand.to.y + out[o + 2] * hand.to.z), .4, .8);
        if (!(chair ? by : by > 0)) continue;
        squeezed[n] = 1;
        for (let e = 0; e < 3; e++) point[e] = nodes[k + e] + by * way[e];
        outside(legs, max(.5 * ROOM, lower) + deepAt(2) * deep[n]);
        nodes[k] = point[0]; nodes[k + 1] = max(floorY + OVER, point[1]); nodes[k + 2] = point[2];
      }
      if (thickest) hands.push(hand);
      return thickest;
    },
    // Between two moments cloth may have come through what it lies on: the body, as
    // it is drawn, and the nets below.
    settle(drawn) {
      if (drawn) legs = drawn;
      for (const { covers: cover } of over) cover.fill(-1);
      for (let n = 0; n < count; n++) {
        const k = 4 * n, give = free[floor(n / AROUND)];
        if (drawn && n >= sewn) {
          const met = drawn.against(nodes[k], nodes[k + 1], nodes[k + 2], .5 * ROOM + .25 * deep[n], true);
          for (let h = 0; h < met.count; h++) {
            const { x, y, z, depth, shut } = met[h], held = rests(y, nodes[k], nodes[k + 1], nodes[k + 2]), out = min(depth, .03) * give * (1 - held);
            if (shut || held === 1) continue;
            nodes[k] += out * x; nodes[k + 1] += out * y; nodes[k + 2] += out * z;
          }
        }
        lain[n] = 0;
        for (const [b, { inner }] of beneath.entries()) {
          const m = seek(inner, inner.nodes, 4, nodes[k], nodes[k + 1], nodes[k + 2], homes[b][n], true), on = outOf(inner, inner.nodes, 4, m, nodes[k], nodes[k + 1], nodes[k + 2]);
          if (!on) continue;
          over[b].covers[m] = n;
          if (chair) lain[n] = max(lain[n], (1 - ease(on.beside, .3 * OFF * OFF, OFF * OFF)) * (1 - ease(on.off, .03, .06)));
          let depth = BETWEEN + inner.proud[m] * proudAt(inner.nodes[4 * m + 3]) * (1 - .85 * inner.tightness[m]) + .4 * deep[n] - on.off;
          // Of a net in folds on a seat another layer may be nearest at the next moment, but
          // not where it lies on the lap.
          if (depth > 0 && chair) depth *= (1 - ease(depth, .012, .035) * (1 - ease(on.y, .4, .8))) * (1 - ease(on.beside, .3 * OFF * OFF, OFF * OFF));
          if (depth > 0) { nodes[k] += depth * on.x; nodes[k + 1] += depth * on.y; nodes[k + 2] += depth * on.z; }
        }
        nodes[k + 1] = max(floorY + OVER, nodes[k + 1]);
        const held = chair?.against(nodes[k], nodes[k + 1], nodes[k + 2], OVER);
        if (held) { const by = held.depth * (1 - hurry[n]); nodes[k] += by * held.x; nodes[k + 1] += by * held.y; nodes[k + 2] += by * held.z; }
      }
      // A node that none of them lies on right there has what lies on the next one.
      for (const [b, { covers: cover }] of over.entries()) {
        const { rows: last } = beneath[b].inner;
        for (let pass = 0; pass < 2; pass++) {
          const lone = cover.slice();
          for (let m = 0; m < cover.length; m++) if (cover[m] < 0) {
            const j = floor(m / AROUND), i = m % AROUND;
            cover[m] = max(lone[j * AROUND + wrap(i - 1)], lone[j * AROUND + wrap(i + 1)], j ? lone[m - AROUND] : -1, j < last ? lone[m + AROUND] : -1);
          }
        }
        if (chair) find(beneath[b].inner, cover);
      }
    },
    crumple,
    // The surface cuts the corners of its nodes over a knee, and the wide faces of a
    // pleat those of the surface. Where that takes them into a leg as it is drawn, the
    // nodes round there go out as far.
    // Or only those that a hand has moved.
    clear(drawn, level, moved = false) {
      const wide = broad[level] ?? 1;
      for (let pass = 0; pass < CLEAR; pass++) {
        aside.fill(0);
        for (let n = sewn; n < count; n++) if (!moved || squeezed[n]) for (const reach of [0, wide]) {
          const j = floor(n / AROUND), i = n % AROUND, l = j * AROUND + wrap(i - reach), r = j * AROUND + wrap(i + reach);
          if (reach && (parted(i, reach, j) || parted(i, -reach, j))) continue;
          posed.mid(posed.of(l), point);
          if (reach) { posed.mid(posed.of(r), other); for (let e = 0; e < 3; e++) point[e] = (point[e] + other[e]) / 2; }
          const met = drawn.against(point[0], point[1], point[2], .4 * ROOM + .25 * deep[n], true);
          for (let h = 0; h < met.count; h++) {
            const { x, y, z, depth, shut, leg } = met[h], held = rests(y, nodes[4 * n], nodes[4 * n + 1], nodes[4 * n + 2]), out = min(depth, .02) * free[j] * (1 - held);
            if (shut || !leg || held === 1) continue;
            for (let m = -reach; m <= reach; m++) {
              const k = 4 * (j * AROUND + wrap(i + m));
              if (out > aside[k + 3]) { aside[k] = out * x; aside[k + 1] = out * y; aside[k + 2] = out * z; aside[k + 3] = out; }
            }
          }
          // Nor does the surface cut the edges of the seat.
          const on = chair && !moved && !(reach && chair.quick) && outOfSeat(n, OVER + .25 * deep[n] + STACK * lain[n]);
          if (on) for (let m = -reach, by = on.depth * (1 - hurry[n]); m <= reach; m++) {
            const k = 4 * (j * AROUND + wrap(i + m));
            if (by > aside[k + 3]) { aside[k] = by * on.x; aside[k + 1] = by * on.y; aside[k + 2] = by * on.z; aside[k + 3] = by; }
          }
        }
        for (let k = 0; k < 4 * count; k += 4) for (let e = 0; e < 3; e++) nodes[k + e] += aside[k + e];
        posed.fit(nodes, 4);
      }
    },
    // The way out for what has come through the cloth, for the deepest of some
    // points, or along `aside` for all of them. Only what has cloth right beside
    // it can be in there.
    wayOut(points, aside) {
      const way = new Vector3(), { out, of } = posed;
      let least = AIR, far = 0;
      for (const q of points) {
        let near = BESIDE ** 2, node = -1;
        for (let n = 0; n < count; n++) {
          const x = q.x - nodes[4 * n], y = q.y - nodes[4 * n + 1], z = q.z - nodes[4 * n + 2], r = x * x + y * y + z * z;
          if (r < near) { near = r; node = n; }
        }
        if (node < 0) continue;
        // Along `aside` it goes beyond the cloth, whichever face that turns to it.
        const o = of(node), onto = aside ? aside.x * out[o] + aside.y * out[o + 1] + aside.z * out[o + 2] : 1, face = onto < 0 ? -1 : 1, off = face * ((q.x - nodes[4 * node]) * out[o] + (q.y - nodes[4 * node + 1]) * out[o + 1] + (q.z - nodes[4 * node + 2]) * out[o + 2]) - (face < 0 ? deep : proud)[node];
        if (off >= AIR || near - (off + (face < 0 ? deep : proud)[node]) ** 2 >= .0006) continue;
        if (aside) far = max(far, (AIR - off) / max(SLANT, abs(onto)));
        else if (off < least) { least = off; way.set(out[o], out[o + 1], out[o + 2]).multiplyScalar(AIR - off); }
      }
      return aside ? way.copy(aside).multiplyScalar(far) : way;
    },
    // How far the cloth stands out at a node.
    standsOut: n => proud[n] * proudAt(nodes[4 * n + 3]) * (1 - .85 * tightness[n]),
    // `sat` is how much of its final place cloth on a seat has, from 0 to 1.
    wear(level, a, b, u, sat) {
      for (const rider of riders) if (rider.level === level) put(rider, sat);
      for (const rim of rims) if (rim.level === level) { keep(rim); lift(rim); relight(rim); }
    },
    undo,
  };
  return cloths;

  // On a seat a net lies in folds under this one, and every layer has it over itself:
  // for each node without one, the nearest node of this net.
  function find({ count: many, nodes: q }, cover) {
    const cells = new Map(), key = (x, y, z) => (floor(x / CAUGHT) * 4001 + floor(y / CAUGHT)) * 4001 + floor(z / CAUGHT);
    for (let n = 0; n < count; n++) { const k = key(nodes[4 * n], nodes[4 * n + 1], nodes[4 * n + 2]); cells.get(k)?.push(n) ?? cells.set(k, [n]); }
    for (let m = 0; m < many; m++) if (cover[m] < 0) {
      const x = q[4 * m], y = q[4 * m + 1], z = q[4 * m + 2];
      let least = .5 * CAUGHT * CAUGHT;
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const n of cells.get(key(x + i * CAUGHT, y + j * CAUGHT, z + k * CAUGHT)) ?? []) {
        const r = (nodes[4 * n] - x) ** 2 + (nodes[4 * n + 1] - y) ** 2 + (nodes[4 * n + 2] - z) ** 2;
        if (r < least) { least = r; cover[m] = n; }
      }
    }
  }

  // Keeps a drawn point under the nets that lie on this one. Pleats and folds are
  // finer than a net, and the cloth above presses them flat.
  function tuck(point, a, b, c, d) {
    for (const { net, covers } of above) {
      let m = -1;
      for (const own of [a, b, c, d]) if (covers[own] >= 0) m = covers[own];
      if (m < 0) continue;
      const { nodes: q, posed, deep, tightness, folded, end } = net;
      m = seek(net, q, 4, point[0], point[1], point[2], m, false);
      const [x, y, z, nx, ny, nz] = posed.near(posed.of(m), point), X = point[0] - x, Y = point[1] - y, Z = point[2] - z, off = X * nx + Y * ny + Z * nz, beside = sqrt(max(0, X * X + Y * Y + Z * Z - off * off));
      // Where that cloth is folded back on itself, only the layers that lie the same way count.
      if (nx * at[9] + ny * at[10] + nz * at[11] < -.3 && !(chair && folded[m] < .3)) continue;
      const by = off + BETWEEN + deep[m] * deepAt(q[4 * m + 3]) * (1 - .85 * tightness[m]);
      if (by <= 0 || off > (chair ? 1.7 : 1) * THROUGH) continue;
      // Right beside its hem or a vent the cloth comes up again.
      const part = (end[m] ? by * (1 - ease(beside, .004, OFF)) : by) * (chair ? 1 - ease(off, THROUGH, 1.7 * THROUGH) : 1);
      point[0] -= part * nx; point[1] -= part * ny; point[2] -= part * nz;
    }
  }

  // What has turned over is lit from its other side, or it would shine pale. A stitch on
  // the fold keeps its light, as some of the cloth around it is lit well.
  function relight({ mesh, turns, faces }) {
    if (!faces) return;
    const { attributes } = mesh.geometry, { array: P } = attributes.position, { array: N } = attributes.normal, side = new Vector3(), spots = new Map(), lit = new Map();
    const spot = id => {
      if (!spots.has(id)) {
        weigh(blend.elements, attributes, id, 1);
        spots.set(id, new Vector3().fromArray(P, 3 * id).applyMatrix4(blend));
        if (turns.has(id)) lit.set(id, { now: new Vector3().fromArray(N, 3 * id).transformDirection(blend), sum: new Vector3(), well: 0, all: 0 });
      }
      return spots.get(id);
    };
    for (let k = 0; k < faces.length; k += 3) {
      const a = spot(faces[k]), way = place.subVectors(spot(faces[k + 1]), a).cross(side.subVectors(spot(faces[k + 2]), a));
      for (let e = 0; e < 3; e++) {
        const at = lit.get(faces[k + e]);
        if (!at) continue;
        const by = way.dot(at.now);
        at.sum.add(way); at.well += max(0, by); at.all += abs(by);
      }
    }
    for (const [id, { now, sum, well, all }] of lit) {
      const by = all && 1 - ease(well / all, 0, .3);
      if (!by) continue;
      weigh(blend.elements, attributes, id, 1);
      now.lerp(sum.normalize(), by).transformDirection(blend.invert()).toArray(N, 3 * id);
    }
  }

  // To `undo` what is drawn.
  function keep({ mesh, copy }) {
    const { position, normal } = mesh.geometry.attributes, P = position.array, N = normal.array;
    copy.P ??= P.slice(); copy.N ??= N.slice();
    copy.P.set(P); copy.N.set(N);
    kept.push({ position, normal, copy });
    position.needsUpdate = normal.needsUpdate = true;
    readPalette(mesh);
  }
  // What is above the net goes the way of its first row, unless that would take it
  // through what is worn over it.
  function lift({ mesh, edge }) {
    if (!lifts) return;
    const { attributes } = mesh.geometry, P = attributes.position.array;
    for (const { id, a, b, f, to } of edge) {
      const [x, y, z] = [0, 1, 2].map(e => (1 - f) * raised[3 * a + e] + f * raised[3 * b + e]);
      if (!(abs(x) + abs(y) + abs(z) > 1e-5)) continue;
      weigh(blend.elements, attributes, id, 1);
      place.fromArray(P, 3 * id).applyMatrix4(blend).toArray(point);
      if (to != null) {
        // The seam itself has gone already.
        const own = point.slice(), part = ease(sqrt(x * x + y * y + z * z), .001, .01);
        weigh(back.elements, attributes, to, 1);
        place.fromArray(P, 3 * to).applyMatrix4(back).toArray(point);
        for (let e = 0; e < 3; e++) point[e] = own[e] + part * (point[e] - own[e]);
      }
      if (to != null || slipOut(x, y, z)) place.fromArray(point).applyMatrix4(back.copy(blend).invert()).toArray(P, 3 * id);
    }
  }

  // Write a mesh on the posed net, back through its own joints.
  function put(rider, sat) {
    const { mesh, ids, count, cells, next, share: spots, own, offset, normals, under, slant, slants, band, full, light } = rider, world = sat && rider.world;
    const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, P = position.array, N = normal.array, J = skinIndex.array, W = skinWeight.array;
    keep(rider);
    // The band hangs as it is cut, whatever a lap has made of it.
    if (lets) { P.set(full); N.set(light); }
    for (const [id, by] of band) {
      weigh(blend.elements, mesh.geometry.attributes, id, 1);
      back.copy(blend).invert();
      weigh(blend.elements, mesh.geometry.attributes, id, by);
      place.fromArray(P, 3 * id).applyMatrix4(blend).applyMatrix4(back).toArray(P, 3 * id);
      place.fromArray(N, 3 * id).transformDirection(blend).transformDirection(back).toArray(N, 3 * id);
    }
    lift(rider);
    const bones = palette.map(m => m.elements), line = levels[riders.indexOf(rider)], sits = line && legs ? LEVEL * (1 - ease(min(...legs.rods.filter(rod => rod.leg).map(({ is }) => -is[5])), .92, .985)) : 0;
    for (let n = 0; n < count; n++) {
      const part = own[n];
      if (!part) continue;
      under(posed, n);
      const a_ = cells[4 * n], b_ = cells[4 * n + 1], c_ = cells[4 * n + 2], d_ = cells[4 * n + 3];
      const lies = max(nodes[4 * a_ + 3], nodes[4 * b_ + 3], nodes[4 * c_ + 3], nodes[4 * d_ + 3]), crushed = max(tightness[a_], tightness[b_], tightness[c_], tightness[d_]);
      // Where cloth lies on something its folds are pressed flat.
      const o = 3 * n, a = offset[o] * (1 - .8 * crushed), d = offset[o + 1] * (1 - .8 * crushed) + (chair ? a * (slant(posed, n) - slants[n]) + (sits && sits * line[n]) : 0), e = offset[o + 2] * (1 - .85 * crushed) * (offset[o + 2] < 0 ? deepAt(lies) : proudAt(lies));
      let x = at[0] + a * at[3] + d * at[6] + e * at[9], z = at[2] + a * at[5] + d * at[8] + e * at[11], y = at[1] + a * at[4] + d * at[7] + e * at[10];
      if (above.length && !chair) { point[0] = x; point[1] = y; point[2] = z; tuck(point, a_, b_, c_, d_); [x, y, z] = point; }
      // Between the nodes of the net fingers would still reach through. Only by a
      // little: a hand that is deeper is in the leg, and cloth pushed after it would
      // open over the knee. On a lap a coat would get under the skirt.
      if (!(chair && below.length)) for (const hand of hands) {
        const by = min(MORE, (depthIn(hand, x, y, z, at[9], at[10], at[11], .5 * UNDER, way) + hand.above) * way[3]);
        if (!(by > 0)) continue;
        point[0] = x + by * way[0]; point[1] = y + by * way[1]; point[2] = z + by * way[2];
        outside(hand.legs, max(.5 * ROOM, hand.below));
        [x, y, z] = point;
      }
      if (above.length && chair) { point[0] = x; point[1] = y; point[2] = z; tuck(point, a_, b_, c_, d_); [x, y, z] = point; }
      y = onFloor(y);
      const onSeat = chair?.against(x, y, z, .007 + (below.length ? .004 * max(lain[a_], lain[b_], lain[c_], lain[d_]) : 0), true);
      if (onSeat) { const by = (onSeat.depth - .0035 * onSeat.depth / (onSeat.depth + .0035)) * (1 - max(hurry[a_], hurry[b_], hurry[c_], hurry[d_])); x += by * onSeat.x; y += by * onSeat.y; z += by * onSeat.z; }
      let m0 = 0, m1 = 0, m2 = 0, m4 = 0, m5 = 0, m6 = 0, m8 = 0, m9 = 0, ma = 0, mc = 0, md = 0, me = 0;
      const id = ids[n];
      for (let k = 4 * id; k < 4 * id + 4; k++) {
        const w = W[k];
        if (!w) continue;
        const m = bones[J[k]];
        m0 += w * m[0]; m1 += w * m[1]; m2 += w * m[2]; m4 += w * m[4]; m5 += w * m[5]; m6 += w * m[6];
        m8 += w * m[8]; m9 += w * m[9]; ma += w * m[10]; mc += w * m[12]; md += w * m[13]; me += w * m[14];
      }
      // Where the lap folds, the belt holds what is right below it in the thigh.
      let share = part;
      const k = 3 * id;
      if (legs && a_ < folds) {
        const X = P[k], Y = P[k + 1], Z = P[k + 2], left = 1 - part, fu = spots[2 * n], fv = spots[2 * n + 1], b = next[n], way = e => (1 - fv) * ((1 - fu) * raised[3 * a_ + e] + fu * raised[3 * b + e]) + (c_ < folds ? fv * ((1 - fu) * raised[3 * c_ + e] + fu * raised[3 * (b + AROUND) + e]) : 0);
        point[0] = part * x + left * (m0 * X + m4 * Y + m8 * Z + mc); point[1] = part * y + left * (m1 * X + m5 * Y + m9 * Z + md); point[2] = part * z + left * (m2 * X + m6 * Y + ma * Z + me);
        slipOut(way(0), way(1), way(2));
        [x, y, z] = point;
        share = 1;
      }
      if (world) { world[o] = x; world[o + 1] = y; world[o + 2] = z; }
      // They then no longer shade it as they do where it hangs.
      const flat = max(.85 * crushed, .5 * min(1.6, lies)), na = normals[o] * (1 - flat), nd = normals[o + 1] * (1 - flat), ne = normals[o + 2] + flat * ((normals[o + 2] < 0 ? -1 : 1) - normals[o + 2]);
      const X = na * at[3] + nd * at[6] + ne * at[9], Y = na * at[4] + nd * at[7] + ne * at[10], Z = na * at[5] + nd * at[8] + ne * at[11];
      const c0 = m5 * ma - m6 * m9, c1 = m6 * m8 - m4 * ma, c2 = m4 * m9 - m5 * m8;
      let det = m0 * c0 + m1 * c1 + m2 * c2;
      // Two legs far apart can cancel each other out.
      if (abs(det) < 1e-5) det = det < 0 ? -1e-5 : 1e-5;
      const c3 = m2 * m9 - m1 * ma, c4 = m0 * ma - m2 * m8, c5 = m1 * m8 - m0 * m9, c6 = m1 * m6 - m2 * m5, c7 = m2 * m4 - m0 * m6, c8 = m0 * m5 - m1 * m4;
      const qx = x - mc, qy = y - md, qz = z - me, f = share / det, keep = 1 - part;
      P[k] = (1 - share) * P[k] + f * (c0 * qx + c1 * qy + c2 * qz);
      P[k + 1] = (1 - share) * P[k + 1] + f * (c3 * qx + c4 * qy + c5 * qz);
      P[k + 2] = (1 - share) * P[k + 2] + f * (c6 * qx + c7 * qy + c8 * qz);
      const sign = det < 0 ? -1 : 1;
      let nx = sign * (c0 * X + c1 * Y + c2 * Z), ny = sign * (c3 * X + c4 * Y + c5 * Z), nz = sign * (c6 * X + c7 * Y + c8 * Z);
      const s = part / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-12);
      N[k] = keep * N[k] + s * nx; N[k + 1] = keep * N[k + 1] + s * ny; N[k + 2] = keep * N[k + 2] + s * nz;
    }
    if (world) rider.clear(world, chair, .0015 + (below.length ? .003 : 0), (n, x, y, z) => {
      weigh(blend.elements, mesh.geometry.attributes, ids[n], 1);
      place.set(x, y, z).multiplyScalar(sat).applyMatrix3(joints.setFromMatrix4(blend).invert());
      P[3 * ids[n]] += place.x; P[3 * ids[n] + 1] += place.y; P[3 * ids[n] + 2] += place.z;
    });
    relight(rider);
  }
}
