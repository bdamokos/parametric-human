// What a bag that hands move has in common: who leads it, how its straps lie while they
// are off the body, and what they meet on the way.
// Metres at the size of the base in the space of the figure's root.
import { Matrix4, Quaternion } from 'three';
import { bags } from '../shared/worn-handles.mjs';
import { unseen } from '../shared/worn-surface.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { onBar } from './bar-grip.mjs';
import { handTurn } from './control-grip.mjs';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { clamp, DEG, facing, vec } from './habit-body.mjs';
import { straighten } from './habit-carry.mjs';
import { rigid, parts as split, smoothly } from './handling.mjs';
import { evenly, strapRope } from './strap-rope.mjs';

export const NODES = 48, STEP = 1 / 30, SUB = 8;
export const wornBag = (human, id) => {
  const all = bags.get(human.skeleton), led = [id].flat().map(name => all?.get(name)).find(Boolean);
  if (!led) throw new RangeError(`The figure wears no ${[id].flat().join(' or ')}`);
  return led;
};
// A smooth line through [second, ...numbers], level at the ends and never past its keys.
export const flowing = keys => {
  const size = keys[0].length - 1, slope = (i, c) => (keys[i + 1][c] - keys[i][c]) / (keys[i + 1][0] - keys[i][0]);
  const lean = keys.map((_, i) => Array.from({ length: size }, (_, c) => { if (!i || i === keys.length - 1) return 0; const a = slope(i - 1, c + 1), b = slope(i, c + 1); return a * b > 0 ? 2 * a * b / (a + b) : 0; }));
  return t => {
    if (t <= keys[0][0]) return keys[0].slice(1);
    if (t >= keys.at(-1)[0]) return keys.at(-1).slice(1);
    const i = keys.findIndex(([at]) => at > t) - 1, h = keys[i + 1][0] - keys[i][0], u = (t - keys[i][0]) / h;
    return Array.from({ length: size }, (_, c) => (1 + 2 * u) * (1 - u) ** 2 * keys[i][c + 1] + u * (1 - u) ** 2 * h * lean[i][c] + u * u * (3 - 2 * u) * keys[i + 1][c + 1] - u * u * (1 - u) * h * lean[i + 1][c]);
  };
};
const blurred = (list, passes) => { for (let k = 0; k < passes; k++) { const old = list.map(v => v.clone()); list.forEach((v, i) => v.multiplyScalar(2).add(old[Math.max(0, i - 1)]).add(old[Math.min(list.length - 1, i + 1)]).multiplyScalar(.25)); } };
export const pointsFrom = x => Array.from({ length: x.length / 3 }, (_, i) => vec(x[3 * i], x[3 * i + 1], x[3 * i + 2]));

// A ribbon along a line off the body. Its face looks out of the loop round `heart`.
function free(points, heart, { count, half, thick, trim = [0, 0], taper = () => 1, thin = () => 1 }) {
  const all = [0];
  for (let i = 1; i < points.length; i++) all.push(all[i - 1] + points[i].distanceTo(points[i - 1]));
  let k = 1;
  const line = Array.from({ length: count }, (_, i) => { const s = trim[0] + (all.at(-1) - trim[0] - trim[1]) * i / (count - 1); while (k < points.length - 1 && all[k] < s) k++; return points[k - 1].clone().lerp(points[k], clamp((s - all[k - 1]) / Math.max(1e-9, all[k] - all[k - 1]))); });
  const along = line.map((_, i) => line[Math.min(count - 1, i + 1)].clone().sub(line[Math.max(0, i - 1)]).normalize());
  blurred(along, 2);
  const out = line.map((p, i) => { const n = p.clone().sub(heart); return n.addScaledVector(along[i], -n.dot(along[i])).normalize(); });
  blurred(out, 4);
  return line.map((p, i) => { const n = out[i].addScaledVector(along[i], -out[i].dot(along[i])).normalize(), s = i / (count - 1); return { p, out: n, along: along[i], across: along[i].clone().cross(n), half: half * taper(s), thick: thick * thin(s) }; });
}

// The trunk with `within`: how far inside a point can be at most, without asking which way round
// it is. Below zero it is outside for sure.
function bounded(around) {
  const { map, body: { centre, up, columns, depth, step } } = around, d = vec(), rows = map.length / columns;
  const own = Array.from({ length: rows }, (_, v) => map.subarray(v * columns, (v + 1) * columns).reduce((a, b) => Math.max(a, b)));
  // A point between two rows is between what these have. Over the shoulders any may count.
  const wide = own.map((r, v) => Math.max(r, own[Math.min(rows - 1, v + 1)])), widest = Math.max(...own);
  return { ...around, within(p) {
    const y = d.subVectors(p, centre).dot(up), all = d.lengthSq();
    return y < 0 ? wide[clamp(Math.floor(depth + y / step), 0, rows - 2)] - Math.sqrt(Math.max(0, all - y * y)) : widest - Math.sqrt(all);
  } };
}

