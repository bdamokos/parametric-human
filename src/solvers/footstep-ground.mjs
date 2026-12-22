// Carry a level walk over real ground. The level solver decides the rhythm,
// the roll of the foot and the bend of the knee. This layer lays each planted
// sole on what is under it, takes the swinging foot over what is in its way,
// and lets the hips follow. On a level floor it changes nothing.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { tilt } from './ground.mjs';
import { rollPoint } from './sole-profile.mjs';

const sides = ['left', 'right'], up = new Vector3(0, 1, 0);

// Height, lean and gaze of the body between two double supports.
export function trend({ knots, apa }, time) {
  let i = 0;
  while (i + 2 < knots.length && knots[i + 1].time < time) ++i;
  const a = knots[i], b = knots[i + 1] ?? a, dt = b.time - a.time, t = dt ? clamp((time - a.time) / dt) : 0;
  const u = smooth(t), mix = key => (a[key] ?? 0) + ((b[key] ?? 0) - (a[key] ?? 0)) * u;
  return { level: mix('level') + dt * t * (1 - t) * ((1 - t) * (a.climb ?? 0) - t * (b.climb ?? 0)), dip: mix('dip'), lean: mix('lean'), look: mix('look') };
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
  const p = new Vector3();
  for (const q of points) {
    const local = rollPoint(q, foot.pitch, foot.toeBend);
    lay(rest, foot.yaw, local, ankle, ankle.y, p);
    const h = ground.height(p.x, p.z);
    if (h - height > .07) continue;
    gap = Math.min(gap, p.y - h);
  }
  return gap === Infinity ? 0 : clamp(-gap, -.05, .05);
}

function plantFoot(leg, plan, foot, step, prev, time) {
  const { rest, position } = foot.plant;
  const level = foot.ankle.clone().sub(position);
  // Undo the yaw: a level ankle only moves up and forwards over its plant.
  const local = [0, level.y, -level.x * Math.sin(foot.yaw) + level.z * Math.cos(foot.yaw)];
  const ankle = lay(rest, foot.yaw, local, position, rest.height, new Vector3());
  const adjust = touch(leg.under.points, rest, foot, plan.ground, rest.height, ankle), sunk = depth(foot, step, prev, time);
  ankle.y += adjust - sunk;
  return { ankle, rest, offset: adjust - sunk, sunk };
}

const PARTS = 24;
// The smoothest lift that keeps the whole sole clear of the ground: least
// acceleration under a lower bound, solved by relaxation.
function clearing(need) {
  const e = need.map(v => Math.max(0, v)), n = e.length - 1;
  if (Math.max(...e) < 1e-5) return null;
  e[0] = e[n] = 0;
  const at = i => i < 0 ? e[-i] : i > n ? e[2 * n - i] : e[i];
  for (let sweep = 0; sweep < 500; sweep++) for (let i = 1; i < n; i++) {
    const free = (4 * (at(i - 1) + at(i + 1)) - at(i - 2) - at(i + 2)) / 6;
    e[i] = Math.max(need[i], e[i] + 1.5 * (free - e[i]));
  }
  return e;
}
function sampleLift(e, t) {
  if (!e) return 0;
  const n = e.length - 1, x = clamp(t) * n, i = Math.min(n - 1, Math.floor(x)), u = x - i;
  const at = k => k < 0 ? e[-k] : k > n ? e[2 * n - k] : e[k];
  const a = (at(i + 1) - at(i - 1)) / 2, b = (at(i + 2) - at(i)) / 2;
  return mix(e[i], e[i + 1], smooth(u)) + u * (1 - u) * ((1 - u) * a - u * b);
}

function carryFoot(foot, step, ends, extra) {
  const { from, to } = step, t = foot.swing, s = foot.progress;
  const rest = { across: mix(from.rest.across, to.rest.across, s), along: mix(from.rest.along, to.rest.along, s) };
  const origin = foot.plant.position, level = foot.ankle.clone().sub(origin);
  const local = [0, level.y, -level.x * Math.sin(foot.yaw) + level.z * Math.cos(foot.yaw)];
  const height = mix(from.rest.height, to.rest.height, s) + ends[0] * (1 - smooth(t / .35)) + ends[1] * smooth((t - .65) / .35);
  const ankle = lay(rest, foot.yaw, local, origin, height, new Vector3());
  ankle.y += extra;
  return { ankle, rest };
}

