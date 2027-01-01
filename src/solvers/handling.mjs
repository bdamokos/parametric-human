// One or two hands and a thing that goes with them. The thing has a course of
// its own through `legs`, each in the space of a joint. A hand that holds it goes
// where the thing and its moving parts take the grip. So one hand can pass the
// thing to the other and both can hold it, and it never jumps.
// Metres at the size of the base and seconds.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { handSkin } from '../shared/hand-contact.mjs';
import { made } from '../shared/pose-grid.mjs';
import { clamp, DEG, ease, facing, vec } from './habit-body.mjs';
import { reachFor } from './habit-carry.mjs';

const STEP = 1 / 30, WIDELY = 4, LATE = .15, sides = ['l', 'r'], one = new Vector3(1, 1, 1);
export const rigid = (p, q) => new Matrix4().compose(p, q, one);
export const parts = m => { const p = vec(), q = new Quaternion(); m.decompose(p, q, vec()); return { p, q }; };
// A turn about a line through a point.
export const about = (point, axis, angle) => { const q = new Quaternion().setFromAxisAngle(axis, angle); return rigid(point.clone().sub(point.clone().applyQuaternion(q)), q); };
const between = (a, b, w) => { const x = parts(a), y = parts(b); return rigid(x.p.lerp(y.p, w), x.q.slerp(y.q, w)); };
// A value that rests at every [second, value] and goes evenly from one to the
// next. A third number says how long it takes to get there.
export const keyed = keys => t => {
  let x = keys[0][1];
  for (const [at, to, seconds] of keys.slice(1)) x += (to - x) * ease(t, at - seconds, at);
  return x;
};
const jerk = u => ease(u, 0, 1);
// A smooth way through places [point, turn] that are known at even steps: that of row `j` in
// `all`, `x` steps from the first.
export function smoothly(all, j, x, position, quaternion) {
  const k = Math.floor(x), u = x - k, own = all[clamp(k, 0, all.length - 1)][j][1];
  position.set(0, 0, 0);
  quaternion?.set(0, 0, 0, 0);
  [-u * (1 - u) ** 2, 2 - 5 * u * u + 3 * u ** 3, u * (1 + 4 * u - 3 * u * u), -u * u * (1 - u)].forEach((w, n) => {
    const [p, q] = all[clamp(k + n - 1, 0, all.length - 1)][j], s = quaternion && q.dot(own) < 0 ? -w : w;
    position.addScaledVector(p, w / 2);
    quaternion?.set(quaternion.x + s * q.x, quaternion.y + s * q.y, quaternion.z + s * q.z, quaternion.w + s * q.w);
  });
  quaternion?.normalize();
}

// The hand's place in the space of a joint from one of the thing there.
const specOf = (frame, m) => { const { p, q } = parts(m); return { frame, position: p.toArray(), quaternion: q.toArray() }; };

const WIDE = 70, TURNS = Array.from({ length: 23 }, (_, i) => 10 * i - 110);
// The turn of a hand about the axis of its pinch that is easiest for the arm.
// `grip(turn)` is the hand in the space of the thing, `at` the thing in that of `frame`.
// Nothing that costs `enough` is of use: then that is the cost, without a turn.
export function easiest(human, { side, frame, at, grip, turns, enough = Infinity }) {
  let best = { cost: enough }, settled = false;
  // The turn itself costs, and the arm only adds to it: the small turns come first and may
  // leave the wide ones without a chance. Of two that cost the same the first counts.
  for (const [i, turn] of [...turns.entries()].sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]))) {
    const own = (turn / WIDE) ** 2;
    if (own > best.cost) break;
    const { p, q } = parts(at.clone().multiply(grip(turn))), { arm, cost } = reachFor(human, side, frame, p, q, own, settled);
    settled = true;
    if (cost < best.cost || cost === best.cost && i < best.i) best = { i, turn, cost, arm };
  }
  return best;
}

