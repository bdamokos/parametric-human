// How bands, sleeves and shells lie on a limb, and what clothes hide of them.
import { Matrix4 } from 'three';
import { lerp, smooth, tau, vec } from './field.mjs';
import { step } from './limb.mjs';
import { motionStates } from '../shared/cloth.mjs';
import { dents } from '../shared/own-geometry.mjs';

const { abs, max, min, PI, sqrt } = Math, none = 8;

// A sheet all the way round between two edges, which may be functions of the angle.
export const ring = (limb, map, lift, top, foot, thick) => (s, t, p) => {
  const angle = -PI + tau * s, from = typeof top === 'function' ? top(angle) : top, to = typeof foot === 'function' ? foot(angle) : foot, at = lerp(from, to, t);
  limb.place(angle, at, limb.read(map, angle, at) + lift, p);
  return thick;
};
// A strap from one angle to another at a height on the limb, with a round end.
export const strap = (limb, map, lift, [first, last], at, width, { thick = .0016, end = 0, slope = 0 } = {}) => (s, t, p) => {
  const angle = lerp(first, last, s), r = limb.read(map, angle, at), left = abs(end > 0 ? last - angle : angle - first) * r / (.45 * width);
  const half = .5 * width * (end && left < 1 ? sqrt(max(.04, 1 - (1 - left) ** 2)) : 1), down = at + slope * angle + lerp(-half, half, t);
  limb.place(angle, down, limb.read(map, angle, down) + lift, p);
  return thick;
};
// A map with something laid on it, stretched over its edges.
export function over(limb, map, lift, passes = 4) {
  const { field } = limb, out = new Float32Array(map);
  for (let v = 0; v < field.rows; v++) for (let u = 0; u < field.columns; u++) out[v * field.columns + u] += lift(wrapAngle(u / field.columns * tau), limb.from + v * .005);
  return passes ? field.taut(out, passes) : out;
}
export const wrapAngle = angle => angle - tau * Math.round(angle / tau);

/**
 * What a part has over it. `body` is the map of what it lies on and `layers` list
 * { kinds, depth }: a piece is hidden where such clothes still cover the limb
 * `depth` metres further down, or up for a negative one. With `room: false` it
 * may press into them.
 */
export function covering(limb, body, layers) {
  const maps = layers.map(({ kinds, depth, room = true }) => [limb.draw(kinds, true), depth, room]), roomy = maps.filter(([, , room]) => room), { field } = limb, last = limb.from + (field.rows - 1) * step;
  const hidden = (angle, s) => maps.some(([map, depth]) => limb.read(map, angle, s) < none && limb.read(map, angle, min(last, max(limb.from, s + depth))) < none);
  // Beneath the edge of a sleeve or a trouser leg a part lies between it and the limb.
  const clear = (map, lift) => {
    if (!roomy.length) return map;
    const out = new Float32Array(map);
    for (let k = 0; k < out.length; k++) {
      const cover = min(...roomy.map(([above]) => above[k]));
      if (cover < none) out[k] = min(out[k], max(body[k] + .0002, cover - .001 - lift));
    }
    return field.blur(out, .5, .5);
  };
  // Leaves out the cells of a sheet that are hidden. The functions give the angle and the height at a place of the sheet.
  const hide = (piece, angle, height) => piece.hide((s0, t0, s1, t1) => [[s0, t0], [s1, t0], [s0, t1], [s1, t1]].every(([s, t]) => hidden(angle(s, t), height(s, t))));
  return { hidden, clear, hide };
}

// Presses can meet on the same cloth. The last one is lifted first.
// Whoever moves the clothes of a figure takes them out from under its straps
// first and puts them back afterwards. All presses of a figure share one entry.
const presses = new WeakMap();
function enlist(figure, own) {
  const all = presses.get(figure) ?? presses.set(figure, { list: new Set(), other: null }).get(figure);
  const quietly = work => { const clothes = motionStates.get(figure); return clothes ? clothes.quietly(work) : work(); };
  all.list.add(own);
  all.entry ??= {
    lift() { let any = all.other?.lift(); quietly(() => { for (const { lift } of [...all.list].reverse()) any = lift() || any; }); return any; },
    // Clothes in motion are still to be laid, and are gathered at the next fit.
    press() {
      const clothes = motionStates.get(figure);
      if (!clothes || clothes.layers.settled(clothes.level())) quietly(() => { for (const { again } of all.list) again(); });
      all.other?.press();
    },
  };
  const known = dents.get(figure);
  if (known !== all.entry) { all.other = known; dents.set(figure, all.entry); }
}

const same = (attribute, i, values) => values.every((x, k) => x === attribute.getComponent(i, k));
const put = (mesh, marks, [fromPoint, fromNormal, toPoint, toNormal]) => {
  const { position, normal } = mesh.geometry.attributes;
  for (const [i, mark] of marks) {
    // Points that the clothes have laid anew since then stay as they are.
    if (same(position, i, mark[fromPoint])) position.setXYZ(i, ...mark[toPoint]);
    if (same(normal, i, mark[fromNormal])) normal.setXYZ(i, ...mark[toNormal]);
  }
  position.needsUpdate = normal.needsUpdate = true;
};

