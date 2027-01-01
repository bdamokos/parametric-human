// The shoulder of one skeleton: collarbone, shoulder blade and upper arm as one
// chain, and the skin helpers that hang on it. Every solver that aims an arm
// goes through here, so a pose, a hand target and a walk move the same shoulder.
//
// A `turn` describes an arm: the rotation from a straight hanging arm with the
// elbow crease in front to the arm as it is, in the axes of the chest
// (x to the body's left, y up, z ahead).
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { turnFolds } from './hinge-fold.mjs';
import { armPlane, clavicleDelta, scapulaDelta, shoulderRhythm, shoulderYield, SHOULDER_STRETCH } from './scapulohumeral.mjs';

const { smoothstep, DEG2RAD: DEG } = MathUtils;
const DOWN = new Vector3(0, -1, 0), Z = new Vector3(0, 0, 1);
const matrix = new Matrix4(), cache = new WeakMap();
const rotationOf = (source, target = new Quaternion()) => target.setFromRotationMatrix(matrix.extractRotation(source)).normalize();
export const HALF = { share: .5, roll: .25 }, ROLL = { upperarm_twist_01: .25, upperarm_twist_02: .62 };
// In a strongly turned reach the roll climbs the shaft in more even steps. A
// wide gap between two neighbours would draw the limb in where they blend. The
// first step stays the smallest, so that the cloth in the armpit is not wrung.
const REACH = { upperarm_twist_01: .12, upperarm_twist_02: .48 };

// Upper-arm roll is counted from the middle of its range, which depends on
// where the arm points: the elbow crease faces ahead on a hanging arm and
// the head on one overhead. Turning by the shortest way from the middle of the
// reach gives a field without a jump anywhere an arm can go. Its one singular
// direction runs through the chest to the opposite shoulder blade.
const middles = Object.fromEntries([['l', 1], ['r', -1]].map(([s, sign]) => {
  const plane = 35 * DEG, elevation = 80 * DEG;
  const direction = new Vector3(sign * Math.sin(elevation) * Math.cos(plane), -Math.cos(elevation), Math.sin(elevation) * Math.sin(plane));
  return [s, { sign, direction, turn: new Quaternion().setFromUnitVectors(DOWN, direction) }];
}));
const spin = new Quaternion(), swing = new Quaternion(), neutral = new Quaternion();
const direction = new Vector3(), crease = new Vector3(), posed = new Vector3(), cross = new Vector3();
function neutralTurn(side, along, target) {
  const { sign, direction: from, turn } = middles[side];
  swing.setFromUnitVectors(from, along);
  // Going overhead the arm turns outwards, which clears the acromion.
  spin.setFromAxisAngle(along, -sign * 20 * DEG * smoothstep(along.y, -.1, .95));
  return target.copy(spin).multiply(swing).multiply(turn);
}

// Radians of roll from the middle of the range, outward positive.
function fullRoll(side, turn) {
  direction.copy(DOWN).applyQuaternion(turn);
  crease.copy(Z).applyQuaternion(neutralTurn(side, direction, neutral));
  posed.copy(Z).applyQuaternion(turn);
  return -middles[side].sign * Math.atan2(cross.crossVectors(crease, posed).dot(direction), crease.dot(posed));
}

// Degrees of `twist` an arm still has room for. Every shoulder stops well
// before ROLL_LIMIT either way from the middle, and past it the skin wrings.
export const ROLL_LIMIT = 145;
export function limitRoll(side, turn, twist) {
  const from = fullRoll(side, turn) / DEG;
  return MathUtils.clamp(twist, Math.min(0, -ROLL_LIMIT - from), Math.max(0, ROLL_LIMIT - from));
}

// Degrees of roll from the middle of the range.
export const rollFrom = (side, turn) => fullRoll(side, turn) / DEG;

// The skin's share. A solver that turns an arm all the way round fades back
// past 150°, so both ways round meet.
function rollOf(side, turn) {
  const roll = fullRoll(side, turn);
  return roll * (1 - smoothstep(Math.abs(roll), 150 * DEG, Math.PI));
}

