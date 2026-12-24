import { Box3, MathUtils, Matrix3, Matrix4, Triangle, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { poseGrid, unsolved } from '../shared/pose-grid.mjs';
import { shoulderPose } from './shoulder-pose.mjs';
import { around, face, pick, shoulderShell, skinned, tangled } from './shoulder-shell.mjs';

const { smoothstep, clamp } = MathUtils;
const { min, max, abs, floor, round, sign, hypot, sqrt } = Math;

// Turns of the arm at which the cloth is solved, in degrees: its direction on
// the chart of shoulder-pose.mjs and its twist.
const steps = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
const axes = [steps(-110, 110, 22), steps(-132, 110, 22), steps(0, 330, 30)];
// Ways to lift an arm: how far to the front and to the side, in degrees.
const usual = [...[14, 45].flatMap(out => steps(45, 165, 15).map(up => [up, out])), ...steps(45, 165, 15).map(out => [0, out])];
// An arm cannot cross the chest or the face any further than this, nor turn
// out further when it is up there. A turn beyond it borrows the cloth of the
// nearest one that can be reached. The chart of the left arm is mirrored.
function reachable([x, y, twist], left) {
  const across = left ? -x : x, out = left ? (360 - twist) % 360 : twist;
  const most = across > 0 && across + y > 60 && out < 180 ? min(out, 70) : out, reach = min(across, 36 + .79 * (66 - y));
  return left ? [-reach, y, 360 - most] : [reach, y, most];
}

// Cloth shared by the chest and an arm turned right round vanishes in the
// blend between the two. Let the helper that takes half of the turn carry
// what they share. For a small turn it is the same as their average. Where four
// joints hold a stitch, the least of them makes room: its share goes to the
// largest of its own kind.
function ease({ skinIndex, skinWeight }, joints) {
  const near = joints.map(b => /^(spine|clavicle|scapula)_/.test(b.name)), slots = [0, 1, 2, 3];
  for (const side of ['l', 'r']) {
    const arm = joints.map(b => b.name === 'upperarm_' + side || /^upperarm_twist/.test(b.name) && b.name.endsWith('_' + side)), half = joints.findIndex(b => b.name === 'upperarm_half_' + side);
    if (half >= 0) for (let i = 0; i < skinIndex.count; i++) {
      const id = slots.map(j => skinIndex.getComponent(i, j)), w = slots.map(j => skinWeight.getComponent(i, j));
      const of = kind => w.reduce((sum, v, j) => sum + (kind[id[j]] ? v : 0), 0), held = of(near), own = of(arm);
      const share = min(held, own), given = share - share / (1 + share / .4);
      if (!given) continue;
      let free = id.findIndex((b, j) => b === half && w[j]);
      if (free < 0) free = w.indexOf(0);
      if (free < 0) {
        const kin = j => slots.filter(k => k !== j && [near, arm].some(kind => kind[id[j]] && kind[id[k]]));
        free = slots.filter(j => kin(j).length).reduce((least, j) => w[j] < w[least] ? j : least);
        w[kin(free).reduce((most, j) => w[j] > w[most] ? j : most)] += w[free];
        w[free] = 0;
      }
      for (const j of slots) w[j] *= 1 - (near[id[j]] ? given / held : arm[id[j]] ? given / own : 0);
      w[free] += 2 * given;
      skinIndex.setComponent(i, free, half);
      skinWeight.setXYZW(i, ...w);
    }
  }
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
}

// Sets of numbers that hang together through links of so many.
function joined(links, size) {
  const next = new Map(links.map(i => [i, i])), sets = new Map();
  const top = i => { while (next.get(i) !== i) { next.set(i, next.get(next.get(i))); i = next.get(i); } return i; };
  for (let k = 0; k < links.length; k++) if (k % size) next.set(top(links[k]), top(links[k - 1]));
  for (const i of next.keys()) { const t = top(i); if (!sets.has(t)) sets.set(t, []); sets.get(t).push(i); }
  return [...sets.values()];
}

// A frame at each stitch of a sheet: how it runs along two directions of the
// cut, and its normal. A point of any layer is told by its place in the frames
// around it, so all that is sewn to the sheet is carried in its order.
function frames(points, index) {
  const count = points.length / 3, near = around(index, count), normal = face(points, index, new Float64Array(3 * count));
  const first = new Float64Array(3 * count), second = new Float64Array(3 * count), starts = new Uint32Array(count + 1), to = [], along = [], across = [];
  const n = new Vector3(), t = new Vector3(), b = new Vector3(), d = new Vector3();
  for (let v = 0; v < count; v++) {
    n.fromArray(normal, 3 * v);
    t.set(0, 1, 0).addScaledVector(n, -n.y);
    if (t.lengthSq() < .1) t.set(0, 0, 1).addScaledVector(n, -n.z);
    b.crossVectors(n, t.normalize());
    t.toArray(first, 3 * v);
    b.toArray(second, 3 * v);
    let xx = 1e-9, xy = 0, yy = 1e-9;
    const flat = near[v].map(j => {
      d.fromArray(points, 3 * j).sub(new Vector3().fromArray(points, 3 * v));
      const x = d.dot(t), y = d.dot(b);
      xx += x * x; xy += x * y; yy += y * y;
      return [j, x, y];
    });
    const det = xx * yy - xy * xy || 1e-12;
    for (const [j, x, y] of flat) { to.push(3 * j); along.push((yy * x - xy * y) / det); across.push((xx * y - xy * x) / det); }
    starts[v + 1] = to.length;
  }
  return { normal, first, second,
    // How a measure on the stitches changes along both directions.
    slope(values) {
      const out = new Float64Array(2 * count);
      for (let v = 0; v < count; v++) for (let e = starts[v]; e < starts[v + 1]; e++) {
        const d = values[to[e] / 3] - values[v];
        out[2 * v] += along[e] * d;
        out[2 * v + 1] += across[e] * d;
      }
      return out;
    },
    // The same directions on the sheet in another shape.
    of(shape) {
      const A = new Float64Array(3 * count), B = new Float64Array(3 * count), N = face(shape, index, new Float64Array(3 * count));
      for (let v = 0, k = 0; v < count; v++, k += 3) for (let e = starts[v]; e < starts[v + 1]; e++) for (let c = 0; c < 3; c++) {
        const d = shape[to[e] + c] - shape[k + c];
        A[k + c] += along[e] * d;
        B[k + c] += across[e] * d;
      }
      return { shape, A, B, N };
    },
  };
}

// The cloth of a top round each shoulder in a raised arm, solved at fixed
// turns of the shoulder as one sheet and blended between them. cut is that
// sheet, a plain net of the whole pattern. levels holds, for each level of
// detail, the shell and then every mesh sewn to it. grips tells that the hem stays on the waist.
export function shoulderFit(figure, { cut, skin, levels, fabric, belt, grips }) {
  const { bones, skeleton } = figure, none = [];
  // A hanging arm rests against the clothes as cut. Let it read them first.
  solveArmClearance(skeleton, { left: 0, right: 0 });
  for (const { attributes } of [cut, ...levels.flat().map(mesh => mesh.geometry)]) ease(attributes, skeleton.bones);
  // Patches are cut out when an arm is first raised. Measure the pattern
  // now, before any pose has moved it.
  const cuts = new Map(levels.flat().map(({ geometry: g }) => [g, { cut: g.attributes.position.array.slice(), lit: g.attributes.normal.array.slice() }]));
  const poses = ['l', 'r'].map(side => shoulderPose(figure, side));
  const share = ({ skinIndex, skinWeight }, i, name) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (name.test(skeleton.bones[skinIndex.getComponent(i, j)].name)) sum += skinWeight.getComponent(i, j);
    return sum;
  };

  // One side of the net and of the skin under it, renumbered.
  function half({ position, index }, keep) {
    const ids = [], slot = new Int32Array(position.length / 3).fill(-1), faces = [];
    for (let k = 0; k < index.length; k += 3) {
      const ring = [index[k], index[k + 1], index[k + 2]];
      if (!ring.every(keep)) continue;
      for (const i of ring) { if (slot[i] < 0) slot[i] = ids.push(i) - 1; faces.push(slot[i]); }
    }
    return { ids, index: Uint32Array.from(faces) };
  }
  function net({ joint, along }) {
    const { attributes, inset } = cut, P = attributes.position.array, side = sign(joint.x), p = new Vector3();
    const down = i => p.fromArray(P, 3 * i).sub(joint).dot(along);
    // Where the hips are wide the side of the body lies as far out as the arm.
    const limb = /^(upperarm|lowerarm|hand)/, sleeved = i => smoothstep(share(attributes, i, limb), .3, .6);
    const sheet = half({ position: P, index: cut.index }, i => side * P[3 * i] > -.03 && !(down(i) > .27 && sleeved(i)));
    const points = pick(P, sheet.ids), low = belt + .001;
    // A shaped neckline draws the rows beside it together.
    const rim = sheet.ids.filter(i => inset[i] < .001 && P[3 * i + 1] > joint.y - .2);
    const deep = Float64Array.from(sheet.ids, i => inset[i] > .12 ? inset[i] : rim.reduce((least, j) => min(least, hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1], P[3 * i + 2] - P[3 * j + 2])), inset[i]));
    const tight = Float64Array.from(sheet.ids, (i, n) => smoothstep(inset[i] - deep[n], .01, .03));
    const collar = Float64Array.from(sheet.ids, (i, n) => P[3 * i + 1] > joint.y - .2 && side * P[3 * i] < abs(joint.x) ? 1 - smoothstep(deep[n], .008, .055) : 0);
    // The hem of a short sleeve stays round the arm.
    const end = min(.24, sheet.ids.reduce((far, i) => sleeved(i) > .5 ? max(far, down(i)) : far, 0) - .02);
    // The collar and the waistband stay where they are sewn, and the end of the
    // sheet with its sleeve.
    const hold = Float64Array.from(sheet.ids, (i, n) => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      let h = max(1 - smoothstep(x, 0, .06), .99 * collar[n]);
      if (y < belt + .1) h = max(h, (1 - sleeved(i)) * (grips ? 1 - smoothstep(y - belt, .02, .06) : .15));
      if (x > .9 * abs(joint.x)) h = max(h, sleeved(i) * smoothstep(down(i), end - .08, end));
      return h;
    });
    // A sleeve turns with its arm. Nearer to the shoulder the cloth slips over
    // an arm that goes on where no solved turn can follow.
    const slip = Float64Array.from(sheet.ids, (i, n) => (1 - smoothstep(hold[n], .2, .8)) * (1 - sleeved(i) * smoothstep(down(i), .05, end - .06)));
    // The cloth of the side panel from the waist up to the armpit.
    const pit = joint.y - .13, foot = grips ? 0 : .6;
    const lift = Float64Array.from(sheet.ids, i => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      return y > pit ? 0 : (1 - sleeved(i)) * smoothstep(x, .02, .13) * (foot + (1 - foot) * min(1, max(0, y - belt) / (pit - .03 - belt)));
    });
    // Trousers or a skirt lie under it from the waist down.
    const worn = Float64Array.from(sheet.ids, i => .03 * (1 - smoothstep(P[3 * i + 1] - belt, .04, .10)));
    const flesh = skin.points, body = half({ position: flesh, index: skin.index }, i => side * flesh[3 * i] > -.05 && flesh[3 * i + 1] > belt - .04
      && !share(skin.attributes, i, /^(hand|head)/) && !(p.fromArray(flesh, 3 * i).sub(joint).dot(along) > .32 && share(skin.attributes, i, limb) > .3));
    // The stitches beside the seam round the armhole.
    const onSleeve = sheet.ids.map(i => sleeved(i) > .5), carry = skinned(attributes, sheet.ids);
    const frame = frames(points, sheet.index), beside = around(sheet.index, hold.length), seam = [...hold.keys()].filter(n => beside[n].some(m => onSleeve[m] !== onSleeve[n])), cells = new Map(), cell = v => floor(v / .05) + 512;
    for (let v = 0; v < hold.length; v++) {
      const key = (cell(points[3 * v]) * 1024 + cell(points[3 * v + 1])) * 1024 + cell(points[3 * v + 2]);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(v);
    }
    // The stitch nearest to a vertex of some pattern, or -1.
    const under = (C, i, reach) => {
      const x = cell(C[3 * i]), y = cell(C[3 * i + 1]), z = cell(C[3 * i + 2]);
      let best = reach ** 2, over = -1;
      for (let a = x - 1; a <= x + 1; a++) for (let b = y - 1; b <= y + 1; b++) for (let c = z - 1; c <= z + 1; c++) for (const v of cells.get((a * 1024 + b) * 1024 + c) ?? none) {
        const d = (C[3 * i] - points[3 * v]) ** 2 + (C[3 * i + 1] - points[3 * v + 1]) ** 2 + (C[3 * i + 2] - points[3 * v + 2]) ** 2;
        if (d < best) { best = d; over = v; }
      }
      return over;
    };
    // Lapels, collars and pockets need room of their own under the arm. Both
    // levels share the sheet, so it reads them off the simpler one.
    const high = new Float64Array(hold.length);
    for (const { geometry } of levels.at(-1)) {
      const { cut: C } = cuts.get(geometry), seen = new Vector3();
      for (let i = 0; 3 * i < C.length; i++) {
        if (side * C[3 * i] < 0 || C[3 * i + 1] < belt + .08) continue;
        const over = under(C, i, .04);
        if (over < 0) continue;
        const d = seen.fromArray(C, 3 * i).sub(p.fromArray(points, 3 * over)).dot(p.fromArray(frame.normal, 3 * over));
        if (d > high[over]) high[over] = min(d, .02);
      }
    }
    // A crest or a pocket stiffens the cloth one stitch further than it reaches,
    // so what a raised arm pushes together folds beside it.
    const patches = patched((C, i) => {
      const over = under(C, i, .025);
      return over < 0 || collar[over] || sleeved(sheet.ids[over]) > .2 ? -1 : over;
    }, joint, side).map(list => [...new Set(list.flatMap(v => [v, ...beside[v]]))].filter(v => !collar[v]));
    const solve = shoulderShell({ points, patches, index: sheet.index, skin: carry, hold, collar, lift, worn, high, sleeve: Uint8Array.from(onSleeve), fabric,
      body: { points: pick(flesh, body.ids), normals: pick(skin.normals, body.ids), index: body.index, skin: skinned(skin.attributes, body.ids) } });
    return { points, index: sheet.index, pit: { x: joint.x, y: joint.y - .13 }, seam, beside, cells, hold, slip, carry, solve, low, frame, side, deep, tight, slope: frame.slope(deep) };
  }

  // Stitches under each small piece sewn on, such as a crest or a pocket with
  // its flap and button. Pieces over the same stitch make one patch.
  function patched(under, joint, side) {
    const box = new Box3(), size = new Vector3(), p = new Vector3(), lists = [];
    for (const { geometry } of levels.at(-1).slice(1)) {
      const { cut: C } = cuts.get(geometry), first = new Map(), weld = Uint32Array.from({ length: C.length / 3 }, (_, i) => {
        const key = p.fromArray(C, 3 * i).toArray().map(v => round(1e5 * v)).join();
        return first.get(key) ?? (first.set(key, i), i);
      });
      for (const ids of joined(Array.from(geometry.index.array, i => weld[i]), 3)) {
        box.makeEmpty();
        for (const i of ids) box.expandByPoint(p.fromArray(C, 3 * i));
        // Lapels, yokes and plackets bend with the cloth, and the middle stays.
        if (box.getSize(size).length() < .22 && min(side * box.min.x, side * box.max.x) > .02 && box.max.y < joint.y + .05) lists.push([...new Set(ids.map(i => under(C, i)))].filter(v => v >= 0));
      }
    }
    return joined(lists.flatMap(list => list.flatMap(v => [list[0], v])), 2).filter(list => list.length > 3);
  }

  // Tie points of the cut to the net round them, given their normals.
  function* tie(P, lit, { points, index, pit, seam, beside, cells, hold, slip, low, side, deep, tight, slope, frame: { normal, first, second } }) {
    const size = hold.length, step = new Int32Array(size).fill(-1), reach = .05, cell = v => floor(v / reach) + 512;
    const apart = new Float64Array(size), found = new Int32Array(size), reached = new Int32Array(size), ring = new Int32Array(size);
    const faces = beside.map(() => []), wall = new Triangle(), spot = new Vector3(), foot = new Vector3(), best = new Vector3(), flat = new Vector3(), out = new Vector3(), lean = new Vector3();
    for (let k = 0; k < index.length; k++) faces[index[k]].push(k - k % 3);
    const load = k => wall.set(...[wall.a, wall.b, wall.c].map((v, j) => v.fromArray(points, 3 * index[k + j])));
    const ids = [], starts = [0], near = [], w = [], place = [], held = [], fade = [], drop = [], band = [], shade = [], inner = [], slips = [], creased = [], flush = [];
    for (let i = 0; i < P.length / 3; i++) {
      if (i % 1000 === 999) yield;
      const x = P[3 * i], y = max(low, P[3 * i + 1]), z = P[3 * i + 2];
      if (side * x <= 0) continue;
      // What hangs below the net follows its hem, less and less. Both sides
      // share the middle, which stays.
      const keep = (1 - smoothstep(low - P[3 * i + 1], 0, .45)) * smoothstep(side * x, 0, .04);
      if (!keep) continue;
      const a = cell(x), b = cell(y), c = cell(z);
      let many = 0, o = -1;
      // A hood stands further off.
      for (let far = 1; far < 3 && !(many > 9); far++) {
        many = 0;
        for (let u = a - far; u <= a + far; u++) for (let v = b - far; v <= b + far; v++) for (let t = c - far; t <= c + far; t++) for (const n of cells.get((u * 1024 + v) * 1024 + t) ?? none) {
          const dx = points[3 * n] - x, dy = points[3 * n + 1] - y, dz = points[3 * n + 2] - z, d = dx * dx + dy * dy + dz * dz;
          if (d >= (far * reach) ** 2) continue;
          found[many++] = n;
          apart[n] = d;
          if (o < 0 || d < apart[o]) o = n;
        }
      }
      // Past the end of the net the nearest stitch is one that never moves.
      if (many < 3 || hold[o] > .999) continue;
      const origin = o;
      o *= 3;
      const off = (x - points[o]) * normal[o] + (y - points[o + 1]) * normal[o + 1] + (z - points[o + 2]) * normal[o + 2];
      // Only stitches a short way along the cloth, not the sleeve beside it.
      const drawn = tight[origin], most = 10 + round(30 * max(drawn, smoothstep(abs(off), .015, .04)));
      let last = 1;
      step[reached[0] = origin] = i;
      for (let hop = 0, from = 0; hop < (most > 10 ? 8 : 4); hop++) for (const end = last; from < end; from++) {
        for (const m of beside[reached[from]]) if (step[m] !== i) { step[m] = i; reached[last++] = m; }
      }
      // The nearest of them. The edge of a neckline is turned in and faces the
      // other way.
      const edge = deep[origin] < .09;
      let rings = 0;
      for (let k = 0; k < many; k++) {
        const n = found[k];
        if (step[n] !== i || !(edge && deep[n] < .09) && normal[3 * n] * normal[o] + normal[3 * n + 1] * normal[o + 1] + normal[3 * n + 2] * normal[o + 2] <= .2) continue;
        if (rings === most && apart[n] >= apart[ring[rings - 1]]) continue;
        let at = rings < most ? rings++ : rings - 1;
        for (; at && apart[ring[at - 1]] > apart[n]; at--) ring[at] = ring[at - 1];
        ring[at] = n;
      }
      const far = max(0, apart[ring[rings - 1]] - off * off) * 1.001 + 1e-9, begin = w.length;
      let total = 0, h = 0, inside = 0, loose = 0, free = 0;
      for (let k = 0; k < rings; k++) { const n = ring[k], e = (1 - max(0, apart[n] - off * off) / far) ** 2; near.push(3 * n); w.push(e); total += e; h += e * hold[n]; }
      if (h / total > .999) { near.length = w.length = begin; continue; }
      // A stitch in a crease leans both ways, and what is told by its frame
      // would stick out where the arm opens the crease. Go by the nearest face
      // in the armpit. The seams of a quilt stay as they are.
      let bent = 0;
      for (let k = 0; k < rings; k++) { const n = 3 * ring[k]; bent += w[begin + k] / total * (1 - normal[n] * normal[o] - normal[n + 1] * normal[o + 1] - normal[n + 2] * normal[o + 2]); }
      const crease = edge ? 0 : smoothstep(bent, .02, .08) * (1 - smoothstep(hypot(x - pit.x, y - pit.y), .06, .10));
      // A raised arm draws the cloth round the armpit smooth. What gathers it in
      // the pattern, such as the groove of the seam, goes flat on the net.
      let even = edge ? 0 : 1 - smoothstep(hypot(x - pit.x, y - pit.y), .09, .15);
      if (even) even *= 1 - smoothstep(seam.reduce((d, n) => min(d, hypot(points[3 * n] - x, points[3 * n + 1] - y, points[3 * n + 2] - z)), 1), .03, .06);
      let least = Infinity, on = -1;
      if (crease) {
        spot.set(x, y, z);
        out.fromArray(lit, 3 * i);
        for (let k = 0; k < rings; k++) for (const f of faces[ring[k]]) {
          load(f);
          if (wall.getNormal(flat).dot(out) < 0) continue;
          const d = wall.closestPointToPoint(spot, foot).distanceToSquared(spot);
          if (d < least) { least = d; on = f; best.copy(foot); }
        }
      }
      const faced = on < 0 ? 0 : crease;
      let lx = 0, ly = 0, lz = 0;
      for (let e = begin; e < w.length; e++) {
        const k = near[e];
        w[e] /= total;
        loose += w[e] * tight[k / 3];
        free += w[e] * slip[k / 3];
        const dx = x - points[k], dy = y - points[k + 1], dz = z - points[k + 2];
        const p = dx * first[k] + dy * first[k + 1] + dz * first[k + 2], q = dx * second[k] + dy * second[k + 1] + dz * second[k + 2];
        place.push(p, q, dx * normal[k] + dy * normal[k + 1] + dz * normal[k + 2]);
        inside += w[e] * (deep[k / 3] + slope[2 * k / 3] * p + slope[2 * k / 3 + 1] * q);
        const a = lit[3 * i], b = lit[3 * i + 1], c = lit[3 * i + 2];
        w[e] *= 1 - faced;
        lx += w[e] * (a * first[k] + b * first[k + 1] + c * first[k + 2]); ly += w[e] * (a * second[k] + b * second[k + 1] + c * second[k + 2]); lz += w[e] * (a * normal[k] + b * normal[k + 1] + c * normal[k + 2]);
      }
      if (faced) {
        load(on);
        wall.getBarycoord(best, foot);
        // The normal of the cut leans as the crease did, so take that of the net.
        const away = spot.sub(best).dot(wall.getNormal(flat)), plain = faced * smoothstep(out.dot(flat), .1, .5);
        lean.copy(out).multiplyScalar(1 - plain);
        lz += plain;
        [foot.x, foot.y, foot.z].forEach((share, j) => {
          const k = 3 * index[on + j], s = faced * share, a = lean.x, b = lean.y, c = lean.z;
          near.push(k); w.push(s); place.push(0, 0, away);
          lx += s * (a * first[k] + b * first[k + 1] + c * first[k + 2]); ly += s * (a * second[k] + b * second[k + 1] + c * second[k + 2]); lz += s * (a * normal[k] + b * normal[k + 1] + c * normal[k + 2]);
        });
      }
      const long = 1 / (hypot(lx, ly, lz) || 1);
      // What lies thick on the back, as a hood does, moves along but does not
      // tilt. The neckline and a collar on it go with the skin.
      const top = y > low + .2, within = top ? smoothstep(inside, -.01, .04) : 1, lies = top ? (1 - smoothstep(abs(off), .02, .045)) * (1 - smoothstep(loose, 0, .3)) : 1, worn = within * lies;
      ids.push(i); starts.push(w.length); held.push(h / total); fade.push(P[3 * i + 1] < low ? -keep : keep * worn); drop.push(smoothstep(low - P[3 * i + 1], 0, .03));
      band.push(within * (1 - lies) * smoothstep(side * x, 0, .04));
      shade.push(lx * long, ly * long, lz * long); inner.push(lz < 0 && inside < .09); slips.push(P[3 * i + 1] < low ? 0 : keep * worn * free); creased.push(crease); flush.push(even);
    }
    return { ids: Uint32Array.from(ids), starts: Uint32Array.from(starts), near: Uint32Array.from(near), w: Float64Array.from(w), place: Float64Array.from(place),
      held: Float64Array.from(held), fade: Float64Array.from(fade), drop: Float64Array.from(drop), band: Float64Array.from(band), shade: Float64Array.from(shade), inner: Uint8Array.from(inner), creased: Float32Array.from(creased), flush: Float32Array.from(flush), slips: Float64Array.from(slips), points: pick(P, ids), light: pick(lit, ids) };
  }
  // All meshes of a level tied to the net. The faces of the shell cut across
  // its curves, so what is sewn to the shell follows those faces.
  function* ties(level, work) {
    const parts = [];
    for (const mesh of levels[level]) {
      const { cut: P, lit } = cuts.get(mesh.geometry), part = yield* tie(P, lit, work);
      parts.push({ mesh, ...part, carry: skinned(mesh.geometry.attributes, part.ids) });
    }
    const [shell] = parts;
    shell.knots = knots(shell);
    // An edge that is turned in is sewn to the outside of the shell.
    if (shell.ids.length) for (const part of parts) part.foot = yield* feet(part, shell, work);
    return parts.filter(part => part.ids.length);
  }
  // Two sides of the cloth meet in the crease of the armpit, and a stitch there
  // may hold on to the wrong one. These are the stitches with those around each,
  // the nearest counting most, so that they can keep their order.
  function knots({ mesh, ids, points, creased }) {
    const first = new Map(), slot = new Map(), near = new Map(), twins = new Map(), at = (n, m) => hypot(points[3 * n] - points[3 * m], points[3 * n + 1] - points[3 * m + 1], points[3 * n + 2] - points[3 * m + 2]);
    ids.forEach((i, n) => {
      const key = [0, 1, 2].map(c => round(1e6 * points[3 * n + c])).join();
      if (!first.has(key)) { first.set(key, n); twins.set(n, []); }
      slot.set(i, first.get(key));
      twins.get(first.get(key)).push(n);
    });
    const { array } = mesh.geometry.index, faces = [];
    for (let k = 0; k < array.length; k += 3) {
      const face = [0, 1, 2].map(j => slot.get(array[k + j]));
      if (!face.includes(undefined) && new Set(face).size === 3) faces.push(...face);
    }
    for (let k = 0; k < array.length; k++) {
      const a = slot.get(array[k]), b = slot.get(array[k - k % 3 + (k + 1) % 3]);
      if (a === undefined || b === undefined || a === b) continue;
      for (const [n, m] of [[a, b], [b, a]]) if (creased[n]) near.set(n, (near.get(n) ?? new Map()).set(m, 1 / max(.001, at(n, m))));
    }
    return { faces, beside: around(faces, ids.length), twins, loose: [...near].map(([n, around]) => {
      const sum = [...around.values()].reduce((a, b) => a + b);
      return { all: twins.get(n), near: [...around.keys()], w: [...around.values()].map(w => w / sum), share: .7 * min(1, 3 * creased[n]) };
    }) };
  }
  function* feet(part, shell, work) {
    const { inner, mesh: { geometry: { index } } } = shell, { cut: P } = cuts.get(shell.mesh.geometry), slot = new Int32Array(P.length / 3).fill(-1);
    shell.ids.forEach((i, n) => { slot[i] = n; });
    // A face over the middle has corners that stay where they are.
    const still = [], corner = i => slot[i] < 0 ? slot[i] = shell.ids.length + still.push(i) - 1 : slot[i];
    const size = .02, near = .015, cell = v => floor(v / size) + 512, cells = new Map(), face = new Triangle(), p = new Vector3(), q = new Vector3(), best = new Vector3();
    const middle = new Float32Array(4 * index.array.length / 3);
    const load = k => { for (const [j, name] of ['a', 'b', 'c'].entries()) face[name].fromArray(P, 3 * index.array[k + j]); };
    for (let k = 0; k < index.array.length; k += 3) {
      if (slot[index.array[k]] < 0 && slot[index.array[k + 1]] < 0 && slot[index.array[k + 2]] < 0) continue;
      if ([0, 1, 2].some(j => inner[slot[index.array[k + j]]])) continue;
      load(k);
      if (face.getArea() < 1e-9) continue;
      face.getMidpoint(q).toArray(middle, 4 * k / 3);
      middle[4 * k / 3 + 3] = max(q.distanceTo(face.a), q.distanceTo(face.b), q.distanceTo(face.c)) + 1e-6;
      const [low, high] = [min, max].map(f => ['x', 'y', 'z'].map(a => cell(f(face.a[a], face.b[a], face.c[a]) + (f === min ? -near : near))));
      for (let x = low[0]; x <= high[0]; x++) for (let y = low[1]; y <= high[1]; y++) for (let z = low[2]; z <= high[2]; z++) {
        const key = (x * 1024 + y) * 1024 + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(k);
      }
    }
    const on = [], corners = [], shares = [], much = [], off = [];
    yield;
    for (let n = 0; n < part.ids.length; n++) {
      if (n % 1000 === 999) yield;
      p.fromArray(part.points, 3 * n);
      let least = near, found = -1;
      if (part !== shell || inner[n]) for (const k of cells.get((cell(p.x) * 1024 + cell(p.y)) * 1024 + cell(p.z)) ?? none) {
        const m = 4 * k / 3;
        if ((middle[m] - p.x) ** 2 + (middle[m + 1] - p.y) ** 2 + (middle[m + 2] - p.z) ** 2 > (least + middle[m + 3]) ** 2) continue;
        load(k);
        const d = face.closestPointToPoint(p, q).distanceTo(p);
        if (d < least) { least = d; found = k; best.copy(q); }
      }
      if (found < 0) { on.push(9, 9, 9); corners.push(0, 0, 0); shares.push(0, 0, 0); much.push(0); off.push(0); continue; }
      load(found);
      face.getBarycoord(best, q);
      on.push(best.x, best.y, best.z); corners.push(...[0, 1, 2].map(j => corner(index.array[found + j]))); shares.push(q.x, q.y, q.z); much.push(1 - smoothstep(least, .4 * near, near)); off.push(p.sub(best).dot(face.getNormal(q)));
    }
    return { ...yield* tie(on, new Float64Array(on.length), work), corners, shares, much, off, still: pick(P, still), rest: skinned(shell.mesh.geometry.attributes, still) };
  }
  // Where the net puts the stitches tied to it.
  function lay({ ids, starts, near, w, place, flush }, { shape, A, B, N }, out, kept) {
    for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
      const stand = 1 - flush[n] * (1 - (kept?.[n] ?? 0));
      let x = 0, y = 0, z = 0;
      for (let e = starts[n]; e < starts[n + 1]; e++) {
        const v = near[e], a = place[3 * e], b = place[3 * e + 1], c = stand * place[3 * e + 2], s = w[e];
        x += s * (shape[v] + a * A[v] + b * B[v] + c * N[v]);
        y += s * (shape[v + 1] + a * A[v + 1] + b * B[v + 1] + c * N[v + 1]);
        z += s * (shape[v + 2] + a * A[v + 2] + b * B[v + 2] + c * N[v + 2]);
      }
      out[k] = x; out[k + 1] = y; out[k + 2] = z;
    }
    return out;
  }
  // How far each stitch goes from its skinned place, and how its normal turns.
  function bake(part, solved, plain, joints, points, { skins, kept } = {}) {
    const { ids, starts, near: ties, w, held, fade, drop, band, shade } = part, size = 3 * ids.length, out = new Float32Array(2 * size);
    const now = lay(part, solved, new Float64Array(size), kept), then = lay(part, plain, new Float64Array(size), kept);
    const own = skins ?? part.carry(joints, part.points, new Float64Array(size)), light = skins ? part.light : part.carry(joints, part.light, new Float64Array(size), true);
    const { A, N } = solved, n = new Vector3();
    for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
      const h = held[v], m = abs(fade[v]), below = fade[v] < 0, near = smoothstep(h, .75, 1);
      for (let c = 0; c < 3; c++) out[2 * k + c] = m * (now[k + c] - (below ? then[k + c] : own[k + c] + near * (then[k + c] - own[k + c])));
      if (below) {
        // Further down, all layers of the hem share one shift.
        for (let c = 0; drop[v] && c < 3; c++) {
          let shift = 0;
          for (let e = starts[v]; e < starts[v + 1]; e++) shift += w[e] * (solved.shape[ties[e] + c] - plain.shape[ties[e] + c]);
          // It hung as low as it can already.
          out[2 * k + c] += drop[v] * (m * (c === 1 ? max(0, shift) : shift) - out[2 * k + c]);
        }
        continue;
      }
      if (band[v]) for (let c = 0; c < 3; c++) {
        let shift = part.points[k + c] - own[k + c];
        for (let e = starts[v]; e < starts[v + 1]; e++) shift += w[e] * (solved.shape[ties[e] + c] - points[ties[e] + c]);
        out[2 * k + c] += band[v] * shift;
      }
      // Cloth drawn smooth is lit as the net is.
      const even = shade[k + 2] > 0 ? part.flush[v] * (1 - (kept?.[v] ?? 0)) : 0, lean = [(1 - even) * shade[k], (1 - even) * shade[k + 1], shade[k + 2] + even * (1 - shade[k + 2])];
      n.set(0, 0, 0);
      for (let e = starts[v]; e < starts[v + 1]; e++) {
        const j = ties[e], s = w[e];
        let ax = A[j], ay = A[j + 1], az = A[j + 2];
        const x = N[j], y = N[j + 1], z = N[j + 2], d = ax * x + ay * y + az * z, l = 1 / (hypot(ax - d * x, ay - d * y, az - d * z) || 1);
        ax = (ax - d * x) * l; ay = (ay - d * y) * l; az = (az - d * z) * l;
        const [a, b, c] = lean;
        n.x += s * (a * ax + b * (y * az - z * ay) + c * x); n.y += s * (a * ay + b * (z * ax - x * az) + c * y); n.z += s * (a * az + b * (x * ay - y * ax) + c * z);
      }
      n.normalize();
      const f = m * (1 - smoothstep(h, .6, 1));
      out[2 * k + 3] = f * (n.x - light[k]); out[2 * k + 4] = f * (n.y - light[k + 1]); out[2 * k + 5] = f * (n.z - light[k + 2]);
    }
    return { out, own };
  }
  // The moves of all meshes of a level.
  function bakeAll(parts, ...solved) {
    const moves = parts.map(part => bake(part, ...solved));
    if (!moves.length) return [];
    // Where the sheet lies folded, cloth drawn smooth could pass through itself.
    // It keeps the stand of its pattern there.
    const [shell] = parts, { faces, beside, twins, loose } = shell.knots, kept = new Float64Array(shell.ids.length), place = new Float64Array(3 * kept.length);
    let top;
    for (let again = false; ; again = true) {
      [top] = moves;
      const { out, own } = top;
      for (let k = 0; k < place.length; k++) place[k] = own[k] + out[2 * k - k % 3];
      for (let pass = 0; pass < 6; pass++) {
        const next = loose.map(({ all: [n], near, w, share }) => [0, 1, 2].map(c => share * (near.reduce((sum, m, e) => sum + w[e] * place[3 * m + c], 0) - place[3 * n + c])));
        loose.forEach(({ all }, k) => { for (const n of all) for (let c = 0; c < 3; c++) place[3 * n + c] += next[k][c]; });
      }
      for (let k = 0; k < place.length; k++) out[2 * k - k % 3] = place[k] - own[k];
      const crossed = tangled(place, faces);
      if (!crossed.size || again) break;
      const near = new Set(crossed);
      for (let ring = 0; ring < 3; ring++) for (const n of [...near]) for (const m of beside[n]) near.add(m);
      for (const n of near) for (const twin of twins.get(n)) kept[twin] = 1;
      moves[0] = bake(shell, ...solved, { kept });
    }
    moves.forEach(({ out, own: from }, m) => {
      const { ids, corners, shares, much, off, still, rest } = parts[m].foot;
      const own = new Float64Array(top.own.length + still.length), moved = new Float64Array(own.length), under = new Float64Array(3 * ids.length);
      own.set(top.own);
      own.set(rest(solved[2], still, new Float64Array(still.length)), top.own.length);
      for (let k = 0; k < top.own.length; k++) moved[k] = top.out[2 * k - k % 3];
      const mix = (from, n, c) => shares[3 * n] * from[3 * corners[3 * n] + c] + shares[3 * n + 1] * from[3 * corners[3 * n + 1] + c] + shares[3 * n + 2] * from[3 * corners[3 * n + 2] + c];
      ids.forEach((n, v) => { for (let c = 0; c < 3; c++) under[3 * v + c] = mix(own, n, c); });
      const smooth = bake(parts[m].foot, ...solved, { skins: under }).out;
      ids.forEach((n, v) => { for (let c = 0; c < 3; c++) out[6 * n + c] += much[n] * (mix(moved, n, c) - smooth[6 * v + c]); });
      // In a crease it still lies as far from its face as in the cut, or nearly.
      for (let k = 0; k < own.length; k++) own[k] += moved[k];
      for (let n = 0; n < off.length; n++) {
        if (!much[n]) continue;
        const a = 3 * corners[3 * n], b = 3 * corners[3 * n + 1], c = 3 * corners[3 * n + 2], d = off[n];
        const ax = own[b] - own[a], ay = own[b + 1] - own[a + 1], az = own[b + 2] - own[a + 2], bx = own[c] - own[a], by = own[c + 1] - own[a + 1], bz = own[c + 2] - own[a + 2];
        const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, long = 1 / (sqrt(x * x + y * y + z * z) || 1);
        const now = long * (x * (from[3 * n] + out[6 * n] - own[a]) + y * (from[3 * n + 1] + out[6 * n + 1] - own[a + 1]) + z * (from[3 * n + 2] + out[6 * n + 2] - own[a + 2]));
        const push = long * much[n] * (d > 0 ? max(0, .8 * d - now) : min(0, .8 * d - now));
        out[6 * n] += push * x; out[6 * n + 1] += push * y; out[6 * n + 2] += push * z;
      }
    });
    moves.forEach(({ out, own }, m) => { for (let k = 0; k < own.length; k++) out[2 * k - k % 3] += parts[m].slips[(k - k % 3) / 3] * own[k]; });
    return moves.map(({ out }) => out);
  }

  // What one arm moves: vertices of each mesh, and for every solved turn how
  // far each goes from its skinned place against the chest.
  function hold(side) {
    const source = poses[side], work = net(source), at = [0, 0, 0];
    const tied = levels.map(() => null), parts = levels.map(() => null);
    let wanted = 0;
    const grid = poseGrid(axes, function* (corner) {
      // The arm goes up ahead of the body and outwards, as one lifts it.
      const { start } = source, end = reachable(corner, !side), spin = (end[2] - start[2] + 540) % 360 - 180;
      const way = part => source.turn([start[0] + part * (end[0] - start[0]), start[1] + part * (end[1] - start[1]), start[2] + part * spin]);
      const { shape, part: far } = yield* work.solve(part => source.frames(way(part)));
      const turn = way(far);
      const joints = source.frames(turn), solved = work.frame.of(shape), plain = work.frame.of(work.carry(joints, work.points, new Float64Array(shape.length))), moved = [];
      const read = level => moved[level] ??= bakeAll(tied[level], solved, plain, joints, work.points);
      read(wanted);
      return read;
    }, { period: [0, 0, 360], simplex: true });
    return {
      // Everything a turn of the arm needs on a level, in short steps.
      *prepare(level, turns) {
        const found = tied[level] ?? (yield* ties(level, work));
        tied[level] ??= found;
        for (const turn of turns) {
          wanted = level;
          for (const corner of unsolved(() => grid.around(turn, () => {}))) yield* corner;
        }
      },
      ask(level) {
        wanted = level;
        grid.around(source.read(at), () => {});
      },
      hang(level, lift) {
        wanted = level;
        parts[level] ??= tied[level].map(({ mesh, ids, slips, points }) => part(mesh, ids, true, slips, points));
        const near = [];
        grid.around(source.read(at), (shape, weight) => near.push([shape(level), lift * weight]));
        const plain = source.frames(source.turn(at));
        parts[level].forEach((part, i) => part.hang(near.map(([shape, weight]) => [shape[i], weight]), plain));
      },
      clear(level, wall) { for (const part of parts[level]) part.clear(wall); },
      release(level) { for (const part of parts[level] ?? []) part.release(); },
    };
  }

  // The turn of each joint against the chest in the present pose.
  const spins = new Float64Array(12 * skeleton.bones.length), fresh = new Uint8Array(skeleton.bones.length);
  const chest = skeleton.bones.indexOf(bones.spine_03), still = new Matrix4(), m = new Matrix4(), undo = new Matrix3();
  const limb = skeleton.bones.map(b => /^upperarm/.test(b.name));
  function spin(b) {
    if (!fresh[b]) {
      fresh[b] = 1;
      const { elements: e } = m.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]).premultiply(still);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) spins[12 * b + 3 * c + r] = e[4 * c + r];
      for (let r = 0; r < 3; r++) spins[12 * b + 9 + r] = e[12 + r];
    }
    return 12 * b;
  }
  // Hold a set of vertices, and store displacements against the chest in the
  // pattern by undoing the blend that will skin them. A shape lists for each
  // vertex how far it goes and, on a shaded part, how its normal changes.
  function part(mesh, ids, shaded, slips, points) {
    const { geometry } = mesh;
    const { position, normal, skinIndex: { array: joints }, skinWeight: { array: weights } } = geometry.attributes;
    const saved = new Float32Array(3 * ids.length), light = shaded && new Float32Array(saved.length), row = shaded ? 6 : 3;
    // Four joints at most, and most of the cloth by the chest needs fewer.
    const starts = new Uint32Array(ids.length + 1), links = [], shares = [];
    ids.forEach((i, n) => {
      for (let j = 4 * i; j < 4 * i + 4; j++) if (weights[j]) { links.push(12 * joints[j]); shares.push(weights[j]); }
      starts[n + 1] = links.length;
    });
    const link = Uint16Array.from(links), share = Float64Array.from(shares), used = [...new Set(links)].map(b => b / 12);
    const D = new Float64Array(row * ids.length);
    // How much of each vertex goes with the arm above the elbow.
    const upper = Float32Array.from(ids, i => smoothstep([0, 1, 2, 3].reduce((sum, j) => sum + (limb[joints[4 * i + j]] ? weights[4 * i + j] : 0), 0), .2, .6));
    function copy(from, to, back) {
      for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
        const i = 3 * ids[n];
        if (back) { to[i] = from[k]; to[i + 1] = from[k + 1]; to[i + 2] = from[k + 2]; }
        else { to[k] = from[i]; to[k + 1] = from[i + 1]; to[k + 2] = from[i + 2]; }
      }
    }
    return {
      hang(near, plain) {
        const a = position.array, b = normal.array;
        copy(a, saved);
        if (shaded) copy(b, light);
        D.fill(0);
        const all = near.reduce((sum, [, w]) => sum + w, 0);
        for (const [S, w] of near) for (let k = 0; k < D.length; k++) D[k] += w * S[k];
        for (const b of used) spin(b);
        for (let n = 0, k = 0; n < ids.length; n++, k += row) {
          let x = D[k], y = D[k + 1], z = D[k + 2];
          if (!x && !y && !z) continue;
          const slip = all * slips[n], q = 3 * n;
          let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0, c7 = 0, c8 = 0;
          for (let j = starts[n]; j < starts[n + 1]; j++) {
            const w = share[j], s = link[j];
            c0 += w * spins[s]; c1 += w * spins[s + 1]; c2 += w * spins[s + 2];
            c3 += w * spins[s + 3]; c4 += w * spins[s + 4]; c5 += w * spins[s + 5];
            c6 += w * spins[s + 6]; c7 += w * spins[s + 7]; c8 += w * spins[s + 8];
            if (!slip) continue;
            // The trunk, the other arm and a shrug still take it along.
            const X = points[q], Y = points[q + 1], Z = points[q + 2], g = slip * w, e = plain.get(s / 12);
            if (!e) { x -= g * X; y -= g * Y; z -= g * Z; continue; }
            x -= g * (e[0] * X + e[3] * Y + e[6] * Z + e[9]);
            y -= g * (e[1] * X + e[4] * Y + e[7] * Z + e[10]);
            z -= g * (e[2] * X + e[5] * Y + e[8] * Z + e[11]);
          }
          const A = c4 * c8 - c5 * c7, B = c5 * c6 - c3 * c8, C = c3 * c7 - c4 * c6;
          const det = c0 * A + c1 * B + c2 * C, s = 1 / (abs(det) < .004 ? .004 * (sign(det) || 1) : det);
          const E = c2 * c7 - c1 * c8, F = c0 * c8 - c2 * c6, G = c1 * c6 - c0 * c7;
          const H = c1 * c5 - c2 * c4, I = c2 * c3 - c0 * c5, J = c0 * c4 - c1 * c3, o = 3 * ids[n];
          a[o] += s * (A * x + B * y + C * z);
          a[o + 1] += s * (E * x + F * y + G * z);
          a[o + 2] += s * (H * x + I * y + J * z);
          if (!shaded) continue;
          const u = D[k + 3], v = D[k + 4], t = D[k + 5];
          b[o] += s * (A * u + B * v + C * t);
          b[o + 1] += s * (E * u + F * v + G * t);
          b[o + 2] += s * (H * u + I * v + J * t);
        }
        position.needsUpdate = true;
        if (shaded) normal.needsUpdate = true;
      },
      // Move what lies past the middle of a closed elbow back to it.
      clear({ at, over, out, across, divide, closed, forearm }) {
        const a = position.array;
        for (let n = 0; n < ids.length; n++) if (upper[n]) {
          const o = 3 * ids[n], p = a[o], q = a[o + 1], r = a[o + 2], c = [0, 0, 0, 0, 0, 0, 0, 0, 0];
          let x = -at.x, y = -at.y, z = -at.z;
          for (let j = starts[n]; j < starts[n + 1]; j++) {
            const w = share[j], s = link[j];
            for (let k = 0; k < 9; k++) c[k] += w * spins[s + k];
            x += w * spins[s + 9]; y += w * spins[s + 10]; z += w * spins[s + 11];
          }
          x += c[0] * p + c[3] * q + c[6] * r; y += c[1] * p + c[4] * q + c[7] * r; z += c[2] * p + c[5] * q + c[8] * r;
          const far = x * out.x + y * out.y + z * out.z, gap = min(divide(far), forearm(far, x * across.x + y * across.y + z * across.z)) - x * over.x - y * over.y - z * over.z;
          if (far < .01 || gap > .02) continue;
          // However far it is pushed, the cloth keeps its order. In the crook it
          // comes back up to the forearm.
          const crook = max(0, gap) * (1 - max(0, gap) / .02) ** 2 * .5 * smoothstep(far, .02, .05) * (1 - smoothstep(far, .10, .13));
          const push = ((gap - .0015 - hypot(gap - .0015, .004)) / 2 * smoothstep(far, .01, .06) + crook) * closed * upper[n];
          undo.fromArray(c).invert();
          const { elements: e } = undo, u = push * over.x, v = push * over.y, t = push * over.z;
          a[o] += e[0] * u + e[3] * v + e[6] * t; a[o + 1] += e[1] * u + e[4] * v + e[7] * t; a[o + 2] += e[2] * u + e[5] * v + e[8] * t;
        }
        position.needsUpdate = true;
      },
      release() {
        copy(saved, position.array, true);
        position.needsUpdate = true;
        if (!shaded) return;
        copy(light, normal.array, true);
        normal.needsUpdate = true;
      },
    };
  }

  // The stitches that go with a forearm.
  const lower = [{}, {}];
  function sleeve(level, side) {
    const own = skeleton.bones.map(b => new RegExp(`^(lowerarm|hand)_.*${side}$`).test(b.name));
    return lower[level][side] = levels[level].map(({ geometry: { attributes: { position, skinIndex: { array: joints }, skinWeight: { array: weights } } } }) => {
      const ids = [];
      for (let i = 0; i < position.count; i++) if ([0, 1, 2, 3].reduce((sum, j) => sum + (own[joints[4 * i + j]] ? weights[4 * i + j] : 0), 0) > .5) ids.push(i);
      return { position, joints, weights, ids };
    });
  }
  // How near it comes to the upper arm, by the place along both: a cell takes
  // the least of those beside it. In motion the sleeve slides up a little more.
  function relief(sheets, { at, over, out, across, slope }, divide) {
    const cell = .01, long = 34, wide = 24, least = new Float64Array(long * wide).fill(1), field = new Float64Array(long * wide);
    for (const { position: { array: a }, joints, weights, ids } of sheets) for (const i of ids) {
      const p = a[3 * i], q = a[3 * i + 1], r = a[3 * i + 2];
      let x = -at.x, y = -at.y, z = -at.z;
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const w = weights[j];
        if (!w) continue;
        const s = spin(joints[j]);
        x += w * (spins[s] * p + spins[s + 3] * q + spins[s + 6] * r + spins[s + 9]);
        y += w * (spins[s + 1] * p + spins[s + 4] * q + spins[s + 7] * r + spins[s + 10]);
        z += w * (spins[s + 2] * p + spins[s + 5] * q + spins[s + 8] * r + spins[s + 11]);
      }
      const u = round((x * out.x + y * out.y + z * out.z) / cell), v = round((x * across.x + y * across.y + z * across.z) / cell) + wide / 2, h = x * over.x + y * over.y + z * over.z;
      if (u >= 0 && u < long && v >= 0 && v < wide && h < least[u * wide + v]) least[u * wide + v] = h;
    }
    for (let u = 0; u < long; u++) for (let v = 0; v < wide; v++) {
      let low = divide(u * cell) + .02;
      const slide = smoothstep(u * cell, .08, .14) * cell * slope;
      for (let i = max(0, u - 1); i <= min(long - 1, u + 2); i++) for (let j = max(0, v - 1); j <= min(wide - 1, v + 1); j++) low = min(low, least[i * wide + j] - max(0, i - u) * slide);
      field[u * wide + v] = low;
    }
    return (far, beside) => {
      const u = clamp(far / cell, 0, long - 1.001), v = clamp(beside / cell + wide / 2, 0, wide - 1.001), i = floor(u), j = floor(v), f = u - i, g = v - j, k = i * wide + j;
      return (1 - f) * ((1 - g) * field[k] + g * field[k + 1]) + f * ((1 - g) * field[k + wide] + g * field[k + wide + 1]);
    };
  }

  // Both armholes, cut out for a level when an arm is first raised on it, along
  // with the folds of the poses that came up by then.
  const arms = [], raised = poses.map(() => [[], []]);
  const patches = poses.map((_, i) => poseGrid([[0, 1]], function* ([level]) {
    yield;
    const arm = arms[i] ??= hold(i);
    yield;
    yield* arm.prepare(level, raised[i][level]);
    return arm;
  }));
  const trunk = new Vector3(), along = new Vector3(), origin = new Vector3();
  const point = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);
  const active = [[], []];
  // The arms that are raised in the present pose, with their side and how far
  // they rise along the trunk. Those that are still to be cut out are left out
  // while somebody only asks what is missing.
  function up(level) {
    point(trunk, 'neck_01').sub(point(origin, 'spine_01')).normalize();
    return ['l', 'r'].flatMap((side, i) => {
      const rise = trunk.dot(point(along, 'lowerarm_' + side).sub(point(origin, 'upperarm_' + side)).normalize());
      if (!smoothstep(rise, -.86, -.42)) return [];
      raised[i][level].push(poses[i].read([0, 0, 0]));
      let arm;
      patches[i].around([level], patch => { arm = patch; });
      if (!arm) return [];
      raised[i][level].length = 0;
      return [[arm, side, rise]];
    });
  }
  return {
    // Solve the folds of both arms on their usual ways up, one at a time. The
    // rest of what a shoulder can do is solved as it comes up.
    *ahead(level) {
      for (const [i, pose] of poses.entries()) for (const [raise, abduct] of usual) {
        const turn = pose.lifted(raise, abduct);
        raised[i][level] = [turn];
        for (const patch of unsolved(() => patches[i].around([level], () => {}))) yield* patch;
        yield* arms[i].prepare(level, [turn]);
      }
    },
    release(level) {
      for (const [arm] of active[level].reverse()) arm.release(level);
      active[level] = [];
    },
    // Ask for the folds of the present pose without laying them.
    ask(level) { for (const [arm] of up(level)) arm.ask(level); },
    hang(level) {
      still.multiplyMatrices(skeleton.bones[chest].matrixWorld, skeleton.boneInverses[chest]).invert();
      fresh.fill(0);
      for (const [arm, side, rise] of up(level)) {
        arm.hang(level, smoothstep(rise, -.86, -.42));
        active[level].push([arm, side, smoothstep(rise, -.12, .12)]);
      }
    },
    raised: (level, side) => active[level].find(([, s]) => s === side)?.[2] ?? 0,
    // A closed elbow brings the forearm to where the shoulder has moved the
    // upper sleeve, which gives way to it. divide tells where the two meet.
    clear(level, divide) {
      for (const [arm, side] of active[level]) {
        const at = point(new Vector3(), 'lowerarm_' + side).applyMatrix4(still), ends = ['upperarm_', 'hand_'].map(name => point(new Vector3(), name + side).applyMatrix4(still).sub(at).normalize());
        const closed = smoothstep(ends[0].dot(ends[1]), 0, .3), meet = closed && divide(side);
        if (!meet) continue;
        const over = ends[1].clone().sub(ends[0]).normalize(), out = ends[1].clone().add(ends[0]).normalize(), across = out.clone().cross(over), frame = { at, over, out, across, slope: ends[1].dot(over) / ends[1].dot(out) };
        arm.clear(level, { ...frame, divide: meet, closed, forearm: relief(lower[level]?.[side] ?? sleeve(level, side), frame, meet) });
      }
    },
  };
}
