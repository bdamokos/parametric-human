// Seated cycling. The crank is the common clock for both ankles. The
// contact under each forefoot follows a pedal, not a circle at the ankle.
import { Vector3 } from 'three';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { checkTime, dimensions, fitHand, hold, pair, setHips, setTrunk } from './activity-pose.mjs';
import { degree, sign } from './footstep-plan.mjs';
import { face, poseLeg, rotation, sides, X, Z } from './locomotion-rig.mjs';
import { giveBack } from './loan.mjs';

function forefoot(leg) {
  const { ball, height, sole } = leg;
  const under = sole?.points.filter(p => Math.abs(p.z - ball.z) < .04 && Math.abs(p.x - ball.x) < .045);
  const rise = under?.length ? Math.min(...under.map(p => p.r)) : 0;
  return new Vector3(ball.x, rise - height, ball.z);
}

export function planCycling(options) {
  expectOptions(options, ['skeleton', 'position', 'yaw', 'cadence', 'phase', 'speed', 'lean', 'crankLength', 'gripWidth', 'stepThrough'], 'cycling option');
  const { skeleton, position = {}, yaw = 0, cadence = 68, phase = 0, speed = 0, lean = 32, stepThrough = false } = options;
  const { x = 0, y = 0, z = 0 } = position;
  const { rig, arm, span, trunk, length: L } = dimensions(skeleton);
  const { crankLength = .202 * L, gripWidth = Math.max(.54 * L, 2 * span + .09) } = options;
  expectNumbers({ x, y, z, yaw, cadence, phase, speed, lean, crankLength, gripWidth }, 'cycling');
  if (typeof stepThrough !== 'boolean') throw TypeError('Expected stepThrough as true or false');
  if (cadence < 10 || cadence > 150 || speed < 0 || lean < 20 || lean > 44 ||
      crankLength < .15 * L || crankLength > .225 * L || gripWidth < .48 * L || gripWidth > .8 * L)
    throw RangeError('Invalid cadence, speed, lean, crank length or grip spacing');
  // The shoe stands a little outside the middle, clear of the crank.
  const soles = pair(side => forefoot(rig[side]).add(new Vector3(-.009 * sign(side), 0, 0)));
  // Leave knee flexion at the bottom of the stroke. Set the saddle back
  // behind the axle by about the distance from the ankle to the ball.
  const height = Math.min(...sides.map(s => .975 * (rig[s].a + rig[s].b) - soles[s].y)) - crankLength;
  const hip = new Vector3(0, height, -.19 * L), pitch = lean * degree;
  const shoulder = hip.clone().add(new Vector3(0, trunk, 0).applyAxisAngle(X, .88 * pitch));
  const wheelRadius = .395 * L, axle = .33 * L;
  const bike = {
    wheelRadius, crankLength, stepThrough, pedalOffset: .17 * L, gripRadius: .016,
    rear: new Vector3(0, wheelRadius - axle, -.53 * L),
    front: new Vector3(0, wheelRadius - axle, .76 * L),
    saddle: hip.clone().add(new Vector3(0, -.107 * L, -.02 * L)),
    grips: pair(side => new Vector3(sign(side) * gripWidth / 2, shoulder.y - .59 * arm, shoulder.z + .72 * arm)),
  };
  return { rig, bike, soles, hip, lean: pitch, yaw, phase, speed, duration: 60 / cadence,
    origin: new Vector3(x, y + axle, z), fits: pair(side => fitHand(rig, side, bike.gripRadius)) };
}

export function evaluateCycling(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  giveBack(skeleton);
  const { rig, bike, soles, yaw, lean, duration } = plan;
  const angle = plan.phase + seconds / duration * 2 * Math.PI, distance = seconds * plan.speed;
  const orientation = face(yaw), origin = plan.origin.clone().addScaledVector(Z.clone().applyQuaternion(orientation), distance);
  const world = local => local.clone().applyQuaternion(orientation).add(origin);
  const rock = .015 * Math.sin(angle), turn = orientation.clone().multiply(rotation(Z, rock)).multiply(rotation(X, .7 * lean));
  const pelvis = setHips(rig, world(plan.hip), turn);
  setTrunk(rig, orientation, turn, lean + .009 * Math.cos(2 * angle), .24 * lean);
  const pedals = {}, feet = {}, hands = {};
  for (const side of sides) {
    const k = sign(side), leg = rig[side], phase = angle + (k === 1 ? 0 : Math.PI);
    const pedal = pedals[side] = new Vector3(k * bike.pedalOffset, bike.crankLength * Math.cos(phase), bike.crankLength * Math.sin(phase));
    const hip = leg.offset.clone().applyQuaternion(turn).add(pelvis);
    const foot = feet[side] = { hip, yaw, toeBend: 0 };
    // The heel rises on recovery and drops on the power stroke. At the
    // top the shank inclines sharply. Let the heel rise a little further
    // if needed, pivoting about the same spot on the pedal.
    let pitch = (-15 - 3 * Math.cos(phase) + 10 * Math.sin(phase)) * degree;
    for (let pass = 0; pass < 5; pass++) {
      const ankle = world(pedal.clone().sub(soles[side].clone().applyAxisAngle(X, -pitch)));
      if (hip.distanceTo(ankle) > leg.a + leg.b) throw RangeError('Pedal beyond leg reach');
      foot.ankle = ankle;
      foot.pitch = pitch;
      // Knees track a little outside the centre tube, over the second toe.
      poseLeg(leg, foot, yaw - k * .16);
      const forefoot = leg.ball.clone().applyAxisAngle(X, -pitch).applyQuaternion(orientation);
      const bend = ankle.clone().sub(foot.knee).angleTo(forefoot);
      if (bend <= 97 * degree) break;
      pitch -= bend - 97 * degree;
    }
  }
  for (const side of sides) {
    const grip = bike.grips[side], pole = grip.clone().add(new Vector3(sign(side) * .17, -.08, -.4));
    hands[side] = hold(rig, side, plan.fits[side], world(grip), orientation.clone().multiply(rotation(X, .55)), world(pole));
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { origin, orientation, angle, wheelAngle: distance / bike.wheelRadius, pelvis, pedals, feet, hands };
}