// Look for the best place of a thing around a first guess: six numbers, the
// place in metres from a joint and the turns about x, y and z in degrees, both in
// the figure's directions. `cost` also gets the least so far and may stop adding up beyond that.
// In short steps. `cost` may be a generator too.
export function* seeking(human, frame, guess, cost, { steps = [.03, .03, .03, 12, 12, 12], rounds = 4 } = {}) {
  const joint = human.bones[frame], turn = joint.getWorldQuaternion(new Quaternion()).invert().multiply(facing(human, frame));
  const at = x => {
    const [a, b, c] = x.slice(3).map(v => v * DEG), q = new Quaternion().setFromAxisAngle(vec(0, 1, 0), b).multiply(new Quaternion().setFromAxisAngle(vec(1, 0, 0), a)).multiply(new Quaternion().setFromAxisAngle(vec(0, 0, 1), c));
    return rigid(vec(x[0], x[1], x[2]).applyQuaternion(turn), turn.clone().multiply(q));
  };
  let x = guess.slice(), best = yield* made(cost(at(x), x, Infinity));
  for (let round = 0, size = 1; round < rounds; size /= 2, round++) for (let again = true, n = 0; again && n < 6; n++) {
    again = false;
    for (const [k, step] of steps.entries()) if (step) for (const way of [step, -step]) {
      yield;
      const next = x.slice();
      next[k] += way * size;
      const now = yield* made(cost(at(next), next, best));
      if (now < best - 1e-3) { best = now; x = next; again = true; break; }
    }
  }
  return { at: at(x), x, cost: best };
}