/**
 * Gathers clothes under what is strapped over them. press(limb, body, kinds, room)
 * leaves them `tight` metres from the map `body` and a `share` of the rest, and
 * lift() lets them go before the figure is measured anew. again() gathers them as
 * they were, where nothing has moved them since.
 */
export function createPress(figure) {
  const laid = new Map(), a = vec(), b = vec(), c = vec(), blend = new Matrix4();
  let held = false;
  function lift() {
    if (!held) return false;
    held = false;
    for (const [mesh, marks] of laid) put(mesh, marks, ['now', 'turned', 'was', 'stood']);
    return laid.size > 0;
  }
  function again() {
    if (held) return;
    held = true;
    for (const [mesh, marks] of laid) put(mesh, marks, ['was', 'stood', 'now', 'turned']);
  }
  // Sums of the faces round some points, for the turn of their normals.
  function facing(mesh, marks) {
    const { index, attributes: { position } } = mesh.geometry, sums = new Map([...marks.keys()].map(i => [i, vec()]));
    for (let k = 0; k < index.count; k += 3) {
      const [i, j, l] = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (!sums.has(i) && !sums.has(j) && !sums.has(l)) continue;
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, j).sub(a).cross(c.fromBufferAttribute(position, l).sub(a));
      for (const at of [i, j, l]) sums.get(at)?.add(b);
    }
    for (const sum of sums.values()) sum.normalize();
    return sums;
  }
  function press(limb, body, kinds, room) {
    enlist(figure, own);
    if (!held) laid.clear();
    held = true;
    limb.draw(kinds);
    const { bones, boneInverses } = figure.skeleton, palette = bones.map((bone, i) => new Matrix4().multiplyMatrices(bone.matrixWorld, boneInverses[i]));
    for (const { mesh, what, ids, points, places } of limb.pieces) {
      if (!kinds.includes(what) || !mesh.isSkinnedMesh) continue;
      const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, marks = new Map();
      for (let k = 0; k < ids.length; k++) {
        const u = places[3 * k], v = places[3 * k + 1], r = places[3 * k + 2];
        if (!(r > 0)) continue;
        const angle = u / limb.field.columns * tau, s = limb.from + v * step, ground = limb.field.at(body, u, v), { tight, share } = room(angle, s), slack = r - ground - tight;
        // What the clothes cover may already come through them. Then they are eased out over it.
        const sunk = ground - r;
        if (share >= 1 || !(slack > 0) && !(sunk > 0 && sunk < .012)) continue;
        // Layers of cloth stay in their order.
        limb.place(angle, s, slack > 0 ? ground + tight + slack * share + min(.0012, .02 * slack) : r + .9 * sunk * (1 - share), a);
        b.fromArray(points, 3 * k);
        c.subVectors(a, b);
        a.toArray(points, 3 * k);
        const { elements: e } = blend;
        e.fill(0);
        for (let j = 0; j < 4; j++) { const w = skinWeight.getComponent(ids[k], j); if (w) palette[skinIndex.getComponent(ids[k], j)].elements.forEach((x, m) => { e[m] += w * x; }); }
        blend.multiply(mesh.bindMatrix).setPosition(0, 0, 0).invert();
        c.applyMatrix4(blend);
        const was = [position.getX(ids[k]), position.getY(ids[k]), position.getZ(ids[k])];
        marks.set(ids[k], { was, to: [was[0] + c.x, was[1] + c.y, was[2] + c.z], stood: [normal.getX(ids[k]), normal.getY(ids[k]), normal.getZ(ids[k])] });
      }
      if (!marks.size) continue;
      const before = facing(mesh, marks);
      for (const [i, mark] of marks) { position.setXYZ(i, ...mark.to); mark.now = [position.getX(i), position.getY(i), position.getZ(i)]; }
      const after = facing(mesh, marks);
      for (const [i, mark] of marks) {
        a.fromArray(mark.stood).add(after.get(i)).sub(before.get(i)).normalize();
        normal.setXYZ(i, a.x, a.y, a.z);
        mark.turned = [normal.getX(i), normal.getY(i), normal.getZ(i)];
      }
      position.needsUpdate = normal.needsUpdate = true;
      // A second limb adds to what the first has gathered.
      const known = laid.get(mesh);
      if (known) for (const [i, mark] of marks) known.set(i, known.has(i) ? { ...mark, was: known.get(i).was, stood: known.get(i).stood } : mark); else laid.set(mesh, marks);
    }
    limb.maps = {};
  }
  const own = { lift, again };
  // Parts are fitted in turn. One that comes out from under a later one lifts that too: it is fitted next.
  function release() {
    const list = [...presses.get(figure)?.list ?? []], place = list.indexOf(own);
    let any = false;
    for (const later of place < 0 ? [own] : list.slice(place).reverse()) any = later.lift() || any;
    return any;
  }
  return { press, lift: release, again };
}
/** The room for gathered cloth: little and in folds under a brace from `first` to `last`. Beyond it, it runs out over `reach` metres. */
export const gathers = (first, last, reach, least = .0022) => (angle, s) => {
  const away = max(0, first - s, s - last) / reach, wave = .5 + .3 * Math.sin(9 * angle + 1.3 * Math.sin(2 * angle)) + .2 * Math.sin(17 * angle + 2);
  return { tight: least + .0022 * wave * (1 + 3 * smooth(away, 0, .25)), share: smooth(away) ** .8 };
};
