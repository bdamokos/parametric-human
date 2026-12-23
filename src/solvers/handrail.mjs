// A hand on a rail beside the route. A loose hand slides along with the body. A
// hand that holds stays where it is while the body passes, lets go and takes
// the next hold. See docs/walking.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { evaluateLocomotionPose } from './footstep-pose.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { giveBack, lend } from '../shared/loan.mjs';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
const Y = new Vector3(0, 1, 0), STEP = 1 / 30;
const DEG = 180 / Math.PI, AHEAD = .3, SLANTS = [30, 45, 60, 80].map(a => a / DEG), WINGS = [0, .5, 1], ROLLS = [-50, -25, 0, 25, 50].map(a => a / DEG);
// Joints to skin, as shares of the length of the palm.
const PALM = .275, THUMB = .15;
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// A rail as straight pieces, measured along its length.
function measure(points) {
  const list = points.map(p => p.isVector3 ? p.clone() : Array.isArray(p) ? new Vector3(...p) : new Vector3(p.x, p.y, p.z));
  if (list.length < 2 || !list.every(p => Number.isFinite(p.lengthSq()))) throw new TypeError('Expected two or more rail points');
  const at = [0];
  for (let i = 1; i < list.length; i++) at.push(at[i - 1] + list[i].distanceTo(list[i - 1]));
  if (!(at.at(-1) > .1)) throw new RangeError('Expected a rail longer than 0.1 m');
  return { list, at, length: at.at(-1) };
}
function pointAt({ list, at }, s) {
  let i = 1;
  while (i < at.length - 1 && at[i] < s) i++;
  return list[i - 1].clone().lerp(list[i], (s - at[i - 1]) / (at[i] - at[i - 1]));
}
// Corners are rounded for the wrist, which cannot turn at once.
const along = (rail, s) => pointAt(rail, Math.min(rail.length, s + .06)).sub(pointAt(rail, Math.max(0, s - .06))).normalize();
function nearest({ list, at }, p) {
  let best = Infinity, where = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], d = list[i].clone().sub(a), flat = d.x * d.x + d.z * d.z;
    const u = flat > 1e-9 ? clamp(((p.x - a.x) * d.x + (p.z - a.z) * d.z) / flat) : 0;
    const gap = Math.hypot(a.x + u * d.x - p.x, a.z + u * d.z - p.z);
    if (gap < best - 1e-9) { best = gap; where = at[i - 1] + u * (at[i] - at[i - 1]); }
  }
  return { s: where, gap: best };
}

// Everything the rail poses, from the collarbone to the fingertips.
const linksOf = (skeleton, key) => {
  const links = arm(skeleton, key);
  links[3].traverse(b => { if (b.isBone && b !== links[3]) links.push(b); });
  return links;
};
const arm = (skeleton, side) => ['clavicle', 'upperarm', 'lowerarm', 'hand'].map(n => skeleton.getBoneByName(n + '_' + side));

