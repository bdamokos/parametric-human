// A hand closes round something small: the knob of a joystick, a bar, a lever.
// The figure's own skin meets the surface, every joint stays within its limits.
// Method: docs/driving.md. Metres, radians.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { anglesOf } from '../shared/hand-model.mjs';
import { motion, patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), degree = Math.PI / 180;
const vector = p => p.isVector3 ? p : new Vector3(...p);

// Surfaces as signed distances with their outward normals. A rod with two radii
// is also a ball, a knob on its stem or the pad of a lever.
export function rod(a, b, radius, end = radius) {
  const from = vector(a), along = vector(b).clone().sub(from), size = along.lengthSq();
  return (p, normal) => {
    normal.copy(p).sub(from);
    const u = size ? clamp(normal.dot(along) / size, 0, 1) : 0, length = normal.addScaledVector(along, -u).length();
    normal.multiplyScalar(1 / (length || 1));
    return length - radius - u * (end - radius);
  };
}
export function block(low, high, round = 0) {
  const a = vector(low), b = vector(high), centre = a.clone().add(b).multiplyScalar(.5), half = b.clone().sub(a).multiplyScalar(.5).subScalar(round);
  return (p, normal) => {
    normal.copy(p).sub(centre);
    const signs = ['x', 'y', 'z'].map(k => Math.sign(normal[k]) || 1), q = ['x', 'y', 'z'].map(k => Math.abs(normal[k]) - half[k]), out = Math.hypot(...q.map(v => Math.max(v, 0)));
    if (out > 0) { normal.set(...q.map((v, i) => signs[i] * Math.max(v, 0) / out)); return out - round; }
    const deep = Math.max(...q), i = q.indexOf(deep);
    normal.set(...signs.map((v, k) => k === i ? v : 0));
    return deep - round;
  };
}

// Everything behind a face through `point`.
const behind = (point, out) => { const o = vector(point), line = vector(out).clone().normalize(); return (p, normal) => { const gap = normal.copy(p).sub(o).dot(line); normal.copy(line); return gap; }; };

// The rotation that takes the hand's fingers and palm to these directions.
export function handTurn(model, fingers, palm) {
  const basis = (y, z) => { const a = vector(y).clone().normalize(), b = vector(z).clone(); b.addScaledVector(a, -b.dot(a)).normalize(); return new Matrix4().makeBasis(a, b, a.clone().cross(b)); };
  return new Quaternion().setFromRotationMatrix(basis(fingers, palm).multiply(basis(model.palm.along, model.palm.normal).transpose()));
}

function solve(A, b, n) {
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let sum = A[i * n + j];
    for (let k = 0; k < j; k++) sum -= A[i * n + k] * A[j * n + k];
    A[i * n + j] = i === j ? Math.sqrt(Math.max(sum, 1e-12)) : sum / A[j * n + j];
  }
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) b[i] -= A[i * n + k] * b[k]; b[i] /= A[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) b[i] -= A[k * n + i] * b[k]; b[i] /= A[i * n + i]; }
  return b;
}

// How far an angle may leave its wish, one standard deviation in degrees.
const GIVE = { spread: 5, mcp: 12, pip: 14, dip: 11, cup: 6, abduct: 13, flex: 13, roll: 13, ip: 14 };
// Flesh gives this much under a light touch.
const PRESS = .0004;

