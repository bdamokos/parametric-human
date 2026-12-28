// A person under an umbrella. Runs after any solver that has posed the whole
// figure, such as a walk, an arrival, a wait or idle life, and takes over one
// arm, the shoulders and the head. Metres, radians, seconds, world space.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { expectNumbers, expectOptions } from '../shared/options.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { bendTrunk } from './aided.mjs';
import { DROP_SPEED } from './garment-air.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { holdTarget } from './hand-holds.mjs';
import { X, Y, Z, face, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';
import { measureArms } from './push-plan.mjs';

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
// Less than the rain slants, so that the canopy still lies over the head.
const STEEPEST = 34 * degree, LEANS = .95;
// The hand answers the slow part of the gusts, over the last .8 s.
const HEEDS = [0, .2, .4, .6, .8];

// What stands out furthest from a head with its hair and hat: points in the
// frame of the head joint, by height and direction.
function outline(figure) {
  const { head, neck_01: neck } = figure.bones;
  figure.root.updateWorldMatrix(true, true);
  const inverse = head.matrixWorld.clone().invert(), base = v().setFromMatrixPosition(neck.matrixWorld), top = v().setFromMatrixPosition(head.matrixWorld), size = head.getWorldScale(v()).x;
  const up = top.clone().sub(base).normalize(), ahead = v(0, 0, 1), side = up.clone().cross(ahead).normalize();
  ahead.crossVectors(side, up);
  const rim = new Map(), roof = new Map(), p = v(), off = v(), hidden = new Set(figure.lod.slice(1).flat().filter(mesh => !figure.lod[0].includes(mesh)));
  const better = (map, key, score) => { if (!(map.get(key)?.score >= score)) map.set(key, { score, at: p.clone() }); };
  const visit = object => {
    if (object.isMesh && !hidden.has(object) && object.geometry?.attributes.position) {
      const { count } = object.geometry.attributes.position;
      for (let i = 0; i < count; i++) {
        object.getVertexPosition(i, p).applyMatrix4(object.matrixWorld);
        off.subVectors(p, base).divideScalar(size);
        const high = off.dot(up);
        // Hair that hangs lower than the jaw gives way to the shaft.
        if (high < .07 || off.lengthSq() > .3) continue;
        const x = off.dot(side), z = off.dot(ahead), r = Math.hypot(x, z), turn = Math.round(12 * Math.atan2(x, z) / Math.PI);
        better(rim, Math.round(high / .02) * 100 + turn, r);
        better(roof, Math.round(r / .03) * 100 + turn, high);
      }
    }
    object.children.forEach(visit);
  };
  visit(figure.root);
  return [...rim.values(), ...roof.values()].map(({ at }) => at.applyMatrix4(inverse));
}

/**
 * Puts `umbrella` from createUmbrella in the `hand` of a figure. `hunch` from 0
 * to 1 is how much the wearer draws in from the rain. `clearance` is the room
 * between the frame of the open umbrella and hair or hat. A `weather` from
 * createWeather tilts it.
 */
export function createUmbrellaHold(human, umbrella, options = {}) {
  expectOptions(options, ['hand', 'weather', 'hunch', 'clearance'], 'option for an umbrella hold');
  const { hand = 'right', weather, hunch = 1, clearance = .03 } = options, { skeleton, bones } = human;
  if (!sides.includes(hand)) throw new RangeError('Expected hand left or right');
  expectNumbers({ hunch, clearance }, 'an umbrella hold');
  const { type, grip, under, state } = umbrella.userData, k = hand === 'left' ? 1 : -1, other = hand === 'left' ? 'right' : 'left';
  const rig = rigFor(skeleton), arms = measureArms(skeleton, rig), girdle = shoulderGirdle(skeleton), helpers = createHelperDriver(human), points = outline(human), long = arms.upper + arms.fore;
  const place = name => v().setFromMatrixPosition(bones[name].matrixWorld), turned = link => link.b.getWorldQuaternion(new Quaternion()).multiply(link.q.clone().invert());
  const loop = umbrella.getObjectByName('umbrella_loop');
  // holdTarget thinks of somebody at the origin who faces +Z.
  function holdFor(type, radius, at, axis, shoulder, yaw) {
    const turn = face(yaw), back = turn.clone().invert(), { position, fingerDir, palmNormal, elbowPole, grasp } = holdTarget({ type, hand, radius }, at.clone().sub(shoulder).applyQuaternion(back), axis.clone().applyQuaternion(back), v(), arms);
    for (const way of [position, fingerDir, palmNormal, elbowPole]) way.applyQuaternion(turn);
    return { position: position.add(shoulder), fingerDir, palmNormal, elbowPole: elbowPole.add(shoulder), grasp };
  }
  const skyward = v(), limit = { spine: false, forearmRadius: .062 * long }, live = { dead: false };

  // The wind that the wearer has felt lately. Eddies travel with the wind, so
  // what passed here a moment ago is now a little way downwind.
  function felt(at, velocity) {
    const wind = v();
    if (weather) {
      const sample = v(), { velocity: mean } = weather;
      for (const ago of HEEDS) wind.add(weather.at(at.x + mean.x * ago, at.y + mean.y * ago, at.z + mean.z * ago, sample));
      wind.divideScalar(HEEDS.length);
    }
    return wind.sub(velocity);
  }

  // Where the grip is and which way the shaft points, so that the canopy lies
  // between the head and the rain and touches neither hair nor hat.
  function shelter(shoulder, headFrame, drops, ahead, aside) {
    const skull = points.map(p => p.clone().applyMatrix4(headFrame)), middle = skull.reduce((sum, p) => sum.add(p), v()).divideScalar(skull.length);
    const against = drops.clone().negate().normalize(), tilt = against.angleTo(Y), lean = Math.min(STEEPEST, LEANS * tilt);
    if (tilt > 1e-6) against.applyQuaternion(rotation(against.clone().cross(Y).normalize(), tilt - lean));
    const height = state.crown, at = shoulder.clone().addScaledVector(ahead, .4 * long).addScaledVector(aside, .015 * k + .3 * against.dot(aside)).addScaledVector(Y, -.2 * long), axis = v(), off = v();
    const fits = () => {
      // The crown would best be where the rain to the head comes from.
      const from = middle.clone().sub(at), b = from.dot(against), c = from.lengthSq() - height * height, far = -b + Math.sqrt(Math.max(0, b * b - c));
      axis.copy(from.addScaledVector(against, far)).normalize().lerp(against, plumb).normalize();
    };
    let room = 0, plumb = .35;
    for (let round = 0; round < 16; round++) {
      fits();
      let low = Infinity, near = Infinity;
      const push = v();
      for (const p of skull) {
        off.subVectors(p, at);
        const high = off.dot(axis);
        off.addScaledVector(axis, -high);
        const wide = off.length();
        if (state.open > .5 && wide < state.radius) low = Math.min(low, under(wide) - high);
        if (high > -.1 && high < height && wide < near) { near = wide; push.copy(off).setY(0).normalize().negate(); }
      }
      room = low;
      const lift = Math.max(0, clearance - low), out = Math.max(0, .036 - near);
      if (lift + out < 5e-4 || round === 15) break;
      // Wide hair leaves less room to lean the shaft over it.
      plumb = Math.min(.8, plumb + 3 * out);
      at.addScaledVector(axis, 1.25 * lift).addScaledVector(push, 1.1 * out);
      // An elbow folds only so far.
      const away = at.clone().sub(shoulder), least = .62 * long;
      if (away.length() < least) at.addScaledVector(ahead, -away.dot(ahead) + Math.sqrt(Math.max(0, away.dot(ahead) ** 2 + least * least - away.lengthSq())));
    }
    return { at, axis, room };
  }

  /**
   * Call after posing and before clothes and hair. `raise` goes from 0, carried
   * low, to 1, held overhead, and `velocity` is how fast the wearer moves in m/s.
   */
  function update({ raise = 1, velocity = [0, 0, 0] } = {}) {
    if (live.dead) throw new Error('This umbrella hold has been disposed');
    if (!(raise >= 0 && raise <= 1)) throw new RangeError('Expected raise from 0 to 1');
    human.root.updateWorldMatrix(true, true);
    const going = velocity.isVector3 ? velocity : v(...velocity), up = smooth(raise);
    const facing = Z.clone().applyQuaternion(girdle.chestTurn()), yaw = -Math.atan2(facing.x, facing.z), across = X.clone().applyQuaternion(face(yaw)), ahead = Z.clone().applyQuaternion(face(yaw));
    const palmNow = place('hand_' + hand[0]).lerp(rig[hand].knuckle ? place('middle_01_' + hand[0]) : place('hand_' + hand[0]), .7);

    // Shoulders up, chin down, and a little into the wind.
    const wind = felt(place('head'), going), blow = Math.hypot(wind.x, wind.z), draw = clamp(hunch, 0, 1) * up * clamp((weather?.rain > 0 ? .55 : .2) + blow / 14, 0, 1);
    const into = Math.min(5 * degree, .5 * degree * blow) * up * clamp(hunch, 0, 1), way = blow > 1e-6 ? wind.clone().setY(0).divideScalar(-blow) : v();
    bendTrunk(rig, yaw, into * way.dot(ahead) + 1.5 * degree * draw, .6 * into * way.dot(across));
    bones.spine_01.updateWorldMatrix(false, true);
    if (rig.neck && rig.head) {
      const was = [rig.neck, rig.head].map(turned);
      [[rig.neck, 7], [rig.head, 9]].forEach(([link, nod], i) => {
        setWorld(link, rotation(across, nod * degree * draw).multiply(was[i]));
        link.b.updateWorldMatrix(false, true);
      });
    }
    const shrug = side => ({ ...girdle.controls[side[0]], lift: (girdle.controls[side[0]].lift ?? 0) + 7 * draw, protract: (girdle.controls[side[0]].protract ?? 0) + 5 * draw });
    girdle.settle(other, shrug(other));
    girdle.settle(hand, shrug(hand));

    const shoulder = place('upperarm_' + hand[0]), drops = wind.clone().setY(wind.y - DROP_SPEED), radius = grip.radius;
    const { at, axis, room } = shelter(shoulder, bones.head.matrixWorld, drops, ahead, across);
    const reach = at.clone().sub(shoulder), most = .97 * long + .5 * arms.palm;
    if (reach.length() > most) at.copy(shoulder).add(reach.setLength(most));
    const high = holdFor('pole', radius, at, axis, shoulder, yaw);
    // Carried, it points ahead beside the leg. A long one that is rolled up is
    // held where it balances, and slides through the hand on its way up.
    const balance = type === 'stick' ? 1 - smooth(state.open / .15) : 0, slide = .3 * balance * (1 - up);
    const side = palmNow.clone().addScaledVector(across, .035 * k), dip = (type === 'stick' ? 12 : 28) * degree, lowered = ahead.clone().multiplyScalar(Math.cos(dip)).addScaledVector(Y, -Math.sin(dip));
    const low = up < 1 && holdFor('rail', radius + .009 * balance, side, lowered, shoulder, yaw);
    const target = low ? between(low, high, up) : high;
    const { positionError } = solveHandChain(skeleton, hand, { ...target, shoulder: { lift: 7 * draw, protract: 5 * draw } }, limit);
    helpers();

    // The umbrella goes where the hand really is.
    const { b, normal } = rig[hand].hand, frame = turned(rig[hand].hand), dir = v(0, -1, 0).applyQuaternion(frame), palm = normal.clone().applyQuaternion(frame), beside = dir.clone().cross(palm), { bar } = target.grasp;
    const shaft = beside.multiplyScalar(bar.axis[0]).addScaledVector(dir, bar.axis[2]).normalize();
    const heart = v().setFromMatrixPosition(b.matrixWorld).addScaledVector(palm, bar.at[1]).addScaledVector(dir, bar.at[2]).addScaledVector(shaft, .17 * arms.palm - slide);
    // The crook opens away from the wearer.
    const back = ahead.clone().addScaledVector(shaft, -ahead.dot(shaft));
    if (back.lengthSq() < 1e-4) back.copy(Y).addScaledVector(shaft, -Y.dot(shaft));
    back.normalize().negate();
    const matrix = new Matrix4().makeBasis(shaft.clone().cross(back), shaft, back).setPosition(heart);
    if (umbrella.parent) {
      umbrella.parent.updateWorldMatrix(true, false);
      matrix.premultiply(new Matrix4().copy(umbrella.parent.matrixWorld).invert());
    }
    matrix.decompose(umbrella.position, umbrella.quaternion, v());
    if (loop) loop.quaternion.setFromUnitVectors(Y, skyward.copy(Y).applyQuaternion(umbrella.getWorldQuaternion(new Quaternion()).invert()));
    umbrella.updateMatrixWorld(true);
    return { positionError, tilt: shaft.angleTo(Y), clearance: room, wind };
  }
  return { update, dispose() { live.dead = true; points.length = 0; } };
}

// A hand on its way from one hold to another.
function between(a, b, t) {
  const frame = ({ fingerDir, palmNormal }) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(fingerDir, palmNormal, fingerDir.clone().cross(palmNormal)));
  const turn = frame(a).slerp(frame(b), t), mix = (p, q) => p.map((x, i) => x + (q[i] - x) * t), axis = v(...mix(a.grasp.bar.axis, b.grasp.bar.axis)).normalize();
  return { position: a.position.clone().lerp(b.position, t), fingerDir: X.clone().applyQuaternion(turn), palmNormal: Y.clone().applyQuaternion(turn), elbowPole: a.elbowPole.clone().lerp(b.elbowPole, t),
    grasp: { ...b.grasp, radius: a.grasp.radius + (b.grasp.radius - a.grasp.radius) * t, bar: { at: mix(a.grasp.bar.at, b.grasp.bar.at), axis: axis.toArray() } } };
}
