// A backpack swung on or off: one hand has it by the loop on top, the other arm goes
// through its strap, it swings round to the back, the second arm goes through the
// second strap, and both hands pull the straps tight. Off is the same way back.
// The straps are ropes that lie on the arms and the trunk (strap-rope.mjs).
// Metres at the size of the base and seconds.
import { Matrix4, Quaternion } from 'three';
import { bags, frameAt, lay, trace } from '../accessories/carry.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { barTurn, fitBar, onBar } from './bar-grip.mjs';
import { handTurn } from './control-grip.mjs';
import { clamp, DEG, ease, facing, vec } from './habit-body.mjs';
import { straighten } from './habit-carry.mjs';
import { about, keyed, parts as split, planHandling, rigid } from './handling.mjs';
import { evenly, strapRope } from './strap-rope.mjs';

const NODES = 48, STEP = 1 / 30, SUB = 8;
export const wornBag = (human, id) => {
  const led = bags.get(human.skeleton)?.get(id);
  if (!led) throw new RangeError(`The figure wears no ${id}`);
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
const pointsFrom = x => Array.from({ length: x.length / 3 }, (_, i) => vec(x[3 * i], x[3 * i + 1], x[3 * i + 2]));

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

// What the straps meet: both arms as rods as thick as their sleeves, and the trunk with
// its clothes. `see()` reads them from the pose, `clear` moves a point out of them.
function obstacles(human, led) {
  const { bones, root } = human, names = side => ['upperarm_', 'lowerarm_', 'hand_', 'middle_03_'].map(name => name + side), into = new Matrix4();
  const joint = name => vec().setFromMatrixPosition(bones[name].matrixWorld).applyMatrix4(into);
  const rods = () => { into.copy(root.matrixWorld).invert(); return ['l', 'r'].flatMap(side => { const [a, b, c, d] = names(side).map(joint); return [[a, b], [b, c], [c, c.clone().lerp(d, 1.12)]]; }); };
  // The thickness of a sleeve half-way along each part.
  led.body.pose();
  const start = rods(), far = start.map(() => []), p = vec(), d = vec();
  for (const { points, parts, count } of led.body.layers) for (let i = 0; i < count; i++) if (parts[i] === 1) {
    p.fromArray(points, 3 * i);
    start.forEach(([a, b], k) => { d.subVectors(b, a); const u = p.clone().sub(a).dot(d) / d.lengthSq(); if (u > .3 && u < .9) { const r = p.clone().sub(a).addScaledVector(d, -u).length(); if (r < .11) far[k].push(r); } });
  }
  const thick = far.map((list, k) => { list.sort((x, y) => x - y); return list.length ? list[Math.floor(.85 * list.length)] : k % 3 === 2 ? .035 : .05; }).map((r, k) => k % 3 === 2 ? Math.min(r, .036) : r);
  return {
    thick,
    see: () => ({ rods: rods(), map: led.around() }),
    // Between two moments.
    clear(a, b, u, room) {
      const now = a.rods.map(([p, q], k) => [p.clone().lerp(b.rods[k][0], u), q.clone().lerp(b.rods[k][1], u)]), { map } = u < .5 ? a : b, spot = [0, 0, 0], ray = vec();
      return (x, k) => {
        for (const [i, [p, q]] of now.entries()) {
          const ax = q.x - p.x, ay = q.y - p.y, az = q.z - p.z, bx = x[k] - p.x, by = x[k + 1] - p.y, bz = x[k + 2] - p.z, s = clamp((ax * bx + ay * by + az * bz) / (ax * ax + ay * ay + az * az));
          const nx = bx - s * ax, ny = by - s * ay, nz = bz - s * az, l = Math.sqrt(nx * nx + ny * ny + nz * nz), r = thick[i] * (i % 3 ? 1 : .45 + .55 * clamp(s / .4)) + room;
          if (l < r && l > 1e-6) { const m = (r - l) / l; x[k] += m * nx; x[k + 1] += m * ny; x[k + 2] += m * nz; }
        }
        ray.set(x[k], x[k + 1], x[k + 2]);
        map.locate(ray, spot);
        const sink = map.read(spot[0], spot[1]) + room - spot[2];
        if (sink > 0) { map.ray(spot[0], spot[1], ray); x[k] += sink * ray.x; x[k + 1] += sink * ray.y; x[k + 2] += sink * ray.z; }
      };
    },
  };
}

const small = .001, mm = (x, y, z) => vec(x, y, z).multiplyScalar(small);
export function planBackpack(scene, { off = false, hand, start, hold: _, reach = .7, leave = .8 }) {
  const { human, under } = scene, { bones, skeleton, root } = human, led = wornBag(human, 'backpack');
  led.by = null;
  human.setPose(under(start));
  led.place();
  // `m` is -1 where the right arm goes first, as the names below have it, and 1 for its mirror image.
  const first = hand === 'left' ? 'l' : 'r', other = first === 'r' ? 'l' : 'r', m = first === 'r' ? 1 : -1;
  const chest = bones.spine_03, inRoot = () => root.matrixWorld.clone().invert().multiply(chest.matrixWorld);
  const base = rigid(chest.worldToLocal(vec().setFromMatrixPosition(bones.neck_01.matrixWorld)), chest.getWorldQuaternion(new Quaternion()).invert().multiply(facing(human, 'spine_03')));
  const packOf = () => { const q = led.groups[0].matrix.clone().scale(vec(1000, 1000, 1000)); return inRoot().invert().multiply(q); };
  const worn = packOf(), back = base.clone().invert().multiply(worn), spot = split(back).p, reachOf = ['lowerarm_l', 'hand_l'].reduce((sum, name) => sum + bones[name].position.length(), 0) / .55;
  // A place of the pack seen from the neck: x to the side of the hand on the loop, `round` degrees about the body from the back over the first arm to the front.
  const stand = ([x, y, z, round, nod = 0, roll = 0]) => base.clone().multiply(rigid(vec(m * x * reachOf, y * reachOf, z * reachOf), new Quaternion().setFromAxisAngle(vec(0, 1, 0), m * round * DEG).multiply(split(back).q).multiply(new Quaternion().setFromAxisAngle(vec(1, 0, 0), nod * DEG)).multiply(new Quaternion().setFromAxisAngle(vec(0, 0, 1), m * roll * DEG))));
  const T = { thread: 1.5, hung: 2.9, let: 2.5, second: 3.4, on: 4.8, grab: 5.3, tight: 6, free: 6.1 }, zero = start + reach, at = t => t - zero;
  const home = [m * spot.x / reachOf, spot.y / reachOf, spot.z / reachOf];
  const way = flowing([
    [0, .25, -.72, .04, 270], [.85, .05, -.36, .30, 190], [1.5, -.09, -.30, .30, 150], [2.05, -.24, -.15, .17, 100], [2.5, -.27, -.07, .0, 55],
    [2.95, -.08, home[1] - .065, home[2] - .012, 6, 0, -3], [T.second + .3, -.06, home[1] - .07, home[2] - .012, 3, 0, -3], [T.on, 0, home[1] - .03, home[2] - .004, 0], [T.grab + .15, 0, home[1] - .03, home[2] - .004, 0], [T.tight, ...home, 0],
  ]);
  const packAt = t => at(t) >= T.tight ? worn.clone() : stand(way(at(t)));

  // The fist round the loop, and round the loose end of each strap.
  const loopAt = mm(0, 36, 27), fist = fitBar(skeleton, other === 'l' ? 'left' : 'right', .0095), handAt = (grip, p, turn) => { const { position, quaternion } = onBar(grip, p, turn); return rigid(position, quaternion); };
  const lifted = handAt(fist, loopAt, barTurn(vec(1, 0, 0), vec(0, -1, 0)));
  const axis = vec(1, 0, 0);

  // An arm on its way through a strap: where the wrist is and where the fingers point, seen from the neck.
  const through = (side, keys, face) => { const path = flowing(keys), model = handModel(skeleton, side), k = side === 'l' ? 1 : -1; return (t, turn) => {
    const [x, y, z, a, b, c] = path(at(t)), fingers = vec(m * a, b, c).normalize(), q = handTurn(model, fingers, vec(k * face[0], face[1], face[2]));
    return base.clone().multiply(rigid(vec(m * x * reachOf, y * reachOf, z * reachOf), new Quaternion().setFromAxisAngle(fingers, turn * DEG).multiply(q)));
  }; };
  const loose = side => anglesOf(handModel(skeleton, side), HANDSHAPES.relaxed.angles);
  // Both hands take the loose ends of the straps and draw them down.
  const tug = side => {
    const f = frameAt(led.straps[side === 'l' ? 3 : 10].frames, .55), into = inRoot().invert(), k = side === 'l' ? 1 : -1, grip = fitBar(skeleton, side === 'l' ? 'left' : 'right', .007);
    const p = f.p.clone().addScaledVector(f.out, .004).applyMatrix4(into), along = f.along.clone().transformDirection(into), out = f.out.clone().transformDirection(into), up = keyed([[0, .035], [T.tight, 0, T.tight - T.grab - .1]]);
    const hand = handAt(grip, p, barTurn(along.clone().multiplyScalar(k), out.clone().negate()));
    return { side, from: zero + T.grab, to: zero + T.free, reach: side === other ? 0 : .7, leave, digits: grip.held.values, way: [0, 0, 0], lift: .02, wide: 80,
      free: (t, by) => about(p, along, k * by * DEG).multiply(hand).premultiply(new Matrix4().makeTranslation(...along.clone().multiplyScalar(-up(at(t))).toArray())) };
  };
  const holds = [
    { side: other, from: zero, to: zero + T.let, drop: true, reach, leave: 0, digits: fist.held.values, way: [0, 0, 0], grip: (_t, by) => about(loopAt, axis, by * DEG).multiply(lifted), wide: 60 },
    { side: first, from: zero + .75, to: zero + T.hung + .1, reach: .75, leave: .8, digits: loose(first), way: [0, 0, 0], wide: 80,
      free: through(first, [[.75, -.17, -.47, .20, .9, -.15, .4], [1.5, -.01, -.47, .29, .85, -.05, .5], [2.05, -.12, -.33, .47, .2, 0, 1], [2.5, -.2, -.34, .4, 0, -.3, 1], [3.0, -.27, -.52, .22, 0, -.9, .5]], [-1, 0, 0]) },
    { side: other, from: zero + 3.0, to: zero + T.on - .1, leave: 0, digits: loose(other), way: [0, 0, 0], lift: 0, wide: 80,
      free: through(other, [[3.0, .28, -.55, .0, 0, -1, -.1], [T.second, .26, -.49, -.17, -.02, -.5, -.86], [T.second + .3, .25, -.46, -.2, 0, -.45, -.9], [T.on - .5, .36, -.42, -.03, .15, -.95, .1], [T.on - .1, .33, -.44, .17, 0, -.6, .8]], [-1, 0, 0]) },
    ...['l', 'r'].map(tug),
  ];
  // ---- The straps
  const lengths = {}, sides = [['l', 0], ['r', 1]];
  const ends = (matrix, k) => [mm(-k * 52, -14, 4), mm(-k * 123, -356, 18)].map(p => p.applyMatrix4(matrix));
  let paths = null;
  const guide = mode => ({
    matrix: (rest, settings) => mode.matrix ?? rest(settings),
    path(map, stops, settings) { const bare = { ...map, led: null }, k = mode.count++, path = mode.free?.[k], real = mode.worn > 0 ? trace(bare, stops, settings) : null;
      if (!path) { (mode.seen ??= []).push(real); return real; }
      const n = real ? pointsFrom(evenly(real, path.length)) : null;
      const line = path.map((p, i) => n ? p.clone().lerp(n[i], mode.worn) : p);
      return Object.assign(line, { real, path, k }); },
    lay(map, path, shape) {
      const bare = { ...map, led: null };
      if (!path.path) return lay(bare, path, shape);
      const heart = path.path.reduce((sum, p) => sum.add(p), vec()).multiplyScalar(1 / path.path.length), loose = free(path.path, heart, shape);
      if (!path.real) return loose;
      const fast = lay(bare, path.real, shape), w = mode.worn;
      return loose.map((f, i) => { const g = fast[i], along = f.along.clone().lerp(g.along, w).normalize(), out = f.out.clone().lerp(g.out, w); out.addScaledVector(along, -out.dot(along)).normalize(); return { p: f.p.clone().lerp(g.p, w), along, out, across: along.clone().cross(out), half: f.half + (g.half - f.half) * w, thick: f.thick + (g.thick - f.thick) * w }; });
    },
  });
  const show = mode => { mode.count = 0; led.by = guide(mode); led.place(); };
  // How long the straps are when they are tight.
  const tight = { worn: 1 };
  show(tight);
  led.by = null;
  const wornPaths = tight.seen;
  wornPaths.forEach((path, i) => { lengths[i] = path.reduce((sum, p, j) => sum + (j ? p.distanceTo(path[j - 1]) : 0), 0); });
  const solid = obstacles(human, led);
  const slack = keyed([[0, .05], [T.grab + .1, .05, .1], [T.tight, 0, T.tight - T.grab - .1]]);
  const legs = [{ frame: 'spine_03', from: -Infinity, to: Infinity, at: packAt, loose: zero - 1e-6 }];
  const total = zero + T.free;
  led.by = guide({ worn: 0 });
  // The trunk goes along: it turns with the pack and gives way to the arm behind it.
  const sway = flowing([[-reach, 0, 0, 0], [.3, 0, 3, 14], [1.5, -3, 1, 16], [2.5, -9, -3, 4], [T.second + .3, 7, -5, 2], [T.on, -1, 1, 0], [T.grab, 0, 0, 5], [T.free, 0, -1, 4], [T.free + leave, 0, 0, 0]]);
  const body = (t, entry) => {
    const [twist, side, nod] = sway(at(t)), { spine = {}, head = {} } = entry.joints ?? {};
    return { ...entry, joints: { ...entry.joints, spine: { ...spine, twist: (spine.twist ?? 0) + m * twist, side: (spine.side ?? 0) + m * side }, head: { ...head, pitch: (head.pitch ?? 0) + nod } } };
  };
  const plan = planHandling(scene, { legs, holds, body, from: zero, to: total, thing: { wear() {}, show() {} } });

  // Before the arm is in, the padding holds the loop open.
  const chestwise = inRoot().invert(), rest = wornPaths.map(path => pointsFrom(evenly(path, NODES)).map(p => p.applyMatrix4(chestwise)));
  // How far each loop is along its arm: 0 off the fingertips, 1 at the wrist, 2 at the elbow, 3 at the shoulder.
  const along = [flowing([[.9, -.4], [1.5, 1], [2.1, 2], [T.let + .1, 2.8]]), flowing([[T.second - .05, -.5], [T.second + .3, .9], [T.on - .75, 2], [T.on - .3, 2.85]])];
  // A loop from the pack round that place of the arm.
  const around = (rods, side, far, top, low) => {
    const n = side === 'l' ? 0 : 3, [upper, fore, palm] = [rods[n], rods[n + 1], rods[n + 2]], [from, to, u] = far < 1 ? [palm[1], palm[0], far] : far < 2 ? [fore[1], fore[0], far - 1] : [upper[1], upper[0], far - 2];
    const c = from.clone().lerp(to, u), line = to.clone().sub(from).normalize(), out = c.clone().sub(top).addScaledVector(top.clone().sub(low), .5);
    out.addScaledVector(line, -out.dot(line)).normalize();
    const v = top.clone().sub(low);
    v.addScaledVector(line, -v.dot(line)).addScaledVector(out, -v.dot(out)).normalize();
    const room = solid.thick[far < 1 ? n + 2 : far < 2 ? n + 1 : n] + .02;
    return pointsFrom(evenly([top, ...[[.9, .2], [.8, .8], [0, 1], [-.8, .8], [-.9, .2]].map(([a, b]) => c.clone().addScaledVector(v, a * room).addScaledVector(out, b * room)), low], 24));
  };
  function run(plan) {
    const count = Math.round(T.free / STEP) + 1, moments = [];
    led.by = guide({ worn: 0 });
    for (let i = 0; i < count; i++) {
      const t = zero + i * STEP;
      human.setPose(plan.pose(t));
      const into = root.matrixWorld.clone().invert(), pack = into.clone().multiply(plan.where(t));
      moments.push({ ...solid.see(), pack: split(pack), chest: inRoot() });
    }
    led.by = null;
    const ropes = sides.map(([, i]) => { const k = i ? -1 : 1, [a, b] = ends(rigid(moments[0].pack.p, moments[0].pack.q), k); return strapRope([a, a.clone().lerp(b, .5).add(vec(0, 0, -.2).applyQuaternion(moments[0].pack.q)), b], NODES); });
    const frames = sides.map(() => []);
    const local = vec(), hint = vec(), top_ = vec(), low_ = vec(), back = new Matrix4();
    for (let i = -30; i < count; i++) {
      const a = moments[Math.max(0, i - 1)], b = moments[Math.max(0, i)], t = Math.max(0, i) * STEP;
      if (i) for (let s = 1; s <= SUB; s++) {
        const u = s / SUB, pack = rigid(a.pack.p.clone().lerp(b.pack.p, u), a.pack.q.clone().slerp(b.pack.q, u)), clear = solid.clear(a, b, u, .004), rods = a.rods.map(([p, q], n) => [p.clone().lerp(b.rods[n][0], u), q.clone().lerp(b.rods[n][1], u)]);
        back.copy(pack).invert();
        const g = pack.elements;
        const meet = (x, k) => {
          clear(x, k);
          // Not into the pack.
          local.set(x[k], x[k + 1], x[k + 2]).applyMatrix4(back);
          if (Math.abs(local.x) < .15 && local.y < .01 && local.y > -.43 && local.z > .002 && local.z < .1) { const d = .002 - local.z; x[k] += d * g[8]; x[k + 1] += d * g[9]; x[k + 2] += d * g[10]; }
        };
        ropes.forEach((rope, j) => {
          const k = j ? -1 : 1, length = lengths[j] * (1 + slack(t)), early = (first === 'r') === Boolean(j), [top, low] = [mm(-k * 52, -14, 4), mm(-k * 123, -356, 18)], bow = .33 * length;
          const open = 1 - ease(t, ...(early ? [.7, 1] : [T.second - .1, T.second + .15])), rests = early ? ease(t, T.let, T.hung) : ease(t, T.on - .4, T.on - .05), to = b.chest;
          // Loose before the arm comes: a bow towards the wearer, or out to the side and back.
          const [side, down, deep] = early ? [.35, 0, -.85] : [.75, -.3, .25], ring = around(rods, early ? first : other, along[early ? 0 : 1](t), top_.copy(top).applyMatrix4(pack), low_.copy(low).applyMatrix4(pack));
          const at_ = (list, s, out) => { const x = s * (list.length - 1), n = Math.min(list.length - 2, Math.floor(x)); return out.copy(list[n]).lerp(list[n + 1], x - n); };
          const draw = (s, out) => {
            const h = Math.sin(Math.PI * s ** .85) * bow;
            local.copy(top).lerp(low, s ** 1.15).add(hint.set(-k * side * h, down * h, deep * h)).applyMatrix4(pack).lerp(at_(ring, s, hint), 1 - open);
            if (rests) local.lerp(at_(rest[j], s, hint).applyMatrix4(to), rests);
            local.toArray(out);
            return .05 + .07 * (1 - open);
          };
          rope.step(STEP / SUB, length, { ends: ends(pack, k), draw, meet });
        });
      }
      if (i >= 0) ropes.forEach((rope, j) => frames[j].push(pointsFrom(rope.x).map(p => p.applyMatrix4(b.chest.clone().invert()))));
    }
    return frames;
  }
  paths = run(plan);
  const settled = t => ease(at(t), T.tight - .5, T.tight);
  const lineAt = (j, t) => { const x = clamp((t - zero) / STEP, 0, paths[j].length - 1), i = Math.min(paths[j].length - 2, Math.floor(x)), to = inRoot(); return paths[j][i].map((p, n) => p.clone().lerp(paths[j][i + 1][n], x - i).applyMatrix4(to)); };
  const place = t => {
    if (at(t) >= T.free) { led.by = null; led.place(); return; }
    show({ worn: settled(t), matrix: root.matrixWorld.clone().invert().multiply(plan.where(t)).scale(vec(small, small, small)), free: sides.map((_, j) => lineAt(j, t)) });
  };
  straighten(human, () => { const by = led.by; led.by = null; return () => { led.by = by; }; });
  const end = total + leave, turned = t => off ? start + end - t : t;
  return { ...plan, duration: end, marks: { T, lengths, thick: solid.thick }, pose: (t, entry = under(t)) => { if (led.by === null && at(turned(t)) < T.free) led.by = guide({ worn: 0 }); return plan.pose(turned(t), entry); }, carry: t => place(turned(t)) };
}