// Finds where the hand joint sits (`position`, `turn`) and its angles, both in
// the frame of the control. `touches` are { patch, solid, at, slide }: a place
// on the skin that lies on a surface, near the point `at` or, with `pin`, on
// it. `solids` keep all of the skin out. `hold` says how firmly the hand keeps
// its place, in metres and radians; 0 fixes it. `loose` lists the digits that
// may move, all by default.
export function closeHand(skin, { position, turn, values, wish = values, touches, solids, hold = { shift: .02, turn: .25 }, loose, scale = 1, steps = 60 }) {
  const { model } = skin, { angles, hinges } = model, n = angles.length + 6;
  const chains = skin.chains ??= hinges.map((_, i) => { const chain = []; for (let k = i; k >= 0; k = hinges[k].parent) chain.push(k); return chain; });
  const p = position.clone(), q = turn.clone(), v = Float64Array.from(values), home = { p: position.clone(), q: turn.clone() };
  const fixed = Array.from({ length: n }, (_, i) => i < angles.length ? !!loose && !loose.includes(angles[i].digit) : !hold);
  const J = new Float64Array(3 * angles.length), row = new Float64Array(n), at = new Vector3(), normal = new Vector3(), inHand = new Vector3(), arm = new Vector3(), back = new Quaternion();
  let A, b, cost;
  // One residual: the direction `line` in the control's frame of a skin point.
  const add = (error, weight) => {
    cost += weight * error * error;
    for (let i = 0; i < n; i++) if (row[i] && !fixed[i]) { b[i] += weight * row[i] * error; for (let j = 0; j <= i; j++) if (row[j] && !fixed[j]) A[i * n + j] += weight * row[i] * row[j]; }
  };
  const place = (ids, weights) => { J.fill(0); at.set(0, 0, 0); ids.forEach((i, k) => { motion(skin, chains, i, weights[k], J); at.x += weights[k] * skin.posed[3 * i]; at.y += weights[k] * skin.posed[3 * i + 1]; at.z += weights[k] * skin.posed[3 * i + 2]; }); at.multiplyScalar(scale).applyQuaternion(q); arm.copy(at); return at.add(p); };
  const push = line => {
    inHand.copy(line).applyQuaternion(back);
    for (let j = 0; j < angles.length; j++) row[j] = scale * (J[3 * j] * inHand.x + J[3 * j + 1] * inHand.y + J[3 * j + 2] * inHand.z);
    row[n - 6] = line.x; row[n - 5] = line.y; row[n - 4] = line.z;
    // Turning about the hand joint.
    row[n - 3] = arm.y * line.z - arm.z * line.y; row[n - 2] = arm.z * line.x - arm.x * line.z; row[n - 1] = arm.x * line.y - arm.y * line.x;
  };
  const axis = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)], offset = new Vector3(), facing = new Vector3(), drift = new Quaternion();
  const gather = full => {
    A = new Float64Array(n * n); b = new Float64Array(n); cost = 0;
    poseSkin(skin, v);
    back.copy(q).invert();
    angles.forEach((a, i) => { row.fill(0); row[i] = 1; add(wish[i] - v[i], 1 / (GIVE[a.control] * degree) ** 2); });
    // The outer two joints of a finger share a tendon.
    for (const digit of ['index', 'middle', 'ring', 'pinky']) {
      const o = model.find[digit + '.pip'], d = model.find[digit + '.dip'];
      row.fill(0); row[d.index] = 1; row[o.index] = -.6;
      add(wish[d.index] - v[d.index] - .6 * (wish[o.index] - v[o.index]), 1 / (8 * degree) ** 2);
    }
    if (hold) {
      offset.copy(home.p).sub(p);
      drift.copy(home.q).multiply(back); if (drift.w < 0) drift.set(-drift.x, -drift.y, -drift.z, -drift.w);
      const twist = [drift.x, drift.y, drift.z].map(c => 2 * c);
      for (let k = 0; k < 3; k++) { row.fill(0); row[n - 6 + k] = 1; add(offset.getComponent(k), 1 / hold.shift ** 2); row.fill(0); row[n - 3 + k] = 1; add(twist[k], 1 / hold.turn ** 2); }
    }
    for (const touch of touches) {
      const own = touch.own ??= patch(skin, touch.patch), firm = touch.weight ?? 1;
      place(own.ids, own.weight);
      if (touch.pin) { const goal = touch.pin; for (const line of axis) { push(line); add(goal.clone().sub(at).dot(line), firm / .0005 ** 2); } continue; }
      const gap = touch.solid(at, normal), out = normal.clone();
      push(out); add(-gap - .5 * PRESS, firm / .0005 ** 2);
      if (touch.at) { offset.copy(vector(touch.at)).sub(at).addScaledVector(out, -offset.dot(out)); for (const line of axis) { push(line); add(offset.dot(line), firm / (touch.slide ?? .006) ** 2); } }
      // The skin lies flat on the surface.
      patchNormal(skin, own, facing).applyQuaternion(q);
      const cross = facing.clone().cross(out).negate(), size = cross.length(), angle = Math.atan2(size, -facing.dot(out)), link = skin.link[own.ids.find(i => skin.link[i] >= 0) ?? own.ids[0]];
      if (size > 1e-6) {
        cross.multiplyScalar(1 / size); inHand.copy(cross).applyQuaternion(back); row.fill(0);
        if (link >= 0) for (const h of chains[link]) for (const { index, line } of hinges[h].turns) row[index] += line.dot(inHand);
        row[n - 3] = cross.x; row[n - 2] = cross.y; row[n - 1] = cross.z;
        add(Math.min(angle, .6), (touch.face ?? 1) / (16 * degree) ** 2);
      }
    }
    // Keep out, all over the skin.
    let deep = 0;
    for (let i = 0; i < skin.count; i++) {
      at.set(skin.posed[3 * i], skin.posed[3 * i + 1], skin.posed[3 * i + 2]).multiplyScalar(scale).applyQuaternion(q).add(p);
      for (const solid of solids) {
        const gap = solid(at, normal);
        deep = Math.max(deep, -gap);
        if (gap > -PRESS) continue;
        if (!full) { cost += ((gap + PRESS) / .0004) ** 2; continue; }
        const line = normal.clone(), keep = at.clone();
        place([i], [1]); push(line); add(-gap - PRESS, 1 / .0004 ** 2);
        at.copy(keep);
      }
    }
    return deep;
  };
  let deep = gather(true), damp = 1e-3;
  for (let step = 0; step < steps; step++) {
    const was = cost, H = A.slice(), g = b.slice(), before = { v: v.slice(), p: p.clone(), q: q.clone() };
    let better = false;
    for (let k = 0; k < 8 && !better; k++) {
      const M = H.slice(), x = g.slice();
      for (let i = 0; i < n; i++) { M[i * n + i] += damp * H[i * n + i] + 1e-3; if (fixed[i]) { M[i * n + i] = 1; x[i] = 0; } }
      // A joint at its limit stays there.
      angles.forEach((a, i) => { if (fixed[i] || !(v[i] <= a.low + 1e-9 && x[i] < 0 || v[i] >= a.high - 1e-9 && x[i] > 0)) return; for (let j = 0; j < n; j++) M[Math.max(i, j) * n + Math.min(i, j)] = i === j ? 1 : 0; x[i] = 0; });
      solve(M, x, n);
      const most = Math.max(...Array.from(x.subarray(0, angles.length), Math.abs), ...Array.from(x.subarray(n - 3), Math.abs), 1e-9), size = Math.min(1, .2 / most);
      angles.forEach((a, i) => { v[i] = clamp(before.v[i] + size * x[i], a.low, a.high); });
      p.copy(before.p).add(offset.set(x[n - 6], x[n - 5], x[n - 4]).multiplyScalar(size));
      const w = offset.set(x[n - 3], x[n - 2], x[n - 1]).multiplyScalar(size), a = w.length();
      q.copy(before.q); if (a > 1e-12) q.premultiply(drift.setFromAxisAngle(w.multiplyScalar(1 / a), a)).normalize();
      gather(false);
      better = cost < was;
      damp = better ? Math.max(damp / 5, 1e-6) : damp * 6;
    }
    if (!better) { v.set(before.v); p.copy(before.p); q.copy(before.q); deep = gather(true); break; }
    deep = gather(true);
    if (was - cost < 1e-6 * was) break;
  }
  const point = new Vector3(), contacts = touches.map(t => { patchPoint(skin, t.own, point).multiplyScalar(scale).applyQuaternion(q).add(p); return { patch: t.patch, point: point.clone(), gap: t.pin ? point.distanceTo(t.pin) : t.solid(point, normal) }; });
  return { position: p, turn: q, values: v, contacts, deep, cost };
}

