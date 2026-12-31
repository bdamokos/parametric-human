// Taps and swipes of a fingertip on a touchscreen, standing or from a
// wheelchair. The path belongs to the fingertip. The wrist, the elbow and the
// lean of the back follow from it.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

import { readAid } from '../shared/aids.mjs';
import { isAdult } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { armChain, solveHandChain } from './hand-ik.mjs';
import { contactSkin, support, transformPoints } from './kiosk-contact.mjs';
import { buttonFingers } from './kiosk-grip.mjs';
import { ease } from './motion-regions.mjs';
import { handFrame } from './object-grasp.mjs';
import { fitRider } from './ride.mjs';

const { clamp, degToRad, lerp } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z), at = bone => bone.getWorldPosition(v()), turned = bone => bone.getWorldQuaternion(new Quaternion());
const X = v(1, 0, 0), Y = v(0, 1, 0), NONE = v(0, 0, 0);
const OPTIONS = ['props', 'hand', 'yaw', 'origin', 'forward', 'lateral', 'gestures', 'start', 'gaze'];
// The skin rests this close to the glass, in metres, and may miss it by OFF.
const GAP = .0001, OFF = .0004;
// What a finger that points down costs, and how far a hand passes over the edge of the housing.
const STEEP = 2, OVER = .14, FRAME = .022;
// The least distance of the wrist from the shoulder in arm lengths.
const NEAR = .5, soft = (x, round) => (x + Math.hypot(x, round)) / 2;
// Seconds that a tap stays on the glass.
const TAP = .12;
// How far the back leans to the screen, in degrees. The least that reaches is taken.
const LEANS = [2, 5, 9, 13, 17, 22, 27];
const USUAL = {
  ticket: [{ type: 'swipe', from: [.78, .32], to: [.26, .32] }, { type: 'tap', at: [.73, .57] }, { type: 'tap', at: [.68, .91] }],
  cash: [{ type: 'swipe', from: [.76, .48], to: [.3, .48] }, { type: 'tap', at: [.5, .48] }, { type: 'tap', at: [.77, .85] }],
};

// The time at which ease() has come this far.
function unease(share) {
  let low = 0, high = 1;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (ease(middle) < share) low = middle;
    else high = middle;
  }
  return high;
}

function spot(value, name) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) throw TypeError(`Expected ${name} as [from the left, from the top]`);
  if (value.some(x => x < 0 || x > 1)) throw RangeError(`Expected ${name} on the screen, from 0 to 1`);
  return value;
}
function readGestures(list) {
  if (!Array.isArray(list) || !list.length) throw TypeError('Expected a list of gestures');
  return list.map(({ type, ...rest }, i) => {
    const wanted = { tap: ['at', 'seconds'], swipe: ['from', 'to', 'seconds'] }[type], name = `gestures[${i}]`;
    if (!wanted) throw RangeError(`Expected ${name}.type tap or swipe`);
    for (const key in rest) if (!wanted.includes(key)) throw TypeError(`Unknown ${name}.${key}. Expected ` + wanted.join(', '));
    const { seconds } = rest;
    if (seconds !== undefined && !(seconds >= .05 && seconds <= 5)) throw RangeError(`Expected ${name}.seconds from 0.05 to 5`);
    const from = spot(type === 'tap' ? rest.at : rest.from, `${name}.${type === 'tap' ? 'at' : 'from'}`), to = type === 'tap' ? from : spot(rest.to, name + '.to');
    return { type, from, to, seconds };
  });
}

// The index finger meets the glass with its pad, the others are folded away. The
// finger points up along the glass and into it. In a frame with +Z into the glass.
// A key far below the shoulder is met with the finger level or pointing down.
const presentations = side => [.62, .85, .42, 1.15, 1.5, .15, -.15, -.45].flatMap(up => [-.12, -.45, .25, -.8].flatMap(across => [0, -.38, .36, -.8].map(palm =>
  ({ dir: v(side * across, up, 1), palm: v(-side, palm, .1), steep: Math.max(0, .42 - up) }))));
const strain = ({ wristFlex, wristDeviation, pronation }) => .3 * (wristFlex / 1.1) ** 2 + .5 * (wristDeviation / .4) ** 2 + .25 * (pronation / 1.2) ** 4;

/**
 * Work a touchscreen with one finger. Lengths are metres, times seconds, `yaw`
 * radians about +Y. `forward` and `lateral` place the middle of the glass before
 * the person, +X to their left. A place on the glass is [from the left, from the
 * top], 0 to 1. Any second can be sampled in any order.
 */
