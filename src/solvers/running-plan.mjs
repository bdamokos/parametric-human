import { Vector3 } from 'three';
import { clamp, degree, left, other, sign, smooth } from './footstep-plan.mjs';
import { resolveGravity } from './gravity.mjs';
import { readGround } from './ground.mjs';
import { EARTH_GRAVITY as G } from './segment-mass.mjs';
import { REFERENCE_LEG, runningProfile } from './running-profile.mjs';

const mix = (a, b, t) => a + (b - a) * t;
const APA = .72;

// Each ramp has a C1 speed, with its exact integral used for the path.
// Give the transition its own ramp so it lasts about two footfalls at all paces.
function acceleration(top, scale) {
  const walk = 1.69 * scale, bridge = 2.28 * scale;
  const clips = [[0, 0], [1.01 * scale, walk], [1.34 * scale, walk],
    [1.98 * scale, Math.min(top, bridge)]];
  if (top > bridge) clips.push([(1.98 + .54 * (top - bridge) / scale) * scale, top]);
  let sum = 0;
  const ramps = clips.slice(1).map(([end, v], i) => {
    const [start, u] = clips[i], time = end - start, at = sum;
    sum += time * (u + v) / 2;
    return { start, end, time, u, v, at };
  });
  const duration = ramps.at(-1).end;
  return { duration, distance: sum, sample(t) {
    const { start, time, u, v, at } = ramps.find(ramp => t <= ramp.end) ?? ramps.at(-1);
    const x = clamp((t - start) / time);
    return { speed: mix(u, v, smooth(x)), distance: at + time * (u * x + (v - u) * x ** 3 * (1 - x / 2)) };
  } };
}

function point(p) {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) throw new TypeError('Expected finite floor coordinates {x,z}');
  return new Vector3(p.x, 0, p.z);
}

// A level surface can have a nonzero elevation. Check across the corridor
// swept by the feet as well as along the route.
function floorOf(surface, start, forward, across, distance, width, length) {
  const ground = readGround(surface);
  if (!ground) return 0;
  const y = ground.height(start.x, start.z);
  const n = Math.ceil((distance + .45 * length) / (.15 * length));
  for (let i = 0; i <= n; i++) for (const x of [-width, 0, width]) {
    const p = start.clone().addScaledVector(forward, -.18 * length + (distance + .45 * length) * i / n).addScaledVector(across, x);
    const { height, normal, sink } = ground.at(p.x, p.z);
    if (Math.abs(height - y) > 1e-5 || normal[1] < .99999 || sink)
      throw new RangeError('Running requires firm, level ground');
  }
  return y;
}

