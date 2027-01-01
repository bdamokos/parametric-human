import { MathUtils, Triangle, Vector3 } from 'three';
import { glance, placeKey } from '../geometry.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { runs, upload } from '../shared/upload.mjs';
import { sourceFaces } from './lidline.mjs';
import { eyeShape } from './anatomy.mjs';
import { COLUMNS } from './material.mjs';
import { angle, sine } from './series.mjs';

const { smoothstep, clamp, lerp } = MathUtils;
const { abs, exp, sin, hypot, sqrt, max, min } = Math;

// Lids slide on the eye. Expression targets are straight offsets, so half a
// blink cuts through the globe, stacked targets overshoot, and none of them
// knows where the cornea points. Read each lid vertex as a direction from the
// centre of the eye and a height above its surface instead: blend directions
// and heights apart, meet the two lids at one line, then stand every vertex on
// the surface as it is turned now. The result depends on the pose alone.
const REACH = .025, HOLD = .017;    // the solve fades out between these distances from the eye
const TOUCH = .0001, SKIN = .0018;  // least height of the back of a lid and of its outer skin
const BACK = .0006;                 // most that a pose lifts the back of a lid
const PUSH = .0018;                 // most that the eye lifts it as the lid shuts, or it would come out through the lid
const SHUT = .0024;
const ROOM = .0023;                 // least height of the skin of a shut upper lid above its margin, over a back that the eye pushes out
const LIFT = .0006;                 // most a pose raises a margin off the eye
const RISE = .54;                   // most the lower lid climbs, as a share of the opening
const EDGE = .004;                  // angle between two margins in contact
const LEVEL = .8;                   // how far shut lids meet up the way from the lower margin to a straight line
// The wide flat faces of a coarser skin cut below the back of the lid, and its
// margins are not the same curve. Shut, its back sinks and the lids overlap.
const SINK = .0018, LAP = .14;
const HEM = .01;                    // the same overlap on the first skin, so that no light shows between its edges
const DRAWN = [0, .6];             // how far shut a lid is while a fold in front of the inner corner draws back
const CORNER = [.0015, .005];       // near a corner the skin moves by the millimetres of the margin, from here to there less
const FADE = [.0003, .0045];        // the same with the distance from the margin

// The skin before any lid moved. Solvers for breathing and the like put a copy
// of the geometry in place, and the copy takes this record along.
const REST = Symbol('skin at rest');
/** Positions and normals of a skin before its lids moved. */
export const skinAtRest = geometry => geometry.userData[REST] ?? geometry.attributes;

// Shares of a face to check: its middle and the middle of each edge, then
// the points of the face and its edges nearest to the centres of the eye and of
// the corneal dome.
const SPOTS = Float64Array.from([1 / 3, 1 / 3, 1 / 3, .5, .5, 0, 0, .5, .5, .5, 0, .5, ...Array(24).fill(0)]);
const FIXED = 12;
function spot(at, s, t) {
  // On an edge the third corner has no share. Rounding must not give it one.
  const rest = 1 - s - t;
  SPOTS[at] = rest > 1e-9 ? rest : 0;
  SPOTS[at + 1] = s;
  SPOTS[at + 2] = t;
  return at + 3;
}

// The corners stay put when the lower lid follows the gaze.
const taper = c => sin(Math.PI * c / (COLUMNS - 1)) ** .6;
const TAPER = Float64Array.from({ length: COLUMNS }, (_, c) => taper(c));
// A closing lid stays draped over the cornea: the middle comes down last. The
// outer end must not run ahead of its corner, or the margin hooks up into it.
const drape = u => 1.7 * sin(Math.PI * (u > .5 ? .25 + .5 * u : u));
// The lower lid rises most below the outer corner, which keeps it a sharp V.
const wing = u => 3 * smoothstep(u, .4, .85) * (1 - smoothstep(u, .95, 1));
const raise = (u, e) => min(1, 1.15 * sin(Math.PI * u) ** 1.5) * (1 - .45 * smoothstep(e ? 1 - u : u, .6, .9));
const elevation = (y, z) => angle(y, max(1e-4, z));

// Each eye gets one slice of slots, `from[e]` to `from[e + 1]`, so that it can
// be solved by itself.
function gather({ geometry }, position, eyes, size, folded) {
  const sides = [[], []], p = new Vector3(), count = geometry.userData.sourceVertexCount ?? position.count;
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i).divideScalar(size);
    const e = p.x > 0 ? 0 : 1, t = eyes[e].template;
    const dx = (e ? -1 : 1) * (p.x - t.x), dy = p.y - t.y, dz = p.z - t.z;
    const brow = dx > -.018 && dx < .036 && dy > .008 && dy < .025 && dz > -.002;
    if ((p.distanceTo(t) <= REACH && dz >= -.004) || brow || folded.has(i)) sides[e].push(i);
  }
  const ids = sides.flat(), slots = new Map(ids.map((i, k) => [i, k]));
  return { slots, ids, from: [0, sides[0].length, ids.length], owner: Uint8Array.from(ids, (_, k) => k < sides[0].length ? 0 : 1) };
}

// Weighted sums of vertices as flat lists.
function compile(rows, slots) {
  const start = new Uint16Array(rows.length + 1), slot = [], weight = [];
  rows.forEach((row, i) => {
    for (const [v, w] of row) {
      slot.push(3 * slots.get(v));
      weight.push(w);
    }
    start[i + 1] = slot.length;
  });
  return { count: rows.length, start, slot: Uint16Array.from(slot), weight: Float64Array.from(weight) };
}

// Values at rest stay, and these are the buffers to write to. A buffer that somebody
// else made for this figure stays in place, because they write to it as well.
function lend(part, geometry) {
  const own = {}, lent = {};
  for (const key of ['position', 'normal']) if (lent[key] = geometry.attributes[key] !== part.source[key]) own[key] = geometry.attributes[key];
  return Object.assign(part, { geometry, own, lent, solved: [false, false] });
}

function bindMesh(mesh, eyes, lines, size, folded) {
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  if (geometry.userData[REST]?.position.count !== position.count) geometry.userData[REST] = { position, normal };
  const source = geometry.userData[REST];
  const { slots, ids, from, owner } = gather(mesh, source.position, eyes, size, folded), n = ids.length, { sourceEdges, sourceVertexCount } = geometry.userData;
  // Subdivision adds the middle of every edge. Those follow both ends.
  const middles = [0, 1].map(e => Int32Array.from((sourceEdges ?? []).flatMap(([a, b], k) => {
    const i = slots.get(a) ?? slots.get(b);
    return i !== undefined && owner[i] === e ? [sourceVertexCount + k, slots.get(a) ?? n, slots.get(b) ?? n] : [];
  })));
  const influences = mesh.morphTargetInfluences;
  const morph = geometry.morphAttributes, names = Object.entries(mesh.morphTargetDictionary);
  const base = new Float32Array(3 * n), baseNormal = new Float32Array(3 * n);
  const read = (attribute, out, by = 1) => ids.forEach((i, k) => {
    out[3 * k] = attribute.getX(i) / by;
    out[3 * k + 1] = attribute.getY(i) / by;
    out[3 * k + 2] = attribute.getZ(i) / by;
  });
  read(source.position, base, size);
  read(source.normal, baseNormal);
  const targets = names.map(([name, index]) => {
    const delta = new Float32Array(3 * n), normal = new Float32Array(3 * n);
    read(glance(morph.position[index]), delta, size);
    if (morph.normal) read(glance(morph.normal[index]), normal);
    const moves = [0, 1].map(e => delta.subarray(3 * from[e], 3 * from[e + 1]).some(v => abs(v) > 1e-6));
    return { name, index, delta, normal, moves };
  }).filter(({ moves }) => moves.some(Boolean));

  // Triangles of the region over welded vertices, for the shading.
  const weld = new Uint16Array(n), at = new Map();
  let welded = 0;
  for (let k = 0; k < n; k++) {
    const key = placeKey(base, k);
    if (!at.has(key)) at.set(key, welded++);
    weld[k] = at.get(key);
  }
  const known = new Uint8Array(geometry.attributes.position.count);
  for (const i of slots.keys()) known[i] = 1;
  const inside = sourceFaces(geometry, known).map(face => face.map(i => slots.get(i)));
  // Every vertex to write, in the order of the solved values: both slices, then the middles.
  const seats = Int32Array.from([...ids, ...middles.flatMap(list => [...list.filter((_, k) => k % 3 === 0)])], i => 3 * i);
  const pick = attribute => Float32Array.from({ length: 3 * seats.length }, (_, k) => attribute.array[seats[Math.floor(k / 3)] + k % 3]);
  const flat = () => new Float32Array(3 * n);
  return lend({
    mesh, source, slots, ids, from, owner, n, influences, targets, base, baseNormal, weld, welded,
    faces: [0, 1].map(e => Uint16Array.from(inside.filter(face => owner[face[0]] === e).flat())),
    middles, seats, ranges: runs(Array.from(seats, i => i / 3), 64),
    still: { position: pick(source.position), normal: pick(source.normal) }, set: { position: new Float32Array(3 * seats.length), normal: new Float32Array(3 * seats.length) },
    placed: false, blend: flat(), lift: new Float32Array(n), shut: flat(), shutLift: new Float32Array(n), raw: flat(), posed: flat(),
    posedNormal: flat(), rawNormal: flat(), across: new Float64Array(n), sum: new Float32Array(3 * welded), push: new Float32Array(welded), gap: new Float32Array(n), moved: new Uint8Array(n),
    curves: lines.map(line => ['upper', 'lower'].map(key => {
      const curve = compile(line[key], slots);
      return { ...curve, x: new Float64Array(curve.count), v: new Float64Array(curve.count) };
    })),
  }, geometry);
}