// `legs` say where the thing is: { frame, at(t), from, to }. Where two overlap in
// time the thing goes over from the first to the second. `holds` say which hand has it:
// { side, from, to, grip(t, turn), digits, way, reach, leave }, the hand in the space of
// the thing, or with `free(t, turn)` instead one that goes its own way as seen from the chest.
// The fingers may turn about the thing by an angle in degrees that is found
// here, from zero where `firm` says so, a number of seconds, and seldom by more than
// `wide`. `way` points back out of the grip as seen from the hand. With `reach` the hand
// comes from where the pose has it, with `leave` it goes back there. Without, it goes over
// into the next hold of the same hand, and with `drop` it stops where it let go while the
// thing goes on. `until` lets the thing follow the hand longer than
// the hand follows the thing, and `towards` is where the elbow has to be at last, seen
// from the chest: { elbow, over: [from, to] }. `body(t, entry)` moves head and trunk along and
// `thing.show(matrix, t)` draws the thing.
// `push(local)` tells how far the thing has to go to be clear of the body: `local` is
// where it is, seen from each joint, and the answer is in the space of the chest.
// In short steps, which leave the figure in any pose.
export function* planningHandling({ human, touch, under }, { thing, legs, holds, push, body = (_t, entry) => entry, from, to }) {
  const { bones } = human, frames = [...new Set([...legs.map(leg => leg.frame), 'spine_03'])], main = legs[0].frame, plans = [];
  const stands = t => body(t, under(t)), count = Math.ceil((to - from) / STEP) + 1, samples = [], moment = i => from + i * STEP;
  const own = sides.map(side => holds.filter(hold => hold.side === side).sort((a, b) => a.from - b.from));
  for (const list of own) list.forEach((hold, i) => { hold.next = !hold.leave && list[i + 1] || null; if (hold.next) hold.next.before = hold; });
  const handAt = (hold, local, t, turn) => hold.free ? hold.free(t, turn) : local.spine_03.clone().multiply(hold.grip(t, turn));
  const course = t => {
    let at = null, shares = {};
    for (const [i, leg] of legs.entries()) {
      if (t < leg.from && i) break;
      const here = bones[leg.frame].matrixWorld.clone().multiply(leg.at(t)), w = i ? ease(t, leg.from, legs[i - 1].to) : 1;
      at = at && w < 1 ? between(at, here, w) : here;
      shares = Object.fromEntries(Object.entries(shares).map(([name, x]) => [name, x * (1 - w)]));
      shares[leg.frame] = (shares[leg.frame] ?? 0) + w;
    }
    return { at, shares };
  };
  // The joints at every fourth step, and a smooth way for them in between.
  const joints = human.skeleton.bones.concat(human.root), frozen = [];
  for (let k = 0; k <= Math.ceil((count - 1) / WIDELY); k++) {
    yield;
    human.poseJoints(stands(moment(WIDELY * k)));
    frozen.push(joints.map(({ position, quaternion, scale }) => [position.clone(), quaternion.clone(), scale.clone()]));
  }
  const again = i => {
    joints.forEach((joint, j) => {
      smoothly(frozen, j, i / WIDELY, joint.position, joint.quaternion);
      joint.scale.copy(frozen[0][j][2]);
    });
    bones.pelvis.updateWorldMatrix(true, true);
  };
  // Where hands and thing are at even steps, seen from every joint that they ride on.
  for (let i = 0; i < count; i++) {
    yield;
    again(i);
    const { at, shares } = course(moment(i)), to = bones.spine_03.matrixWorld.clone().invert();
    samples.push({ shares, local: Object.fromEntries(frames.map(name => [name, bones[name].matrixWorld.clone().invert().multiply(at)])), chest: Object.fromEntries(frames.map(name => [name, to.clone().multiply(bones[name].matrixWorld)])) });
  }
  // The way as a rubber band: pushed out where it would cut through the body, drawn
  // smooth in between, and fast at both ends.
  if (push) {
    const off = samples.map(() => vec()), moved = ({ chest, local }, by) => Object.fromEntries(frames.map(name => { const own = parts(chest[name]), back = by.clone().applyQuaternion(own.q.invert()); return [name, new Matrix4().makeTranslation(back.x, back.y, back.z).multiply(local[name])]; }));
    for (let pass = 0; pass < 14; pass++) {
      for (const [i, sample] of samples.entries()) {
        if (!(i % 8)) yield;
        const by = push(moved(sample, off[i]));
        if (by) off[i].add(by.multiplyScalar(Math.min(1, 8 * i / count, 8 * (count - 1 - i) / count)));
      }
      for (let k = 0; k < 2; k++) off.map((o, i) => i && i < count - 1 ? o.clone().multiplyScalar(2).add(off[i - 1]).add(off[i + 1]).multiplyScalar(.25) : vec()).forEach((o, i) => off[i].copy(o));
    }
    samples.forEach((sample, i) => { sample.off = off[i]; sample.local = moved(sample, off[i]); });
  }
  for (let i = 0; i < count; i++) {
    yield;
    const t = moment(i), { local } = samples[i];
    again(i);
    const hands = {}, options = {};
    for (const hold of holds) if (t >= (hold.before?.to ?? hold.from) - 2 * STEP && t <= (hold.drop ? hold.to + LATE : hold.next?.from ?? hold.to) + 2 * STEP) {
      const tried = [];
      // A look at every third moment is enough for a slow turn.
      if (!(i % 3)) for (const turn of hold.firm !== undefined && t < hold.from + hold.firm ? [0] : TURNS) {
        yield;
        const { p, q } = parts(handAt(hold, local, t, turn)), { arm, cost } = reachFor(human, hold.side, 'spine_03', p, q, (turn / (hold.wide ?? WIDE)) ** 2, true);
        tried.push({ turn, cost, elbow: bones.spine_03.worldToLocal(arm.elbow.clone()) });
      }
      options[holds.indexOf(hold)] = tried;
    }
    Object.assign(samples[i], { hands, options });
  }
  // The turns of the fingers that keep the arm at ease all the way, without haste.
  const turned = holds.map((_, k) => {
    let routes = null;
    samples.forEach(({ options }, i) => {
      if (!options[k]?.length) return;
      routes = options[k].map(one => {
        const from = routes?.reduce((best, way) => { const cost = way.cost + ((one.turn - way.one.turn) / 14) ** 2 + (one.elbow.distanceTo(way.one.elbow) / .035) ** 2; return !best || cost < best.cost ? { cost, way } : best; }, null);
        return { one, cost: (from?.cost ?? 0) + one.cost, list: [...from?.way.list ?? [], [moment(i), one.turn]] };
      });
    });
    const list = routes.reduce((a, b) => b.cost < a.cost ? b : a).list;
    // Averaged over a third of a second.
    const line = t => { const j = list.findIndex(([at]) => at > t); if (j < 0) return list.at(-1)[1]; if (!j) return list[0][1]; const [a, x] = list[j - 1], [b, y] = list[j]; return x + (y - x) * (t - a) / (b - a); };
    const firm = holds[k].firm === undefined ? null : holds[k].from + holds[k].firm;
    return t => { let sum = 0; for (let j = -4; j <= 4; j++) sum += (5 - Math.abs(j)) * line(t + j / 24); return firm !== null && t < firm + .25 ? sum / 25 * ease(t, firm - .15, firm + .25) : sum / 25; };
  });
  const gripped = (hold, t) => (hold.free ?? hold.grip)(t, turned[holds.indexOf(hold)](t));
  for (const [i, { hands, options }] of samples.entries()) {
    yield;
    const t = moment(i);
    again(i);
    for (const k of Object.keys(options)) {
      const hold = holds[k], { p, q } = parts(hold.free ? gripped(hold, t) : samples[i].local.spine_03.clone().multiply(gripped(hold, t))), { arm, cost } = reachFor(human, hold.side, 'spine_03', p, q, 0, true);
      hands[k] = { elbow: bones.spine_03.worldToLocal(arm.elbow.clone()).toArray(), short: arm.positionError / human.root.scale.x, cost, arm };
    }
    delete samples[i].options;
  }
  // An elbow that changes its mind does so slowly.
  for (const k of holds.keys()) {
    const raw = samples.map(({ hands }) => hands[k]?.elbow);
    samples.forEach(({ hands }, i) => { if (!hands[k]) return; const near = raw.slice(Math.max(0, i - 6), i + 7).filter(Boolean); const w = holds[k].towards ? ease(moment(i), ...holds[k].towards.over) : 0; hands[k].elbow = [0, 1, 2].map(c => near.reduce((sum, e) => sum + e[c], 0) / near.length * (1 - w) + (w && w * holds[k].towards.elbow[c])); });
  }

  const seen = t => { const x = clamp((t - from) / STEP, 0, count - 1), i = Math.min(count - 2, Math.floor(x)); return [samples[i], samples[i + 1], x - i]; };
  // The thing at a moment as seen from each joint, with the share of that joint.
  const riding = t => {
    const [a, b, u] = seen(t);
    return frames.map(frame => [frame, between(a.local[frame], b.local[frame], u), (a.shares[frame] ?? 0) * (1 - u) + (b.shares[frame] ?? 0) * u]).filter(([, , w]) => w > 1e-6);
  };
  const holding = (hold, t, back = 0, digits = hold.digits) => {
    const [a, b, u] = seen(t), k = holds.indexOf(hold), [e, f] = [a.hands[k] ?? b.hands[k], b.hands[k] ?? a.hands[k]], grip = gripped(hold, t).multiply(new Matrix4().makeTranslation(...hold.way.map(x => x * back)));
    const rides = (hold.free ? [['spine_03', new Matrix4(), 1]] : riding(t)).map(([frame, at, w]) => ({ ...specOf(frame, at.multiply(grip)), weight: w })), [first] = rides.slice().sort((x, y) => y.weight - x.weight);
    return { ...first, ...(rides.length > 1 && { rides }), digits: Array.from(digits), weight: 1, fixed: true, ...(e && { elbow: e.elbow.map((x, c) => x + (f.elbow[c] - x) * u) }) };
  };
  // Fingers that let go open a little.
  const opened = Object.fromEntries(sides.map(side => { const { model } = handSkin(human.skeleton, side === 'l' ? 'left' : 'right'); return [side, anglesOf(model, HANDSHAPES.open.angles)]; }));
  const loosen = (digits, side, share) => digits.map((x, i) => x + share * (opened[side][i] - x));
  function change(hold, t) {
    const { next, side } = hold, u = clamp((t - hold.to) / (next.from - hold.to)), far = next.lift ?? .03, off = jerk(clamp(1.7 * u)), on = 1 - jerk(clamp(1.7 * u - .7)), open = next.open ?? .35;
    const old = holding(hold, hold.drop ? hold.to + LATE * (1 - Math.exp((hold.to - t) / LATE)) : t, far * off, loosen(hold.digits, side, open * off));
    return u <= 0 ? old : { ...holding(next, t, far * on, loosen(next.digits, side, open * on)), weight: Math.max(1e-4, jerk(u)), under: old };
  }

  const pose = (t, entry = under(t)) => {
    let out = body(t, entry);
    own.forEach((list, k) => {
      const name = 'hand_' + sides[k], hold = list.find(hold => hold.ready && t >= hold.from && t < (hold.next?.from ?? hold.to + 1e-9));
      if (hold) out = { ...out, hands: { ...out.hands, [name]: hold.next && t > hold.to ? change(hold, t) : holding(hold, t) } };
      else for (const { plan, side, first, last } of plans) if (side === sides[k] && t >= first && t <= last) out = plan.pose(t, out);
    });
    return out;
  };
  const tracks = [];
  // Fingers that hold cloth are in it. The way round the body comes in with the distance from there.
  // Nothing is dented by the grip itself, so the ways do not dent it either.
  const gently = track => { for (const key of track.keys) delete key.dent; track.detour?.forEach(nodes => nodes?.forEach((node, i) => { const u = Math.min(1, (nodes.length - i - .4) / 3); nodes[i] = node.map(x => x * u * u * (3 - 2 * u)); })); };
  // The ways to the thing and back, round the body, one after the other.
  for (const hold of [...holds].sort((a, b) => a.from - b.from)) {
    const hand = hold.side === 'l' ? 'left' : 'right', base = { hand, using: { patch: 'index.tip', approach: hold.approach ?? .03 }, nod: null };
    const placed = t => { const { rides: _, weight: __, ...spec } = holding(hold, t); return { ...spec, way: vec(hold.way).normalize().applyQuaternion(new Quaternion(...spec.quaternion)).toArray(), hair: false, alone: true }; };
    if (hold.reach) {
      const plan = yield* touch.planning({ ...base, start: hold.from - hold.reach, reach: hold.reach, hold: .1, leave: 0, place: placed(hold.from) }, { pose });
      plan.tracks.forEach(gently);
      plans.push({ plan, side: hold.side, first: hold.from - hold.reach, last: hold.from });
      tracks.push(...plan.tracks);
    }
    hold.ready = true;
    if (hold.leave) {
      const plan = yield* touch.planning({ ...base, start: hold.to - .1, reach: 0, hold: .1, leave: hold.leave, place: placed(hold.to) }, { pose });
      plan.tracks.forEach(gently);
      plans.push({ plan, side: hold.side, first: hold.to, last: hold.to + hold.leave });
      tracks.push(...plan.tracks);
    }
  }

  // The thing on its course. Where an arm falls short it stays in the hand.
  const place = (into = new Matrix4()) => t => {
    const rides = riding(t);
    let at = null, sum = 0;
    for (const [frame, local, w] of rides) { const here = bones[frame].matrixWorld.clone().multiply(local); sum += w; at = at ? mixed(at, here, w / sum) : here; }
    const wants = holds.filter(hold => hold.grip && hold.ready && t >= hold.from && t <= (hold.until ?? hold.to)).map(hold => ({ hold, w: Math.min(1, (t - hold.from) / .12, hold.leave || hold.next ? (hold.to - t) / .12 : 1) })).filter(({ w }) => w > 0), all = wants.reduce((s, { w }) => s + w, 0);
    let held = null, got = 0;
    for (const { hold, w } of wants) { const here = bones['hand_' + hold.side].matrixWorld.clone().multiply(gripped(hold, t).invert()); got += w; held = held ? mixed(held, here, w / got) : here; }
    return into.copy(held ? mixed(at, held, Math.min(1, all)) : at);
  };
  const where = place();
  return {
    pose, tracks, samples, turned, holds, legs, where,
    carry(t) { if (t < legs[0].loose || t > (legs.at(-1).lost ?? Infinity)) thing.wear(t); else thing.show(where(t), t); },
    main,
  };
}
// The same between two places with a scale.
function mixed(a, b, w) {
  const p = vec(), q = new Quaternion(), s = vec(), p2 = vec(), q2 = new Quaternion(), s2 = vec();
  a.decompose(p, q, s);
  b.decompose(p2, q2, s2);
  return new Matrix4().compose(p.lerp(p2, w), q.slerp(q2, w), s);
}