// A thumb that meets a bar before the palm does can hold the fist a centimetre off
// it. A good fit costs about 90. For a poor one the thumb starts from elsewhere,
// round the bar or stretched beside it, and the best fit is taken.
const SNUG = 125, ROUND = [{ abduct: 42, flex: 0, roll: 36, mcp: 50, ip: 40 }, { abduct: 8, flex: -24, roll: 20, mcp: 0, ip: 12 }];
export function closeFist(skin, { values, ...rest }) {
  let best = closeHand(skin, { ...rest, values });
  for (const thumb of ROUND) if (best.cost > SNUG) {
    const next = closeHand(skin, { ...rest, values: anglesOf(skin.model, { thumb }, values), wish: values });
    if (next.cost < best.cost) best = next;
  }
  return best;
}

const spin = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
// Closes from an open hand, so that every finger comes round its own side. The
// wrist settles in between.
function closeSlowly(skin, { open, values, touches, position, ...rest }, stages = 6) {
  let hand = { position, turn: rest.turn, values: open };
  for (let i = 1; i <= stages; i++) {
    const wish = values.map((v, j) => open[j] + (v - open[j]) * i / stages);
    hand = closeHand(skin, { ...rest, position: hand.position, turn: hand.turn, values: hand.values, wish, touches: touches.filter(t => i === stages || t.first), steps: i === stages ? 60 : 8 });
  }
  // Neighbouring fingers move apart where they meet.
  const apart = relax(skin, hand.values.slice(), hand.values, [], { steps: 6 });
  return closeHand(skin, { ...rest, position: hand.position, turn: hand.turn, values: apart, wish: apart, touches, steps: 30 });
}
// A quadratic through a grip at rest and the same grip at eight or two extremes
// of the control. The change is a shift, a turn and one number per angle.
const change = (from, to) => {
  const q = to.turn.clone().multiply(from.turn.clone().invert());
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const s = Math.hypot(q.x, q.y, q.z), k = s > 1e-9 ? 2 * Math.atan2(s, q.w) / s : 2;
  return [...to.position.clone().sub(from.position).toArray(), q.x * k, q.y * k, q.z * k, ...Array.from(to.values, (v, i) => v - from.values[i])];
};
function moved(from, delta) {
  const w = new Vector3(delta[3], delta[4], delta[5]), a = w.length();
  return { position: from.position.clone().add(new Vector3(delta[0], delta[1], delta[2])), turn: a > 1e-9 ? spin(w.multiplyScalar(1 / a), a).multiply(from.turn) : from.turn.clone(), values: Float64Array.from(from.values, (v, i) => v + delta[6 + i]) };
}
const mix = (lists, weights) => lists[0].map((_, i) => lists.reduce((sum, list, k) => sum + weights[k] * list[i], 0));

