// What a route asks of the person who walks it, step by step: measured margins
// and the effort of the knee, each beside the reference it is held against.
// Quasi-static with the acceleration of the whole body, no muscles, no reflexes,
// and scaled to the moments measured on people (docs/walking.md).
// It reports demand. It does not say that a stair is safe.
import { resolveGravity } from './gravity.mjs';
import { Vector3 } from 'three';
import { degree, other } from './footstep-plan.mjs';
import { poseWalk } from './footstep-pose.mjs';
import { legOf } from './walker.mjs';

// Segment masses as shares of the body and where along each their centre lies
// (Winter 2009, table 4.1). The trunk runs from the hips to the neck.
const SEGMENTS = [['pelvis', 'neck_01', .497, .5], ['neck_01', 'head', .081, 1.5]];
for (const s of ['l', 'r']) SEGMENTS.push(['upperarm_' + s, 'lowerarm_' + s, .028, .436], ['lowerarm_' + s, 'hand_' + s, .022, .68],
  ['thigh_' + s, 'calf_' + s, .1, .433], ['calf_' + s, 'foot_' + s, .0465, .433], ['foot_' + s, 'ball_' + s, .0145, .5]);
// On risers of 11 and 18 cm the balance of forces alone gives 1.0 to 1.7 N·m/kg
// in the middle of a flight, and force plates 0.85 to 1.32 (Camargo 2021).
const MEASURED = .78;

export const ROUTE_REFERENCES = Object.freeze({ clearance: .02, support: .8, effort: 1, friction: .1 });