export function planHandrail({ skeleton, route, points, radius = .02, side, grip: style } = {}) {
  if (!skeleton || !route?.steps) throw new TypeError('Expected a skeleton and a planned route');
  if (!(radius >= .01 && radius <= .04)) throw new RangeError('Expected a rail radius from 0.01 to 0.04 m');
  if (side !== undefined && side !== 'left' && side !== 'right') throw new RangeError('Expected the left or right hand');
  if (style !== undefined && style !== 'slide' && style !== 'hold') throw new RangeError("Expected the grip 'slide' or 'hold'");
  giveBack(skeleton);
  const rail = measure(points), saved = skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]);
  const n = Math.ceil(route.duration / STEP) + 1, pose = i => evaluateLocomotionPose(skeleton, route, Math.min(route.duration, i * STEP));
  const shoulders = { l: [], r: [] };
  for (let i = 0; i < n; i++) {
    pose(i);
    for (const k of ['l', 'r']) shoulders[k].push(skeleton.getBoneByName('upperarm_' + k).getWorldPosition(new Vector3()));
  }
  const near = k => shoulders[k].reduce((sum, p) => sum + nearest(rail, p).gap, 0);
  const key = side ? side[0] : near('l') < near('r') ? 'l' : 'r', path = shoulders[key];
  const [, , lower, wrist] = arm(skeleton, key), scale = lower.getWorldScale(new Vector3()).x;
  const size = scale * (skeleton.getBoneByName('middle_01_' + key)?.position.length() ?? .09);
  const length = scale * (lower.position.length() + wrist.position.length());
  const forward = nearest(rail, path.at(-1)).s >= nearest(rail, path[0]).s ? 1 : -1;
  const plan = { side: key === 'l' ? 'left' : 'right', key, rail, radius, size, length, forward, holds: [] };
  const last = i => Math.min(n - 1, i), middle = i => shoulders.l[last(i)].clone().lerp(shoulders.r[last(i)], .5);
  const beside = i => nearest(rail, path[last(i)]).s;
  const reach = (i, s) => grip(plan, s, middle(i)).wrist.distanceTo(path[last(i)]) / length;
  // Furthest hold ahead that leaves the elbow a little bent.
  const ahead = i => {
    const s = beside(i), body = middle(i);
    let d = .67 * length;
    while (d > -.2 * length && !(reach(i, s + forward * d) < .955)) d -= .04 * length;
    const to = clamp(s + forward * d, .05, rail.length - .05);
    // Not across the body.
    if (pointAt(rail, to).sub(body).dot(path[last(i)].clone().sub(body).setY(0)) < 0) return null;
    return reach(i, to) < .965 ? to : null;
  };
  // Let go beside the hip, at arm's length, or with the arm folded up.
  const tired = (i, s) => forward * (beside(i) - s) > .02 * length || reach(i, s) > .975 || reach(i, s) < .43;
  // How the hand lies on the rail: the slant and roll a wrist can keep longest.
  const settle = (from, at) => {
    let end = from;
    while (end < n - 1 && !tired(end, at(end))) end++;
    const options = SLANTS.flatMap(slant => ROLLS.flatMap(roll => WINGS.map(wing => ({ slant, roll, wing, end, worst: 0 }))));
    for (let i = from; i <= end; i = i < end ? Math.min(end, i + 3) : end + 1) {
      pose(i);
      for (const o of options) {
        if (o.end < i) continue;
        const held = hold(skeleton, plan, grip(plan, at(i), middle(i), o), o.wing), error = held.orientationError;
        if (error > .05 || held.positionError > .001) o.end = Math.max(from, i - 3);
        else o.worst = Math.max(o.worst, error);
      }
    }
    const cost = o => (end - o.end) * STEP * 4 + o.worst * 4 + .5 * Math.abs(o.slant - SLANTS[2]) + .6 * Math.abs(o.roll) + .3 * o.wing;
    return options.reduce((a, b) => cost(b) < cost(a) ? b : a);
  };
  const MOVE = Math.round(.55 / STEP), REACH = Math.round(.8 / STEP);
  let i = MOVE, s = null;
  // Take hold as soon as the body has come close enough.
  for (; i < n; i++) if ((s = ahead(i)) !== null && forward * (s - beside(i)) > .04) break;
  let free = 0;
  // Someone sure of foot lets a loose hand run along. Others hold on.
  const { weaker, strength = 2, balance = 1 } = route.walker ?? {};
  if ((style ?? (weaker || strength < 1.1 || balance < .7 ? 'hold' : 'slide')) === 'slide') {
    // The hand keeps a little ahead of the body and does not swing with the shoulder.
    const mean = list => list.map((_, j) => { let sum = 0; for (let k = -8; k <= 8; k++) sum += list[clamp(j + k, 0, n - 1)]; return sum / 17; });
    const line = mean(mean(path.map((_, j) => beside(j)))).map(s => clamp(s + forward * AHEAD * length, .05, rail.length - .05)), at = j => line[last(j)];
    i = Math.max(i, REACH);
    while (i < n && (tired(i, at(i)) || forward * (at(i) - beside(i)) < .04)) i++;
    const { slant, roll, wing, end } = i < n ? settle(i, at) : { end: i };
    if (end - i >= 10) plan.holds.push({ s: at(i), line, slant, roll, wing, from: i * STEP, move: Math.min(i, REACH) * STEP, until: end < n - 1 ? end * STEP : Infinity });
    i = n;
  }
  while (i < n) {
    if (plan.holds.length && i - free > 2 * MOVE) break;
    if (s === null) { s = ahead(++i); continue; }
    const { slant, roll, wing, end } = settle(i, () => s);
    // A hold too short to be one: reach again a little later.
    if (end < n - 1 && end - i < 5) { s = ahead(i += 2); continue; }
    const next = end < n - 1 ? ahead(end + MOVE) : null;
    plan.holds.push({ s, slant, roll, wing, from: i * STEP, move: (plan.holds.length ? i - free : Math.min(i, REACH)) * STEP, until: end < n - 1 ? end * STEP : Infinity });
    if (next === null || forward * (next - s) < .12) break;
    free = end; i = end + MOVE; s = next;
  }
  // No last touch that would end as soon as it began.
  if (plan.holds.length > 1 && Math.min(plan.holds.at(-1).until, route.duration) - plan.holds.at(-1).from < .3) plan.holds.pop();
  if (plan.holds.length) {
    // The hand comes to the first hold and leaves the last one with the body.
    const first = plan.holds[0], end = plan.holds.at(-1), when = t => path[last(Math.round(t / STEP))].clone();
    first.shoulder = when(first.from);
    end.shoulderAfter = when(Math.min(end.until, route.duration));
    // The fingers close round the rail until they touch it.
    for (const h of plan.holds) {
      const j = last(Math.round(h.from / STEP));
      pose(j);
      const target = grip(plan, h.s, middle(j), h);
      hold(skeleton, plan, target, h.wing);
      h.curl = close(skeleton, plan, h, target);
    }
  }
  for (const [b, p, q] of saved) { b.position.copy(p); b.quaternion.copy(q); }
  skeleton.bones[0].updateWorldMatrix(true, true);
  return plan;
}

