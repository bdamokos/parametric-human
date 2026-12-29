// Carry a level walk over real ground. The level solver decides the rhythm,
// the roll of the foot and the bend of the knee. This layer lays each planted
// sole on what is under it, takes the swinging foot over what is in its way,
// and lets the hips follow. On a level floor it changes nothing.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { draftSole, tilt } from './ground.mjs';
import { rollPoint } from '../shared/sole-profile.mjs';

// How the hips depart from an even climb or descent, from walks on stairs and
// ramps measured with markers (docs/solvers.md). Shares of the step's height,
// `surge` of the leg.
// `full` is the riser, in metres, past which the wave hardly grows: people
// smooth out a high stair as well as a low one.
const UP = { base: 0, lift: .41, late: 0, full: .23, surge: .014 }, DOWN = { base: -.3, lift: .36, late: .17, full: .35, surge: .010 };
const sides = ['left', 'right'], up = new Vector3(0, 1, 0);

// Height, lean and gaze of the body between two double supports.
export function trend({ knots, apa }, time) {
  let i = 0;
  while (i + 2 < knots.length && knots[i + 1].time < time) ++i;
  const a = knots[i], b = knots[i + 1] ?? a, dt = b.time - a.time, t = dt ? clamp((time - a.time) / dt) : 0;
  const u = smooth(t), mix = key => (a[key] ?? 0) + ((b[key] ?? 0) - (a[key] ?? 0)) * u;
  const edge = mix('edge'), turn = 2 * Math.PI * (t + .11);
  // On stairs the leading leg pulls the body up early in the step and lets it
  // down late. The hips hurry over the new foot and then wait.
  const up = mix('up'), down = mix('down');
  const bob = (g, v) => v / (1 + v / g.full) * (g.base + g.lift * Math.sin(Math.PI * t - g.late) ** 2), wave = bob(UP, up) + bob(DOWN, down);
  const surge = 5 * (UP.surge * up * Math.sin(turn - .3) + DOWN.surge * down * Math.sin(turn + .8));
  // The trunk comes forward near footfall going up and halfway through
  // the step going down. A smaller second wave gives it a quick recovery.
  const nod = mix('nod'), phase = turn - 2 * Math.PI * mix('phase');
  const pitch = nod && Math.abs(nod) * ((nod > 0 ? 1.25 : -1) * Math.cos(phase) + .45 * Math.cos(2 * phase + 2));
  return { level: mix('level') + dt * t * (1 - t) * ((1 - t) * (a.climb ?? 0) - t * (b.climb ?? 0)) + wave,
    dip: mix('dip'), lean: mix('lean') + pitch, stair: mix('stair'), list: mix('list'), turn: mix('turn'), down,
    look: mix('look') * (apa ? smooth(time / .6) : 1), edge, ahead: mix('ahead') + surge };
}
// From the frame of a level foot to the resting plane, at yaw.
function lay(rest, yaw, [x, y, z], origin, height, out) {
  const [u, v, w] = tilt(rest.across, rest.along, [x, y, z]), c = Math.cos(yaw), s = Math.sin(yaw);
  return out.set(origin.x + u * c - w * s, height + v, origin.z + u * s + w * c);
}
const mix = (a, b, t) => a + (b - a) * t;

// How deep a loaded sole has pressed into soft ground. It gives way under
// the weight, stays down, and the toes dig in a little more at push-off.
function depth(foot, step, prev, time) {
  const { sink } = foot.plant.rest;
  if (!sink) return 0;
  const own = step && foot.side === step.side;
  let load = 1;
  if (own && time >= step.land) load = smooth((time - step.land) / (.3 * step.duration));
  else if (!own && prev && time < prev.land + .3 * prev.duration) load = smooth((time - prev.land) / (.3 * prev.duration));
  return sink * (load + .3 * smooth(-foot.pitch / .8));
}