// Three ways to hold a joystick. Directions and points are for the left hand;
// the right one mirrors them. `wrist` is where the hand joint starts, from the
// top of the knob.
const STICK = {
  pinch: { fingers: [-.3, .5, 1], palm: [-.35, -1, .45], shape: { index: { mcp: 58, pip: 50, dip: 18, spread: 4 }, middle: { mcp: 52, pip: 54, dip: 24 }, ring: { mcp: 46, pip: 44, dip: 20, spread: -4 }, pinky: { mcp: 42, pip: 38, dip: 16, spread: -10 }, thumb: { abduct: 24, flex: 8, roll: 22, mcp: 16, ip: 22 } },
    open: { index: { mcp: 40, pip: 36, dip: 10 }, thumb: { abduct: 34, flex: -4, roll: 24, mcp: 4, ip: 8 } },
    touches: [['thumb.pad', [-.75, -.1, -.6]], ['index.pad', [.45, .35, .8]]] },
  finger: { fingers: [-.12, .12, 1], palm: [-.15, -1, 0], wrist: [.022, .032, -.142], shape: { index: { mcp: 26, pip: 34, dip: 12 }, middle: { mcp: 40, pip: 48, dip: 22 }, ring: { mcp: 46, pip: 56, dip: 26, spread: -4 }, pinky: { mcp: 46, pip: 54, dip: 24, spread: -9 }, thumb: { abduct: 0, flex: 2, roll: 6, mcp: 8, ip: 16 } },
    touches: [['index.pad', [0, .92, -.4]]] },
  palm: { fingers: [-.12, .3, 1], palm: [-.06, -1, .3], wrist: [.012, .022, -.062], shape: { index: { mcp: 62, pip: 80, dip: 42, spread: 3 }, middle: { mcp: 64, pip: 82, dip: 44 }, ring: { mcp: 64, pip: 82, dip: 42, spread: -4 }, pinky: { mcp: 62, pip: 76, dip: 40, spread: -9 }, thumb: { abduct: -8, flex: 0, roll: 6, mcp: 8, ip: 14 } },
    touches: [['palm', [0, 1, 0]]], loose: true,
    over: { index: { mcp: 24, pip: 28, dip: 12 }, middle: { mcp: 26, pip: 30, dip: 12 }, ring: { mcp: 26, pip: 30, dip: 12 }, pinky: { mcp: 24, pip: 28, dip: 12 } } },
};
// Many controls have a display ahead of the stick, tipped up towards the driver.
const DISPLAY = behind([0, -.02, .038], [0, Math.cos(55 * degree), -Math.sin(55 * degree)]);
// What a hand opens by before it comes down on a control and after it lets go.
// A thumb has a few ways to stay clear of a lever.
const OPEN = { mcp: 14, pip: 16, dip: 6 }, OPEN_THUMBS = [{ abduct: 12, flex: -12, mcp: -12, ip: -12 }, { abduct: 24, flex: -20, mcp: -16, ip: -20 }, { abduct: 0, flex: -26, mcp: -20, ip: -20 }, { abduct: 30, flex: 0, mcp: -10, ip: -10 }, { abduct: -14, flex: -20, mcp: -20, ip: -20 }];
const opened = ({ angles }, values, fingers) => OPEN_THUMBS.map(thumb => Float64Array.from(values, (v, i) => { const { digit, control, low, high } = angles[i]; return digit !== 'thumb' && fingers ? fingers[i] : clamp(v + (digit === 'thumb' ? thumb[control] ?? 0 : -(OPEN[control] ?? 0)) * degree, low, high); }));
const mirrored = ([x, y, z], k) => new Vector3(k * x, y, z);