// Where the wrist and palm go to hold the rail at s, for a body at `from`.
// `slant` turns the fingers away from the rail, `roll` turns the hand round it.
function grip({ rail, radius, size, forward }, s, from, { slant = SLANTS[2], roll = 0 } = {}) {
  const spot = pointAt(rail, s), run = along(rail, s).multiplyScalar(forward);
  const out = spot.clone().sub(from).setY(0);
  out.addScaledVector(run, -out.dot(run) / (run.x ** 2 + run.z ** 2 || 1)).setY(0).normalize();
  const up = Y.clone().addScaledVector(run, -Y.dot(run)).normalize();
  const top = up.clone().multiplyScalar(Math.cos(roll)).addScaledVector(out, Math.sin(roll));
  const over = out.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, -Math.sin(roll));
  const fingerDir = run.clone().multiplyScalar(Math.cos(slant)).addScaledVector(over, Math.sin(slant)).normalize();
  const palmNormal = top.clone().multiplyScalar(-1);
  const wrist = spot.clone().addScaledVector(top, radius + PALM * size).addScaledVector(fingerDir, -.8 * size);
  return { spot, run, out, up, wrist, fingerDir, palmNormal };
}
function hold(skeleton, plan, target, wing) {
  return solveHandChain(skeleton, plan.key, { position: target.wrist, fingerDir: target.fingerDir, palmNormal: target.palmNormal, elbowPole: elbow(skeleton, plan, target, wing), elbowFixed: true }, { spine: false });
}
// The elbow hangs below an arm that points ahead, behind one that hangs down
// and above one that trails, so it never has to cross the line to the hand.
// `wing` turns it outwards.
function elbow(skeleton, { key, length }, { run, out, wrist }, wing) {
  const shoulder = skeleton.getBoneByName('upperarm_' + key).getWorldPosition(new Vector3());
  const reach = wrist.clone().sub(shoulder).normalize(), across = Y.clone().cross(run).normalize();
  const bent = across.clone().cross(reach).normalize(), outward = reach.cross(bent).multiplyScalar(Math.sign(across.dot(out)));
  bent.multiplyScalar(Math.cos(wing)).addScaledVector(outward, Math.sin(wing));
  return shoulder.addScaledVector(bent, length);
}
const digits = (skeleton, key) => FINGERS.slice(1).map(f => [1, 2, 3].map(j => skeleton.getBoneByName(f + '_0' + j + '_' + key))).filter(chain => chain.every(Boolean));