// Move the sole up or down by what is left between its lowest point and the
// ground. Zero on any plane. Ground that towers over the resting plane is a
// riser beside the shoe and not something it stands on.
function touch(points, rest, foot, ground, height, ankle) {
  let gap = Infinity;
  const at = points.map(q => {
    const p = lay(rest, foot.yaw, rollPoint(q, foot.pitch, foot.toeBend), ankle, ankle.y, new Vector3()), h = ground.height(p.x, p.z);
    if (h - height <= .07) gap = Math.min(gap, p.y - h);
    return { p, h };
  });
  // Where a sole straddles a step edge, the contact runs along the underside
  // between two grid points as the shoe rolls off it. Find that crossing at
  // every pitch, not only once the heel is well up.
  const p = new Vector3();
  points.forEach((q, i) => {
    const a = at[i], b = at[q.behind];
    if (!b || Math.abs(a.h - b.h) < .03) return;
    const [upper, lower] = a.h > b.h ? [a, b] : [b, a];
    if (upper.h - height > .07) return;
    let on = 0, off = 1;
    for (let k = 0; k < 6; k++) {
      const u = (on + off) / 2, h = ground.height(p.lerpVectors(upper.p, lower.p, u).x, p.z);
      if (upper.h - h < .03) on = u; else off = u;
    }
    gap = Math.min(gap, p.lerpVectors(upper.p, lower.p, on).y - upper.h + .0005);
  });
  return gap === Infinity ? 0 : clamp(-gap, -.05, .05);
}

function plantFoot(leg, plan, foot, step, prev, time, { points } = leg.under) {
  const { rest, position } = foot.plant;
  const level = foot.ankle.clone().sub(position);
  // Undo the yaw: a level ankle only moves up and forwards over its plant.
  const local = [0, level.y, -level.x * Math.sin(foot.yaw) + level.z * Math.cos(foot.yaw)];
  const ankle = lay(rest, foot.yaw, local, position, rest.height, new Vector3());
  const adjust = touch(points, rest, foot, plan.ground, rest.height, ankle), sunk = depth(foot, step, prev, time);
  ankle.y += adjust - sunk;
  return { ankle, rest, offset: adjust - sunk, sunk };
}

const PARTS = 24;
// The smoothest curve that stays above a bound: least acceleration, drawn
// gently back to zero, solved by relaxation. `pull` sets how soon.
function above(need, pull, { still = false } = {}) {
  const e = need.map(v => Math.max(0, v)), n = e.length - 1;
  if (Math.max(...e) < 1e-5) return null;
  if (n < 2) return e;
  // `still`: starts and ends at zero without speed.
  if (still) e[0] = e[n] = 0;
  const at = i => i < 0 ? e[-i] : i > n ? e[2 * n - i] : e[i], bound = i => still ? need[i] : Math.max(0, need[i]);
  for (let sweep = 0; sweep < 400; sweep++) {
    let moved = 0;
    for (let i = still ? 1 : 0; i <= (still ? n - 1 : n); i++) {
      const free = (4 * (at(i - 1) + at(i + 1)) - at(i - 2) - at(i + 2)) / (6 + pull);
      const next = Math.max(bound(i), e[i] + 1.6 * (free - e[i]));
      moved = Math.max(moved, Math.abs(next - e[i]));
      e[i] = next;
    }
    if (moved < 2e-6) break;
  }
  return e;
}
function sample(e, x) {
  if (!e) return 0;
  if (e.length < 3) return Math.max(...e);
  const n = e.length - 1, i = Math.min(n - 1, Math.floor(x = Math.min(n, Math.max(0, x)))), u = x - i;
  const at = k => k < 0 ? e[-k] : k > n ? e[2 * n - k] : e[k];
  const a = (at(i + 1) - at(i - 1)) / 2, b = (at(i + 2) - at(i)) / 2;
  return mix(e[i], e[i + 1], smooth(u)) + u * (1 - u) * ((1 - u) * a - u * b);
}

// From here on a step has an edge to clear.
const EDGE = .05;

