// Local pedestrian steering. Public coordinates follow planFootsteps.
import { clamp, degree } from './footstep-plan.mjs';
import { ease, applyHead, applyTorso, applyTuck } from './motion-regions.mjs';

const { abs, sin, cos, hypot, sqrt } = Math;
const fade = (value, inner, outer) => 1 - ease((value - inner) / (outer - inner));
const DEFAULT_SHOULDER = .24, DEFAULT_DEPTH = .13;

function number(value, name, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError('Invalid ' + name);
  return value;
}

function point(value, name) {
  const x = value?.x ?? value?.[0], z = value?.z ?? value?.[2];
  return { x: number(x, name + '.x'), z: number(z, name + '.z') };
}

function body(actor) {
  return {
    a: number(actor.shoulderHalfWidth ?? DEFAULT_SHOULDER, 'shoulderHalfWidth', .07, 1),
    b: number(actor.halfDepth ?? DEFAULT_DEPTH, 'halfDepth', .05, 1),
  };
}

function room(value) {
  if (!(value >= 0) || typeof value !== 'number') throw new RangeError('Expected nonnegative wall clearance');
  return value;
}

function twist({ a, b }, budget, limit) {
  if (budget >= a || a <= b) return 0;
  if (budget <= b) return limit;
  return Math.min(limit, Math.asin(sqrt((a * a - budget * budget) / (a * a - b * b))));
}

const breadth = ({ a, b }, yaw) => hypot(a * cos(yaw), b * sin(yaw));

/**
 * Sample the response to a snapshot of a pedestrian and its surroundings.
 * Positive lateral values point left. Positive yaw turns towards -X from +Z.
 * Wall distances are measured from self's centre, in the same local frame.
 */