export function runningPlan(options, legLength) {
  const { startPos = { x: 0, z: 0 }, targetPos, strike, armSwing = true, headLead = true, weightBias = 0 } = options;
  if (!(legLength > 0 && Number.isFinite(legLength))) throw new RangeError('Expected positive leg length');
  if (strike !== undefined && !['heel', 'midfoot', 'forefoot'].includes(strike)) throw new RangeError('Expected heel, midfoot or forefoot strike');
  const scale = Math.sqrt(legLength / REFERENCE_LEG), speed = options.speed ?? 2.5 * scale;
  if (!(speed > 0 && speed <= 4.5 * scale + 1e-8)) throw new RangeError('Expected speed above zero and at most 4.5 m/s scaled by leg length');
  const start = point(startPos), target = point(targetPos), distance = start.distanceTo(target);
  const transitionSpeed = Math.sqrt(.5 * G * legLength);
  const fallback = () => ({ speed: Math.min(speed, transitionSpeed) });
  if (speed <= transitionSpeed || distance < 2 * acceleration(transitionSpeed, scale).distance + .45 * legLength) return fallback();
  for (const key of ['leftFoot', 'rightFoot', 'load', 'carrying', 'standing', 'walker', 'mood', 'pregnancy', 'profile']) {
    if (options[key] !== undefined) throw new RangeError('Running does not support ' + key);
  }
  if (!resolveGravity(options.gravity).earth) throw new RangeError('Running requires the gravity of the Earth');
  if (options.waypoints?.length) throw new RangeError('Running requires a straight route');
  const forward = target.clone().sub(start).normalize(), yaw = Math.atan2(-forward.x, forward.z), across = left(yaw);
  for (const key of ['startYaw', 'targetYaw']) if (options[key] !== undefined &&
    (!Number.isFinite(options[key]) || Math.abs(Math.atan2(Math.sin(options[key] - yaw), Math.cos(options[key] - yaw))) > 1e-6))
    throw new RangeError('Running requires ' + key + ' to face the route');
  const stanceWidth = options.stanceWidth ?? .25 * legLength, stepWidth = options.stepWidth ?? .106 * legLength;
  if (![stanceWidth, stepWidth].every(w => w >= .065 * legLength && w <= .55 * legLength) || !(Math.abs(weightBias) <= 1))
    throw new RangeError('Invalid running stance, step width or weight bias');
  const height = floorOf(options.ground, start, forward, across, distance, Math.max(stanceWidth, stepWidth) / 2 + .09 * legLength, legLength);
  // A short route gives back some cruise speed, leaving room for braking.
  let low = transitionSpeed, high = speed;
  for (let i = 0; i < 36; i++) {
    const mid = (low + high) / 2;
    if (2 * acceleration(mid, scale).distance + .45 * legLength > distance) high = mid;
    else low = mid;
  }
  const cruise = 2 * acceleration(speed, scale).distance + .45 * legLength <= distance ? speed : low;
  const ramp = acceleration(cruise, scale), plateau = (distance - 2 * ramp.distance) / cruise;
  const apaEnd = options.enableApa === false ? 0 : clamp(options.apaDuration ?? APA, .55, .85);
  if (!Number.isFinite(apaEnd)) throw new RangeError('Invalid APA duration');
  const startTravel = apaEnd - Math.min(apaEnd, .22 * scale);
  const endTravel = startTravel + 2 * ramp.duration + plateau;
  const at = time => {
    const t = time - startTravel, remain = endTravel - time;
    if (t <= ramp.duration) return ramp.sample(t);
    if (remain <= ramp.duration) {
      const result = ramp.sample(remain);
      return { speed: result.speed, distance: distance - result.distance };
    }
    return { speed: cruise, distance: ramp.distance + cruise * (t - ramp.duration) };
  };
  const gait = time => runningProfile(legLength, at(time).speed, strike);

  // Integrate step cadence, then fit a whole number of beats between opening
  // and gathering. The same small correction is shared by all beat lengths.
  const first = apaEnd + .42 * scale, last = endTravel + .14 * scale;
  const n = Math.ceil((last - first) * 120), dt = (last - first) / n;
  const counts = [0];
  for (let i = 0; i < n; i++) counts.push(counts[i] + gait(first + (i + .5) * dt).cadence * dt / 60);
  const total = counts[n], beats = Math.round(total);
  const lands = [first];
  for (let i = 1, k = 1; i < beats; i++) {
    const count = total * i / beats;
    while (counts[k] < count) k++;
    lands.push(first + dt * (k - 1 + (count - counts[k - 1]) / (counts[k] - counts[k - 1])));
  }
  lands.push(last);

  const firstSide = weightBias < 0 ? 'left' : 'right';
  const plant = (s, width, side, turn) => ({
    position: start.clone().addScaledVector(forward, s).addScaledVector(across, sign(side) * width / 2),
    yaw: yaw - sign(side) * turn * degree,
  });
  const feet = { left: plant(0, stanceWidth, 'left', 0), right: plant(0, stanceWidth, 'right', 0) };
  const placed = { ...feet }, steps = [], flights = [];
  for (const [i, land] of lands.entries()) {
    const side = i % 2 ? other(firstSide) : firstSide, next = lands[i + 1], before = lands[i - 1] ?? apaEnd;
    const local = gait(land), gather = i >= lands.length - 2;
    const speed = at(land).speed, end = next ?? last;
    const ahead = speed * local.lead * (end - before) / 2;
    const s = gather ? distance : Math.min(distance - .04 * legLength, at(land).distance + ahead);
    const to = plant(s, gather ? stanceWidth : stepWidth, side, gather ? 0 : mix(4, 2, local.run));
    const duration = end - land, gap = gather ? 0 : gait((land + end) / 2).gap * duration;
    const takeoff = gather ? Infinity : end - gap;
    const lift = steps[i - 2]?.takeoff ?? (i ? lands[0] + .10 * scale : apaEnd);
    const step = { side, kind: gather ? 'close' : 'stride', from: placed[side], to, support: placed[other(side)],
      start: lift, lift, land, end, takeoff, duration, flight: Math.max(0, gap), speed, froude: local.froude,
      strike: gather ? 0 : local.touch * degree, push: gather ? 0 : -local.push * degree, profile: local };
    if (gap > 0) flights.push({ from: takeoff, to: end, step: i });
    steps.push(step);
    placed[side] = to;
  }
  if (!flights.length) return fallback();
  const duration = Math.max(last + .38 * scale, endTravel + .5 * scale);
  return { kind: 'run', duration, speed, cruise, legLength, distance, yaw, startPos: start, targetPos: target,
    forward, across, height, feet, steps, flights, armSwing, headLead, at, gait, firstSide,
    apa: apaEnd ? { start: 0, end: apaEnd, side: firstSide } : null,
    arrival: { feet: last }, endTravel, scale };
}