export function assessRoute(skeleton, plan, { load = 0, mass = 70, references, gravity = plan.gravity } = {}) {
  if (plan.kind === 'run') throw new RangeError('Route assessment requires a walking plan');
  if (!(mass > 0 && load >= 0)) throw RangeError('Expected a positive mass and a load of 0 or more, in kg');
  const { vector: field, earth } = resolveGravity(gravity);
  const limit = { ...ROUTE_REFERENCES, ...references }, bones = {};
  for (const [a, b] of SEGMENTS) for (const name of [a, b]) bones[name] ??= skeleton.getBoneByName(name);
  const saved = skeleton.bones.map(b => [b, b.position.clone(), b.quaternion.clone()]);
  const root = skeleton.bones[0], v = new Vector3(), w = new Vector3(), dt = .02, n = Math.ceil(plan.duration / dt) + 1;
  const frames = Array.from({ length: n }, (_, i) => {
    const time = Math.min(plan.duration, i * dt), pose = poseWalk(skeleton, plan, time, { arms: false }), centre = new Vector3();
    for (const [a, b, share, along] of SEGMENTS) {
      if (!bones[a] || !bones[b]) continue;
      bones[a].getWorldPosition(v).lerp(bones[b].getWorldPosition(w), along);
      centre.addScaledVector(v, share);
    }
    return { time, pose, centre };
  });
  for (const [b, p, q] of saved) { b.position.copy(p); b.quaternion.copy(q); }
  root.updateWorldMatrix(true, true);

  // Smooth twice before differentiating: skin and shoes damp what a rigid
  // chain of bones would pass on.
  let path = frames.map(f => f.centre);
  for (let round = 0; round < 2; round++) path = path.map((_, i) => {
    const sum = new Vector3();
    for (let k = -2; k <= 2; k++) sum.add(path[Math.min(n - 1, Math.max(0, i + k))]);
    return sum.divideScalar(5);
  });
  const { steps, ground, walker } = plan;
  const report = steps.map((step, i) => {
    const { side } = step, next = steps[i + 1], rest = step.to.rest, own = legOf(walker, side);
    const upTo = steps.slice(i + 1).find(s => s.side === side)?.lift ?? plan.duration;
    const recent = [];
    let moment = 0, bend = 0, lean = 0, slide = 0, clearance = null;
    for (let k = 1; k < n - 1; k++) {
      const { time, pose } = frames[k];
      const foot = pose.feet[side];
      if (time > step.lift && time < step.land) { if (foot.clearance !== undefined) clearance = foot.clearance; continue; }
      if (time < step.land || time > upTo) continue;
      const push = path[k + 1].clone().add(path[k - 1]).addScaledVector(path[k], -2).divideScalar(dt * dt);
      push.sub(field);
      const c = Math.cos(foot.yaw), s = Math.sin(foot.yaw), ahead = q => -q.x * s + q.z * c;
      // The floor pushes from the point where weight and speed call for it, as
      // far as the sole reaches. On two feet the weight is shared so that the
      // pressures of a landing and of a leaving foot meet in that same point.
      const size = plan.legLength / .82, { back, ball, front } = plan.soles?.[side] ?? { back: -.06 * size, ball: .125 * size, front: .19 * size };
      const tip = ball + .45 * (front - ball), first = .7 * ball;
      const body = frames[k].centre, floor = foot.ankle.y - .08 * plan.legLength, slope = earth || Math.abs(push.y) > 1e-8 ? ahead(push) / push.y : 0;
      const wanted = ahead(body.clone().sub(foot.plant.position)) - slope * (body.y - floor);
      const away = pose.feet[other(side)], leaving = time > (next?.land ?? Infinity);
      let share = 1, contact = Math.min(foot.pitch > .02 ? 0 : tip, Math.max(foot.pitch < -.02 ? ball : back, wanted));
      if (away.planted) {
        contact = leaving ? tip : first;
        const beside = ahead(away.plant.position.clone().sub(foot.plant.position)) + (leaving ? first : tip);
        share = Math.abs(beside - contact) < .05 ? .5 : Math.min(1, Math.max(0, (wanted - beside) / (contact - beside)));
      }
      const arm = foot.knee.clone().sub(foot.plant.position);
      // The calf and foot below the knee push nothing onto it.
      const M = MEASURED * share * (.94 + load / mass) * push.y * (ahead(arm) - contact - slope * (foot.knee.y - floor));
      // A muscle does not answer a single frame: the mean over a tenth of a second.
      recent.push(M);
      if (recent.length > 5) recent.shift();
      if (recent.length === 5) moment = Math.max(moment, recent.reduce((a, b) => a + b) / 5);
      if (share > .3) {
        bend = Math.max(bend, foot.kneeFlex / degree);
        lean = Math.max(lean, Math.atan2(ahead(foot.knee) - ahead(foot.ankle), foot.knee.y - foot.ankle.y) / degree + (foot.pitch + Math.atan(rest?.along ?? 0)) / degree);
        if (rest && !away.planted) {
          const normal = push.dot(rest.normal ? w.fromArray(rest.normal) : foot.normal);
          slide = Math.max(slide, Math.sqrt(Math.max(0, push.lengthSq() - normal * normal)) / (earth ? normal : Math.max(1e-8, normal)));
        }
      }
    }
    const entry = { side, kind: step.kind, time: step.land, duration: step.duration, length: step.advance,
      rise: step.rise ?? 0, support: rest?.support ?? 1, clearance, kneeFlex: bend, shinLean: lean, kneeMoment: moment, effort: moment / own.strength,
      frictionUsed: slide, frictionThere: rest?.friction ?? null };
    entry.high = [];
    const flag = (margin, value, reference, reason) => entry.high.push({ margin, value, reference, reason });
    if (entry.effort > limit.effort) flag('effort', entry.effort, limit.effort, 'The ' + side + ' knee is asked for more than its measured peak.');
    if (clearance !== null && clearance < limit.clearance && step.edge > .15) flag('clearance', clearance, limit.clearance, 'The ' + side + ' foot passes close to an edge.');
    if (entry.support < limit.support) flag('support', entry.support, limit.support, 'Part of the ' + side + ' sole has nothing under it.');
    if (bend > own.knee) flag('kneeFlex', bend, own.knee, 'The ' + side + ' knee bends further than is comfortable under load.');
    if (lean > own.ankle) flag('shinLean', lean, own.ankle, 'The ' + side + ' ankle bends further than its range.');
    if (ground && rest.friction - slide < limit.friction) flag('friction', rest.friction - slide, limit.friction, 'The ' + side + ' shoe has little grip to spare.');
    return entry;
  });
  const worst = (key, pick) => {
    const values = report.map(r => r[key]).filter(x => x !== null);
    return values.length ? pick(...values) : null;
  };
  return { steps: report, duration: plan.duration, effort: worst('effort', Math.max), kneeMoment: worst('kneeMoment', Math.max), support: worst('support', Math.min),
    clearance: worst('clearance', Math.min), high: report.flatMap((r, step) => r.high.map(h => ({ step, side: r.side, ...h }))) };
}