function route(rig, plan, step, prev, sample) {
  const cache = rig.contacts.get(step) ?? {};
  rig.contacts.set(step, cache);
  if (cache.over) return cache.over;
  const { side } = step, leg = rig[side], { ground } = plan, scale = rig.legLength / .82;
  const settle = time => plantFoot(leg, plan, sample(time).feet[side], step, prev, time).offset;
  const ends = [settle(step.lift), settle(step.land)];
  const edge = clamp(Math.abs(step.ledge) / (.2 * rig.legLength)), clear = (.018 + .02 * edge) * scale, wide = .02 * scale;
  const deep = Math.max(step.from.rest.sink, step.to.rest.sink), need = [], p = new Vector3();
  let least = Infinity;
  for (let i = 0; i <= PARTS; i++) {
    const t = i / PARTS;
    if (!i || i === PARTS) { need.push(0); continue; }
    const { feet } = sample(mix(step.lift, step.land, t)), foot = feet[side];
    const { ankle, rest } = carryFoot(foot, step, ends, 0);
    const open = smooth(Math.min(t, 1 - t) / .22), margin = mix(-deep - .004, clear, open);
    let lift = -Infinity;
    for (const q of leg.under.points) {
      lay(rest, foot.yaw, rollPoint(q, foot.pitch, foot.toeBend), ankle, ankle.y, p);
      const dx = -Math.sin(foot.yaw) * wide * open, dz = Math.cos(foot.yaw) * wide * open;
      const h = Math.max(ground.height(p.x, p.z), ground.height(p.x + dx, p.z + dz), ground.height(p.x - dx, p.z - dz));
      lift = Math.max(lift, h + margin - p.y);
    }
    need.push(lift);
    if (t > .2 && t < .8) least = Math.min(least, margin - lift);
  }
  const lifts = clearing(need);
  let gap = Infinity;
  need.forEach((v, i) => {
    const t = i / PARTS;
    if (t > .2 && t < .8) gap = Math.min(gap, clear + (lifts?.[i] ?? 0) - v);
  });
  return cache.over = { ends, lifts, clearance: gap };
}

// Highest hips a leg allows at a given bend of the knee.
function reachOver(leg, foot, center, bend) {
  const dx = center.x + foot.hip.x - foot.ankle.x, dz = center.z + foot.hip.z - foot.ankle.z;
  const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(bend * degree);
  return foot.ankle.y + Math.sqrt(Math.max(1e-6, reach - dx * dx - dz * dz)) - foot.hip.y;
}
const lower = (a, b, width) => {
  const h = Math.max(0, width - Math.abs(a - b));
  return Math.min(a, b) - h * h / (4 * width);
};

export function groundFeet(rig, plan, frame, sample) {
  const { p, feet, center } = frame, { step, prev, time } = p;
  const { level, dip } = p.ground;
  center.y += level - dip;
  for (const side of sides) {
    const foot = feet[side], leg = rig[side];
    let placed;
    if (foot.planted) placed = plantFoot(leg, plan, foot, step, prev, time);
    else {
      const over = route(rig, plan, step, prev, sample);
      placed = carryFoot(foot, step, over.ends, sampleLift(over.lifts, foot.swing));
      foot.clearance = over.clearance;
    }
    const { rest } = placed;
    foot.ankle.copy(placed.ankle);
    foot.sunk = placed.sunk ?? 0;
    const n = new Vector3(-rest.across, 1, -rest.along).normalize();
    foot.lay = new Quaternion().setFromUnitVectors(up, n);
    foot.normal = n;
  }
  for (const side of sides) center.y = lower(center.y, reachOver(rig[side], feet[side], center, 3), .004 * rig.legLength + .3 * dip);
}

export function stepClearance(rig, plan, step, prev, sample) {
  return route(rig, plan, step, prev, sample).clearance;
}
