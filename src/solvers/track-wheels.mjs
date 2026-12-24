// What somebody on a track rides, pushes or pulls: where it stands, how far its
// wheels have turned and which way its casters point. Metres, radians;
// positive yaw turns right.
import { Quaternion, Vector3 } from 'three';
import { bagThing } from './bag.mjs';
import { timeInto, trackAt, walkAt } from './track.mjs';

const { abs, atan2, ceil, cos, exp, floor, hypot, max, min, sign, sin } = Math;
const STEP = .05, SIDES = [['left', 1], ['right', -1]], up = new Vector3(0, 1, 0), across = new Vector3(1, 0, 0), wrap = a => atan2(sin(a), cos(a));
// Arms take up how the hips sway from one foot to the other and back, so what
// they push rolls evenly: seconds from now, and their share.
const EVEN = [[-.55, .05], [-.37, .12], [-.18, .2], [0, .26], [.18, .2], [.37, .12], [.55, .05]];

// The frame of the thing for a state of the track: under the rider, in both
// hands before the person, or behind one hand.
function frame({ outline, ahead }, state) {
  if (outline.rides) return state;
  if (!outline.grips) return state.trails[outline.things.findIndex(({ trail }) => trail)];
  return { x: state.x - ahead * sin(state.yaw), z: state.z + ahead * cos(state.yaw), yaw: state.yaw };
}

// Wheels that swing until they roll the way their fork goes.
const swivels = ({ casters, rear }) => Object.entries({ caster: casters, rear }).filter(([, wheel]) => wheel);

// Where the thing is and what its wheels did up to each moment of a walk. Every
// walk goes on from where the one before ended, so any moment can be asked for
// in any order.
const kept = new WeakMap();
function rolled(track, i, aid) {
  const { plan, start } = track.walks[i], tables = kept.get(plan) ?? kept.set(plan, new Map()).get(plan);
  if (tables.has(aid)) return tables.get(aid);
  const { fixed, steered } = aid.wheels, forks = swivels(aid.wheels);
  const alone = { ...track, from: -Infinity, until: Infinity, walks: track.walks.slice(0, i + 1).map((w, k) => (k < i ? { ...w, start: -Infinity } : { ...w, start: start === -Infinity ? start : 0, late: undefined })) };
  const at = time => frame(track.person, trackAt(alone, time)), place = time => {
    if (!track.person.outline.grips) return at(time);
    const wide = min(1, time / .55, (plan.duration - time) / .55), near = EVEN.map(([d]) => at(time + wide * d)), sum = pick => near.reduce((all, p, k) => all + EVEN[k][1] * pick(p), 0);
    return { x: sum(p => p.x), z: sum(p => p.z), yaw: near[3].yaw + sum(p => wrap(p.yaw - near[3].yaw)) };
  };
  const still = { along: 0, left: 0, right: 0, steer: 0, forks: forks.map(() => ({ left: [0, 0], right: [0, 0] })) }, list = [{ ...i ? rolled(track, i - 1, aid).at(-1) : still, ...place(0) }];
  if (start > -Infinity) for (let k = 1; k <= ceil(plan.duration / STEP); k++) {
    const a = list.at(-1), b = place(min(plan.duration, k * STEP)), turn = wrap(b.yaw - a.yaw), c = cos(a.yaw + turn / 2), s = sin(a.yaw + turn / 2);
    // The way in the frame of the thing, x to the left.
    const x = (b.x - a.x) * c + (b.z - a.z) * s, z = (b.z - a.z) * c - (b.x - a.x) * s, now = { x: b.x, z: b.z, yaw: a.yaw + turn, along: a.along + z, steer: a.steer, forks: forks.map(() => ({})) };
    if (steered) now.steer += (max(-.9, min(.9, atan2(turn * (steered.z - fixed.z), abs(z)) * sign(z))) - a.steer) * (1 - exp(-abs(z) / .1));
    for (const [side, k] of SIDES) {
      now[side] = a[side] + z + k * fixed.x * turn;
      forks.forEach(([, wheel], j) => {
        let [way, angle] = a.forks[j][side];
        const u = x - turn * wheel.z, v = z + turn * k * wheel.x, n = ceil(hypot(u, v) / .005);
        for (let m = 0; m < n; m++) {
          way += (v * cos(angle) - u * sin(angle)) / n;
          angle -= ((v * sin(angle) + u * cos(angle)) / wheel.trail + turn) / n;
        }
        now.forks[j][side] = [way, angle];
      });
    }
    list.push(now);
  }
  tables.set(aid, list);
  return list;
}

/**
 * What the person of a track rides, pushes or pulls at a second, in the form
 * that `moveAid` takes, or null when they aren't there. `aid` is the record of
 * the thing.
 */
export function thingAt(track, seconds, aid = track.person.aid) {
  if (seconds < track.from || seconds > track.until) return null;
  if (track.person.bag) return bagThing(track, seconds);
  const read = t => {
    const walk = walkAt(track, t), list = rolled(track, track.walks.indexOf(walk), aid), at = max(0, min(list.length - 1, timeInto(walk, t) / STEP)), k = floor(at), a = list[k], b = list[k + 1] ?? a, u = at - k;
    return pick => pick(a) + (pick(b) - pick(a)) * u;
  };
  const now = read(seconds), { fixed, steered } = aid.wheels, wheels = {}, [x, z, yaw, distance] = ['x', 'z', 'yaw', 'along'].map(key => now(v => v[key])), along = v => v.along;
  for (const [side] of SIDES) {
    wheels['fixed_' + side] = { spin: now(v => v[side]) / fixed.r, steer: 0 };
    swivels(aid.wheels).forEach(([name, { r }], j) => { wheels[`${name}_${side}`] = { spin: now(v => v.forks[j][side][0]) / r, steer: now(v => v.forks[j][side][1]) }; });
  }
  if (steered) for (const name of steered.x ? ['steered_left', 'steered_right'] : ['steered']) wheels[name] = { spin: distance / steered.r, steer: now(v => v.steer) };
  // A case leans towards whoever pulls it, about its wheels.
  const { tilt = 0 } = track.person, quaternion = new Quaternion().setFromAxisAngle(up, -yaw).multiply(new Quaternion().setFromAxisAngle(across, tilt));
  const position = new Vector3(x, fixed.r, z).sub(new Vector3(0, fixed.r, fixed.z).applyQuaternion(quaternion));
  if (!tilt) position.set(x, 0, z);
  return { position, quaternion, yaw, pitch: -tilt, roll: 0, distance, speed: (read(seconds + STEP)(along) - read(seconds - STEP)(along)) / (2 * STEP), wheels };
}