// `meshes()` lists the skins, LOD0 first. `lines` holds the rim of each eye on
// every skin. `expression` tells posed targets from the fitted identity. The lids
// of an infant are thinner by the `size` of the eye, so they are solved as large as
// an adult's. `folds` lists for each eye the skin of a fold in front of the inner
// `corner`, and that of an `upper` lid whose crease is low, hidden or missing.
export function createLidContact(meshes, eyes, shape, lines, expression, { hood = 0, size = 1, laughs = true, folds = [] } = {}) {
  // The caller reads how far they are closed from its own list.
  const given = eyes;
  if (size !== 1) {
    eyes = eyes.map(eye => ({ ...eye, template: eye.template.clone().divideScalar(size), centre: eye.centre.clone().divideScalar(size) }));
    shape = eyeShape({ radius: shape.radius / size, irisAngle: shape.irisAngle, cornea: shape.cornea / size });
  }
  const neutral = shape.reach;
  let bound;

  // The skin of the fitted identity. A narrow or tall face sinks its lids into
  // the eye, up to 3 mm. `seat` holds them as high as on the unfitted face, where
  // the back of a lid and its outer skin keep their order.
  function fit(part) {
    const { n, base, targets, influences, owner } = part;
    const p0 = part.rest = base.slice(), n0 = part.restNormal = part.baseNormal.slice();
    part.active = [];
    for (const t of targets) {
      const w = influences[t.index];
      if (!expression.has(t.name)) {
        if (w) for (let k = 0; k < 3 * n; k++) {
          p0[k] += w * t.delta[k];
          n0[k] += w * t.normal[k];
        }
      } else part.active.push(t);
    }
    const seat = part.seat = p0.slice();
    part.height = new Float32Array(n);
    part.floor = new Float32Array(n);
    part.lining = new Float32Array(n);
    part.rear = new Uint8Array(n);
    const settle = (k, normal) => {
      const { centre, template: t } = eyes[owner[k]], at = 3 * k;
      const bx = base[at] - t.x, by = base[at + 1] - t.y, bz = base[at + 2] - t.z, b = hypot(bx, by, bz);
      const x = seat[at] - centre.x, y = seat[at + 1] - centre.y, z = seat[at + 2] - centre.z, r = hypot(x, y, z), h = r - neutral(z / r);
      // Skin that faces the eye is the back of the lid.
      const high = b - neutral(bz / b), facing = (x * normal[at] + y * normal[at + 1] + z * normal[at + 2]) / r;
      part.lining[k] = facing < .2 ? 9 : .03;
      part.rear[k] = facing < -.2 && high < .004 ? 1 : 0;
      const floor = part.floor[k] = clamp(max(h, high), TOUCH, part.rear[k] ? BACK : SKIN), scale = max(h, floor) / r + neutral(z / r) / r;
      part.height[k] = max(h, floor);
      seat[at] = centre.x + x * scale;
      seat[at + 1] = centre.y + y * scale;
      seat[at + 2] = centre.z + z * scale;
    };
    for (let k = 0; k < n; k++) settle(k, n0);
    // The lids close as if there were no fold in front of the inner corner. It keeps its way from there.
    for (const fold of part.folds.flat()) {
      const { copies, back } = fold, laid = seat.slice(3 * copies[0], 3 * copies[0] + 3);
      for (const k of copies) {
        for (let j = 0; j < 3; j++) seat[3 * k + j] = p0[3 * k + j] + back[j];
        settle(k, part.baseNormal);
      }
      fold.way = laid.map((v, j) => v - seat[3 * copies[0] + j]);
    }
  }

  // A coarse skin has too few vertices to find its own way shut. Take the way
  // of the nearest point on the first skin, on the same side of the lid.
  function* trail(part, first) {
    const { influences } = first, shut = new Float32Array(influences.length), way = new Float32Array(3 * part.n);
    shut[first.targets.find(t => t.name === 'blink').index] = 1;
    first.influences = shut;
    for (let e = 0; e < 2; e++) {
      Object.assign(first.eyes[e], { forward: new Vector3(0, 0, 1), weight: 1, closed: 1, sunk: 1, dip: 0 });
      yield;
      solve(first, e);
      const faces = [], list = first.faces[e], at = k => new Vector3().fromArray(first.base, 3 * k);
      for (let j = 0; j < list.length; j += 3) {
        const ids = list.subarray(j, j + 3), face = new Triangle(...Array.from(ids, at));
        if (face.getArea() > 1e-12) faces.push({ ids, face, normal: face.getNormal(new Vector3()) });
      }
      const near = new Vector3(), share = new Vector3(), spot = new Vector3();
      for (let k = part.from[e]; k < part.from[e + 1]; k++) {
        if (!(k % 64)) yield;
        const p = new Vector3().fromArray(part.base, 3 * k), normal = new Vector3().fromArray(part.baseNormal, 3 * k);
        let least = Infinity, ids;
        for (const f of faces) {
          const far = f.face.closestPointToPoint(p, near).distanceTo(p) + .004 * max(0, .4 - f.normal.dot(normal));
          if (far >= least) continue;
          least = far;
          ids = f.ids;
          f.face.getBarycoord(near, share);
        }
        for (let j = 0; ids && j < 3; j++) way[3 * k + j] = share.toArray().reduce((sum, w, i) => sum + w * (first.posed[3 * ids[i] + j] - first.seat[3 * ids[i] + j]), 0);
      }
    }
    first.influences = influences;
    first.solved.fill(false);
    yield;
    unturned(part, way);
    return way;
  }

  // The crease of a coarse skin has slivers as long as the eye. One that would
  // turn its back as the lid shuts keeps its middle on the right side. The
  // margins stay where they meet.
  function unturned(part, way) {
    const { seat } = part, faces = part.faces.flatMap(list => [...list]), at = (k, i, share) => seat[3 * k + i] + share * way[3 * k + i];
    const area = (a, b, c, share) => (at(b, 0, share) - at(a, 0, share)) * (at(c, 1, share) - at(a, 1, share)) - (at(c, 0, share) - at(a, 0, share)) * (at(b, 1, share) - at(a, 1, share));
    const margin = new Set(part.curves.flat().flatMap(({ slot }) => Array.from(slot, i => part.weld[i / 3])));
    for (let pass = 0; pass < 4; pass++) for (let j = 0; j < faces.length; j += 3) {
      const ids = faces.slice(j, j + 3), far = i => hypot(...[0, 1].map(k => at(ids[(i + 1) % 3], k, 1) - at(ids[(i + 2) % 3], k, 1)));
      const apex = [0, 1, 2].reduce((most, i) => far(i) > far(most) ? i : most, 0), long = far(apex);
      if (long < .006 || area(...ids, 0) < 0 || margin.has(part.weld[ids[apex]])) continue;
      const short = .0003 - area(...ids, 1) / long;
      if (short <= 0) continue;
      const [a, b, c] = [ids[apex], ids[(apex + 1) % 3], ids[(apex + 2) % 3]], by = min(short, .0008) / long;
      const right = by * (at(b, 1, 1) - at(c, 1, 1)), up = by * (at(c, 0, 1) - at(b, 0, 1));
      for (let k = 0; k < part.n; k++) if (part.weld[k] === part.weld[a]) {
        way[3 * k] += right;
        way[3 * k + 1] += up;
      }
    }
  }

  // Heights and shares are measured once.
  function prepare(part, way) {
    const { n, seat: p0, owner } = part;
    part.hold = new Float32Array(n);
    part.follow = new Float32Array(n);
    part.above = new Uint8Array(n);
    part.side = new Float32Array(n);
    part.soft = new Float32Array(n);
    part.back = new Float32Array(n);
    part.cling = new Float32Array(n);
    part.room = new Float32Array(n);
    part.under = new Float32Array(n);
    part.column = new Float32Array(n);
    part.beside = new Float32Array(n);
    part.browDrop = new Float32Array(n);
    part.roll = new Float32Array(n);
    part.fan = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const { centre, margin, seats } = part.eyes[owner[k]];
      const x = p0[3 * k] - centre.x, y = p0[3 * k + 1] - centre.y, z = p0[3 * k + 2] - centre.z, r = hypot(x, y, z);
      part.soft[k] = .8 * smoothstep(part.height[k], .0010, .0026);
      part.hold[k] = 1 - smoothstep(r, HOLD, REACH);
      const sx = (owner[k] ? -1 : 1) * x;
      // Outer brow drops in a young laugh; on older faces whose outer hood
      // already droops, relax the raised inner brow instead so it does not read as grief.
      const band = smoothstep(y, .009, .014) * (1 - smoothstep(y, .019, .025)) * smoothstep(z, -.002, .004);
      const outer = smoothstep(sx, .005, .014) * (1 - smoothstep(sx, .030, .038));
      const inner = smoothstep(sx, -.018, -.009) * (1 - smoothstep(sx, -.001, .009));
      part.browDrop[k] = band * ((1 - .65 * hood) * .0014 * outer + (.00035 + .00145 * hood) * inner);
      const { upper, lower, across } = margin, u = part.column[k] = across(x);
      const up = elevation(y, z) - lerpAt(upper, u), middle = .5 * (lerpAt(upper, u) + lerpAt(lower, u));
      // Skin of the upper lid follows its margin, less towards the crease.
      const side = part.side[k] = across.inside(x);
      const above = part.above[k] = elevation(y, z) > middle ? 1 : 0;
      // The bag under an old eye can face it too, but the lower lid does not reach that far.
      if (!above && part.height[k] > .006) part.lining[k] = .03;
      part.follow[k] = above ? side * part.hold[k] * (1 - smoothstep(up, .12, .85)) : 0;
      part.back[k] = above ? up : elevation(y, z) - lerpAt(lower, u);
      if (above && !part.rear[k] && part === bound[0]) part.room[k] = ROOM * part.follow[k] * smoothstep(up, .02, .1);
      const off = above ? up : lerpAt(lower, u) - elevation(y, z);
      part.cling[k] = side * (1 - smoothstep(off, .10, .55));
      const { left, width } = part.eyes[owner[k]];
      part.beside[k] = part.hold[k] * (1 - smoothstep(min(x - left, left + width - x), ...CORNER));
      part.under[k] = above ? 0 : side * taper(u) * (1 - smoothstep(lerpAt(lower, u) - elevation(y, z), .1, .6));
      if (laughs && !part.rear[k]) {
        // The pad presses up behind the lower lid. Leave the margin in
        // contact with the eye, and gather the skin beyond its outer end.
        const row = seats[1][0], below = lerpAt(row, u) - y;
        if (!above) part.roll[k] = smoothstep(below, .0015, .0045) * (1 - smoothstep(below, .005, .010))
          * smoothstep(sx, -.008, .002) * (1 - smoothstep(sx, .012, .022)) * smoothstep(z, 0, .004);
        const out = sx - (owner[k] ? -left : left + width);
        if (out > .001 && out < .012) {
          const dy = y - row[owner[k] ? 0 : COLUMNS - 1];
          const fold = slope => exp(-(((dy - slope * out) / .0012) ** 2));
          part.fan[k] = (.00016 * fold(.24) + .00019 * fold(-.47))
            * smoothstep(out, .001, .004) * (1 - smoothstep(out, .007, .012)) * smoothstep(z, -.004, 0);
        }
      }
    }
    part.limit = new Float32Array(part.welded);
    for (let k = 0; k < n; k++) part.limit[part.weld[k]] = max(part.limit[part.weld[k]], part === bound[0] && part.rear[k] ? part.height[k] + PUSH : 1);
    for (const t of part.active) {
      t.closing = t.name.startsWith('blink');
      t.raises = t.name === 'expr_upper_lid_raise';
      t.tightens = t.name === 'expr_lid_tighten';
      const wink = ['blink_l', 'blink_r'].indexOf(t.name);
      t.travel = way && t.closing ? way.map((v, i) => wink < 0 || wink === owner[Math.floor(i / 3)] ? v : 0) : t.delta;
      // The corners of the opening stay sharp as the lid rises between them.
      if (t.raises) t.travel = t.travel.map((v, i) => v * lerp(.25, 1, raise(part.column[Math.floor(i / 3)] / (COLUMNS - 1), owner[Math.floor(i / 3)])));
    }
    part.rims = part.eyes.map((eye, e) => rim(part, e));
    const coarse = part !== bound[0];
    // So does the back of the thin lid of an infant, whose eye is full for it.
    const sinks = coarse || size !== 1;
    part.sink = sinks ? SINK : 0;
    part.lap = coarse ? LAP : HEM;
    // Long flat faces that lie close to the eye can dip into it.
    const near = [], loose = [], span = (a, b, at = p0) => (at[3 * a] - at[3 * b]) ** 2 + (at[3 * a + 1] - at[3 * b + 1]) ** 2 + (at[3 * a + 2] - at[3 * b + 2]) ** 2;
    const shut = p0.slice();
    for (const t of part.active) if (/^blink_[lr]$/.test(t.name)) for (let k = 0; k < 3 * n; k++) shut[k] += t.travel[k];
    for (const faces of part.faces) for (let j = 0; j < faces.length; j += 3) {
      const [a, b, c] = faces.subarray(j, j + 3), dip = max(...[p0, shut].flatMap(at => [span(a, b, at), span(b, c, at), span(c, a, at)])) / (6 * shape.cornea);
      if (dip > .3 * TOUCH && min(part.height[a], part.height[b], part.height[c]) < dip + .0025) (sinks && part.rear[a] | part.rear[b] | part.rear[c] ? loose : near).push(a, b, c);
    }
    const split = (list, step = 1) => [0, 1].map(e => Uint16Array.from(list.filter((_, k) => owner[list[k - k % step]] === e)));
    // Those that may sink come last.
    part.firm = split(near, 3).map(list => list.length);
    near.push(...loose);
    part.near = split(near, 3);
    part.close = split([...new Set(near)]);
    part.all = split([...Array(n).keys()]);
    part.movers = part.all.map(list => list.filter(k => part.follow[k]));
    // The skin over an edge of the lid's back has to stay over it.
    const covers = new Map();
    for (const faces of part.faces) for (let j = 0; j < faces.length; j++) {
      let a = faces[j], b = faces[j % 3 === 2 ? j - 2 : j + 1];
      if (part.height[a] > part.height[b]) [a, b] = [b, a];
      const thick = part.height[b] - part.height[a];
      if (part.cling[b] > .4 && thick > .0001 && thick < .003 && span(a, b) - thick * thick < .0014 ** 2) covers.set(part.weld[a] + ',' + b, [a, b, .5 * thick]);
    }
    const over = [...covers.values()];
    part.covers = [0, 1].map(e => over.filter(([, b]) => owner[b] === e)).map(list => ({ ends: Uint16Array.from(list.flatMap(([a, b]) => [a, b])), thick: Float64Array.from(list, c => c[2]) }));
    // Faces around the opening that look out of the face.
    if (coarse) part.outer = part.faces.map(faces => {
      const corners = [];
      for (let j = 0; j < faces.length; j += 3) {
        const ids = [...faces.subarray(j, j + 3)];
        if (ids.every(k => part.restNormal[3 * k + 2] > .1) && ids.some(k => part.hold[k] > .5)) corners.push(...ids);
      }
      return { corners, copies: corners.map(k => [...part.weld.keys()].filter(i => part.weld[i] === part.weld[k])) };
    });
    part.sheets = [0, 1].map(e => part === bound[0] && folds[e] ? hang(part, folds[e].upper) : []);
    part.drawn = part.sheets.map(list => new Float64Array(3 * list.length));
    // The free edge of a fold is shaded as its sheet, and not half as its underside.
    part.shades = part.faces.map((faces, e) => {
      const [edge, sheet] = [1, 0].map(least => new Set(part.folds[e].filter(fold => fold.part >= least).flatMap(({ copies }) => copies)));
      return edge.size ? Uint8Array.from(faces, (k, i) => !edge.has(k) || [0, 1, 2].every(j => sheet.has(faces[i - i % 3 + j])) ? 1 : 0) : null;
    });
    part.reaching = [0, 1].map(e => part.active.filter(t => t.moves[e]));
    part.laughIndex = part.mesh.morphTargetDictionary?.expr_laugh ?? -1;
    for (const t of part.active) {
      t.height = new Float32Array(n);
      const { closing, travel } = t, wink = ['blink_l', 'blink_r'].indexOf(t.name);
      for (let k = 0; k < n; k++) {
        if (wink >= 0 && wink !== owner[k]) continue;
        const { centre } = part.eyes[owner[k]];
        const x = p0[3 * k] + travel[3 * k] - centre.x, y = p0[3 * k + 1] + travel[3 * k + 1] - centre.y;
        const z = p0[3 * k + 2] + travel[3 * k + 2] - centre.z, r = hypot(x, y, z);
        let h = max(part.floor[k], r - neutral(z / r));
        // Unfolded skin lies flat on the eye rather than as a thick shutter.
        if (closing && h > SHUT) h += (SHUT + .3 * (h - SHUT) - h) * (1 - smoothstep(elevation(y, z), .1, .75)) * part.follow[k] * (coarse ? 1 : smoothstep(sin(Math.PI * part.column[k] / (COLUMNS - 1)), .15, .5));
        // The back of the lid stays between that skin and the eye.
        if (part.rear[k]) h = min(h, lerp(min(BACK, part.height[k]), part.height[k], coarse ? 0 : smoothstep(part.height[k], .001, .0025)));
        t.height[k] = h - part.height[k];
      }
    }
  }

  // A fold with its neighbours, by the slots of the skin, and how close each of them is.
  const hang = ({ slots, seat }, fold) => fold.map(({ copies, links, share }) => {
    const [own, others] = [copies, links].map(list => Uint16Array.from(list.flatMap(i => slots.has(i) ? [3 * slots.get(i)] : [])));
    const near = Float64Array.from(others, k => 1 / (1e-4 + hypot(...[0, 1, 2].map(j => seat[k + j] - seat[own[0] + j])))), sum = near.reduce((a, b) => a + b, 0);
    return [own, others, share, near.map(w => w / sum)];
  }).filter(([own, others]) => own.length && others.length);

  // The vertices of both margins, and for the skin beside a corner the few
  // nearest of them with their shares.
  function rim({ seat, curves, eyes, weld, column, beside, from }, e) {
    const [upper, lower] = curves[e].map(({ slot }) => new Set(Array.from(slot, i => weld[i / 3]))), { seats } = eyes[e];
    const all = Array.from({ length: from[e + 1] - from[e] }, (_, i) => from[e] + i), once = new Set();
    const list = all.filter(k => (upper.has(weld[k]) || lower.has(weld[k])) && !once.has(weld[k]) && once.add(weld[k])).map(k => {
      const low = lower.has(weld[k]) ? upper.has(weld[k]) ? .5 : 1 : 0, y = seat[3 * k + 1] - eyes[e].centre.y;
      return { k, u: column[k], low, off: y - lerp(...seats.map(([ys]) => lerpAt(ys, column[k])), low) };
    });
    const skin = all.filter(k => beside[k]).map(k => {
      const near = [];
      list.forEach((v, i) => {
        const d = hypot(seat[3 * k] - seat[3 * v.k], seat[3 * k + 1] - seat[3 * v.k + 1], seat[3 * k + 2] - seat[3 * v.k + 2]);
        near.splice(near.findLastIndex(([, least]) => least <= d) + 1, 0, [i, d]);
        near.length = min(5, near.length);
      });
      const far = near.at(-1)[1];
      const shares = near.slice(0, 4).map(([i, d]) => [i, d < 1e-6 ? 1e12 : ((far - d) / (far * d)) ** 2]), sum = shares.reduce((t, [, w]) => t + w, 0) || 1;
      const fade = 1 - smoothstep(near[0][1], ...FADE);
      return fade && [k, shares.map(([i, w]) => [i, fade * w / sum])];
    }).filter(Boolean);
    return { list, skin, still: all.filter(k => beside[k] && !skin.some(([i]) => i === k)), up: new Float64Array(list.length), out: new Float64Array(list.length) };
  }

  function lerpAt(row, u) {
    const i = min(COLUMNS - 2, Math.floor(u));
    return row[i] + (row[i + 1] - row[i]) * (u - i);
  }

  // Elevation of one margin over evenly spaced columns between the corners.
  function profile(part, position, e, low, out, value = elevation) {
    const { centre, left, width } = part.eyes[e], { count, start, slot, weight, x: xs, v: values } = part.curves[e][low];
    for (let i = 0; i < count; i++) {
      let x = -centre.x, y = -centre.y, z = -centre.z;
      for (let j = start[i]; j < start[i + 1]; j++) {
        const at = slot[j], w = weight[j];
        x += w * position[at];
        y += w * position[at + 1];
        z += w * position[at + 2];
      }
      const v = value(y, z, x);
      // The points are nearly in order already.
      let j = i;
      for (; j && xs[j - 1] > x; j--) {
        xs[j] = xs[j - 1];
        values[j] = values[j - 1];
      }
      xs[j] = x;
      values[j] = v;
    }
    // The corners end bluntly. The lower lid begins and ends at their foot.
    if (low) for (let i = 7, j = count - 8; i >= 0; i--, j++) {
      if (xs[i + 1] < xs[0] + .0014) values[i] = min(values[i], values[i + 1]);
      if (xs[j - 1] > xs[count - 1] - .0014) values[j] = min(values[j], values[j - 1]);
    }
    for (let c = 0, i = 1; c < COLUMNS; c++) {
      const x = left + width * c / (COLUMNS - 1);
      while (i < count - 1 && xs[i] < x) i++;
      out[c] = values[i - 1] + (values[i] - values[i - 1]) * clamp((x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1), 0, 1);
    }
    return out;
  }

  const level = y => y, depth = (y, z) => z;

  function* bind() {
    const parts = [];
    for (const [i, mesh] of meshes().entries()) {
      const corners = i ? [] : folds.map(({ corner }) => corner), part = bindMesh(mesh, eyes, lines[i], size, new Set(corners.flatMap(list => list.flatMap(({ copies }) => copies))));
      // Across the middle of the nose both folds draw at the skin. Each eye solves its own half.
      part.folds = [0, 1].map(e => (corners[e] ?? []).map(({ copies, links, ...rest }) => ({ ...rest, copies: copies.map(i => part.slots.get(i)), links: links.map(i => part.slots.get(i)) })).filter(({ copies: [k] }) => part.owner[k] === e));
      parts.push(part);
      yield;
    }
    bound = parts;
    for (const part of bound) {
      fit(part);
      // Margins at rest, before anything reads them.
      const p = part.seat;
      part.eyes = eyes.map((eye, e) => {
        const xs = part.curves[e].flatMap(({ count, start, slot, weight }) => Array.from({ length: count }, (_, i) => {
          let x = -eye.centre.x;
          for (let j = start[i]; j < start[i + 1]; j++) x += weight[j] * p[slot[j]];
          return x;
        }));
        const left = min(...xs), right = max(...xs), width = right - left;
        const across = x => clamp((x - left) / width, 0, 1) * (COLUMNS - 1);
        across.inside = x => smoothstep(x, left - .003, left + .002) * (1 - smoothstep(x, right - .002, right + .003));
        const row = () => new Float32Array(COLUMNS), high = (y, z, x) => hypot(x, y, z) - neutral(z / hypot(x, y, z));
        const own = part.eyes = [];
        own[e] = { ...eye, left, width, upper: row(), lower: row(), news: new Uint8Array(COLUMNS + 1), key: [] };
        for (const name of ['upperY', 'upperZ', 'lowerY', 'lowerZ']) own[e][name] = row();
        for (const name of ['open', 'full', 'line', 'drop', 'share', 'shift', 'bare', 'seam', 'error']) own[e][name] = row();
        const upper = profile(part, p, e, 0, row()), lower = profile(part, p, e, 1, row());
        const heights = [0, 1].map(low => profile(part, p, e, low, row(), high));
        // How far the lower margin stands above the upper one, off the eye.
        own[e].margin = { upper, lower, across, step: heights[0].map((h, c) => heights[1][c] - h) };
        own[e].seats = [0, 1].map(low => [profile(part, p, e, low, row(), level), profile(part, p, e, low, row(), depth)]);
        return own[e];
      });
      yield;
      prepare(part, part === bound[0] ? undefined : yield* trail(part, bound[0]));
      yield;
    }
    stale = true;
  }

  // The parts are bound late because subdivision replaces the body geometry.
  function* ready() {
    if (bound?.every(({ mesh, geometry }) => mesh.geometry === geometry)) return;
    if (bound) restore();
    // A copy of the same skin at rest, with its faces and shapes, keeps all that was
    // worked out for it: only the buffers that the lids write to are other ones.
    if (bound?.every(({ mesh: { geometry: copy }, geometry, source }) => copy.userData[REST] === source && copy.index === geometry.index && copy.morphAttributes === geometry.morphAttributes)) {
      for (const part of bound) lend(part, part.mesh.geometry);
      stale = true;
      return;
    }
    bound = undefined;
    yield* bind();
  }

  // Decide where the lids of one eye meet.
  function settle(part, e) {
    const eye = part.eyes[e], { margin, weight, open, full, line, drop, share, seam, shift, bare } = eye, { blend: p, shut, posed, from } = part;
    profile(part, p, e, 0, open);
    const lower = profile(part, p, e, 1, eye.lower), rise = eye.upper;
    // Cheek and squint targets add up. The lower lid rises by about half
    // of the opening, however hard both pull.
    for (let c = 0; c < COLUMNS; c++) {
      const up = lower[c] - margin.lower[c], most = RISE * max(0, margin.upper[c] - margin.lower[c]), free = .5 * most;
      rise[c] = up > free ? free + (most - free) * (1 - exp((free - up) / max(1e-6, most - free))) : up;
    }
    // A smile lifts the middle of the lower lid. Shut lids press it down again and
    // meet on a line that is almost straight from corner to corner.
    const press = smoothstep(eye.closed, .3, 1), corner = lower[0], slope = (lower[COLUMNS - 1] - corner) / (COLUMNS - 1);
    if (press) for (let c = 0; c < COLUMNS; c++) rise[c] -= press * max(0, rise[c] - LEVEL * max(0, corner + slope * c - margin.lower[c]));
    // The corners give way less than the middle. Spread the step between them.
    for (let pass = 0; pass < 6; pass++) for (let c = 1 + pass % 2; c < COLUMNS - 1; c += 2) rise[c] = .5 * rise[c] + .25 * (rise[c - 1] + rise[c + 1]);
    for (let c = 0; c < COLUMNS; c++) {
      const out = c / (COLUMNS - 1);
      drop[c] = rise[c] - lower[c] + margin.lower[c] + max(0, eye.dip) * wing(e ? 1 - out : out);
      line[c] = lower[c] + (drop[c] + eye.dip) * TAPER[c] + EDGE;
    }
    // A blink target knows neither the corners, which stay, nor what other
    // targets did to the opening. Scale its travel in each column so that a
    // full blink just meets the lower lid.
    if (weight) {
      for (let k = 3 * from[e]; k < 3 * from[e + 1]; k++) posed[k] = p[k] + shut[k] / weight;
      profile(part, posed, e, 0, full);
      for (let c = 0; c < COLUMNS; c++) share[c] = eye.closed * (1 - drape((e ? COLUMNS - 1 - c : c) / (COLUMNS - 1)) * eye.closed * (1 - eye.closed)) / weight * clamp((open[c] - line[c]) / max(1e-4, open[c] - full[c]), 0, 1.5);
      // The corners belong to both lids and give way by half. The outer one goes
      // along further at first, so that no notch opens above it.
      const outer = lerp(1, .5, smoothstep(eye.closed, .7, 1));
      share[0] = max(share[0], (e ? outer : .5) * share[1]);
      share[COLUMNS - 1] = max(share[COLUMNS - 1], (e ? .5 : outer) * share[COLUMNS - 2]);
    }
    close(part, e);
    profile(part, p, e, 0, bare);
    const lap = smoothstep(eye.closed, .86, 1);
    for (let c = 0; c < COLUMNS; c++) {
      const gap = bare[c] - line[c];
      shift[c] = gap < 0 ? -gap : -gap * lap;
      seam[c] = .5 * (bare[c] + shift[c] + line[c]);
    }
  }

  // Add the travel of the blink.
  function close({ eyes, blend: p, lift: h, shut, shutLift, column, from }, e) {
    const { weight, share } = eyes[e];
    if (weight) for (let k = from[e]; k < from[e + 1]; k++) {
      const s = lerpAt(share, column[k]);
      for (let j = 3 * k; j < 3 * k + 3; j++) p[j] += s * shut[j];
      h[k] += s * shutLift[k];
    }
  }

  // Turn the listed skin with its lid and stand it on the eye. After the first
  // pass only the marked columns are new.
  function stand(part, e, list, columns) {
    const { height, floor, hold, follow, above, side, cling, under: below, soft, back, lining, rear, room, across, sink, blend: p, lift: h, posed: out } = part;
    const { centre, margin, closed, sunk, dip, forward: f, seam: seams, bare, shift, line, drop } = part.eyes[e], lap = smoothstep(closed, .5, 1) * part.lap, { x: cx, y: cy, z: cz } = centre, { x: fx, y: fy, z: fz } = f;
    for (let i = 0; i < list.length; i++) {
      const k = list[i], near = Math.floor(across[k]);
      if (columns && !columns[near] && !columns[near + 1]) continue;
      const s = hold[k], x = p[3 * k] - cx;
      let y = p[3 * k + 1] - cy, z = p[3 * k + 2] - cz;
      const u = across[k] = side[k] || follow[k] || below[k] ? margin.across(x) : 0;
      const turn = follow[k] ? follow[k] * lerpAt(shift, u) : below[k] && below[k] * (dip + lerpAt(drop, u));
      if (turn) {
        const half = sine(.5 * turn), c = 1 - 2 * half * half, d = 2 * half * sqrt(1 - half * half), before = y;
        y = y * c + z * d;
        z = z * c - before * d;
      }
      // The two margins meet at the seam. Neither lid's inner edge passes it.
      if (side[k] && z > 0) {
        // It also stays with the margin that it belongs to.
        let seam = lerpAt(seams, u) - lap;
        if (above[k] && back[k] < lining[k]) seam = max(seam, lerpAt(bare, u) + lerpAt(shift, u) + back[k] * (rear[k] ? 1 : 1 - closed));
        else if (!above[k] && -back[k] < lining[k]) seam = min(seam, lerpAt(line, u) - EDGE + back[k]);
        const past = y - z * (seam + seam * seam * seam / 3);
        if (above[k] ? past < 0 : past > 0) {
          const half = sine(.5 * side[k] * (seam - angle(y, z))), c = 1 - 2 * half * half, d = 2 * half * sqrt(1 - half * half), before = y;
          y = y * c + z * d;
          z = z * c - before * d;
        }
      }
      // A margin slides on the eye. Only skin further off lifts away from it.
      const rise = h[k] - height[k], lift = rise > LIFT ? rise - cling[k] * (rise - LIFT) : rise;
      let top = max(floor[k], height[k] + lift);
      // Closed margins lie edge to edge.
      const level = closed && above[k] * cling[k] * closed;
      if (level) top += level * (max(floor[k], height[k] + lerpAt(margin.step, u)) - top);
      top = max(top, closed * room[k]);
      if (sink && rear[k]) top -= sunk * sink;
      // Lids travel up and down, so keep x and settle the other two on the eye.
      const flat = sqrt(y * y + z * z) || 1e-6;
      let scale = 1, wanted = 0;
      for (let step = 0; step < 2; step++) {
        const wy = y * scale, wz = z * scale, r = sqrt(x * x + wy * wy + wz * wz);
        let under = shape.reach((x * fx + wy * fy + wz * fz) / r);
        // Thicker skin takes up some of the travelling bulge of the cornea.
        if (soft[k]) under -= soft[k] * (under - neutral(wz / r));
        wanted = under + top;
        scale = sqrt(max(.09 * flat * flat, wanted * wanted - x * x)) / flat;
      }
      // Behind the corners that would fold the skin. There it moves straight out.
      let wide = 1;
      const beside = z < .0015 && (1 - cling[k]) * smoothstep(abs(x), .8 * wanted, .95 * wanted) * (1 - smoothstep(z, -.0005, .0015));
      if (beside) {
        const away = wanted / sqrt(x * x + flat * flat);
        scale += beside * (away - scale);
        wide += s * beside * (away - 1);
      }
      scale = 1 + s * (scale - 1);
      out[3 * k] = cx + x * wide;
      out[3 * k + 1] = cy + y * scale;
      out[3 * k + 2] = cz + z * scale;
    }
  }

  function solve(part, e) {
    const eye = part.eyes[e], { rest, seat, influences, height, blend: p, lift: h, shut, shutLift, raw, posed, from } = part, lo = from[e], hi = from[e + 1];
    for (let k = 3 * lo; k < 3 * hi; k++) {
      raw[k] = rest[k];
      p[k] = seat[k];
    }
    for (let k = lo; k < hi; k++) h[k] = height[k];
    shut.fill(0, 3 * lo, 3 * hi);
    shutLift.fill(0, lo, hi);
    const laugh = part.laughIndex >= 0 ? influences[part.laughIndex] : 0;
    for (const { index, delta, travel, height: rise, closing, raises, tightens } of part.reaching[e]) {
      const w = influences[index], to = closing ? shut : p, up = closing ? shutLift : h;
      if (!w) continue;
      // The muscle that raises the lid lets go as another one closes it, and
      // a laugh squint yields slightly so a full blink does not double-fold the lid.
      const v = raises ? w * (1 - eye.closed) : tightens ? w * (1 - .65 * eye.closed * laugh) : w;
      for (let k = 3 * lo; k < 3 * hi; k++) {
        raw[k] += w * delta[k];
        to[k] += v * travel[k];
      }
      for (let k = lo; k < hi; k++) up[k] += v * rise[k];
    }
    settle(part, e);
    const { upper, lower, shift, error, closed } = eye, lap = smoothstep(closed, .5, 1) * part.lap;
    for (let pass = 0; ; pass++) {
      // Only the skin that follows the upper margin changes after the first pass.
      stand(part, e, pass ? part.movers[e] : part.all[e], pass ? eye.news : null);
      // Skin near the corners follows its margin only in part, so look again.
      profile(part, posed, e, 0, upper);
      profile(part, posed, e, 1, lower);
      // On a coarse skin the back of the lid pulls its margin along, which takes one pass more.
      const still = closed > .98 && pass <= (part.sink ? 1 : 0) ? 1 : 0;
      let worst = 0;
      for (let c = 0; c < COLUMNS; c++) {
        const over = lower[c] + .5 * EDGE - lap - upper[c];
        error[c] = over > 0 ? over : still * over;
        worst = max(worst, abs(error[c]));
      }
      if (worst < .3 * EDGE) break;
      // Do not close a corner by crossing the lids beside it.
      if (error[2] > 0) error[1] = max(0, error[1]);
      if (error[COLUMNS - 3] > 0) error[COLUMNS - 2] = max(0, error[COLUMNS - 2]);
      // Even out the correction. The corners belong to both lids and stay.
      for (let c = 1; c < COLUMNS - 1; c++) {
        const by = .25 * error[c - 1] + .6 * error[c] + .25 * error[c + 1];
        shift[c] += min(1, .5 * min(c, COLUMNS - 1 - c)) * by;
        eye.news[c] = by ? 1 : 0;
      }
      if (pass === 3) break;
    }
    follow(part, e);
    unfold(part, e);
    drawOut(part, e);
    clear(part, e);
    cover(part, e);
    if (laugh) {
      const { browDrop, roll, fan } = part;
      for (let k = lo; k < hi; k++) {
        posed[3 * k + 1] += laugh * (.00045 * roll[k] - browDrop[k]);
        posed[3 * k + 2] += laugh * (.00105 * roll[k] - fan[k]);
      }
    }
    layFold(part, e);
  }

  // Beside a corner the margin lies close to the axis on which the lid turns and
  // the skin above it further out, so one angle is a much longer way for the
  // skin and it would hang over the corner. There it moves as far as the margin.
  function follow(part, e) {
    const eye = part.eyes[e], { posed, seat, beside } = part, { list, skin, still, up, out } = part.rims[e], { closed, upperY, upperZ, lowerY, lowerZ, seats: [high, low] } = eye;
    const much = smoothstep(closed, 0, .2);
    if (!much) return;
    profile(part, posed, e, 0, upperY, level);
    profile(part, posed, e, 0, upperZ, depth);
    profile(part, posed, e, 1, lowerY, level);
    profile(part, posed, e, 1, lowerZ, depth);
    // The corners shut first, and their blunt ends with them. Both margins go
    // half of the way that is left.
    const shut = smoothstep(closed, .3, .95);
    for (let c = 0; c < COLUMNS; c++) for (const [above, below] of [[upperY, lowerY], [upperZ, lowerZ]]) {
      const by = .5 * shut * (above[c] - below[c]);
      above[c] -= by;
      below[c] += by;
    }
    list.forEach(({ u, low: b, off }, i) => {
      up[i] = lerp(lerpAt(upperY, u) - lerpAt(high[0], u), lerpAt(lowerY, u) - lerpAt(low[0], u), b) - shut * off;
      out[i] = lerp(lerpAt(upperZ, u) - lerpAt(high[1], u), lerpAt(lowerZ, u) - lerpAt(low[1], u), b);
    });
    const go = (k, y, z) => {
      const share = much * beside[k];
      posed[3 * k] += share * (seat[3 * k] - posed[3 * k]);
      posed[3 * k + 1] += share * (seat[3 * k + 1] + y - posed[3 * k + 1]);
      posed[3 * k + 2] += share * (seat[3 * k + 2] + z - posed[3 * k + 2]);
    };
    for (const [k, shares] of skin) {
      let y = 0, z = 0;
      for (const [i, w] of shares) {
        y += w * up[i];
        z += w * out[i];
      }
      go(k, y, z);
    }
    for (const k of still) go(k, 0, 0);
  }

  // Where the crease is low or missing, all of the skin from the margin to the brow
  // comes down with a closing lid, and not only what the crease of the base takes in.
  function drawOut({ sheets, drawn, posed, seat, eyes }, e) {
    const list = sheets[e], was = drawn[e], { centre: { x: ox, y: oy, z: oz }, forward: { x: fx, y: fy, z: fz }, closed } = eyes[e];
    if (!list.length) return;
    list.forEach(([[at]], i) => { for (let j = 0; j < 3; j++) was[3 * i + j] = posed[at + j]; });
    // A closing lid spreads the rows evenly. A raised one takes those close to the margin along, or they fold over.
    const even = smoothstep(closed, 0, .3);
    for (let pass = 0; pass < 24; pass++) for (const [copies, links, , near] of list) for (let j = 0; j < 3; j++) {
      let sum = 0;
      for (let i = 0; i < links.length; i++) sum += lerp(near[i], 1 / links.length, even) * (posed[links[i] + j] - seat[links[i] + j]);
      const to = seat[copies[0] + j] + sum;
      for (let i = 0; i < copies.length; i++) posed[copies[i] + j] = to;
    }
    // There it lies over the back of the lid, which the eye pushes out.
    list.forEach(([copies, , share], i) => {
      const at = copies[0], x = lerp(was[3 * i], posed[at], share) - ox, y = lerp(was[3 * i + 1], posed[at + 1], share) - oy, z = lerp(was[3 * i + 2], posed[at + 2], share) - oz;
      const r = sqrt(x * x + y * y + z * z), out = max(1, 1 + min(1, 3 * share) * closed * (shape.reach((x * fx + y * fy + z * fz) / r) + ROOM - r) / r);
      for (const k of copies) {
        posed[k] = ox + x * out;
        posed[k + 1] = oy + y * out;
        posed[k + 2] = oz + z * out;
      }
    });
  }

  // A fold in front of the inner corner gives way between the skin around it, first the sheet with
  // its free edge and then its underside. As the lid shuts it draws back and leaves the corner clean.
  function layFold({ folds, posed, seat, eyes }, e) {
    const list = folds[e], shut = smoothstep(eyes[e].closed, ...DRAWN), was = list.map(({ copies: [k] }) => posed.slice(3 * k, 3 * k + 3));
    for (const { copies: [k], links } of list) if (links.length) for (let j = 0; j < 3; j++) posed[3 * k + j] = seat[3 * k + j];
    for (let pass = 0; pass < 24; pass++) for (const { copies: [k], links } of list) if (links.length) for (let j = 0; j < 3; j++) {
      let sum = 0;
      for (const i of links) sum += posed[3 * i + j] - seat[3 * i + j];
      posed[3 * k + j] = seat[3 * k + j] + sum / links.length;
    }
    list.forEach(({ copies, links, share, way }, i) => {
      for (let j = 0; j < 3; j++) {
        const to = lerp(was[i][j], posed[3 * copies[0] + j], links.length ? share * (1 - shut) : 0) + (1 - shut) * way[j];
        for (const k of copies) posed[3 * k + j] = to;
      }
    });
  }

  // A large smile pushes the few vertices of a coarse lid past each other. The
  // corner across from the longest edge goes back over it, and no back shows.
  function unfold({ posed, outer, eyes }, e) {
    // Shut margins stay where they meet.
    const most = outer ? .0012 * (1 - smoothstep(eyes[e].closed, .6, .9)) : 0;
    if (!most) return;
    const { corners, copies } = outer[e];
    for (let pass = 0; pass < 3; pass++) for (let j = 0; j < corners.length; j += 3) {
      const a = 3 * corners[j], b = 3 * corners[j + 1], c = 3 * corners[j + 2];
      const ux = posed[b] - posed[a], uy = posed[b + 1] - posed[a + 1], vx = posed[c] - posed[a], vy = posed[c + 1] - posed[a + 1];
      const area = ux * vy - vx * uy;
      if (area > -1e-8) continue;
      const wx = vx - ux, wy = vy - uy, u = ux * ux + uy * uy, v = vx * vx + vy * vy, w = wx * wx + wy * wy, long = max(u, v, w);
      const [apex, x, y] = long === w ? [0, wx, wy] : long === v ? [1, -vx, -vy] : [2, ux, uy], by = min(-area / long, most / sqrt(long));
      for (const k of copies[j + apex]) {
        posed[3 * k] -= by * y;
        posed[3 * k + 1] += by * x;
      }
    }
  }

  // Raise the corners of any face whose middle or edges dip into the eye.
  function clear(part, e) {
    const { posed, weld, push, gap, moved, limit, from } = part, firm = part.firm[e], give = 3 * SINK * part.eyes[e].sunk, near = part.near[e], close = part.close[e];
    const { centre: { x: ox, y: oy, z: oz }, forward: { x: fx, y: fy, z: fz } } = part.eyes[e], bulge = shape.offset, sag = 1 / (6 * shape.cornea), open = .003 * (1 - smoothstep(part.eyes[e].closed, .3, .9));
    // A point this far from both balls is clear, whatever the blend between them.
    const room = .5 * TOUCH + .15 * shape.sulcus, ball = (shape.radius + room) ** 2, dome = (shape.cornea + room) ** 2 - bulge ** 2;
    moved.fill(1, from[e], from[e + 1]);
    for (let pass = 0; pass < 4; pass++) {
      let any = false;
      push.fill(0);
      for (let i = 0; i < close.length; i++) {
        const k = close[i];
        if (!moved[k]) continue;
        const x = posed[3 * k] - ox, y = posed[3 * k + 1] - oy, z = posed[3 * k + 2] - oz, r = sqrt(x * x + y * y + z * z);
        gap[k] = r - shape.reach((x * fx + y * fy + z * fz) / r);
      }
      for (let k = 0; k < near.length; k += 3) {
        const a = near[k], b = near[k + 1], c = near[k + 2];
        // A face that was clear of the eye still is, unless a corner moved.
        if (!(moved[a] | moved[b] | moved[c])) continue;
        // The middle of a face lies lower than its corners by its sagitta.
        const ax = posed[3 * a], ay = posed[3 * a + 1], az = posed[3 * a + 2];
        const ux = posed[3 * b] - ax, uy = posed[3 * b + 1] - ay, uz = posed[3 * b + 2] - az, vx = posed[3 * c] - ax, vy = posed[3 * c + 1] - ay, vz = posed[3 * c + 2] - az;
        const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz;
        if (min(gap[a], gap[b], gap[c]) > max(uu, vv, uu + vv - 2 * uv) * sag + TOUCH) continue;
        const least = .5 * TOUCH - (k < firm ? 0 : give);
        let spots = FIXED;
        const square = uu * vv - uv * uv || 1, px = ax - ox, py = ay - oy, pz = az - oz;
        for (let o = 0, which = 0; which < 2; which++, o = bulge) {
          const wx = o * fx - px, wy = o * fy - py, wz = o * fz - pz;
          const uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
          const s = (vv * uw - uv * vw) / square, t = (uu * vw - uv * uw) / square, far = (uu - uv + vw - uw) / (uu + vv - 2 * uv || 1);
          if (s > 0 && t > 0 && s + t < 1) spots = spot(spots, s, t);
          if (uw > 0 && uw < uu) spots = spot(spots, uw / uu, 0);
          if (vw > 0 && vw < vv) spots = spot(spots, 0, vw / vv);
          if (far > 0 && far < 1) spots = spot(spots, 1 - far, far);
        }
        for (let j = 0; j < spots; j += 3) {
          const wb = SPOTS[j + 1], wc = SPOTS[j + 2], x = px + wb * ux + wc * vx, y = py + wb * uy + wc * vy, z = pz + wb * uz + wc * vz;
          const rr = x * x + y * y + z * z, along = x * fx + y * fy + z * fz;
          if (rr > ball && rr - 2 * bulge * along > dome) continue;
          const r = sqrt(rr), short = shape.reach(along / r) + least - r;
          if (short <= 0) continue;
          any = true;
          if (SPOTS[j] && short > push[weld[a]]) push[weld[a]] = short;
          if (wb && short > push[weld[b]]) push[weld[b]] = short;
          if (wc && short > push[weld[c]]) push[weld[c]] = short;
        }
      }
      if (!any) return;
      for (let k = from[e]; k < from[e + 1]; k++) {
        let by = push[weld[k]];
        moved[k] = by ? 1 : 0;
        if (!by) continue;
        const x = posed[3 * k] - ox, y = posed[3 * k + 1] - oy, z = posed[3 * k + 2] - oz, r = sqrt(x * x + y * y + z * z);
        if (limit[weld[k]] < 1) by = clamp(limit[weld[k]] + open + shape.reach((x * fx + y * fy + z * fz) / r) - r, 0, by);
        const share = 1.05 * by / r;
        posed[3 * k] += share * x;
        posed[3 * k + 1] += share * y;
        posed[3 * k + 2] += share * z;
      }
    }
  }

  function cover({ eyes, posed, covers }, e) {
    const { ends, thick } = covers[e], { centre: { x: ox, y: oy, z: oz } } = eyes[e];
    for (let c = 0; c < thick.length; c++) {
      const i = 3 * ends[2 * c], j = 3 * ends[2 * c + 1];
      const x = posed[j] - ox, y = posed[j + 1] - oy, z = posed[j + 2] - oz, r = sqrt(x * x + y * y + z * z);
      const short = sqrt((posed[i] - ox) ** 2 + (posed[i + 1] - oy) ** 2 + (posed[i + 2] - oz) ** 2) + thick[c] - r;
      if (short <= 0) continue;
      posed[j] += short * x / r;
      posed[j + 1] += short * y / r;
      posed[j + 2] += short * z / r;
    }
  }

  // Shade the solved surface, blending into the baked normals at the edge.
  function shade(part, e) {
    const { posed, weld, hold, restNormal, influences, sum, posedNormal: out, rawNormal, from } = part, faces = part.faces[e], shades = part.shades[e], lo = from[e], hi = from[e + 1];
    for (let k = lo; k < hi; k++) sum[3 * weld[k]] = sum[3 * weld[k] + 1] = sum[3 * weld[k] + 2] = 0;
    for (let k = 0; k < faces.length; k += 3) {
      const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2], ax = posed[a], ay = posed[a + 1], az = posed[a + 2];
      const ux = posed[b] - ax, uy = posed[b + 1] - ay, uz = posed[b + 2] - az, vx = posed[c] - ax, vy = posed[c + 1] - ay, vz = posed[c + 2] - az;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const i = 3 * weld[faces[k]], j = 3 * weld[faces[k + 1]], m = 3 * weld[faces[k + 2]];
      if (!shades || shades[k]) { sum[i] += x; sum[i + 1] += y; sum[i + 2] += z; }
      if (!shades || shades[k + 1]) { sum[j] += x; sum[j + 1] += y; sum[j + 2] += z; }
      if (!shades || shades[k + 2]) { sum[m] += x; sum[m + 1] += y; sum[m + 2] += z; }
    }
    for (let k = 3 * lo; k < 3 * hi; k++) rawNormal[k] = restNormal[k];
    for (const { index, normal } of part.reaching[e]) {
      const w = influences[index];
      if (w) for (let k = 3 * lo; k < 3 * hi; k++) rawNormal[k] += w * normal[k];
    }
    for (let k = lo; k < hi; k++) {
      const i = 3 * k, w = 3 * weld[k], x = sum[w], y = sum[w + 1], z = sum[w + 2], d = sqrt(x * x + y * y + z * z), s = d > 1e-14 ? hold[k] : 0;
      const nx = rawNormal[i], ny = rawNormal[i + 1], nz = rawNormal[i + 2], own = (1 - s) / (sqrt(nx * nx + ny * ny + nz * nz) || 1), bent = s && s / d;
      out[i] = own * nx + bent * x;
      out[i + 1] = own * ny + bent * y;
      out[i + 2] = own * nz + bent * z;
    }
  }

  // The mesh still adds its weighted targets, which make up `raw - base`.
  function pack(part, e, key, posed, raw, base, by = 1) {
    const { from, n, seats, middles } = part, out = part.set[key], start = part.still[key];
    for (let k = 3 * from[e]; k < 3 * from[e + 1]; k++) out[k] = by * (posed[k] - raw[k] + base[k]);
    const list = middles[e];
    for (let k = 0, i = 3 * (n + (e && middles[0].length / 3)); k < list.length; k += 3, i += 3) {
      const a = 3 * list[k + 1], b = 3 * list[k + 2];
      for (let m = 0; m < 3; m++) out[i + m] = start[i + m] + .5 * by * ((a < 3 * n ? posed[a + m] - raw[a + m] : 0) + (b < 3 * n ? posed[b + m] - raw[b + m] : 0));
    }
  }

  function place(part, values) {
    const { own, seats } = part;
    for (const key in own) {
      const { array } = own[key], from = values[key];
      for (let i = 0, k = 0; i < seats.length; i++, k += 3) {
        const at = seats[i];
        array[at] = from[k];
        array[at + 1] = from[k + 1];
        array[at + 2] = from[k + 2];
      }
    }
  }

  function restore() {
    for (const part of bound ?? []) if (part.placed) {
      place(part, part.still);
      part.placed = false;
    }
  }

  let shown = 0;
  function seat(level) {
    const part = bound[level];
    if (!part) return;
    let fresh = false;
    for (let e = 0; e < 2; e++) if (!part.solved[e]) {
      solve(part, e);
      shade(part, e);
      pack(part, e, 'position', part.posed, part.raw, part.base, size);
      pack(part, e, 'normal', part.posedNormal, part.rawNormal, part.baseNormal);
      part.solved[e] = fresh = true;
    }
    const { own, source, geometry, lent, ranges } = part;
    // Attributes come from a shared template until the first solve.
    own.position ??= source.position.clone();
    own.normal ??= source.normal.clone();
    place(part, part.set);
    part.placed = true;
    for (const key in own) {
      if (geometry.attributes[key] !== own[key]) geometry.setAttribute(key, own[key]);
      if (!fresh) continue;
      // Somebody else may have moved other parts of a buffer that they lent.
      upload(own[key], lent[key] ? null : ranges);
    }
  }
  // True if anything that shapes the lids of this eye is new.
  function changed(e, forward, weight, dip) {
    const { key } = bound[0].eyes[e];
    let news = key[0] !== forward.x || key[1] !== forward.y || key[2] !== forward.z || key[3] !== weight || key[4] !== dip, i = 5;
    key[0] = forward.x;
    key[1] = forward.y;
    key[2] = forward.z;
    key[3] = weight;
    key[4] = dip;
    for (const { reaching, influences } of bound) for (const { index } of reaching[e]) {
      if (key[i] !== influences[index]) news = true;
      key[i++] = influences[index];
    }
    return news;
  }

  const moved = [false, false];
  let stale = false;
  return {
    // Whether each eye's lids moved since the caller last cleared its flag.
    moved,
    ready,
    apply(forward, weight, dip) {
      finish(ready());
      let any = false;
      for (let e = 0; e < 2; e++) {
        if (!changed(e, forward[e], weight[e], dip[e])) continue;
        any = moved[e] = true;
        const closed = given[e].closed = min(1, weight[e]);
        for (const part of bound) {
          Object.assign(part.eyes[e], { forward: forward[e], weight: weight[e], closed, sunk: smoothstep(closed, .1, .5), dip: dip[e] });
          part.solved[e] = false;
        }
      }
      if (any || stale) seat(shown);
      stale = false;
      return any;
    },
    // A level that is not on display waits until it is.
    show(level) {
      shown = level;
      if (bound && !stale) seat(level);
    },
    restore() {
      if (!bound || stale) return;
      restore();
      stale = true;
    },
    // Follow rows of weighted samples on the first mesh. `read` brings one row
    // of positions up to date, in the fitted frame.
    track(rows) {
      const out = rows.map(list => new Float64Array(3 * list.length));
      let from, lists;
      return { rows: out, read(row) {
        if (from !== bound) {
          from = bound;
          lists = rows.map(list => compile(list, bound[0].slots));
        }
        const { posed } = bound[0], { count, start, slot, weight } = lists[row], to = out[row];
        for (let i = 0; i < count; i++) {
          let x = 0, y = 0, z = 0;
          for (let j = start[i]; j < start[i + 1]; j++) {
            const at = slot[j], w = weight[j];
            x += w * posed[at];
            y += w * posed[at + 1];
            z += w * posed[at + 2];
          }
          to[3 * i] = size * x;
          to[3 * i + 1] = size * y;
          to[3 * i + 2] = size * z;
        }
        return to;
      } };
    },
    // Solved elevation of both margins, by even columns across the opening.
    line(e) {
      const { left, width, upper, lower } = bound[0].eyes[e];
      return { left: size * left, width: size * width, upper, lower };
    },
  };
}