// Calibrated from the inverse binds, so the figure may already be posed.
export function shoulderGirdle(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const index = new Map(skeleton.bones.map((b, i) => [b.name, i]));
  const bone = name => {
    if (!index.has(name)) throw new Error('Missing joint ' + name + '. Build the bases again with this version.');
    return skeleton.bones[index.get(name)];
  };
  const bind = name => skeleton.boneInverses[index.get(name)].clone().invert();
  const place = name => new Vector3().setFromMatrixPosition(bind(name));
  const chest = bone('spine_03'), chestInverse = rotationOf(bind('spine_03')).invert();
  const sides = {};
  for (const s of ['l', 'r']) {
    const [clavicle, scapula, upper, lower] = ['clavicle_', 'scapula_', 'upperarm_', 'lowerarm_'].map(name => bone(name + s));
    if (clavicle.parent !== chest || scapula.parent !== clavicle || upper.parent !== scapula) {
      throw new Error('Expected spine_03, clavicle, scapula and upperarm in one chain. Build the bases again with this version.');
    }
    const [c, b, u] = [clavicle, scapula, upper].map(({ name }) => rotationOf(bind(name)));
    const along = place(lower.name).sub(place(upper.name)).normalize();
    const hang = new Quaternion().setFromUnitVectors(DOWN, along); // the turn of the bind pose
    sides[s] = {
      sign: middles[s].sign, clavicle, scapula, upper, lower,
      clavicleBind: c, scapulaBind: b, scapulaInverse: b.clone().invert(), upperBind: u,
      toArm: u.clone().invert().multiply(hang), fromArm: hang.clone().invert().multiply(u),
      axis: along.clone().applyQuaternion(u.clone().invert()), restRoll: rollOf(s, hang), restTurn: hang,
      blade: new Quaternion(), half: index.has('upperarm_half_' + s) ? bone('upperarm_half_' + s) : null,
      elbow: ['lowerarm_half_', 'upperarm_fold_', 'lowerarm_fold_', 'lowerarm_twist_00_', 'lowerarm_twist_01_', 'lowerarm_twist_02_'].filter(name => index.has(name + s)).map(name => bone(name + s)),
      rolls: Object.entries(ROLL).filter(([name]) => index.has(name + '_' + s)).map(([name, keep]) => ({ bone: bone(name + '_' + s), keep, reach: REACH[name] })),
    };
  }
  const q = new Quaternion(), p = new Quaternion(), r = new Quaternion(), arm = new Quaternion();
  const world = new Quaternion(), frame = new Quaternion();
  const shaftFits = new Set();
  const key = side => sides[side] ? side : side === 'left' ? 'l' : side === 'right' ? 'r' : missing();
  const missing = () => { throw new RangeError('Expected left or right shoulder'); };

  // Rotation from the bind pose to where the chest is now, in the world.
  const chestTurn = target => rotationOf(chest.matrixWorld, target).multiply(chestInverse);

  // The arm of a posed skeleton, or of a given world rotation of `upperarm`.
  function read(side, rotation, target = new Quaternion()) {
    const { upper, toArm } = sides[key(side)];
    chestTurn(frame).invert();
    return target.copy(frame).multiply(rotation ?? rotationOf(upper.matrixWorld, world)).multiply(toArm).normalize();
  }

  // Where the bones stand for an arm. `lift` and `protract` in degrees and a
  // `force` on the hand in newtons, both in the axes of the chest, add to the
  // rhythm. `stretch` from 0 to 1 sends the shoulder after the hand.
  function rhythm(side, turn, { lift = 0, protract = 0, force, stretch = 0, dominant = false } = {}) {
    const s = key(side), given = force ? shoulderYield({ up: force.y, ahead: force.z }) : { lift: 0, protract: 0 };
    const roll = rollOf(s, turn) / DEG, up = Math.max(0, direction.y), ahead = direction.z;
    return shoulderRhythm({
      ...armPlane(direction, s), roll, dominant,
      lift: lift + given.lift + SHOULDER_STRETCH.lift * stretch * up ** 1.5,
      protract: protract + given.protract + SHOULDER_STRETCH.protract * stretch * (ahead > 0 ? ahead : .45 * ahead),
    });
  }

  // Place the collarbone and the blade. The upper arm keeps its local rotation.
  function seat(g, side, angles) {
    const turn = clavicleDelta(angles, side), blade = scapulaDelta(angles, side);
    q.set(turn.x, turn.y, turn.z, turn.w).multiply(g.clavicleBind);
    g.clavicle.quaternion.copy(chestInverse).multiply(q).normalize();
    g.blade.set(blade.x, blade.y, blade.z, blade.w);
    g.scapula.quaternion.copy(q.invert()).multiply(g.blade).multiply(g.scapulaBind).normalize();
  }

  // Raise an arm: the girdle follows its rhythm, the upper arm takes the turn.
  // With `alone` what hangs on the upper arm stays behind in the world.
  function pose(side, turn, controls, alone = false) {
    const s = key(side), g = sides[s], angles = rhythm(s, turn, controls);
    seat(g, s, angles);
    p.copy(g.blade).multiply(g.scapulaBind).invert();
    g.upper.quaternion.copy(p.multiply(turn).multiply(g.fromArm)).normalize();
    if (alone) for (const bone of [g.clavicle, g.scapula, g.upper]) bone.updateWorldMatrix(false, false);
    else g.clavicle.updateMatrixWorld(true);
    return angles;
  }

  // The skin helpers. The half joint takes half the turn between blade and arm
  // and carries the shoulder cap. The roll joints share out the axial roll. The
  // joints of the elbow follow its bend.
  function drive(side) {
    const s = key(side), g = sides[s];
    // Read local rotations, so that helpers work before a world update.
    p.copy(chestInverse).invert().multiply(g.clavicle.quaternion).multiply(g.scapula.quaternion).multiply(g.scapulaInverse); // the blade's turn
    arm.copy(p).multiply(g.scapulaBind).multiply(g.upper.quaternion).multiply(g.toArm).normalize();
    const roll = rollOf(s, arm) - g.restRoll;
    // On a forward reach with no axial turn, the crease faces away from the
    // projection of the chest's forward axis onto the arm's cross section.
    const projection = Math.hypot(direction.x, direction.y);
    const twist = 1 + posed.z / (projection || 1);
    const overhead = .75 * smoothstep(direction.y, .08, .68) * smoothstep(twist, .06, .33)
      * smoothstep(Math.abs(roll), 30 * DEG, 95 * DEG);
    // A pose that turns the arm far by itself has its shaft from how high it is
    // raised. A slight turn starts from the shape of an arm that is only raised.
    const authored = smoothstep(Math.abs(girdle.controls[s]?.axial ?? 0), 0, 50);
    const shaft = MathUtils.lerp(smoothstep(overhead, .035, .36), smoothstep(direction.y, .48, .85), authored);
    for (const fit of shaftFits) fit(s, shaft, direction.y);
    for (const { bone: b, keep, reach } of g.rolls) {
      const share = MathUtils.lerp(keep, reach, overhead);
      b.quaternion.setFromAxisAngle(g.axis, g.sign * (1 - share) * roll);
    }
    for (const { bone: b } of g.rolls) b.updateMatrixWorld(true);
    turnFolds(skeleton, g.lower);
    for (const b of g.elbow) b.updateMatrixWorld(true);
    if (!g.half) return;
    // At full reach the blade supports the cap. The deltoid stays with it as
    // the rest of the arm takes up the roll.
    const capRoll = MathUtils.lerp(HALF.roll, .075, overhead);
    r.setFromAxisAngle(direction, g.sign * (1 - capRoll) * roll)
      .multiply(arm).multiply(q.copy(g.restTurn).invert());
    r.premultiply(p.invert()).normalize();
    g.half.quaternion.copy(g.scapulaInverse).multiply(q.identity().slerp(r, HALF.share)).multiply(g.upperBind).normalize();
    g.half.updateMatrixWorld(true);
  }

  const girdle = {
    skeleton, chest, sides, chestTurn, read,
    // The turn of an arm along a direction, `roll` radians outward from the middle of its range.
    aim: (side, along, roll = 0, target = new Quaternion()) => {
      const s = key(side);
      return neutralTurn(s, along, target).premultiply(r.setFromAxisAngle(along, -sides[s].sign * roll));
    },
    // What the current pose asks of each shoulder beyond the rhythm. Solvers
    // that place a hand later keep it, so a shrug outlives a reach.
    controls: { l: {}, r: {} }, rhythm, pose, drive,
    fitShaft(fit) {
      shaftFits.add(fit);
      return () => shaftFits.delete(fit);
    },
    set(side, angles) {
      const s = key(side);
      seat(sides[s], s, angles);
      sides[s].clavicle.updateMatrixWorld(true);
      return angles;
    },
    // For an arm that another solver has turned: it keeps its direction in the
    // world and rides on the moved joint.
    settle(side, controls = girdle.controls[key(side)]) {
      sides[key(side)].upper.updateWorldMatrix(true, false);
      return pose(side, read(side, undefined, new Quaternion()), controls);
    },
  };
  cache.set(skeleton, girdle);
  return girdle;
}

// Share of the voluntary stretch for a target at this multiple of the arm's
// length. Starts before the elbow is straight, so nothing jumps on arrival.
export const stretchFor = distance => smoothstep(distance, .94, 1.12);