// Straight fingers, bent joint by joint until the skin meets the rail.
function close(skeleton, { key, radius, size }, { s }, target) {
  const { spot, run, up, fingerDir, palmNormal } = target;
  const axis = fingerDir.clone().cross(palmNormal).normalize(), p = new Vector3();
  const depth = at => { p.copy(at).sub(spot); return p.addScaledVector(run, -p.dot(run)).length(); };
  // The thumb swings about the length of the hand until its skin meets the rail.
  solveFingerGrasp(skeleton, key, { type: 'cylinder', radius });
  const joints = thumbs(skeleton, key), thumb = joints.map(b => b.getWorldPosition(new Vector3()));
  // `open` clears the rail while the hand lifts off.
  let swing = new Quaternion(), open = swing;
  if (thumb.length === 3) {
    // Every segment runs along the same local axis of its own joint.
    thumb.push(joints[2].localToWorld(joints[2].position.clone().multiplyScalar(.8)));
    const turn = new Quaternion(), other = new Quaternion(), at = new Vector3();
    const { out } = target;
    const gap = (q, lift, aside = 0) => Math.min(...[1, 1.5, 2, 2.5, 3].map(u => depth(at.copy(thumb[Math.floor(u)]).lerp(thumb[Math.ceil(u)], u % 1).sub(thumb[0]).applyQuaternion(q).add(thumb[0]).addScaledVector(up, lift).addScaledVector(out, aside)))) - radius - THUMB * size;
    const search = (most, cost) => {
      let best = Infinity, found;
      for (let a = -most; a <= most; a++) for (let b = -most; b <= most; b++) {
        turn.setFromAxisAngle(fingerDir, a / 10).multiply(other.setFromAxisAngle(palmNormal, b / 10));
        const c = cost(turn) + .03 * (a * a + b * b) / 25;
        if (c < best) { best = c; found = turn.clone(); }
      }
      return found;
    };
    swing = search(8, q => { const d = gap(q, 0) / size; return Math.abs(d) * (d < 0 ? 3 : 1); });
    const way = new Quaternion(), short = (q, share, lift, room, aside) => Math.max(0, room - gap(way.copy(swing).slerp(q, share), lift, aside) / size);
    open = search(12, q => 20 * (short(q, .3, .002, 0) + short(q, .6, .01, .03) + short(q, 1, .035, .1) + short(q, 1, .055, .1, .04) + short(q, 1, .055, .1, .08)));
  }
  solveFingerGrasp(skeleton, key, 'flat_palm');
  const fingers = digits(skeleton, key).map(chain => {
    const at = chain.map(b => b.getWorldPosition(new Vector3()));
    const bones = [at[1].clone().sub(at[0]), at[2].clone().sub(at[1])];
    bones.push(bones[1].clone().multiplyScalar(.85));
    const joint = at[0].clone();
    let sum = 0;
    return bones.map((bone, j) => {
      const touch = radius + (j ? .15 : .155) * size, most = [80, 95, 60][j] / DEG, turned = new Vector3();
      const meets = angle => [.45, .75, 1].some(u => depth(turned.copy(bone).applyAxisAngle(axis, sum + angle).multiplyScalar(u).add(joint)) < touch);
      let angle = 0;
      while (angle < most && !meets(angle)) angle += .03;
      if (angle >= most) angle = [40, 50, 30][j] / DEG;
      sum += angle;
      joint.add(turned.copy(bone).applyAxisAngle(axis, sum));
      return angle;
    });
  });
  const hand = frame(fingerDir, palmNormal);
  const kept = q => hand.clone().invert().multiply(q).multiply(hand);
  return { fingers, thumb: kept(swing), open: kept(open) };
}
const thumbs = (skeleton, key) => [1, 2, 3].map(j => skeleton.getBoneByName('thumb_0' + j + '_' + key)).filter(Boolean);
function bend(skeleton, { key, radius }, curl, { fingerDir, palmNormal }, open) {
  const thumb = thumbs(skeleton, key);
  solveFingerGrasp(skeleton, key, { type: 'cylinder', radius });
  const kept = thumb.map(b => b.quaternion.clone());
  solveFingerGrasp(skeleton, key, 'flat_palm');
  thumb.forEach((b, j) => b.quaternion.copy(kept[j]));
  const axis = fingerDir.clone().cross(palmNormal).normalize(), parent = new Quaternion(), turn = new Quaternion();
  const spin = (b, about, angle) => {
    b.parent.updateWorldMatrix(true, false);
    b.parent.getWorldQuaternion(parent);
    b.quaternion.premultiply(parent).premultiply(turn.setFromAxisAngle(about, angle)).premultiply(parent.invert());
  };
  if (thumb[0]) {
    thumb[0].parent.updateWorldMatrix(true, false);
    thumb[0].parent.getWorldQuaternion(parent);
    // Stored in the frame of the hand, so that it can be mixed between holds.
    const hand = frame(fingerDir, palmNormal);
    turn.copy(hand).multiply(curl.thumb.clone().slerp(curl.open, open)).multiply(hand.invert());
    thumb[0].quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
  }
  digits(skeleton, key).forEach((chain, f) => chain.forEach((b, j) => spin(b, axis, curl.fingers[f][j] * (1 - .9 * open))));
}
function frame(finger, palm) {
  const up = palm.clone().addScaledVector(finger, -palm.dot(finger)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(finger, up, finger.clone().cross(up)));
}