// What the straps meet: both arms as rods as thick as their sleeves, the head, and the trunk with
// its clothes. `see()` reads them from the pose, `clear` moves a point out of them.
export function* obstacles(human, led) {
  const everywhere = { has: () => true };
  const { bones, root } = human, names = side => ['upperarm_', 'lowerarm_', 'hand_', 'middle_03_'].map(name => name + side), into = new Matrix4();
  const joint = name => vec().setFromMatrixPosition(bones[name].matrixWorld).applyMatrix4(into);
  const rods = () => { into.copy(root.matrixWorld).invert(); return ['l', 'r'].flatMap(side => { const [a, b, c, d] = names(side).map(joint); return [[a, b], [b, c], [c, c.clone().lerp(d, 1.12)]]; }).concat([[.03, .13].map(y => vec(0, y, .015).applyQuaternion(facing(human, 'head')).multiplyScalar(root.scale.x).add(vec().setFromMatrixPosition(bones.head.matrixWorld)).applyMatrix4(into))]); };
  // The thickness of a sleeve half-way along each part.
  unseen(human, everywhere, () => led.body.pose());
  const start = rods(), far = start.map(() => []), p = vec(), d = vec();
  for (const { points, parts, count } of led.body.layers) for (let i = 0; i < count; i++) if (parts[i] === 1) {
    if (!(i % 256)) yield;
    p.fromArray(points, 3 * i);
    start.slice(0, 6).forEach(([a, b], k) => { d.subVectors(b, a); const u = p.clone().sub(a).dot(d) / d.lengthSq(); if (u > .3 && u < .9) { const r = p.clone().sub(a).addScaledVector(d, -u).length(); if (r < .11) far[k].push(r); } });
  }
  const thick = far.map((list, k) => { list.sort((x, y) => x - y); return list.length ? list[Math.floor(.85 * list.length)] : k === 6 ? .105 : k % 3 === 2 ? .035 : .05; }).map((r, k) => k % 3 === 2 ? Math.min(r, .036) : r);
  const spot = [0, 0, 0];
  return {
    thick,
    see: () => ({ rods: rods(), around() { unseen(human, everywhere, () => led.body.pose()); led.map = null; return bounded(led.around()); } }),
    // Between two moments.
    clear(a, b, u, room) {
      // Each rod as its start, the way to its end, the square of its length and where it begins to be thick.
      const now = new Float64Array(7 * a.rods.length), share = a.at + (a === b ? 0 : u / 4), ray = vec(), { maps } = a, parts = [1 - share, share];
      a.rods.forEach(([p, q], k) => {
        const from = p.clone().lerp(b.rods[k][0], u), d = q.clone().lerp(b.rods[k][1], u).sub(from);
        now.set([from.x, from.y, from.z, d.x, d.y, d.z, d.x * d.x + d.y * d.y + d.z * d.z], 7 * k);
      });
      // `past` is an arm, 0 or 1, that the strap is round already and lies close to.
      return (x, k, past) => {
        for (let i = 0, o = 0; o < now.length; i++, o += 7) {
          if (i < 6 && Math.floor(i / 3) === past) continue;
          const ax = now[o + 3], ay = now[o + 4], az = now[o + 5], bx = x[k] - now[o], by = x[k + 1] - now[o + 1], bz = x[k + 2] - now[o + 2], s = clamp((ax * bx + ay * by + az * bz) / now[o + 6]);
          const nx = bx - s * ax, ny = by - s * ay, nz = bz - s * az, l = Math.sqrt(nx * nx + ny * ny + nz * nz), r = thick[i] * (i % 3 || i > 5 ? 1 : .45 + .55 * clamp(s / .4)) + room;
          if (l < r && l > 1e-6) { const m = (r - l) / l; x[k] += m * nx; x[k + 1] += m * ny; x[k + 2] += m * nz; }
        }
        // The trunk is known at two moments round this one. Between them it goes evenly.
        // Most of a strap hangs further out than the trunk goes at that height.
        ray.set(x[k], x[k + 1], x[k + 2]);
        let most = 1e-9;
        for (let n = 0; n < 2; n++) if (parts[n]) most += parts[n] * (maps[n].within(ray) + room);
        if (most <= 0) return;
        let sum = 0, ox = 0, oy = 0, oz = 0;
        for (let n = 0; n < 2; n++) {
          if (!parts[n]) continue;
          const map = maps[n];
          ray.set(x[k], x[k + 1], x[k + 2]);
          map.locate(ray, spot);
          const sink = (map.read(spot[0], spot[1]) + room - spot[2]) * parts[n];
          map.ray(spot[0], spot[1], ray);
          ox += sink * ray.x; oy += sink * ray.y; oz += sink * ray.z;
          sum += sink;
        }
        if (sum > 0) { x[k] += ox; x[k + 1] += oy; x[k + 2] += oz; }
      };
    },
  };
}