// How far a foot has travelled at a moment `t` of its swing, `s` along the way
// and `fall` from one height to the other. A foot sets off at once. Going up it
// rises first. Going down it passes over the edge early and comes down at a
// steady pace, still sinking with the hips as it lands. Off the last tread it is
// down early and then swings on low, as on the level.
export function travel(step, t, { delay = 1, off = false } = {}) {
  const { down = 0, up = 0, edge = 0 } = step;
  const u = Math.min(1, t / (1 - (off ? .08 : .29) * down)), late = delay * (.85 + .15 * up);
  // Over an edge an early foot starts from rest as well.
  const s = edge > EDGE && late < 1 ? 1 - (1 - smooth(u)) ** (1 / late) : smooth(u ** late);
  return { s, fall: mix(s, off ? smooth(t / .7) : smooth(t ** .8) - .35 * t * t * (1 - t), down) };
}

function carryFoot(foot, step, ends, extra, { back = 0 } = {}) {
  const { from, to } = step, t = foot.swing, s = foot.progress;
  const rest = { across: mix(from.rest.across, to.rest.across, s), along: mix(from.rest.along, to.rest.along, s) };
  const origin = foot.plant.position.clone(), level = foot.ankle.clone().sub(origin);
  // Toes close to a riser are first drawn back from it.
  const drawn = back * smooth(t / .22) * (1 - smooth((t - .22) / .45));
  origin.x -= Math.sin(foot.yaw) * drawn; origin.z -= Math.cos(foot.yaw) * drawn;
  // Over a real step the way over it sets the height, not the bend of a level
  // stride.
  const local = [0, foot.base + (level.y - foot.base) * (1 - .85 * step.edge), -level.x * Math.sin(foot.yaw) + level.z * Math.cos(foot.yaw)];
  const height = mix(from.rest.height, to.rest.height, foot.fall) + ends[0] * (1 - smooth(t / .35)) + ends[1] * smooth((t - .65) / .35);
  const ankle = lay(rest, foot.yaw, local, origin, height, new Vector3());
  ankle.y += extra;
  return { ankle, rest };
}

// The most a foot speeds up, slows down or turns in the air, in m/s² for a leg
// of 0.82 m. The knee follows the ankle, so more than this looks like a kick.
const KICK = 65;

