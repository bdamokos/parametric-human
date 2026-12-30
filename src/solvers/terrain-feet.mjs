// How a shoe comes to rest on ground that is uneven, soft or slippery.
// World metres, +Y up. Method: docs/terrain-athletic.md.
import { Quaternion, Vector3 } from 'three';
import { drapes } from '../shared/cloth.mjs';
import { isAdult } from '../shared/grown.mjs';
import { rollPoint, toesUnder } from '../shared/sole-profile.mjs';
import { clamp, smooth } from './footstep-plan.mjs';
import { X, rotation } from './locomotion-rig.mjs';
import { readGround, restSole, tilt } from './ground.mjs';
import { known, positive } from './vectors.mjs';

// `compliance` is how far the shoe of a 70 kg adult sinks while it carries the
// whole body, in metres. Sand, snow and gravel are middle values of what one
// meets outdoors, friction is that of a rubber sole. Both are choices.
export const SURFACES = Object.freeze(Object.fromEntries(Object.entries({
  firm: { compliance: 0, friction: .8 },
  grass: { compliance: .006, friction: .55 },
  gravel: { compliance: .012, friction: .55 },
  sand: { compliance: .034, friction: .5 },
  snow: { compliance: .055, friction: .32 },
  wet: { compliance: 0, friction: .28 },
  ice: { compliance: 0, friction: .1 },
}).map(([name, surface]) => [name, Object.freeze(surface)])));

// The heel comes down first and hard, the forefoot spreads the load. Shares of
// `compliance` under each patch.
const PRESS = { heel: 1.18, forefoot: .86 };
const DEEPEST = .16;

// `sample(x, z)` returns { y, normal?, compliance?, friction? } or a height in
// metres. What it leaves out comes from `surface`, a name in SURFACES or
// { compliance, friction }. `mass` in kilograms scales how far the ground gives.
export function readTerrain(sample, { surface = 'firm', mass = 70 } = {}) {
  if (sample?.isTerrain) return sample;
  if (typeof sample !== 'function') throw new TypeError('Expected sample(x, z) that returns { y, normal } or a height');
  const base = typeof surface === 'string' ? SURFACES[surface] : surface;
  if (!base) throw new RangeError('Unknown surface ' + surface + '. Expected one of: ' + Object.keys(SURFACES).join(', '));
  known(base, ['compliance', 'friction'], 'A surface');
  const heavy = positive(mass, 'mass') / 70, { compliance: soft = 0, friction: grip = .8 } = base;
  const look = (x, z) => {
    const at = sample(x, z);
    return typeof at === 'number' ? { y: at } : at ?? {};
  };
  const ground = readGround({ height(x, z) {
    const { y, normal, compliance = soft, friction = grip } = look(x, z);
    if (!(compliance >= 0)) throw new RangeError('Expected compliance of at least 0 m at ' + x + ', ' + z);
    return { height: y, normal, friction, sink: Math.min(DEEPEST, compliance * heavy) };
  } });
  return Object.assign(ground, { isTerrain: true });
}
export const FLOOR = readTerrain(() => 0);

// Lay a sole down at a place. The rigid shoe rests on what stands out under it.
// Then the ground gives under the heel and under the forefoot, each by what is
// there, so a heel sinks into sand while the toes stay on a stone.
export function restFoot(sole, ground, x, z, yaw) {
  const rest = restSole(sole, ground, x, z, yaw);
  return press(rest, sole, ground, x, z, yaw);
}
export function press(rest, { ball, back }, ground, x, z, yaw) {
  const at = far => ground.at(x - Math.sin(yaw) * far, z + Math.cos(yaw) * far), from = .5 * back;
  const heel = at(from).sink * PRESS.heel, forefoot = at(ball).sink * PRESS.forefoot;
  if (!(heel || forefoot)) return Object.assign(rest, { heel, forefoot });
  const slope = (heel - forefoot) / (ball - from);
  // The plane is described under the ankle.
  return Object.assign(rest, { heel, forefoot, sink: Math.max(0, heel + slope * from), dip: slope });
}

const up = new Vector3(0, 1, 0);
// Where the ankle goes for a foot at { x, z, yaw } that has rolled by `pitch`
// (radians, negative on the ball) and stands `lift` metres above its rest.
// `load` from 0 to 1 is how much of the body it has carried so far.
export function layFoot(leg, ground, rest, { x, z, yaw, pitch = 0, lift = 0, load = 1, toeBend = pitch < 0 ? toesUnder(-pitch) : 0 }) {
  const sole = leg.sole?.(pitch, toeBend) ?? pivoted(leg, pitch);
  const { along, across } = rest, leaned = along + (rest.dip ?? 0) * load, c = Math.cos(yaw), s = Math.sin(yaw);
  const put = ([u, v, w], out) => out.set(x + u * c - w * s, rest.height + v, z + u * s + w * c);
  const ankle = put(tilt(across, along, [0, sole.height, sole.forward]), new Vector3()), placed = put(tilt(across, leaned, [0, sole.height, sole.forward]), new Vector3());
  // What is left between the lowest point of the sole and the ground. Ground that
  // towers over the resting plane is a riser beside the shoe.
  let gap = Infinity;
  if (lift < .02) {
    const p = new Vector3();
    for (const q of leg.under.points) {
      const [u, v, w] = tilt(across, along, rollPoint(q, pitch, toeBend));
      p.set(ankle.x + u * c - w * s, ankle.y + v, ankle.z + u * s + w * c);
      const h = ground.height(p.x, p.z);
      if (h - rest.height < .07) gap = Math.min(gap, p.y - h);
    }
  }
  const settle = gap === Infinity ? 0 : clamp(-gap, -.05, .05) * (1 - smooth(lift / .02));
  placed.y += settle + lift - rest.sink * load;
  const normal = new Vector3(-across, 1, -leaned).normalize();
  return { ankle: placed, yaw, pitch, toeBend, normal, lay: new Quaternion().setFromUnitVectors(up, normal), planted: lift < 1e-4, sunk: rest.sink * load };
}
export function pivoted(leg, pitch) {
  const pivot = pitch < 0 ? leg.ball : leg.heel, off = pivot.clone().sub(pivot.clone().applyQuaternion(rotation(X, -pitch)));
  return { height: leg.height + off.y, forward: off.z };
}

// Highest hips that let a leg reach its ankle with the knee bent by `bend` radians.
export function hipsOver(leg, { ankle }, hip, bend) {
  const dx = hip.x - ankle.x, dz = hip.z - ankle.z;
  const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(bend);
  return ankle.y + Math.sqrt(Math.max(1e-6, reach - dx * dx - dz * dz));
}
// The lower of two heights, rounded where they meet.
export function lower(a, b, width) {
  const h = Math.max(0, width - Math.abs(a - b));
  return Math.min(a, b) - (h && h * h / (4 * width));
}

export const adult = human => {
  if (!human?.skeleton || !isAdult(human) || human.disposed) throw new TypeError('Expected an assembled adult');
  return human;
};
export function dress({ root, skeleton }) {
  root.updateMatrixWorld(true);
  const worn = drapes.get(skeleton);
  worn?.lay();
  worn?.sleeves();
}
