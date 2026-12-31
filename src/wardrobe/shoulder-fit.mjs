import { Box3, MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { finish, poseGrid, shared, together, unsolved } from '../shared/pose-grid.mjs';
import { shoulderPose } from './shoulder-pose.mjs';
import { foldRelaxation } from './fold-relax.mjs';
import { around, face, held, pick, raise, shoulderCrew, shoulderShell, skinned, tangled } from './shoulder-shell.mjs';
import { lattice, tieCrew, ties } from './shoulder-ties.mjs';

const { smoothstep, clamp } = MathUtils;
const { min, max, abs, floor, round, sign, hypot, sqrt, sin, PI } = Math;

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
function* ease({ skinIndex, skinWeight }, joints) {
  const near = joints.map(b => /^(spine|clavicle|scapula)_/.test(b.name)), slots = [0, 1, 2, 3];
  for (const side of ['l', 'r']) {
    const arm = joints.map(b => b.name === 'upperarm_' + side || /^upperarm_twist/.test(b.name) && b.name.endsWith('_' + side)), half = joints.findIndex(b => b.name === 'upperarm_half_' + side);
    if (half >= 0) for (let i = 0; i < skinIndex.count; i++) {
      if (!(i % 8192)) yield;
      let chest = 0, sleeve = 0;
      for (let j = 0; j < 4; j++) {
        const b = skinIndex.getComponent(i, j);
        if (near[b]) chest += skinWeight.getComponent(i, j);
        else if (arm[b]) sleeve += skinWeight.getComponent(i, j);
      }
      if (!chest || !sleeve) continue;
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

// Folds that a raised or reaching arm drags in a sewn coat, each at its own place in the cut: whether it lies at the
// back, where it starts and ends, outwards and up from the lowest stitch of the armhole, and how high it stands.
const drags = [
  // Across the sleeve, and from the armpit down the back.
  [0, -.004, .046, .145, .036, 1], [0, .004, .100, .130, .074, .8],
  [1, .004, .034, .160, .012, 1], [1, .045, -.022, .165, -.055, .7], [1, -.004, -.014, -.055, -.150, .5],
  // Into the front of the armhole, and round the back of it to the underside of the sleeve.
  [0, -.022, .004, .034, .112, 1], [0, .012, .006, .100, .062, .7], [1, -.045, .050, .066, -.050, .9],
];
// How high such a fold stands at a point of the cut, against its height.
function ridge([back, x0, y0, x1, y1, high], x, y, z) {
  const u = x1 - x0, v = y1 - y0, long = hypot(u, v), t = ((x - x0) * u + (y - y0) * v) / long ** 2;
  if (t <= 0 || t >= 1) return 0;
  const d = (((x - x0) * v - (y - y0) * u) / long - .05 * long * sin(PI * t)) / (.012 + .006 * t);
  return abs(d) > 4 ? 0 : high * smoothstep(t, 0, .3) * (1 - smoothstep(t, .5, 1)) * smoothstep(back ? -z : z, .004, .03) * (Math.exp(-d * d) - .5 * Math.exp(-((d + 1.6) ** 2)));
}

// The cloth of a top round each shoulder in a raised arm, solved at fixed
// turns of the shoulder as one sheet and blended between them. cut is that
// sheet, a plain net of the whole pattern, with the stitches round the armholes of a
// soft top as rings. levels holds, for each level of detail, the shell and then every
// mesh sewn to it. grips is the height above the belt, in metres, from which a hem that
// stays on the waist gives way.
export function* shoulderFit(figure, { cut, skin, levels, fabric, belt, grips, long, lifted = 0 }) {
  const { bones, skeleton } = figure, none = [];
  // A hanging arm rests against the clothes as cut. Let it read them first.
  solveArmClearance(skeleton, { left: 0, right: 0 });
  for (const { attributes } of [cut, ...levels.flat().map(mesh => mesh.geometry)]) yield* ease(attributes, skeleton.bones);
  // Patches are cut out when an arm is first raised. Measure the pattern
  // now, before any pose has moved it. Later a solver may show a pressed copy on
  // the mesh, so what is cut and folded here is always the cloth's own.
  const cuts = new Map(levels.flat().map(mesh => {
    const { geometry } = mesh, { position, normal } = geometry.attributes;
    return [mesh, { cloth: Object.create(mesh, { geometry: { value: geometry } }), cut: position.array.slice(), lit: normal.array.slice() }];
  }));
  const poses = ['l', 'r'].map(side => shoulderPose(figure, side));
  const some = name => skeleton.bones.map(bone => name.test(bone.name)), whole = some(/^(upperarm|lowerarm|hand)/), tips = some(/^(hand|head)/);
  const share = ({ skinIndex, skinWeight }, i, joints) => {
    let sum = 0;
    for (let j = 0; j < 4; j++) if (joints[skinIndex.getComponent(i, j)]) sum += skinWeight.getComponent(i, j);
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
  function* net({ joint, along }) {
    const { attributes, inset } = cut, P = attributes.position.array, side = sign(joint.x), p = new Vector3();
    const down = i => p.fromArray(P, 3 * i).sub(joint).dot(along);
    // Where the hips are wide the side of the body lies as far out as the arm.
    const sleeved = i => smoothstep(share(attributes, i, whole), .3, .6);
    const sheet = half({ position: P, index: cut.index }, i => side * P[3 * i] > -.03 && !(down(i) > .27 && sleeved(i)));
    const points = pick(P, sheet.ids), low = belt + .001;
    // A shaped neckline draws the rows beside it together.
    const rim = sheet.ids.filter(i => inset[i] < .001 && P[3 * i + 1] > joint.y - .2);
    const deep = Float64Array.from(sheet.ids, i => inset[i] > .12 ? inset[i] : rim.reduce((least, j) => min(least, hypot(P[3 * i] - P[3 * j], P[3 * i + 1] - P[3 * j + 1], P[3 * i + 2] - P[3 * j + 2])), inset[i]));
    const tight = Float64Array.from(sheet.ids, (i, n) => smoothstep(inset[i] - deep[n], .01, .03));
    const collar = Float64Array.from(sheet.ids, (i, n) => P[3 * i + 1] > joint.y - .2 && side * P[3 * i] < abs(joint.x) ? 1 - smoothstep(deep[n], .008, .055) : 0);
    yield;
    // The hem of a short sleeve stays round the arm.
    const end = min(.24, sheet.ids.reduce((far, i) => sleeved(i) > .5 ? max(far, down(i)) : far, 0) - .02);
    // The collar and the waistband stay where they are sewn, and the end of the
    // sheet with its sleeve.
    const hold = Float64Array.from(sheet.ids, (i, n) => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      let h = max(1 - smoothstep(x, 0, .06), .99 * collar[n]);
      if (y < belt + max(.1, grips || 0)) h = max(h, (1 - sleeved(i)) * (grips ? 1 - smoothstep(y - belt, grips < .1 ? .02 : 0, grips) : .15));
      // So close to the shoulders a lifted seam keeps the cloth between them.
      if (lifted) h = max(h, lifted * (1 - sleeved(i)) * (1 - smoothstep(y - belt, .05, .17)));
      if (x > .9 * abs(joint.x)) h = max(h, sleeved(i) * smoothstep(down(i), end - .08, end));
      return h;
    });
    // A sleeve turns with its arm. Nearer to the shoulder the cloth slips over
    // an arm that goes on where no solved turn can follow.
    const slip = Float64Array.from(sheet.ids, (i, n) => (1 - smoothstep(hold[n], .2, .8)) * (1 - sleeved(i) * smoothstep(down(i), .05, end - .06)));
    // The cloth of the side panel from the waist up to the armpit.
    const pit = joint.y - .13, foot = grips && grips < .1 ? 0 : .6;
    const lift = Float64Array.from(sheet.ids, i => {
      const x = side * P[3 * i], y = P[3 * i + 1];
      return y > pit ? 0 : (1 - sleeved(i)) * smoothstep(x, .02, .13) * (foot + (1 - foot) * min(1, max(0, y - belt) / (pit - .03 - belt)));
    });
    // Trousers or a skirt lie under it from the waist down, but not where a seam
    // is `lifted` to the bust.
    const worn = Float64Array.from(sheet.ids, i => .03 * (1 - lifted) * (1 - smoothstep(P[3 * i + 1] - belt, .04, .10)));
    yield;
    const flesh = skin.points, body = half({ position: flesh, index: skin.index }, i => side * flesh[3 * i] > -.05 && flesh[3 * i + 1] > belt - .04
      && !share(skin.attributes, i, tips) && !(p.fromArray(flesh, 3 * i).sub(joint).dot(along) > .32 && share(skin.attributes, i, whole) > .3));
    yield;
    const carry = skinned(attributes, sheet.ids);
    const frame = frames(points, sheet.index), { beside, cells, cell } = lattice({ points, index: sheet.index });
    // The stitches beside the seam round the armhole.
    const onSleeve = Uint8Array.from(sheet.ids, i => sleeved(i) > .5), seam = [...hold.keys()].filter(n => beside[n].some(m => onSleeve[m] !== onSleeve[n]));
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
    yield;
    // Lapels, collars and pockets need room of their own under the arm. Both
    // levels share the sheet, so it reads them off the simpler one.
    const high = new Float64Array(hold.length);
    for (const mesh of levels.at(-1)) {
      const { cut: C } = cuts.get(mesh), seen = new Vector3();
      for (let i = 0; 3 * i < C.length; i++) {
        if (side * C[3 * i] < 0 || C[3 * i + 1] < belt + .08) continue;
        const over = under(C, i, .04);
        if (over < 0) continue;
        const d = seen.fromArray(C, 3 * i).sub(p.fromArray(points, 3 * over)).dot(p.fromArray(frame.normal, 3 * over));
        if (d > high[over]) high[over] = min(d, .02);
      }
    }
    yield;
    // A crest or a pocket stiffens the cloth one stitch further than it reaches,
    // so what a raised arm pushes together folds beside it.
    const patches = patched((C, i) => {
      const over = under(C, i, .025);
      return over < 0 || collar[over] || sleeved(sheet.ids[over]) > .2 ? -1 : over;
    }, joint, side).map(list => [...new Set(list.flatMap(v => [v, ...beside[v]]))].filter(v => !collar[v]));
    yield;
    const slot = new Map(sheet.ids.map((i, n) => [i, n])), armhole = (cut.rings?.find(([i]) => side * P[3 * i] > 0) ?? none).map(i => slot.get(i));
    const shell = { points, patches, armhole: armhole.includes(undefined) ? none : armhole, index: sheet.index, skin: held(attributes, sheet.ids), hold, collar, lift, worn, high, sleeve: onSleeve, fabric, sewn: Uint8Array.from(sheet.ids, i => cut.seam ? cut.seam[i] === 0 : 0),
      body: { points: pick(flesh, body.ids), normals: pick(skin.normals, body.ids), index: body.index, skin: held(skin.attributes, body.ids) } };
    const { normal, first, second } = frame, least = seam.reduce((least, n) => points[3 * n + 1] < points[3 * least + 1] ? n : least, seam[0]);
    const creases = fabric.drag ? gather({ points, first, second }, points.subarray(3 * least, 3 * least + 3), side) : null;
    return { points, frame, carry, shell, creases, net: { points, index: sheet.index, pit: { x: joint.x, y: joint.y - .13 }, seam, hold, slip, low, side, deep, tight, slope: frame.slope(deep), normal, first, second } };
  }

  // Stitches under each small piece sewn on, such as a crest or a pocket with
  // its flap and button. Pieces over the same stitch make one patch.
  function patched(under, joint, side) {
    const box = new Box3(), size = new Vector3(), p = new Vector3(), lists = [];
    for (const mesh of levels.at(-1).slice(1)) {
      const { cloth: { geometry }, cut: C } = cuts.get(mesh), first = new Map(), weld = Uint32Array.from({ length: C.length / 3 }, (_, i) => {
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

  // Where the drags lie on the net, and how to find them on any part.
  function gather({ points, first, second }, [X, Y, Z], side) {
    const at = (fold, x, y, z) => ridge(fold, side * (x - X), y - Y, z - Z), dot = (from, k, x, y) => from[k] * x + from[k + 1] * y;
    // The stitches each one draws together, with the way across it.
    const across = drags.map(fold => {
      const u = fold[3] - fold[1], v = fold[4] - fold[2], c = side * v / hypot(u, v), s = -u / hypot(u, v), list = [];
      for (let k = 0; k < points.length; k += 3) {
        const w = at(fold, points[k], points[k + 1], points[k + 2]);
        if (w < .1) continue;
        const a = dot(first, k, c, s), b = dot(second, k, c, s), l = hypot(a, b);
        if (l > .5) list.push([k, w, a / l, b / l]);
      }
      return list;
    });
    return {
      // How high each stands on a solved sheet: as high as the cloth there is short.
      heights: ({ A, B }) => across.map(list => {
        let all = 1e-9, short = 0;
        for (const [k, w, a, b] of list) { all += w; short += w * (1 - hypot(a * A[k] + b * B[k], a * A[k + 1] + b * B[k + 1], a * A[k + 2] + b * B[k + 2])); }
        return fabric.drag * smoothstep(short / all, .01, .10);
      }),
      // For each stitch of a part the share of every fold, and how that changes along the frames of the net.
      lay({ ids, points: P, starts, near, w }) {
        const out = new Float32Array(3 * drags.length * ids.length), e = .0005;
        for (let v = 0, o = 0; v < ids.length; v++) for (const fold of drags) {
          const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2], h = at(fold, x, y, z);
          if (h) {
            const u = (at(fold, x + e, y, z) - at(fold, x - e, y, z)) / 2 / e, t = (at(fold, x, y + e, z) - at(fold, x, y - e, z)) / 2 / e;
            out[o] = h;
            for (let j = starts[v]; j < starts[v + 1]; j++) { out[o + 1] += w[j] * dot(first, near[j], u, t); out[o + 2] += w[j] * dot(second, near[j], u, t); }
          }
          o += 3;
        }
        return out;
      },
    };
  }

  // All meshes of a level tied to the net.
  function* tieAll(level, net, creases) {
    const own = levels[level].map(mesh => cuts.get(mesh)), meshes = own.map(({ cloth, cut, lit }) => ({ cut, lit, index: cloth.geometry.index.array }));
    const parts = (yield* tieCrew.ask({ net, meshes })) ?? (yield* ties({ net, meshes })), [{ cloth: { geometry: { attributes: shell } } }] = own;
    for (const [i, part] of parts.entries()) {
      part.mesh = own[i].cloth;
      part.carry = skinned(part.mesh.geometry.attributes, part.ids);
      if (part.foot) part.foot.rest = skinned(shell, part.foot.stays);
      // Cloth near an armpit unfolds there. A collar and the edges down the front, whose own folds may cross, stay as sewn.
      if (!i) part.free = part.held.map((h, n) => .6 * (1 - smoothstep(h, 0, .5)) * smoothstep(part.points[3 * n] / net.pit.x, .45, .65));
      if (creases) for (const own of [part, part.foot]) if (own) own.drags = creases.lay(own);
      yield;
    }
    return parts.filter(part => part.ids.length);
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
  function* bake(part, solved, plain, joints, points, heights, { skins, kept } = {}) {
    const { ids, starts, near: ties, w, held, fade, drop, band, shade } = part, size = 3 * ids.length, out = new Float32Array(2 * size);
    const now = lay(part, solved, new Float64Array(size), kept), then = lay(part, plain, new Float64Array(size), kept);
    const own = skins ?? part.carry(joints, part.points, new Float64Array(size)), light = skins ? part.light : part.carry(joints, part.light, new Float64Array(size), true);
    const { A, N } = solved, n = new Vector3();
    for (let v = 0, k = 0; v < ids.length; v++, k += 3) {
      if (v % 1024 === 1023) yield;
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
      let rise = 0;
      if (heights) for (let j = 0, o = 3 * v * drags.length; j < drags.length; j++, o += 3) if (part.drags[o]) {
        const high = heights[j] * (1 - near);
        rise += high * part.drags[o]; lean[0] -= high * part.drags[o + 1]; lean[1] -= high * part.drags[o + 2];
      }
      n.set(0, 0, 0);
      for (let e = starts[v]; e < starts[v + 1]; e++) {
        const j = ties[e], s = w[e];
        let ax = A[j], ay = A[j + 1], az = A[j + 2];
        const x = N[j], y = N[j + 1], z = N[j + 2], d = ax * x + ay * y + az * z, l = 1 / (hypot(ax - d * x, ay - d * y, az - d * z) || 1);
        ax = (ax - d * x) * l; ay = (ay - d * y) * l; az = (az - d * z) * l;
        const [a, b, c] = lean;
        if (rise) { out[2 * k] += m * s * rise * x; out[2 * k + 1] += m * s * rise * y; out[2 * k + 2] += m * s * rise * z; }
        n.x += s * (a * ax + b * (y * az - z * ay) + c * x); n.y += s * (a * ay + b * (z * ax - x * az) + c * y); n.z += s * (a * az + b * (x * ay - y * ax) + c * z);
      }
      n.normalize();
      const f = m * (1 - smoothstep(h, .6, 1));
      out[2 * k + 3] = f * (n.x - light[k]); out[2 * k + 4] = f * (n.y - light[k + 1]); out[2 * k + 5] = f * (n.z - light[k + 2]);
    }
    return { out, own };
  }
  // Draws stitches that pass through each other towards those around them, a
  // little further out each time, until they lie in order. The blend with the
  // turns beside this one presses a crease less far or further, and stitches that
  // cross there need the same. More rounds than it takes leave them room. Each stitch moves as
  // far as it is `free`, and none goes in towards the skin against the normals `lit`.
  function* unfold(place, own, crossed, { faces, beside, twins }, free, lit) {
    const loose = new Float64Array(beside.length), next = new Float64Array(place.length), far = [];
    for (let k = 0; k < faces.length; k += 3) if ([0, 1, 2].some(j => [0, 1, 2].some(c => abs(place[3 * faces[k + j] + c] - own[3 * faces[k + j] + c]) > .02))) far.push(faces[k], faces[k + 1], faces[k + 2]);
    const loosen = ids => {
      let any = false;
      for (const n of ids) if (free[n]) { loose[n] = 1; any = true; }
      return any;
    };
    // Whether stitches cross where the cloth is pressed that far.
    const pressed = function* (share) {
      for (let k = 0; k < next.length; k++) next[k] = own[k] + share * (place[k] - own[k]);
      return loosen(yield* tangled(next, far));
    };
    let folded = loosen(crossed);
    if (!(yield* pressed(.8)) && !folded) return;
    const from = place.slice();
    // Thin cloth that crosses beside this turn gets one round more. Further ones would
    // draw in the sleeve down to the elbow. Wadding and heavy wool keep their stand.
    const beyond = function* () { return fabric.thick < .01 && [yield* pressed(1.1), yield* pressed(.8)].includes(true); };
    for (let round = 0; round < 5 || round < 9 && folded || round < 6 && (yield* beyond()); round++) {
      next.set(place);
      const share = .75 + .04 * round;
      for (let ring = 0; ring < 2 + round; ring++) {
        const last = loose.slice();
        beside.forEach((near, n) => { for (const m of near) loose[n] = max(loose[n], min(1, share * last[m])); });
      }
      for (let pass = 0; pass < 12; pass++) {
        for (const [n, same] of twins) if (loose[n]) {
          const moved = [0, 1, 2].map(c => {
            const here = place[3 * n + c], mean = beside[n].reduce((sum, m) => sum + place[3 * m + c], 0) / beside[n].length;
            return here + free[n] * loose[n] * (mean - here) - from[3 * n + c];
          });
          const sink = min(0, moved.reduce((sum, d, c) => sum + d * lit[3 * n + c], 0));
          for (const twin of same) for (let c = 0; c < 3; c++) next[3 * twin + c] = from[3 * n + c] + moved[c] - sink * lit[3 * n + c];
        }
        place.set(next);
        if (pass % 3 === 2) yield;
      }
      folded = loosen(yield* tangled(place, faces));
      yield;
    }
  }
  // The moves of all meshes of a level.
  function* bakeAll(parts, ...solved) {
    const moves = [];
    for (const part of parts) {
      moves.push(yield* bake(part, ...solved));
      yield;
    }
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
      yield;
      const crossed = yield* tangled(place, faces);
      if (!crossed.size || again) {
        yield* unfold(place, own, crossed, shell.knots, shell.free, shell.carry(solved[2], shell.light, new Float64Array(place.length), true));
        for (let k = 0; k < place.length; k++) out[2 * k - k % 3] = place[k] - own[k];
        break;
      }
      const near = new Set(crossed);
      for (let ring = 0; ring < 3; ring++) for (const n of [...near]) for (const m of beside[n]) near.add(m);
      for (const n of near) for (const twin of twins.get(n)) kept[twin] = 1;
      yield;
      moves[0] = yield* bake(shell, ...solved, { kept });
    }
    for (const [m, { out, own: from }] of moves.entries()) {
      const { ids, corners, shares, much, off, still, rest } = parts[m].foot;
      const own = new Float64Array(top.own.length + still.length), moved = new Float64Array(own.length), under = new Float64Array(3 * ids.length);
      own.set(top.own);
      own.set(rest(solved[2], still, new Float64Array(still.length)), top.own.length);
      for (let k = 0; k < top.own.length; k++) moved[k] = top.out[2 * k - k % 3];
      const mix = (from, n, c) => shares[3 * n] * from[3 * corners[3 * n] + c] + shares[3 * n + 1] * from[3 * corners[3 * n + 1] + c] + shares[3 * n + 2] * from[3 * corners[3 * n + 2] + c];
      ids.forEach((n, v) => { for (let c = 0; c < 3; c++) under[3 * v + c] = mix(own, n, c); });
      const smooth = (yield* bake(parts[m].foot, ...solved, { skins: under })).out;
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
      yield;
    }
    moves.forEach(({ out, own }, m) => { for (let k = 0; k < own.length; k++) out[2 * k - k % 3] += parts[m].slips[(k - k % 3) / 3] * own[k]; });
    return moves.map(({ out }) => out);
  }

  // What one arm moves: vertices of each mesh, and for every solved turn how
  // far each goes from its skinned place against the chest.
  function* hold(side) {
    const source = poses[side], work = yield* net(source), at = [0, 0, 0];
    const tied = levels.map(() => null), parts = levels.map(() => null);
    let wanted = 0, solver = null;
    const grid = poseGrid(axes, function* (corner) {
      // The arm goes up ahead of the body and outwards, as one lifts it.
      const { start } = source, end = reachable(corner, !side), spin = (end[2] - start[2] + 540) % 360 - 180, level = wanted;
      const way = part => source.turn([start[0] + part * (end[0] - start[0]), start[1] + part * (end[1] - start[1]), start[2] + part * spin]);
      const rise = fabric.relaxedSquash ? source.along.clone().applyQuaternion(way(1)).y : 1;
      const { shape, part: far } = (yield* shoulderCrew.ask({ sheet: work.shell, rise, frames: Array.from({ length: raise }, (_, k) => source.frames(way((k + 1) / raise))) }))
        ?? (yield* (solver ??= shoulderShell(work.shell))(part => source.frames(way(part)), rise));
      const joints = source.frames(way(far)), solved = work.frame.of(shape), plain = work.frame.of(work.carry(joints, work.points, new Float64Array(shape.length))), moved = [];
      const heights = work.creases?.heights(solved);
      function* lay(level) { moved[level] = yield* bakeAll(tied[level], solved, plain, joints, work.points, heights); }
      yield* lay(level);
      return level => {
        if (!moved[level]) finish(lay(level));
        return moved[level];
      };
    }, { period: [0, 0, 360], simplex: true });
    return {
      // Cut out what moves on a level.
      *cut(level) { tied[level] ??= yield* tieAll(level, work.net, work.creases); },
      // Ask for the folds of a turn, the present one if none is given.
      ask(level, turn = source.read(at)) {
        wanted = level;
        grid.around(turn, () => {});
      },
      hang(level, lift, raised) {
        wanted = level;
        parts[level] ??= tied[level].map(({ mesh, ids, slips, points }) =>
          part(mesh, ids, true, slips, points, long && mesh === cuts.get(levels[level][0]).cloth && source.joint));
        const near = [];
        grid.around(source.read(at), (shape, weight) => near.push([shape(level), lift * weight]));
        const plain = source.frames(source.turn(at));
        parts[level].forEach((part, i) => part.hang(near.map(([shape, weight]) => [shape[i], weight]), plain, raised));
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
  function part(mesh, ids, shaded, slips, points, joint) {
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
    let soften;
    if (joint) {
      const p = new Vector3(), shares = new Map();
      for (const i of ids) {
        p.fromBufferAttribute(position, i);
        const w = (1 - smoothstep(p.distanceTo(joint), .12, .20)) * smoothstep(p.x * sign(joint.x), .04, .09);
        if (w) shares.set(i, w);
      }
      soften = foldRelaxation(mesh, shares.keys(), i => shares.get(i), .016);
    }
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
      hang(near, plain, raised) {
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
        soften?.(raised);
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
    return lower[level][side] = levels[level].map(mesh => {
      const { position, skinIndex: { array: joints }, skinWeight: { array: weights } } = cuts.get(mesh).cloth.geometry.attributes;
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

  // Both armholes, cut out for a level when an arm is first raised on it.
  const arms = [], begun = new Map();
  const patches = poses.map((_, i) => poseGrid([[0, 1]], function* ([level]) {
    yield;
    arms[i] ??= yield* shared(begun, i, () => hold(i));
    yield* arms[i].cut(level);
    return arms[i];
  }));
  const trunk = new Vector3(), along = new Vector3(), origin = new Vector3();
  const point = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld);
  const active = [[], []];
  // The arms that are raised in the present pose, with their side and how far
  // they rise along the trunk. Those that are still to be cut out are left out
  // while somebody only asks what is missing. `almost` counts an arm that much
  // lower as well.
  function up(level, almost = 0) {
    point(trunk, 'neck_01').sub(point(origin, 'spine_01')).normalize();
    return ['l', 'r'].flatMap((side, i) => {
      const rise = trunk.dot(point(along, 'lowerarm_' + side).sub(point(origin, 'upperarm_' + side)).normalize());
      if (!smoothstep(rise, -.86 - almost, -.42)) return [];
      let arm;
      patches[i].around([level], patch => { arm = patch; });
      if (!arm) return [];
      return [[arm, side, rise]];
    });
  }
  return {
    // Solve the folds of both arms on their usual ways up. The rest of what a
    // shoulder can do is solved as it comes up.
    *ahead(level) {
      yield* together(unsolved(() => { for (const patch of patches) patch.around([level], () => {}); }));
      yield* together(unsolved(() => { for (const [i, pose] of poses.entries()) for (const way of usual) arms[i].ask(level, pose.lifted(...way)); }));
    },
    release(level) {
      for (const [arm] of active[level].reverse()) arm.release(level);
      active[level] = [];
    },
    // Ask for the folds of the present pose without laying them. A movement may go
    // a degree or two further between two of the poses it is prepared from.
    ask(level) { for (const [arm] of up(level, .015)) arm.ask(level); },
    hang(level) {
      still.multiplyMatrices(skeleton.bones[chest].matrixWorld, skeleton.boneInverses[chest]).invert();
      fresh.fill(0);
      for (const [arm, side, rise] of up(level)) {
        arm.hang(level, smoothstep(rise, -.86, -.42), smoothstep(rise, .16, .68));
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