export const placeOn = (list, s, out) => { const x = s * (list.length - 1), n = Math.min(list.length - 2, Math.floor(x)); return out.copy(list[n]).lerp(list[n + 1], x - n); };
const mixed = (f, g, w) => {
  const along = f.along.clone().lerp(g.along, w).normalize(), out = f.out.clone().lerp(g.out, w);
  out.addScaledVector(along, -out.dot(along)).normalize();
  return { p: f.p.clone().lerp(g.p, w), along, out, across: along.clone().cross(out), half: f.half + (g.half - f.half) * w, thick: f.thick + (g.thick - f.thick) * w };
};

// Leads the bag. `mode` has the place of the bag as `matrix`, the lines of its straps as `free`,
// and how much of their own way on the body they take, from 0 to 1, as `worn`. `again` places it
// once more, for what lays itself under the bag after the pose.
const guide = (mode, { lay, trace }) => ({
  matrix: (rest, settings) => mode.matrix ?? rest(settings),
  path(map, stops, settings) {
    const path = mode.free?.[mode.count++], real = mode.worn > 0 ? trace({ ...map, led: null }, stops, settings) : null;
    if (!path) { (mode.seen ??= []).push(real); return real; }
    const own = real && pointsFrom(evenly(real, path.length));
    return Object.assign(path.map((p, i) => own ? p.clone().lerp(own[i], mode.worn) : p), { real, path });
  },
  lay(map, { path, real, ...line }, shape) {
    const bare = { ...map, led: null };
    if (!path) return lay(bare, Object.values(line), shape);
    const loose = free(path, path.reduce((sum, p) => sum.add(p), vec()).multiplyScalar(1 / path.length), shape), fast = real && lay(bare, real, shape);
    return fast ? loose.map((f, i) => mixed(f, fast[i], mode.worn)) : loose;
  },
});