export function sampleCorridor({
  self, neighbors = [], clearance = {}, passingSide = 'right',
  personalSpace = .16, horizon = 1.45, maxYaw = 58 * degree, cue = 'avert',
} = {}) {
  if (!['left', 'right'].includes(passingSide)) throw new RangeError('Invalid passingSide');
  if (!['avert', 'nod', 'none'].includes(cue)) throw new RangeError('Invalid passing cue');
  number(personalSpace, 'personalSpace', 0, 1);
  number(horizon, 'horizon', .2, 4);
  number(maxYaw, 'maxYaw', 0, 60 * degree);
  const position = point(self?.position, 'self.position'), velocity = point(self.velocity, 'self.velocity');
  const yaw = number(self.yaw, 'self.yaw'), own = body(self), preferred = passingSide === 'left' ? 1 : -1;
  const c = cos(yaw), s = sin(yaw);
  const lateral = (x, z) => x * c + z * s, forward = (x, z) => z * c - x * s;
  const speed = Math.max(0, forward(velocity.x, velocity.z));
  const { doorway } = clearance;
  const walls = [room(clearance.left ?? Infinity), room(clearance.right ?? Infinity)];
  let doorWeight = 0, insideWeight = 0;
  if (doorway) {
    const distance = number(doorway.distance, 'doorway.distance'), depth = number(doorway.depth ?? .15, 'doorway.depth', 0);
    doorWeight = fade(distance, .18, .56 + speed * .42) * ease((distance + depth + .65) / .47);
    insideWeight = fade(distance, .18, .38) * ease((distance + depth + .38) / .2);
  }
  const door = doorway ? [room(doorway.left), room(doorway.right)] : walls;
  const budgetOf = (bounds, side) => bounds[(1 - side) / 2];
  const centered = bounds => bounds.every(Number.isFinite) ? (bounds[0] - bounds[1]) / 2
    : Number.isFinite(bounds[0]) ? Math.min(0, bounds[0] - own.a)
    : Number.isFinite(bounds[1]) ? Math.max(0, own.a - bounds[1]) : 0;
  const narrowest = shape => Math.min(shape.a, breadth(shape, maxYaw));
  const wallTurn = bounds => twist(own, Math.min(...bounds) - .012, maxYaw);
  const squeeze = Math.max(wallTurn(walls), wallTurn(door) * doorWeight);
  let turn = squeeze, pace = 1 - .25 * squeeze / (58 * degree), follow = 0, overtaking = 0;
  let left = Math.max(0, centered(door)) * doorWeight + Math.max(0, centered(walls)) * ease(squeeze / .3);
  let right = Math.max(0, -centered(door)) * doorWeight + Math.max(0, -centered(walls)) * ease(squeeze / .3);
  let gazeLeft = 0, gazeRight = 0, nod = 0;
  let tuckLeft = 0, tuckRight = 0, yielding = 0, deficit = 0;
  const available = walls.map((wall, i) => {
    const open = Math.min(4, wall), closed = Math.min(open, door[i]);
    return open + (closed - open) * doorWeight;
  });

  for (const neighbor of neighbors) {
    const p = point(neighbor.position, 'neighbor.position'), v = point(neighbor.velocity, 'neighbor.velocity'), other = body(neighbor);
    const across = lateral(p.x - position.x, p.z - position.z), ahead = forward(p.x - position.x, p.z - position.z);
    const sideSpeed = lateral(v.x - velocity.x, v.z - velocity.z);
    const otherSpeed = forward(v.x, v.z), closing = speed - otherSpeed;
    const time = clamp(ahead / Math.max(closing, .15), 0, horizon);
    const predicted = across + sideSpeed * time;
    const away = preferred * (1 - ease(abs(predicted) / .22)) - Math.sign(predicted) * ease(abs(predicted) / .22);
    const otherHalf = other.a, pair = own.a + otherHalf;
    const lane = fade(abs(predicted), pair + .035, pair + personalSpace + .15);
    const approach = fade(ahead, .26, .56 + Math.max(0, closing) * horizon) * ease((ahead + .8) / .58);
    const speedGate = ease((closing + .02) / .28);
    const meeting = lane * approach * speedGate;
    const trailing = ease((otherSpeed - .14) / .35) * fade(abs(across), .13, pair + .06)
      * ease(ahead / .52) * fade(ahead, .72 + .52 * speed, 1.42 + .65 * speed) * speedGate;
    const spare = budgetOf(available, preferred);
    const pass = ease((spare - pair - own.a - .035) / .19) * ease((closing - .17) / .45);
    const behind = trailing * (1 - pass);
    follow = Math.max(follow, behind);
    overtaking = Math.max(overtaking, trailing * pass);
    const steering = meeting * (1 - trailing * (1 - pass));
    const acrossNeed = Math.max(0, pair + personalSpace - abs(predicted));
    const move = Math.min(.38, (.04 + .75 * acrossNeed) * steering);
    left = Math.max(left, move * Math.max(0, away));
    right = Math.max(right, move * Math.max(0, -away));
    const fraction = abs(predicted) * ease((.1 - away * predicted) / .2);
    const wall = available[1] + (available[0] - available[1]) * ease((away + 1) / 2);
    const sideRoom = Math.max(0, wall - own.b);
    const encounterRoom = Math.min(fraction + sideRoom - otherHalf, (available[0] + available[1]) / 2 - .012);
    const narrow = Math.max(.075, encounterRoom);
    // Share restricted cross-sections with the oncoming body. The second
    // estimate also handles a passer already alongside on a fixed path.
    const share = (available[0] + available[1] - .07) * own.a / pair;
    const alongside = fade(abs(ahead), .23, .95 + .23 * Math.max(0, closing));
    const movingTogether = ease((.1 - abs(closing)) / .1) * fade(abs(ahead), .25, .65);
    const passing = lane * alongside * Math.max(steering, movingTogether);
    const angle = passing * twist(own, Math.min(share, narrow) - .018, maxYaw);
    turn = Math.max(turn, angle);
    tuckLeft = Math.max(tuckLeft, passing * (.65 + .35 * ease(predicted / .23)));
    tuckRight = Math.max(tuckRight, passing * (.65 + .35 * ease(-predicted / .23)));
    const brake = 1 - clamp(Math.max(0, otherSpeed) / Math.max(.15, speed), .18, 1);
    pace = Math.min(pace, 1 - behind * brake);
    const social = lane * speedGate * fade(abs(ahead - .5), 0, 1) * (1 - .6 * behind);
    if (cue === 'avert') {
      gazeLeft = Math.max(gazeLeft, social * Math.max(0, away));
      gazeRight = Math.max(gazeRight, social * Math.max(0, -away));
    }
    if (cue === 'nod') nod = Math.max(nod, social);
    const unmet = Math.max(0, narrowest(own) + narrowest(other) + .035 - available[0] - available[1]);
    deficit = Math.max(deficit, passing * unmet);
    yielding = Math.max(yielding, ease(unmet / .12) * meeting * ease(ahead / .4));
  }

  const ownHalf = breadth(own, turn);
  const leftRoom = Math.max(0, Math.min(walls[0], door[0]) - ownHalf - .006);
  const rightRoom = Math.max(0, Math.min(walls[1], door[1]) - ownHalf - .006);
  const request = clamp(left - right, -.38, .38);
  const steer = clamp(request, -Math.max(0, walls[1] - ownHalf - .006), Math.max(0, walls[0] - ownHalf - .006));
  const wallTuck = ease(squeeze / (.65 * 58 * degree));
  const tucked = Math.max(wallTuck, tuckLeft, tuckRight);
  deficit = Math.max(deficit, Math.max(0, narrowest(own) * 2 + .024 - walls[0] - walls[1]),
    insideWeight * Math.max(0, narrowest(own) * 2 + .024 - door[0] - door[1]));
  yielding = Math.max(yielding, doorWeight * ease(deficit / .12));
  pace = Math.min(pace, 1 - .22 * tucked - .52 * yielding);
  return {
    torsoYaw: -preferred * turn,
    pelvisShift: .045 * Math.tanh(steer / .12),
    steer: steer + insideWeight * (clamp(steer, -rightRoom, leftRoom) - steer),
    armTuck: { left: Math.max(tuckLeft, wallTuck), right: Math.max(tuckRight, wallTuck) },
    stepWidthScale: 1 - .2 * tucked,
    speedScale: clamp(pace, .18, 1),
    strideScale: Math.min(1 - .24 * tucked, .65 + .35 * pace),
    gazeYaw: -(gazeLeft - gazeRight) * 16 * degree,
    nodPitch: nod * 8 * degree,
    follow, overtaking, yielding, clearanceDeficit: deficit,
  };
}

/** Adapt distance-indexed corridor samples to the footstep planner. */
export function corridorWalkLoad(sample, existing) {
  return distance => {
    const { speedScale, strideScale, stepWidthScale, armTuck, pelvisShift } = sample(distance);
    const load = existing?.(distance) ?? {}, tucked = Math.max(armTuck.left, armTuck.right);
    return {
      ...load,
      pace: (load.pace ?? 1) * speedScale,
      stride: (load.stride ?? 1) * strideScale,
      swing: (load.swing ?? 1) * (1 - .58 * tucked),
      width: clamp((load.width ?? 1) * stepWidthScale, .5, 1.5),
      lateral: clamp((load.lateral ?? 0) + pelvisShift, -.1, .1),
    };
  };
}

/** Apply upper-body corridor cues after an absolute pose evaluation. */
export function applyCorridorPose(skeleton, response, { hands = ['left', 'right'], head = true } = {}) {
  applyTorso(skeleton, { yaw: response.torsoYaw });
  for (const side of hands) applyTuck(skeleton, side, response.armTuck[side]);
  if (head) applyHead(skeleton, { yaw: response.gazeYaw, pitch: response.nodPitch });
}