// The knob leans ahead and to the right.
const tipped = (forward, right, tilt) => spin(new Vector3(forward, 0, right).normalize(), Math.hypot(forward, right) * tilt);
// A hand that puts its weight on one side of the knob: it rolls round it by a
// few degrees, so that the pads stay on it, and the fingers that hold nothing
// curl on that side and give on the other.
const PUSH = { pitch: 8, roll: 13, curl: 12, fan: 13 };
function pushing({ angles, sign }, hand, knob, push, holding) {
  // Even a light push shows, and a full one hardly more.
  const [forward, right] = [push.forward, push.right].map(v => 1.3 * v / (.3 + Math.abs(v))), turn = spin(new Vector3(0, 0, 1), right * PUSH.roll * degree).multiply(spin(new Vector3(1, 0, 0), forward * PUSH.pitch * degree)), fan = { index: 1, middle: .4, ring: -.5, pinky: -1 };
  return { position: hand.position.clone().sub(knob).applyQuaternion(turn).add(knob), turn: turn.multiply(hand.turn), values: Float64Array.from(hand.values, (v, i) => {
    const { digit, control, low, high } = angles[i];
    return digit in fan && !holding.has(digit) && (control === 'mcp' || control === 'pip') ? clamp(v + (forward * -PUSH.curl + sign * right * fan[digit] * PUSH.fan) * degree, low, high) : v;
  }) };
}