// Where a sliding hand is, in metres along the rail.
function slid(line, time) {
  const x = clamp(time / STEP, 0, line.length - 1), i = Math.min(line.length - 2, Math.floor(x));
  return line[i] + (line[i + 1] - line[i]) * (x - i);
}

// Call after evaluateLocomotionPose for the same second.
export function evaluateHandrail(skeleton, plan, seconds) {
  if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
  const { holds, key, rail } = plan, time = Math.max(0, seconds);
  let i = holds.findLastIndex(h => time >= h.from - h.move);
  if (i < 0) return { side: plan.side, hold: null, weight: 0, position: null };
  const now = holds[i], before = holds[i - 1], OUT = .85, LOOSE = .1, LIFT = .08, ROUND = .07;
  const enter = i ? 1 : smooth((time - now.from) / now.move + 1);
  const leave = holds[i + 1] ? 0 : smooth((time - now.until) / OUT);
  const weight = enter * (1 - leave);
  if (weight <= 0) return { side: plan.side, hold: null, weight: 0, position: null };
  skeleton.bones[0].updateWorldMatrix(true, true);
  const at = name => skeleton.getBoneByName(name).getWorldPosition(new Vector3());
  const from = at('upperarm_l').lerp(at('upperarm_r'), .5), shoulder = at('upperarm_' + key);
  // Between two holds the hand opens, lifts off and travels along the rail.
  const u = before ? clamp((time - now.from) / now.move + 1) : 1, s = now.line ? slid(now.line, time) : before ? before.s + (now.s - before.s) * smooth(u) : now.s;
  // From 0 on the rail to 1 back in the swinging arm.
  const away = before && u < 1 ? 0 : Math.max(clamp((now.from - time) / now.move), holds[i + 1] ? 0 : clamp((time - now.until) / OUT));
  const lifted = Math.min(u, 1 - u), risen = smooth((lifted - .06) / .3), open = Math.max(now.line ? LOOSE : 0, smooth(Math.max(lifted / .25, away / .25)));
  const mix = (a, b) => a + (b - a) * smooth(u);
  const target = grip(plan, s, from, before ? { slant: mix(before.slant, now.slant), roll: mix(before.roll, now.roll) } : now);
  const above = p => p.y - pointAt(rail, nearest(rail, p).s).y, start = above(target.wrist);
  target.wrist.addScaledVector(target.up, .055 * risen);
  if (enter < 1 && !now.line) target.wrist.addScaledVector(shoulder.clone().sub(now.shoulder), 1 - ((time - now.from) / now.move + 1) ** 3);
  if (leave > 0 && !now.line) target.wrist.addScaledVector(shoulder.clone().sub(now.shoulderAfter), smooth(2 * (time - now.until) / OUT));
  // A travelling hand keeps clear of its own shoulder, by going round and not down.
  const arch = target.wrist.clone().sub(shoulder), close = .47 * plan.length - arch.length();
  const round = arch.clone().addScaledVector(target.up, -arch.dot(target.up)), need = (close + Math.hypot(close, .06 * plan.length)) / 2;
  const push = need * Math.min(2, arch.length() / Math.max(.01, arch.dot(round.normalize())));
  if (lifted > 0) target.wrist.addScaledVector(round, risen * push / (1 + push / ROUND));
  const links = linksOf(skeleton, key), free = links.map(b => b.quaternion.clone());
  if (weight < 1) {
    // Reach from the swinging arm's own pose, and return to it.
    const loose = links.find(b => b.name === 'middle_01_' + key), palm = links[3].getWorldPosition(new Vector3());
    const point = loose.getWorldPosition(new Vector3()).sub(palm).normalize(), across = at('pinky_01_' + key).sub(at('index_01_' + key));
    const face = across.cross(point).multiplyScalar(key === 'l' ? 1 : -1).normalize();
    // Up, in beside the rail with the fingers along it, and only then down.
    const inward = smooth((away - .1) / .4), down = smooth((away - .45) / .55), rise = Math.max(0, start - above(target.wrist)), way = palm.sub(target.wrist);
    // A hand's width inside the rail while it passes.
    const past = plan.radius + 1.05 * plan.size + target.wrist.clone().sub(target.spot).dot(target.out), aside = Math.max(0, past + way.dot(target.out)) * (1 - smooth((away - .6) / .4));
    const beside = frame(target.run.clone().setY(Math.min(0, target.run.y)).normalize().addScaledVector(Y, -.55).normalize(), target.out.clone().multiplyScalar(-.6).addScaledVector(target.up, -.8));
    const turn = frame(target.fingerDir, target.palmNormal).slerp(beside, inward).slerp(frame(point, face), down);
    const shift = target.out.clone().multiplyScalar((way.dot(target.out) - aside) * inward)
      .addScaledVector(target.run, way.dot(target.run) * smooth(away)).addScaledVector(target.up, way.dot(target.up) * down);
    target.wrist.add(shift).addScaledVector(target.up, (LIFT * smooth(away / .3) + rise) * (1 - down));
    target.fingerDir.set(1, 0, 0).applyQuaternion(turn); target.palmNormal.set(0, 1, 0).applyQuaternion(turn);
  }
  const wing = before ? mix(before.wing, now.wing) : now.wing;
  let result = hold(skeleton, plan, target, wing);
  const old = (before ?? now).curl, wrap = () => bend(skeleton, plan, { thumb: old.thumb.clone().slerp(now.curl.thumb, smooth(u)), open: old.open.clone().slerp(now.curl.open, smooth(u)), fingers: now.curl.fingers.map((chain, f) => chain.map((to, j) => mix(old.fingers[f][j], to))) }, result, open);
  wrap();
  // A wrist at the end of its range lets the fingers hang: lift them over.
  const over = smooth((away - .1) / .15) * Math.max(0, ...digits(skeleton, key).map(chain => {
    const tip = chain[2].getWorldPosition(new Vector3()), beyond = tip.clone().sub(target.spot).dot(target.out);
    return smooth((beyond + plan.radius + .055) / .07) * (plan.radius + .03 - above(tip));
  }));
  if (over > 0) {
    target.wrist.addScaledVector(target.up, over);
    result = hold(skeleton, plan, target, wing);
    wrap();
  }
  if (weight < 1 / 3) links.forEach((b, j) => { const held = b.quaternion.clone(); b.quaternion.copy(free[j]).slerp(held, smooth(3 * weight)); });
  lend(skeleton, links, free);
  links[0].updateWorldMatrix(false, true);
  return { side: plan.side, hold: u === 1 && weight === 1 ? i : null, weight, position: target.spot, wrist: links[3].getWorldPosition(new Vector3()), miss: result.positionError, turned: result.orientationError, wristFlex: result.wristFlex, wristDeviation: result.wristDeviation, elbowFlex: result.elbowFlex };
}