// A worn bag and its straps, ready to be led. Places are seen from the chest.
export function* takingBag({ human, under }, id, start) {
  const led = wornBag(human, id), { bones, root } = human, chest = bones.spine_03;
  led.by = null;
  yield* poseInSteps(human, under(start));
  yield;
  led.place();
  yield;
  const inRoot = () => root.matrixWorld.clone().invert().multiply(chest.matrixWorld), into = inRoot().invert(), show = mode => { led.by = { ...guide(mode, led), again() { mode.count = 0; led.place(); } }; led.by.again(); };
  // Its own place, and how its straps lie there.
  const worn = into.clone().multiply(led.groups[0].matrix.clone().scale(vec(1000, 1000, 1000))), own = { worn: 1 };
  show(own);
  yield;
  led.by = null;
  const lengths = own.seen.map(path => path.reduce((sum, p, j) => sum + (j ? p.distanceTo(path[j - 1]) : 0), 0)), rest = own.seen.map(path => pointsFrom(evenly(path, NODES)).map(p => p.applyMatrix4(into)));
  // Where the neck is, in the figure's own directions.
  const base = rigid(chest.worldToLocal(vec().setFromMatrixPosition(bones.neck_01.matrixWorld)), chest.getWorldQuaternion(new Quaternion()).invert().multiply(facing(human, 'spine_03')));
  yield;
  const solid = yield* obstacles(human, led), quiet = () => { led.by = guide({ worn: 0 }, led); };
  straighten(human, () => { const { by, handled } = led; led.by = null; led.handled = false; return () => { led.by = by; led.handled = handled; }; });
  // The straps on their way: `first(j, bag)` is the line that strap j starts from, and `pull(j, t, now)`
  // what goes on with it at a second of the plan: { length, ends, pins, draw, past }. `meet(bag)` is what the bag itself does.
  function* run(plan, { from, seconds, first, pull, meet }) {
    const count = Math.round(seconds / STEP) + 1, moments = [];
    quiet();
    // Arms at every second step and the trunk at every fourth. In between they go smoothly.
    const seen = [], maps = [];
    for (let i = 0; 2 * i <= count + 3; i++) {
      yield;
      const t = from + 2 * i * STEP;
      human.poseJoints(plan.pose(t));
      const { rods, around } = solid.see(), into = root.matrixWorld.clone().invert(), at = m => { const { p, q } = split(into.clone().multiply(m)); return [p, q]; };
      seen.push([at(plan.where(t)), at(chest.matrixWorld), at(bones.hand_l.matrixWorld), at(bones.hand_r.matrixWorld), ...rods.flat().map(p => [p])]);
      if (!(i % 2)) { yield; maps.push(around()); }
    }
    for (let i = 0; i < count; i++) {
      const [bag, own, l, r, ...rods] = seen[0].map(([, turn], j) => { const p = vec(), q = turn && new Quaternion(); smoothly(seen, j, i / 2, p, q); return turn ? { p, q } : p; }), k = Math.floor(i / 4);
      moments.push({ rods: rods.flatMap((p, n) => n % 2 ? [] : [[p, rods[n + 1]]]), maps: [maps[k], maps[k + 1]], at: i / 4 - k, bag, chest: rigid(own.p, own.q).scale(vec().setScalar(chest.matrixWorld.getMaxScaleOnAxis() / root.matrixWorld.getMaxScaleOnAxis())), hands: { l, r } });
    }
    led.by = null;
    const ropes = rest.map((_, j) => strapRope(first(j, rigid(moments[0].bag.p, moments[0].bag.q), moments[0]), NODES)), frames = rest.map(() => []);
    for (let i = -30; i < count; i++) {
      yield;
      const a = moments[Math.max(0, i - 1)], b = moments[Math.max(0, i)], t = from + Math.max(0, i) * STEP, back = b.chest.clone().invert();
      for (let s = 1; s <= SUB; s++) {
        const u = s / SUB, bag = rigid(a.bag.p.clone().lerp(b.bag.p, u), a.bag.q.clone().slerp(b.bag.q, u)), clear = solid.clear(a, b, u, .004), off = meet(bag);
        const now = { bag, chest: b.chest, hands: Object.fromEntries(Object.entries(a.hands).map(([side, { p, q }]) => [side, rigid(p.clone().lerp(b.hands[side].p, u), q.clone().slerp(b.hands[side].q, u))])), rods: a.rods.map(([p, q], n) => [p.clone().lerp(b.rods[n][0], u), q.clone().lerp(b.rods[n][1], u)]) };
        ropes.forEach((rope, j) => { const { length, past, ...by } = pull(j, t, now); rope.step(STEP / SUB, length, { ...by, meet(x, k) { clear(x, k, past); off(x, k); } }); });
      }
      if (i >= 0) ropes.forEach((rope, j) => frames[j].push(pointsFrom(rope.x).map(p => p.applyMatrix4(back))));
    }
    return frames;
  }
  // The plan with the bag in it: `share(t)` is how much the straps lie as they are worn.
  // A bag that is `on` from the start is as it is worn before that too.
  function led_(plan, { from, seconds, paths, share, on = false }) {
    const lines = t => { const x = clamp((t - from) / STEP, 0, paths[0].length - 1), i = Math.min(paths[0].length - 2, Math.floor(x)), to = inRoot(); return paths.map(path => path[i].map((p, n) => p.clone().lerp(path[i + 1][n], x - i).applyMatrix4(to))); };
    return {
      pose(t, entry) { if (t < from + seconds && !(on && t <= from)) { if (!led.by) quiet(); } else led.by = null; led.handled = true; return plan.pose(t, entry); },
      carry(t) {
        if (t >= from + seconds || on && t <= from) { led.by = null; led.place(); return; }
        show({ worn: share(t), matrix: root.matrixWorld.clone().invert().multiply(plan.where(t)).scale(vec(.001, .001, .001)), free: lines(t) });
      },
    };
  }
  const reach = ['lowerarm_l', 'hand_l'].reduce((sum, name) => sum + bones[name].position.length(), 0) / .55;
  return { base, worn, rest, lengths, solid, reach, inRoot, quiet, run, led: led_, bag: led };
}

// Hands that go with a bag. Sides are as for a figure that has the bag as told, `m` is -1 for its mirror image.
export const gripAt = (grip, p, turn) => { const { position, quaternion } = onBar(grip, p, turn); return rigid(position, quaternion); };
// An arm on its way: where the wrist is and where the fingers point at each [second, x, y, z, ...fingers], seen from the neck.
export function through(human, { base, reach }, side, m, keys, face) {
  const path = flowing(keys), model = handModel(human.skeleton, side), k = side === 'l' ? 1 : -1;
  return (t, turn) => {
    const [x, y, z, a, b, c] = path(t), fingers = vec(m * a, b, c).normalize(), q = handTurn(model, fingers, vec(k * face[0], face[1], face[2]));
    return base.clone().multiply(rigid(vec(m * x * reach, y * reach, z * reach), new Quaternion().setFromAxisAngle(fingers, turn * DEG).multiply(q)));
  };
}
export const relaxed = (human, side) => anglesOf(handModel(human.skeleton, side), HANDSHAPES.relaxed.angles);