// The hand on a joystick, for any tilt of it, in the frame of its pivot. The
// skin that touches the knob stays on the same spot of it while the fingers
// bend and the wrist follows a little.
export function gripStick(skin, { height, radius = .012, tilt }, kind, scale = 1) {
  const { model } = skin, k = model.sign, recipe = STICK[kind], knob = new Vector3(0, height - radius, 0), rest = new Quaternion();
  const around = q => { const on = (x, y, z) => new Vector3(x, y, z).applyQuaternion(q), c = on(0, height - radius, 0);
    return [rod(c, c, radius), rod(c, on(0, .38 * height, 0), .72 * radius, .85 * radius), rod([0, 0, 0], on(0, .34 * height, 0), 1.6 * radius, .85 * radius), block([-.04, -.05, -.045], [.04, 0, .045], .006), DISPLAY]; };
  const solids = around(rest), touches = recipe.touches.map(([patch, at]) => ({ patch, solid: solids[0], at: mirrored(at, k).normalize().multiplyScalar(radius).add(knob), slide: .004 }));
  const turn = handTurn(model, mirrored(recipe.fingers, k), mirrored(recipe.palm, k)), values = anglesOf(model, recipe.shape), open = recipe.open ? anglesOf(model, recipe.open, values) : values;
  let position = recipe.wrist && mirrored(recipe.wrist, k).multiplyScalar(scale).add(new Vector3(0, height, 0));
  if (!position) {
    // The knob in the middle between the pads.
    poseSkin(skin, values);
    position = knob.clone();
    for (const { patch: name } of touches) position.addScaledVector(patchPoint(skin, patch(skin, name)).applyQuaternion(turn), -scale / touches.length);
  }
  const still = closeSlowly(skin, { position, turn, open, values, touches, solids, hold: { shift: .02, turn: .3 }, scale });
  const extremes = Array.from({ length: 8 }, (_, i) => {
    const a = i * Math.PI / 4, q = spin(new Vector3(Math.cos(a), 0, Math.sin(a)), tilt * degree);
    return change(still, closeHand(skin, { ...still, touches: still.contacts.map(({ patch, point }) => ({ patch, pin: point.clone().applyQuaternion(q) })), solids: around(q), hold: recipe.loose ? { shift: .02, turn: .12 } : { shift: .008, turn: .14 }, scale }));
  });
  const free = new Set(recipe.touches.map(([patch]) => patch.split('.')[0]));
  const sum = f => mix(extremes, extremes.map((_, i) => f(i * Math.PI / 4) / 4));
  const parts = [sum(Math.cos), sum(Math.sin), sum(() => .5), sum(a => Math.cos(2 * a)), sum(a => Math.sin(2 * a))];
  return { kind, still, opens: opened(model, still.values, recipe.over && anglesOf(model, recipe.over, still.values)), solids: solids.slice(0, 4), at: ({ forward: f, right: r }, push) => {
    const hand = moved(still, mix(parts, [f, r, f * f + r * r, f * f - r * r, 2 * f * r]));
    return push ? pushing(model, hand, knob.clone().applyQuaternion(tipped(f, r, tilt * degree)), push, free) : hand;
  } };
}