// One swing. Where something is in the way the foot rises first and travels
// after. Try a few timings and keep the one that asks for the calmest lift.
function planSwing(rig, plan, step, prev, frame) {
  const { side, down = 0 } = step;
  // The first edge up gets a generous lift. After two of them the feet know.
  const fresh = step.edge * (1 - down) * (1 - Math.min(prev?.edge ?? 0, plan.steps[plan.steps.indexOf(step) - 2]?.edge ?? 0));
  const leg = rig[side], { ground } = plan, scale = rig.legLength / .82, cache = rig.contacts.get(step) ?? {}, { points } = draftSole(leg.under);
  rig.contacts.set(step, cache);
  const planted = time => plantFoot(leg, plan, frame(time).feet[side], step, prev, time), span = (step.land - step.lift) / PARTS;
  const ends = [step.lift, step.land].map(time => planted(time).offset), clear = (.013 + (.02 - .012 * down) * step.edge + .075 * fresh) * scale, wide = (.018 - .012 * down) * scale;
  const deep = Math.max(step.from.rest.sink, step.to.rest.sink), p = new Vector3();
  const hips = [], swings = Array.from({ length: PARTS + 1 }, (_, i) => {
    if (!i || i === PARTS) return null;
    const { p, feet, center } = frame(mix(step.lift, step.land, i / PARTS)), foot = feet[side];
    hips[i] = center.clone().add(foot.hip);
    hips[i].x -= Math.sin(p.yaw) * p.ground.ahead; hips[i].z += Math.cos(p.yaw) * p.ground.ahead;
    hips[i].y += p.ground.level - p.ground.dip;
    return foot;
  });
  // The ground on either side: the foot takes off and lands at the speed it has there.
  const [before, after] = [[-1, 0], [0, 1]].map((at, i) => at.map(k => planted((i ? step.land : step.lift) + k * span).ankle));
  const heel = foot => foot.ankle.clone().sub(foot.plant.position);
  let best;
  // Off the last tread, unless the foot comes down right beside it.
  const low = Math.abs(step.ledge ?? 0) < .01, ways = (step.edge > EDGE ? [1, 1.25, 1.5, 1.8, 2.2, 3, 4, 5.5, .85, .7, .5] : [1]).flatMap(delay => (low ? [true, false] : [false]).flatMap(off => (step.up > .05 ? [0, .03, .06] : [0]).map(back => ({ delay, off, back }))));
  for (const way of ways) {
    const { delay } = way, ankles = [];
    const need = swings.map((foot, i) => {
      if (!foot) return 0;
      const t = i / PARTS, { s, fall } = travel(step, t, way), yaw = mix(step.from.yaw, step.to.yaw, s), local = heel(foot);
      const turned = new Vector3(0, local.y, -local.x * Math.sin(foot.yaw) + local.z * Math.cos(foot.yaw));
      const moved = { ...foot, yaw, progress: s, fall, plant: { position: step.arc(s) } };
      moved.ankle = new Vector3(-Math.sin(yaw) * turned.z, turned.y, Math.cos(yaw) * turned.z).add(moved.plant.position);
      const { ankle, rest } = carryFoot(moved, step, ends, 0, way);
      ankles[i] = ankle;
      const open = smooth(Math.min(t, 1 - t) / (.22 + Math.min(.2, 1.3 * deep))), margin = mix(-deep - .004, clear, open);
      const room = wide * smooth(Math.min(t, 1 - t) / .5), dx = -Math.sin(yaw) * room, dz = Math.cos(yaw) * room;
      let lift = -Infinity;
      for (const q of points) {
        lay(rest, yaw, rollPoint(q, foot.pitch, foot.toeBend), ankle, ankle.y, p);
        const h = Math.max(ground.height(p.x, p.z), ground.height(p.x + dx, p.z + dz), ground.height(p.x - dx, p.z - dz));
        lift = Math.max(lift, h + margin - p.y);
      }
      return lift;
    });
    const lifts = above(need, mix(1e-3, .05, down), { still: true });
    let effort = (delay < 1 ? .02 : .002) * (delay - 1) ** 2 + .2 * way.back ** 2, clearance = Infinity;
    // A foot that must be high at once, or until the last moment, jerks the knee.
    if (lifts) effort += 4 * (lifts[1] ** 2 + lifts[PARTS - 1] ** 2);
    if (lifts) for (let i = 1; i < PARTS; i++) effort += (lifts[i - 1] - 2 * lifts[i] + lifts[i + 1]) ** 2 + 2e-3 * lifts[i] ** 2;
    // Nor does it fold up as far as it can.
    ankles.forEach((ankle, i) => { effort += .1 * Math.max(0, folded(leg, hips[i].distanceTo(ankle) - (lifts?.[i] ?? 0)) - 100 * degree) ** 2; });
    // The shin of a foot on its way up does not swing back to the horizontal.
    if (step.up) ankles.forEach((ankle, i) => { effort += .4 * step.up * Math.max(0, shinBack(leg, hips[i], ankle, lifts?.[i] ?? 0, step) - SHIN) ** 2; });
    need.forEach((v, i) => { if (i > .22 * PARTS && i < .78 * PARTS) clearance = Math.min(clearance, clear + (lifts?.[i] ?? 0) - v); });
    const path = [...before, ...ankles.slice(1).map((ankle, i) => ankle.clone().setY(ankle.y + (lifts?.[i + 1] ?? 0))), ...after];
    const hardest = Math.max(...path.slice(2).map((a, i) => a.clone().add(path[i]).addScaledVector(path[i + 1], -2).length())) / span ** 2;
    // A way that kicks is only taken when every other one kicks harder.
    const kick = Math.max(0, hardest / scale - KICK);
    if (!best || kick < best.kick || kick === best.kick && effort < best.effort) best = { effort, kick, way, lifts, clearance };
  }
  cache.way = best.way;
  cache.over = { ends, lifts: best.lifts, clearance: best.clearance };
}