export function createScreenTouch(human, options = {}) {
  for (const key in options) if (!OPTIONS.includes(key)) throw TypeError(`Unknown touchscreen option "${key}". Expected one of: ` + OPTIONS.join(', '));
  const { props, hand = 'right', yaw = 0, origin = [0, 0, 0], start = .3, gaze = 1 } = options;
  if (!props?.screen?.isObject3D || !props.glass) throw TypeError('Expected props from createTerminalProps');
  if (props.disposed) throw Error('Terminal props have been disposed');
  if (!isAdult(human) || typeof human.setPose !== 'function') throw TypeError('A touchscreen requires an assembled adult');
  if (human.disposed) throw Error('The adult figure has been disposed');
  if (!['left', 'right'].includes(hand)) throw RangeError('Expected left or right hand');
  const gestures = readGestures(options.gestures ?? USUAL[props.kind]), seated = props.stance === 'wheelchair';
  const { forward: asked, lateral = 0 } = options, base = v(...origin);
  for (const [name, value] of Object.entries({ yaw, start, gaze, forward: asked === undefined ? 1 : asked, lateral })) if (!Number.isFinite(value)) throw TypeError('Expected a finite touchscreen ' + name);
  if (!Number.isFinite(base.lengthSq())) throw TypeError('Expected a finite origin');
  if (asked <= 0 || start < 0 || gaze < 0 || gaze > 1) throw RangeError('Expected a positive forward distance, a start of at least 0 and gaze in [0, 1]');

  const { bones, skeleton } = human, side = hand[0], model = handModel(skeleton, side), k = model.sign, wrist = model.hand;
  const facing = new Quaternion().setFromAxisAngle(Y, yaw), home = facing.clone().invert(), world = p => p.applyQuaternion(facing).add(base);
  const fit = seated ? fitRider(human, readAid('wheelchair'), { back: 5, slouch: .25, hands: { left: 'lap', right: 'lap' } }) : null;
  const joints = { ...fit?.pose.joints }, stands = world(v(fit?.pose.root.x ?? 0, 0, fit?.pose.root.z ?? 0));
  if (seated) for (const s of ['l', 'r']) for (const joint of ['shoulder_', 'elbow_']) delete joints[joint + s];
  const stance = { ...fit?.pose, joints, surfaceY: base.y + (fit?.pose.surfaceY ?? 0), root: { x: stands.x, z: stands.z, yaw } };
  human.setPose(stance);
  human.root.updateMatrixWorld(true);
  // Taller people stand further back, or they would bend down with the face to the glass.
  const forward = asked ?? (seated ? .6 : Math.max(.54, .47 * (at(bones['upperarm_' + side]).y - base.y)));
  props.root.position.copy(world(v(lateral, 0, forward)));
  props.root.quaternion.copy(facing);
  props.root.updateMatrixWorld(true);
  if (props.chair) {
    props.chair.position.copy(base);
    props.chair.quaternion.copy(facing);
  }
  const plane = turned(props.screen), centre = at(props.screen), normal = v(0, 0, -1).applyQuaternion(plane), into = normal.clone().negate();
  const across = X.clone().applyQuaternion(plane), up = Y.clone().applyQuaternion(plane);
  const place = ([a, b]) => centre.clone().addScaledVector(across, (.5 - a) * props.width).addScaledVector(up, (.5 - b) * props.tall);

  // A hand that hangs lower than the glass goes round its edge, which takes longer.
  const lower = height => ease(.5 - height / .2), detour = .4 * lower(at(wrist).sub(centre).dot(normal)), reaching = .95 + detour, returning = .9 + detour;
  // The clock. A finger takes longer to a place further away (Fitts 1954).
  const touches = [];
  let clock = start + reaching, last = null;
  for (const [index, { type, from, to, seconds }] of gestures.entries()) {
    const a = place(from), b = place(to), away = last ? a.distanceTo(last) : 0;
    if (last) clock += .2 + .13 * Math.log2(away / .02 + 1);
    const long = seconds ?? (type === 'tap' ? TAP : .26 + .95 * a.distanceTo(b));
    touches.push({ index, type, a, b, down: clock, up: clock += long, hop: .016 + .13 * away });
    last = b;
  }
  const done = clock, duration = done + returning, first = touches[0];

  function bend(lean, eyes, look) {
    human.setPose({ ...stance, joints: { ...joints, spine: { ...joints.spine, lean: (joints.spine?.lean ?? 0) + lean, twist: -k * .55 * lean, side: 0 } },
      gaze: { target: look.toArray(), weight: eyes * gaze, headWeight: eyes * gaze, headShare: .69 } });
  }
  bend(0, 0, first.a);
  const skin = contactSkin(human, side), rest = model.measure(), poking = buttonFingers(model, rest), { girdle } = armChain.rig(skeleton);
  const fingertip = bones['index_03_' + side], shoulder = bones['upperarm_' + side];
  const chain = [shoulder.parent.parent, shoulder.parent, shoulder, bones['lowerarm_' + side], wrist], fingers = [];
  wrist.traverse(bone => { if (bone.isBone && bone !== wrist) fingers.push(bone); });
  model.apply(poking);
  human.root.updateMatrixWorld(true);
  // The hand is stiff while it pokes: where its skin is, seen from the wrist.
  const unturn = turned(wrist).invert(), from = at(wrist).negate().applyQuaternion(unturn);
  const tipShape = transformPoints(skin.tip(), unturn, from), handShape = transformPoints(skin.hand(), unturn, from);
  const ways = presentations(k).map(({ dir, palm, steep }) => {
    const along = dir.normalize(), quaternion = plane.clone().multiply(handFrame(model, along, palm.projectOnPlane(along).normalize()));
    const pad = support(transformPoints(tipShape, quaternion, NONE), into, null), hand = support(transformPoints(handShape, quaternion, NONE), into, null);
    return { quaternion, steep, pad: pad.point, inTheWay: Math.max(0, hand.depth - pad.depth) };
  }).filter(way => way.inTheWay < .0002);
  if (!ways.length) throw RangeError('These fingers cannot touch the glass without another one in the way');

  const spots = touches.flatMap(touch => touch.type === 'tap' ? [{ touch, p: touch.a }] : [{ touch, p: touch.a }, { touch, p: touch.a.clone().lerp(touch.b, .5) }, { touch, p: touch.b }]);
  // Look for the easiest way to hold the hand in the middle of the work first,
  // then for the least lean that brings the best of them to every place.
  const length = chain[3].position.length() + chain[4].position.length(), size = shoulder.getWorldScale(v()).x, central = spots.reduce((sum, { p }) => sum.addScaledVector(p, 1 / spots.length), v());
  const goalOf = (way, p) => p.clone().addScaledVector(normal, GAP).sub(way.pad);
  function leaning(places, list, enough) {
    const waiting = places.map(() => new Set(list));
    for (const lean of LEANS) {
      if (places.every((_, i) => waiting[i].size <= list.length - enough)) break;
      bend(lean, 1, first.a);
      const joint = at(shoulder), most = LEANS.at(-1) === lean;
      for (const [i, p] of places.entries()) for (const way of waiting[i]) {
        const goal = goalOf(way, p);
        if (!most && goal.distanceTo(joint) > length * size + .05) continue;
        const pose = solveHandChain(skeleton, hand, { position: goal, quaternion: way.quaternion }, { spine: false }), off = pose.positionError + .1 * pose.orientationError;
        if (!most && (off > OFF || pose.elbowFlex < .35)) continue;
        waiting[i].delete(way);
        way.at[i] = { lean, elbow: pose.elbow.clone().sub(joint).applyQuaternion(home) };
        way.cost += strain(pose) + .02 * lean + (off > OFF ? 50 + 100 * off : 0);
        way.off = Math.max(way.off, off);
        if (off > OFF) way.short ??= p;
      }
    }
    return list.filter(way => places.every((_, j) => way.at[j])).sort((a, b) => a.cost - b.cost);
  }
  const fresh = way => ({ ...way, cost: STEEP * way.steep, off: 0, short: undefined, at: [] });
  const tried = leaning(spots.map(({ p }) => p), leaning([central], ways.map(fresh), 12).slice(0, 12).map(fresh), 12);
  const best = tried.reduce((a, b) => b.cost < a.cost ? b : a);
  if (best.off > OFF) {
    const { touch } = spots.find(({ p }) => p === best.short);
    throw RangeError(`gestures[${touch.index}] is out of the reach of the ${hand} hand. Change height, forward or lateral`);
  }
  spots.forEach((spot, i) => Object.assign(spot, best.at[i]));
  // The forearm along +Y with the plane of the bent elbow across it. An arm that
  // is all but straight has no such plane, so the solved ones take it from their pole.
  const elbowBone = bones['lowerarm_' + side];
  function forearm(pole) {
    const joint = at(elbowBone), along = at(wrist).sub(joint).normalize(), top = at(shoulder), across = (pole?.clone() ?? joint).sub(top).cross(pole ? at(wrist).sub(top) : along).projectOnPlane(along).normalize();
    return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, along, across.clone().cross(along)));
  }
  // The pad of the finger, fixed to its last bone.
  const padAt = (() => {
    model.apply(poking);
    human.root.updateMatrixWorld(true);
    return fingertip.worldToLocal(best.pad.clone().applyQuaternion(turned(wrist).multiply(best.quaternion.clone().invert())).add(at(wrist)));
  })();

  // Lean and elbow go from place to place with the finger.
  const knots = spots.map(({ touch, p, lean, elbow }) => ({ lean, elbow, time: p === touch.a ? touch.down : p === touch.b ? touch.up : (touch.down + touch.up) / 2 }));
  for (const touch of touches) if (touch.type === 'tap') knots.push({ ...knots.find(knot => knot.time === touch.down), time: touch.up });
  knots.sort((a, b) => a.time - b.time);
  function carried(time) {
    const i = knots.findIndex(knot => knot.time > time), b = knots[i < 0 ? knots.length - 1 : i], a = knots[Math.max(0, i < 0 ? knots.length - 1 : i - 1)];
    const u = a === b ? 0 : ease((time - a.time) / (b.time - a.time));
    return { lean: lerp(a.lean, b.lean, u), elbow: a.elbow.clone().lerp(b.elbow, u) };
  }
  // Where the pad should be, and how far off the glass.
  const swiped = (touch, time) => { const u = clamp((time - touch.down) / (touch.up - touch.down), 0, 1); return touch.a.clone().lerp(touch.b, u * u * (3 - 2 * u)); };
  function path(time) {
    const i = touches.findLastIndex(touch => touch.down <= time), touch = touches[Math.max(0, i)], next = touches[i + 1];
    if (i < 0) return { p: touch.a.clone(), off: 0 };
    if (time <= touch.up || !next) return { p: swiped(touch, time), off: 0, touch: time <= touch.up ? touch : null };
    const u = (time - touch.up) / (next.down - touch.up);
    return { p: touch.b.clone().lerp(next.a, ease(u)), off: next.hop * Math.sin(Math.PI * u) ** 1.3 };
  }
  // The eyes are at the next place before the finger sets out.
  function look(time) {
    const p = first.a.clone();
    for (const [i, touch] of touches.entries()) {
      if (i) p.lerp(touch.a, ease((time - touches[i - 1].up + .06) / .24));
      if (touch.type === 'swipe') p.lerp(touch.b, .7 * ease((time - touch.down) / (touch.up - touch.down)));
    }
    return p;
  }
  // A list goes on by itself for a moment when the finger lets go.
  function scrolled(time) {
    return touches.reduce((sum, touch) => {
      if (touch.type !== 'swipe' || time <= touch.down) return sum;
      const own = place([0, 0]).sub(swiped(touch, time)).dot(across) - place([0, 0]).sub(touch.a).dot(across), late = time - touch.up;
      const whole = touch.a.clone().sub(touch.b).dot(across);
      return sum + (own + (late > 0 ? .22 * whole * (1 - Math.exp(-late / .16)) : 0)) / props.width;
    }, 0);
  }

  let disposed = false;
  function sample(seconds) {
    if (disposed || props.disposed) throw Error('Touchscreen has been disposed');
    if (human.disposed) throw Error('The adult figure has been disposed');
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite touchscreen sample time');
    const time = clamp(seconds, 0, duration), share = ease((time - start) / reaching) * (1 - ease((time - done) / returning));
    const { lean, elbow } = carried(time), { p, off, touch } = path(time);
    bend(lean * share, .15 + .85 * ease((time - start + .3) / .4) * (1 - ease((time - done) / .5)), look(time));
    let solved = null;
    if (share > 0) {
      const limb = [...chain, ...fingers], before = limb.map(b => b.quaternion.clone());
      const digits = rest.map((angle, i) => lerp(angle, poking[i], ease(share / .8)));
      model.apply(digits);
      human.root.updateMatrixWorld(true);
      const reach = (position, quaternion, elbowPole) => {
        solved = solveHandChain(skeleton, hand, { position, quaternion, elbowPole, elbowFixed: true }, { spine: false });
        model.apply(digits);
        human.root.updateMatrixWorld(true);
      };
      const pole = at(elbowBone).lerp(elbow.applyQuaternion(facing).add(at(shoulder)), share), goal = p.clone().addScaledVector(normal, GAP + off);
      if (share < 1) {
        // The way there and back belongs to the wrist. How the hand sits on the
        // forearm goes from how it hangs to how it is on the glass, so the wrist
        // is never asked for a turn that it cannot make.
        const hangs = at(wrist), turn = turned(wrist), loose = forearm().invert().multiply(turn), there = goalOf(best, p).addScaledVector(normal, off);
        reach(there, best.quaternion, pole);
        const placed = forearm(pole).invert().multiply(best.quaternion);
        // It comes up in front of the glass. A hand that hangs lower than a screen
        // that lies back comes up before its lower edge first, beside the machine,
        // and turns in over the glass once it is above that edge.
        const away = hangs.sub(there), above = away.dot(normal), below = lower(above), ends = there.clone().sub(centre).dot(up), starts = ends + away.dot(up);
        const crossing = ends > starts ? unease(clamp((-props.tall / 2 - FRAME - .03 - starts) / (ends - starts), 0, 1)) : 0, wait = below * clamp((.5 - crossing) / (1 - crossing), 0, .5);
        const late = ease((share - wait) / (1 - wait)), arc = above * (1 - share) + .12 * Math.sin(Math.PI * share) ** 2 * (1 - share);
        const over = lerp(above, OVER, ease(share / .5)) * (1 - ease((share - .5) / .5));
        const position = there.addScaledVector(up, away.dot(up) * (1 - lerp(share, late, below))).addScaledVector(across, away.dot(across) * (1 - lerp(share, ease((share - .4) / .6), below))).addScaledVector(normal, lerp(arc, over, below));
        // Nobody folds the elbow all the way for this: the hand passes well in front of the shoulder.
        const ahead = v(0, 0, 1).applyQuaternion(facing), apart = position.clone().sub(at(shoulder)), front = apart.dot(ahead), least = Math.sqrt(soft((NEAR * length * size) ** 2 - apart.lengthSq() + front ** 2, .02));
        position.addScaledVector(ahead, ease(share / .35) * (1 - ease((share - .65) / .35)) * soft(least - front, .05));
        reach(position, turn.slerp(best.quaternion, share), pole);
        reach(position, forearm(pole).multiply(loose.slerp(placed, lerp(share, ease(share / .85), below))), pole);
      } else {
        // The finger and the hand are one rigid thing, which tells where the wrist goes.
        const position = goal.clone().sub(fingertip.localToWorld(padAt.clone()).sub(at(wrist)).applyQuaternion(best.quaternion.clone().multiply(turned(wrist).invert())));
        for (let i = 0; i < 4; i++) {
          reach(position, best.quaternion, pole);
          const miss = goal.clone().sub(fingertip.localToWorld(padAt.clone()));
          // The deepest skin decides about the glass, not one point of the pad.
          miss.addScaledVector(into, goal.dot(into) - miss.dot(into) - support(skin.tip(), into, null).depth);
          if (miss.lengthSq() < 1e-10) break;
          if (i < 3) position.add(miss);
        }
      }
      const settle = ease(share / .3);
      if (settle < 1) limb.forEach((b, i) => b.quaternion.copy(before[i].slerp(b.quaternion, settle)));
      girdle.drive(side);
      human.root.updateMatrixWorld(true);
    }
    const { depth, point } = support(skin.tip(), into, p), gap = centre.dot(into) - depth;
    const contact = !!touch && gap > -OFF && gap < OFF;
    const local = point.clone().sub(centre), u = .5 - local.dot(across) / props.width, y = .5 - local.dot(up) / props.tall, scroll = scrolled(time);
    const state = contact ? { down: true, type: touch.type, index: touch.index, u, v: y } : null;
    props.update({ touch: state, scroll });
    return { time, phase: time <= start || time >= duration ? 'rest' : time < first.down ? 'reach' : touch ? 'touch' : time > done ? 'withdraw' : 'move',
      contact, unreachable: !!touch && !contact, gap, point, normal: normal.clone(), touch: state, scroll, lean: lean * share, arm: solved };
  }
  return { sample, duration, hand, gestures: touches.map(({ type, down, up: lift }) => ({ type, down, up: lift })), terminal: props.root, chair: props.chair,
    props: [props.root, ...props.chair ? [props.chair] : []],
    dispose() {
      if (disposed) return;
      disposed = true;
      props.dispose();
    } };
}