// Curls the fingers from `open` towards `shut` until they meet something. A
// joint stops when a link beyond it touches, and the ones after it go on.
function curl(skin, { position, turn, open, shut, solids, scale }) {
  const { model, members, link, posed } = skin, v = Float64Array.from(open), at = new Vector3(), normal = new Vector3(), fingers = ['index', 'middle', 'ring', 'pinky'];
  const joints = fingers.map(d => ['mcp', 'pip', 'dip'].map(c => model.find[`${d}.${c}`])), own = joints.map(list => list.map(j => j.hinge)), from = joints.map(() => 0);
  const set = (f, u) => joints[f].forEach((j, k) => { if (k >= from[f]) v[j.index] = open[j.index] + (shut[j.index] - open[j.index]) * u; });
  // The outermost joint that carries a link in contact.
  const touch = f => {
    let deepest = -1;
    for (const i of members[1 + f]) {
      const k = own[f].indexOf(link[i]);
      if (k < from[f]) continue;
      at.set(posed[3 * i], posed[3 * i + 1], posed[3 * i + 2]).multiplyScalar(scale).applyQuaternion(turn).add(position);
      if (k > deepest && solids.some(solid => solid(at, normal) < -.5 * PRESS)) deepest = k;
    }
    return deepest;
  };
  const u = fingers.map(() => 0), step = .02, halves = 6;
  while (fingers.some((_, f) => from[f] < 3 && u[f] < 1)) {
    const was = u.slice();
    fingers.forEach((_, f) => { if (from[f] < 3) set(f, u[f] = Math.min(1, u[f] + step)); });
    poseSkin(skin, v);
    const hits = fingers.map((_, f) => from[f] < 3 ? touch(f) : -1);
    if (hits.every(h => h < 0)) continue;
    // Close in on the moment of contact, for all fingers that met something.
    const lo = was.slice(), hi = u.slice();
    for (let n = 0; n < halves; n++) {
      hits.forEach((h, f) => { if (h >= 0) set(f, (lo[f] + hi[f]) / 2); });
      poseSkin(skin, v);
      hits.forEach((h, f) => { if (h >= 0) { const m = (lo[f] + hi[f]) / 2; if (touch(f) >= 0) hi[f] = m; else lo[f] = m; } });
    }
    hits.forEach((h, f) => { if (h >= 0) { set(f, lo[f]); u[f] = lo[f]; from[f] = h + 1; } });
  }
  return v;
}

// Round a bar that points ahead, with the thumb on the pad of a lever. The palm
// lies on top and outside, the fingers come down inside. `along` is how far
// ahead of the middle of the grip the palm lies.
const BAR = { yaw: 20, dip: 0, roll: -4, along: .008, open: { index: { mcp: 6, pip: 8, dip: 4, spread: 2 }, middle: { mcp: 6, pip: 8, dip: 4 }, ring: { mcp: 6, pip: 8, dip: 4, spread: -3 }, pinky: { mcp: 6, pip: 8, dip: 4, spread: -8 }, thumb: { abduct: 14, flex: -6, roll: 12, mcp: 6, ip: 8 } },
  shut: { index: { mcp: 42, pip: 46, dip: 22 }, middle: { mcp: 82, pip: 104, dip: 58 }, ring: { mcp: 84, pip: 104, dip: 58 }, pinky: { mcp: 58, pip: 70, dip: 36 } } };

// How far the palm swivels on the bar, in degrees: always fingers inwards, or
// the thumb leaves its lever.
export const SWIVEL = 30;
const THUMBS = [{}, { abduct: 34, flex: -10, roll: 0, mcp: 0, ip: 0 }, { abduct: 6, flex: 10, roll: 20, mcp: 20, ip: 25 }];