// How far a knee bends over a distance from hip to ankle, in radians.
const folded = ({ a, b }, d) => Math.acos(clamp((d * d - a * a - b * b) / (2 * a * b), -1, 1));

// How far a shin points backwards from hanging down, in radians.
const SHIN = 60 * degree;
function shinBack(leg, hip, ankle, lift, { to }) {
  const ahead = (ankle.z - hip.z) * Math.cos(to.yaw) - (ankle.x - hip.x) * Math.sin(to.yaw), down = hip.y - ankle.y - lift, d = Math.hypot(ahead, down);
  const thigh = Math.atan2(ahead, down) + Math.acos(clamp((leg.a ** 2 + d * d - leg.b ** 2) / (2 * leg.a * d), -1, 1));
  return folded(leg, d) - thigh;
}

// Highest hips a leg allows at a given bend of the knee.
function reachOver(leg, foot, center, bend) {
  const dx = center.x + foot.hip.x - foot.ankle.x, dz = center.z + foot.hip.z - foot.ankle.z;
  const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(bend * degree);
  return foot.ankle.y + Math.sqrt(Math.max(1e-6, reach - dx * dx - dz * dz)) - foot.hip.y;
}

function place(rig, plan, { p, feet, center }, soleOf = leg => leg.under) {
  const { step, prev, time } = p;
  center.y += p.ground.level - p.ground.dip;
  center.x -= Math.sin(p.yaw) * p.ground.ahead;
  center.z += Math.cos(p.yaw) * p.ground.ahead;
  for (const side of sides) {
    const foot = feet[side], over = !foot.planted && rig.contacts.get(step).over;
    const placed = over ? carryFoot(foot, step, over.ends, sample(over.lifts, foot.swing * PARTS), rig.contacts.get(step).way) : plantFoot(rig[side], plan, foot, step, prev, time, soleOf(rig[side]));
    const { rest } = placed;
    foot.ankle.copy(placed.ankle);
    foot.sunk = placed.sunk ?? 0;
    if (over) foot.clearance = over.clearance;
    foot.normal = new Vector3(-rest.across, 1, -rest.along).normalize();
    foot.lay = new Quaternion().setFromUnitVectors(up, foot.normal);
  }
}
// `leaving` is how much more a leg bends as its foot leaves the ground. On the
// way up it pushes the body on to the next tread and stays nearly straight.
const excess = (rig, { p, feet, center }, bend, leaving = 0) => center.y - Math.min(...sides.map(side => {
  const { step } = p, off = leaving && step?.side === side && step.kind === 'walk' ? mix(1, .25, step.up) * smooth((p.time - step.lift) / .16 + 1) * (1 - smooth((p.time - step.lift) / .2)) : 0;
  return reachOver(rig[side], feet[side], center, bend + leaving * off);
}));

// Look over the whole route once: how each foot swings, then how far the hips
// must come down for both legs to reach, as one calm curve.
const TICK = .02;
function prepare(rig, plan, frame) {
  plan.steps.forEach((step, i) => planSwing(rig, plan, step, plan.steps[i - 1], frame));
  const need = [];
  for (let i = 0; i <= Math.ceil(plan.duration / TICK); i++) {
    const f = frame(Math.min(plan.duration, i * TICK));
    place(rig, plan, f, leg => draftSole(leg.under));
    // On the way down leave the reaching knee bent through contact. A
    // nearly straight knee can reverse direction in a frame as the foot lands.
    const { edge, down } = f.p.ground;
    need.push(excess(rig, f, 4 + 8 * edge + 5 * smooth(down / .15), 35));
  }
  rig.ready = { drop: above(need, 3e-4) };
}

export function readyGround(rig, plan, frame) {
  if (!rig.ready) prepare(rig, plan, frame);
}
export function groundFeet(rig, plan, frame) {
  place(rig, plan, frame);
  frame.center.y -= sample(rig.ready.drop, frame.p.time / TICK);
  // Between two samples a leg may still come up short by a hair.
  frame.center.y -= Math.max(0, excess(rig, frame, 1));
}