// The hand on the grip of a tiller, for any position of the lever, in the frame
// of the middle of the grip. `lever` has its pivot and pad in that frame. The
// palm can swivel on the bar, so that the wrist keeps within its range as the
// tiller comes round.
export function gripBar(skin, { radius }, lever, scale = 1) {
  const { model } = skin, k = model.sign, up = new Vector3(0, 1, 0), bar = rod([0, 0, -.075], [0, 0, .075], radius);
  const pivot = lever && vector(lever.pivot), pad = lever && vector(lever.pad), thumb = 7e-3;
  const turned = (p, share) => p.clone().sub(pivot).applyQuaternion(spin(up, share * lever.turn * degree)).add(pivot);
  const around = share => {
    if (!lever) return [bar];
    const [a, b] = [-1, 1].map(end => turned(pad.clone().add(new Vector3(end * .008, 0, 0)), share));
    return [bar, rod(a, b, thumb), rod(pivot, turned(pad, share), .0035)];
  };
  const solids = around(0), open = anglesOf(model, BAR.open), shut = anglesOf(model, BAR.shut, open), palmar = skin.members.at(-1);
  const [yaw, dip, roll] = [BAR.yaw, BAR.dip, BAR.roll].map(a => a * degree), forward = mirrored([-Math.sin(yaw) * Math.cos(dip), -Math.sin(dip), Math.cos(yaw) * Math.cos(dip)], k), out = mirrored([Math.sin(roll), Math.cos(roll), 0], k);
  const touch = { patch: 'thumb.pad' }, thumbed = lever && { ...touch, solid: solids[1], at: pad.clone().add(new Vector3(0, .5, -.85).multiplyScalar(thumb)), slide: .003 };
  // The whole hand settles by up to about a centimetre, so that the thumb keeps its lever.
  const settle = ({ position, turn, values }) => closeHand(skin, { position, turn, values, solids, scale, hold: { shift: .012, turn: .05 }, touches: [...lever ? [thumbed] : [], { patch: 'palm', solid: bar, weight: .01, face: 0 }, ...['middle', 'ring', 'pinky'].map(d => ({ patch: d + '.pad', solid: bar, weight: .005, face: 0 }))] });

  // Come down until the palm meets the bar.
  const turn = handTurn(model, forward, out.clone().negate()), position = new Vector3(), at = new Vector3(), normal = new Vector3();
  poseSkin(skin, open);
  const palm = patchPoint(skin, patch(skin, 'palm')).multiplyScalar(scale).applyQuaternion(turn), base = new Vector3(0, 0, BAR.along * scale).sub(palm);
  let low = 0, high = .08;
  for (let n = 0; n < 16; n++) {
    const m = (low + high) / 2;
    position.copy(base).addScaledVector(out, m);
    if (palmar.some(i => bar(at.fromArray(skin.posed, 3 * i).multiplyScalar(scale).applyQuaternion(turn).add(position), normal) < -2 * PRESS)) low = m; else high = m;
  }
  let values = curl(skin, { position, turn, open, shut, solids, scale });
  // A thumb can come to its lever from either side, so try a few ways.
  if (lever) values = THUMBS.map(shape => closeHand(skin, { position, turn, values: anglesOf(model, { thumb: shape }, values), wish: values, hold: 0, loose: ['thumb'], scale, solids, touches: [thumbed] })).sort((a, b) => a.cost - b.cost)[0].values;
  // The palm swivels in steps from the middle, so the fingers slide along.
  const middle = settle(settle({ position, turn, values }));
  const swivelled = (from, angle) => { const q = spin(up, -k * angle * degree); return settle({ position: from.position.clone().applyQuaternion(q), turn: q.multiply(from.turn), values: from.values }); };
  const inward = swivelled(middle, SWIVEL / 2), holds = [middle, inward, swivelled(inward, SWIVEL / 2)], aside = holds.map(g => change(middle, g));
  const pushed = lever && holds.map(still => {
    const spot = still.contacts[0].point, go = (from, share) => closeHand(skin, { ...from, wish: still.values, hold: 0, loose: ['thumb'], scale, touches: [{ ...touch, pin: turned(spot, share) }, { ...touch, solid: around(share)[1] }], solids: around(share) });
    return [-1, 1].map(way => change(still, [.34, .67, 1].reduce((from, share) => go(from, way * share), still)));
  });
  const between = u => [u * (u - 1) / 2, u * (u + 1) / 2];
  return { kind: 'bar', still: middle, opens: opened(model, middle.values, open), solids, holds, at({ lever: push = 0 }, angle = 0) {
    const u = clamp(2 * k * angle / (SWIVEL * degree), 0, 2), w = [(u - 1) * (u - 2) / 2, u * (2 - u), u * (u - 1) / 2], held = moved(middle, mix(aside, w));
    return lever ? moved(held, mix(pushed.map(g => mix(g, between(push))), w)) : held;
  } };
}
