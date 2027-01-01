// A person opens a hinged door and walks through. The place of the door is all
// a scene has to give: planDoor finds where to stand, which hand, when the leaf
// moves and when the hand lets go, and evaluateDoor poses any moment of it.
//
// The walk is two plans of footsteps, to the handle and on through the opening.
// The second begins while the first still settles, and the leaf turns while the
// body already moves. The hand holds the hardware, then the panel, and gives
// the leaf its motion. Times are tried until the leaf keeps clear of the body. Metres,
// seconds, and degrees for what a caller sees. Sources: docs/doors.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { KNOB, LEVER, PULL_BAR, PUSH_PLATE, handleIn, leafIn, readDoor, signsOf } from '../shared/door-geometry.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { drawnHandSkin, patch, patchPoint, poseSkin } from '../shared/hand-contact.mjs';
import { FINGERS, namedAngles } from '../shared/hand-model.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { block, closeHand, handTurn, rod } from './control-grip.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { solveFingerGrasp, solveHandChain } from './hand-ik.mjs';
import { holdTarget, shoulderHeight } from './hand-holds.mjs';
import { rigFor, setWorld } from './locomotion-rig.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { measureArms } from './push-plan.mjs';

const degree = Math.PI / 180, X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), STEP = 1 / 15;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const ease = x => { const u = clamp(x); return u * u * u * (10 + u * (6 * u - 15)); };
const sign = side => side === 'left' ? 1 : -1;
const OPTIONS = ['door', 'start', 'through', 'hand', 'close', 'speed', 'seed', 'walker', 'lever'];
// Seconds. The hand sets off for the handle before the last foot lands, and is
// there soon after. All of these are choices, made by eye.
const REACH = .62, LAND = .1, CLOSE = .16, LEAVE = .5, MERGE = .55;
// How near the body may come to the leaf and the frame, clothes included.
const CLEAR = .02, CLOTH = .012, CLOSE_ROOM = .002, SPARE = .004;
// After unlatching, the palm takes over on the panel.
const LEAF = { push: { from: 18, least: 55, most: 80, transfer: .42, firstShare: .3, coast: 14 }, pull: { from: 29, least: 47, most: 84, transfer: .80, firstShare: .36, coast: 20 },
  // A hand that keeps the handle lets go early, and the leaf swings on by itself.
  keep: { least: 45, most: 60, transfer: 0, coast: 35, rest: 80, glide: .6 } };
const lent = bone => [bone, bone.position.clone(), bone.quaternion.clone()];
const restore = saved => { for (const [bone, p, q] of saved) { bone.position.copy(p); bone.quaternion.copy(q); } saved[0][0].updateWorldMatrix(true, true); };

// Where the hand is on the closed door, in the frame of the opening, for a
// shoulder that stands there.
function takeHandle(door, hand, centre, shoulder, arms) {
  const { h } = signsOf(door), { type } = door.handle, palm = arms.palm;
  if (type === 'lever') {
    const rail = holdTarget({ type: 'rail', hand, radius: LEVER.radius }, centre, X, shoulder, arms);
    const { y, z } = rail.palmNormal;
    // Load the bar from above. The fingers come around it from that side.
    if (y < -.67) return rail;
    const roll = (Math.atan2(.25, -1) - Math.atan2(z, y)) / degree;
    return vary(rail, centre, X, roll);
  }
  if (type === 'pull_bar' && door.opens === 'pull') return holdTarget({ type: 'pole', hand, radius: PULL_BAR.radius }, centre, Y, shoulder, arms);
  const elbowPole = shoulder.clone().add(new Vector3(.45 * sign(hand), -1, -.35));
  if (type === 'pull_bar') {
    // The ball of the hand and the fingers on the plate, the heel a little off
    // it: a wrist does not bend back far enough for a flat palm this low. Tall
    // people put it higher up.
    const off = 24, dir = new Vector3(-.1 * sign(hand) * Math.cos(off * degree), Math.cos(off * degree), Math.sin(off * degree)).normalize(), normal = new Vector3(0, 0, 1);
    normal.addScaledVector(dir, -normal.dot(dir)).normalize();
    return { position: centre.clone().add(new Vector3(h * .025, .2 + clamp((shoulder.y - 1.44) * .45, 0, .08), 0)).addScaledVector(dir, -palm).addScaledVector(normal, -.014), fingerDir: dir, palmNormal: normal, grasp: { type: 'flat_palm' }, elbowPole };
  }
  // A hand comes to a knob from the room. The palm is over the front of the
  // ball and looks at the leaf and down, the fingers reach round it, and the
  // thumb closes from the other side. The ball stays a little off the palm.
  const ahead = centre.clone().sub(shoulder).setY(0).normalize(), up = 30 * degree;
  const dir = ahead.clone().multiplyScalar(Math.cos(up)).addScaledVector(Y, Math.sin(up)), normal = ahead.multiplyScalar(Math.sin(up)).addScaledVector(Y, -Math.cos(up));
  return { position: centre.clone().addScaledVector(dir, -palm).addScaledVector(normal, -KNOB.radius - .010), fingerDir: dir, palmNormal: normal,
    grasp: { type: 'cylinder', radius: KNOB.radius }, elbowPole };
}

// A hand flat on the leaf near its edge, in the frame of the opening with the
// door closed. The fingers point up, `roll` degrees to the side of the hinges,
// and the heel of the hand is `off` degrees from the leaf.
function onLeaf(door, y, inset, roll, off, palm) {
  const { h, s } = signsOf(door), front = leafIn(door, 0).elements[14] - (s + 1) * door.thickness / 2, a = roll * degree, b = off * degree;
  const into = new Vector3(0, 0, s), dir = new Vector3(h * Math.sin(a), Math.cos(a), 0).multiplyScalar(Math.cos(b)).addScaledVector(into, Math.sin(b)), normal = into.clone().addScaledVector(dir, -into.dot(dir)).normalize();
  const x = -h * (door.width / 2 - inset);
  return { position: new Vector3(x, y, front + (s > 0 ? 0 : door.thickness)).addScaledVector(dir, -palm).addScaledVector(normal, -.014), fingerDir: dir, palmNormal: normal, grasp: { type: 'flat_palm' } };
}
const basis = ({ fingerDir, palmNormal }) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(palmNormal.clone().cross(fingerDir), palmNormal, fingerDir));

// The same hold with the hand rolled round the bar and lying more or less
// aslant on it, in degrees. A palm on a plate and a hand on a knob only spin.
function vary({ position, fingerDir, palmNormal, ...rest }, centre, axis, roll, slant = 0) {
  const hand = [position.clone().sub(centre), fingerDir.clone(), palmNormal.clone()];
  for (const p of hand) p.applyAxisAngle(palmNormal, slant * degree);
  for (const p of hand) p.applyAxisAngle(axis, roll * degree);
  const [from, dir, normal] = hand;
  return { ...rest, position: from.add(centre), fingerDir: dir, palmNormal: normal };
}

function fitGrip(skin, scale, hold, grip, solids, palm = .7, { lever, knob } = {}) {
  const { model } = skin;
  solveFingerGrasp(model.skeleton, model.side, { type: 'cylinder', radius: knob ? .045 : hold.grasp.radius });
  const values = model.measure(), turn = handTurn(model, hold.fingerDir, hold.palmNormal);
  const touches = FINGERS.map(digit => ({ patch: digit + '.pad', solid: grip, face: .12, weight: lever ? .86 : digit === 'pinky' && !palm ? .1 : .65 }));
  if (lever) {
    poseSkin(skin, values);
    for (const touch of touches) {
      const pad = patchPoint(skin, patch(skin, touch.patch)).multiplyScalar(scale).applyQuaternion(turn).add(hold.position);
      // The wrist and palm rest above the shaft, the soft pads wrap below it.
      touch.at = pad.setY(lever.y - .009).setZ(lever.z - .005);
      touch.slide = .008;
    }
  }
  touches.push({ patch: 'thumb.pad', solid: grip, face: .18, weight: .8 });
  if (knob) {
    // The pads lie round the widest part of the ball, the thumb across from the
    // first two fingers.
    const over = hold.palmNormal.clone().negate().setZ(0).normalize(), aside = hold.fingerDir.clone().cross(hold.palmNormal).multiplyScalar(model.side === 'l' ? -1 : 1).setZ(0);
    aside.addScaledVector(over, -aside.dot(over)).normalize();
    [[34, 8], [-3, 4], [-40, 8], [-72, 30], [138, 8]].forEach(([angle, near], i) => {
      const at = over.clone().multiplyScalar(Math.cos(angle * degree)).addScaledVector(aside, Math.sin(angle * degree)).multiplyScalar(Math.cos(near * degree)).setZ(-Math.sin(near * degree)).multiplyScalar(KNOB.radius + .0013).add(knob);
      Object.assign(touches[i], { at, slide: .0015, weight: .8 });
    });
  }
  if (palm) touches.push({ patch: 'palm@.86,0', solid: grip, face: lever ? .16 : 0, weight: palm });
  const task = { position: hold.position, turn, values, scale, solids, touches, hold: { shift: .012, turn: .18 } };
  let fit = closeHand(skin, task);
  if (fit.deep > .0015) {
    const easy = touches.map(t => ({ ...t, weight: .4 * t.weight }));
    const again = closeHand(skin, { ...task, position: fit.position, turn: fit.turn, values: fit.values, touches: easy, hold: 0, steps: 28 });
    if (again.deep < fit.deep) fit = again;
    if (fit.deep > .003) {
      const position = fit.position.clone().addScaledVector(hold.palmNormal, -.006);
      const away = closeHand(skin, { ...task, position, turn: fit.turn, values: fit.values, touches: easy, hold: { shift: .006, turn: .18 }, steps: 32 });
      if (away.deep < fit.deep) fit = away;
    }
    if (!palm && fit.deep > .002) {
      const { position, turn, values } = fit;
      const points = poseSkin(skin, values), point = new Vector3(), normal = new Vector3();
      const depth = Math.max(...Array.from({ length: skin.count }, (_, i) => -grip(point.fromArray(points, 3 * i).multiplyScalar(scale).applyQuaternion(turn).add(position), normal)));
      const settled = closeHand(skin, { position, turn, values, solids: [grip], touches: [], hold: 0, scale, steps: 38 });
      if (settled.deep < depth) fit = { ...settled, contacts: fit.contacts };
    }
  }
  if (!palm) {
    // Keep the thumb in opposition after letting the other pads clear the ball.
    const thumbed = closeHand(skin, { ...fit, solids: [grip], touches: [touches[4]], loose: ['thumb'], hold: 0, scale, steps: 24 });
    if (thumbed.deep < .004 && Math.abs(thumbed.contacts[0].gap) < .003) {
      fit = { ...thumbed, contacts: [...fit.contacts.filter(touch => touch.patch !== 'thumb.pad'), ...thumbed.contacts] };
    }
  }
  let opposition = 0;
  if (knob) {
    const directions = seated => {
      poseSkin(skin, seated.values);
      const direction = digit => patchPoint(skin, patch(skin, digit + '.pad')).multiplyScalar(scale).applyQuaternion(seated.turn).add(seated.position).sub(knob).normalize();
      return { against: direction('index').add(direction('middle')).normalize(), thumb: direction('thumb') };
    };
    const { against, thumb } = directions(fit);
    let across = against.dot(thumb);
    if (across > -.55) {
      // The thumb lies on the far side of the ball from the first two pads.
      const at = thumb.multiplyScalar(.24).addScaledVector(against, -.76).setLength(KNOB.radius + .0013).add(knob);
      const opposed = closeHand(skin, { ...fit, solids: [grip], touches: [{ ...touches[4], at, slide: .007 }], loose: ['thumb'], hold: 0, scale, steps: 28 });
      const after = directions(opposed), score = after.against.dot(after.thumb);
      if (opposed.deep < .003 && Math.abs(opposed.contacts[0].gap) < .003 && score < across) {
        across = score;
        fit = { ...opposed, contacts: [...fit.contacts.filter(touch => touch.patch !== 'thumb.pad'), ...opposed.contacts] };
      }
    }
    opposition = .009 * Math.max(0, across + .55);
  }
  return { ...hold, position: fit.position, fingerDir: model.palm.along.clone().applyQuaternion(fit.turn), palmNormal: model.palm.normal.clone().applyQuaternion(fit.turn),
    grasp: { type: 'angles', angles: namedAngles(model, fit.values) }, fit: fit.contacts.reduce((sum, contact) => sum + Math.abs(contact.gap), 3 * fit.deep + opposition), depth: fit.deep };
}

// Settle the library's wrap on the actual metal. Fitting in the closed door's
// frame means the same fingers stay on the same spots as the handle turns.
function handleFitter(skin, scale, door, centre) {
  const { h, s } = signsOf(door), { width, wall, thickness, handle } = door;
  const face = s * wall / 2 - (s + 1) * thickness / 2;
  const plane = (point, normal) => { normal.set(0, 0, -1); return face - point.z; };
  const pivot = new Vector3(-h * (width / 2 - handle.backset), handle.height, face);
  const shifted = (axis, by) => centre.clone().addScaledVector(axis, by);
  const rail = handle.type === 'lever';
  const air = .0013; // room for the wrist to yield under load
  const grip = rail ? rod(shifted(new Vector3(h, 0, 0), LEVER.bend - LEVER.grip), shifted(new Vector3(h, 0, 0), LEVER.length - LEVER.radius - LEVER.grip), LEVER.radius + air)
    : handle.type === 'knob' ? rod(centre, centre, KNOB.radius + air) : rod(shifted(Y, -PULL_BAR.length / 2), shifted(Y, PULL_BAR.length / 2), PULL_BAR.radius + air);
  const solids = handle.type === 'knob' ? [rod(centre, centre, KNOB.radius + .0026), plane] : [grip, plane];
  // No finger reaches behind the ball, to its neck or the plate.
  if (handle.type === 'knob') solids.push((point, normal) => { normal.set(0, 0, -1); return centre.z + .013 - point.z; });
  if (handle.type !== 'pull_bar') solids.push(rod(pivot, pivot.clone().lerp(centre, handle.type === 'knob' ? .64 : .1), .011));
  const knob = handle.type === 'knob';
  return hold => fitGrip(skin, scale, hold, grip, solids, rail ? 1.25 : knob ? 0 : .7, { lever: rail ? centre : undefined, knob: knob ? centre : undefined });
}

// Seat the palm at the heel on the door, or at the ball on a low push plate.
// The fingers give where they meet the plane.
function flatFitter(skin, scale, into, plane, pressing = false) {
  const { model } = skin, saved = model.measure();
  solveFingerGrasp(model.skeleton, model.side, 'relaxed');
  const relaxed = model.measure();
  solveFingerGrasp(model.skeleton, model.side, 'flat_palm');
  const flat = model.measure().map((value, i) => model.angles[i].digit === 'thumb' ? value + .75 * (relaxed[i] - value) : value);
  model.apply(saved);
  const surface = (point, normal) => { normal.set(0, 0, -into); return into * (plane - point.z); };
  const fits = new Map(), vertex = new Vector3();
  const heel = pressing ? ['palm@.32,-.45', 'palm@.32,.45'].map(name => patch(skin, name)) : [];
  const tips = FINGERS.map((_, i) => skin.members[i + 1].filter(id => model.hinges[skin.link[id]].name.endsWith('_03')));
  const spread = FINGERS.map(digit => model.find[digit + '.spread']);
  const tipRoom = [.001, .002, .001];
  // The flat preset supplies the fan. Adjust it slightly to suit the drawn
  // hand. The two longest fingers need the most room along their sides.
  const room = values => {
    for (let pass = 0; pass < 5; pass++) {
      const points = poseSkin(skin, values);
      const limits = tips.map(ids => {
        const across = ids.map(i => scale * vertex.fromArray(points, 3 * i).dot(model.palm.radial));
        return [Math.min(...across), Math.max(...across)];
      });
      const shift = [0, 0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const gap = limits[i][0] - limits[i + 1][1];
        shift[i + 1] = shift[i] - clamp((tipRoom[i] - gap) * 12, -.10, .10);
      }
      const centre = shift[1];
      spread.forEach(({ index, low, high }, i) => { values[index] = clamp(values[index] + shift[i] - centre, low, high); });
    }
  };
  room(flat);
  return hold => {
    // Positions along the face and rotations in its plane leave the fit intact.
    const key = Math.round(1000 * hold.fingerDir.z);
    if (!fits.has(key)) {
      const turn = handTurn(model, hold.fingerDir, hold.palmNormal);
      const points = poseSkin(skin, flat);
      const depth = point => into * point.multiplyScalar(scale).applyQuaternion(turn).z;
      const pads = heel.map(place => depth(patchPoint(skin, place, vertex)));
      const palm = Math.max(...(pressing ? pads : skin.members.at(-1).map(i => depth(vertex.fromArray(points, 3 * i)))));
      const touches = ['index', 'middle', 'ring', 'pinky'].map(digit => ({ patch: digit + '.pad', solid: surface, face: .25, weight: .6 }));
      const position = new Vector3(0, 0, plane - into * (palm - .0005));
      const { values: seated } = closeHand(skin, { position, turn, values: flat, touches, solids: [surface], hold: 0, scale, steps: 24 });
      // Seating the pads can bend the fingers, while their lateral spacing
      // stays as it was in the flat hand. The thumb can give against the leaf.
      const values = flat.map((value, i) => {
        const { digit, control } = model.angles[i];
        if (digit === 'thumb') return seated[i];
        if (control === 'spread' || control === 'cup') return value;
        if (pressing && control === 'mcp') return seated[i];
        return clamp(seated[i], value - 18 * degree, value + 18 * degree);
      });
      const posed = poseSkin(skin, values);
      let give = 0;
      for (let i = 0; i < skin.count; i++) {
        const penetration = into * (position.z - plane) + depth(vertex.fromArray(posed, 3 * i));
        give = Math.max(give, penetration - .0018);
      }
      fits.set(key, { z: position.z - into * give, grasp: { type: 'angles', angles: namedAngles(model, values) }, give });
    }
    const { z, grasp, give } = fits.get(key);
    return { ...hold, position: hold.position.clone().setZ(z), grasp, fit: give, heelGap: pressing ? give : 0 };
  };
}

// Grip the free edge from outside its sweep. The hand can pull on the edge
// while the forearm stays outside the slab.
function edgeHolds(door, hand, shoulder, arms, height) {
  const { h } = signsOf(door), x = -h * door.width / 2, z = -door.wall / 2, radius = door.thickness / 2;
  const section = span(x, x + h * .22), edge = block([section[0], 0, z], [section[1], door.height, z + door.thickness], .003);
  const holds = [height, height - .14, height + .07].flatMap(y => {
    const centre = new Vector3(x + h * .004, y, z + radius), seed = holdTarget({ type: 'pole', hand, radius }, centre, Y, shoulder, arms);
    return [[0, 0], [-32, 0], [32, 0], [-62, 0], [62, 0], [0, -30], [0, 30]].map(([roll, slant]) =>
      ({ hold: vary(seed, centre, Y, roll, slant), bent: (Math.abs(roll) + Math.abs(slant)) / 550 }));
  });
  return { holds, edge };
}

// Motion pauses while the grip changes. Once released, a damped leaf travels
// at most `coast` more degrees, from the angular velocity it had in the hand.
function opening(swing, { from, transfer, firstShare, coast, rest = swing, glide = .3 }, { open, span }, turnTime) {
  const first = transfer ? Math.max(turnTime + .025, span * firstShare) : span;
  const swap = open + first, onLeaf = swap + transfer;
  const angle = t => t < swap ? from * ease((t - open) / first) : transfer ? from + (swing - from) * ease((t - onLeaf) / (span - first)) : swing;
  const loose = release => {
    const change = angle(release), rate = (angle(release + .001) - angle(release - .001)) / .002;
    const time = Math.min(glide, Math.min(coast, rest - change) / Math.max(rate, .001));
    return t => t <= release || time <= 0 ? angle(t) : change + rate * time * -Math.expm1(-(t - release) / time);
  };
  const at = sought => {
    let a = open, b = onLeaf + span - first;
    for (let i = 0; i < 13; i++) {
      const t = (a + b) / 2;
      if (angle(t) < sought) a = t;
      else b = t;
    }
    return b;
  };
  return { swap, onLeaf, angle, loose, at };
}

// The gap between a capsule and a box on the floor plan: the leaf and the walls
// are as high as the person, or higher.
const local = new Vector3();
function gapTo(capsule, inverse, [x0, x1], [z0, z1]) {
  let least = Infinity;
  for (let i = 0; i <= 4; i++) {
    local.set(capsule.a[0] + (capsule.b[0] - capsule.a[0]) * i / 4, 0, capsule.a[2] + (capsule.b[2] - capsule.a[2]) * i / 4);
    if (inverse) local.applyMatrix4(inverse);
    const dx = Math.max(x0 - local.x, local.x - x1), dz = Math.max(z0 - local.z, local.z - z1);
    least = Math.min(least, (dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz)) - capsule.radius);
  }
  return least;
}
const span = (a, b) => a < b ? [a, b] : [b, a];
const ARM = /^(upper_arm|forearm|hand|thumb|index|middle|ring|pinky)/;
// The arms without the hands. Where a palm lies on the leaf, the sleeve next to
// it does so too.
const armOf = (capsules, sides, flat) => capsules.filter(c => sides.includes(c.side) && /^(upper_arm|forearm)$/.test(c.part))
  .map(c => flat && c.part === 'forearm' ? { ...c, b: c.b.map((x, i) => x + (c.a[i] - x) * .38) } : c);
// How far a body in the frame of the opening is from the leaf and the walls.
// An arm that is busy at the handle does not count.
function clearance(door, capsules, angle, busy) {
  const { h, s } = signsOf(door), inverse = leafIn(door, angle).invert(), wide = span(0, -h * door.width), thick = span(0, -s * door.thickness), half = door.width / 2, deep = door.wall / 2 + .012;
  let leaf = Infinity, frame = Infinity, nearest;
  for (const c of capsules) {
    if (busy?.includes(c.side) && ARM.test(c.part)) continue;
    const gap = gapTo(c, inverse, wide, thick);
    if (gap < leaf) { leaf = gap; nearest = c; }
    if (Math.min(c.a[2], c.b[2]) - c.radius < deep && Math.max(c.a[2], c.b[2]) + c.radius > -deep) frame = Math.min(frame, gapTo(c, null, [half, 9], [-deep, deep]), gapTo(c, null, [-9, -half], [-deep, deep]));
  }
  return { leaf, frame, nearest };
}

// How far to the side of the latch a push goes through. The hand on the leaf is
// then straight ahead of its shoulder, and the body still clears the jamb.
const passing = (door, round) => clamp(door.width / 2 - round - .085, 0, .12);
// Where to stand. The shoulder comes about an arm's length from the handle. For
// a leaf that comes towards the person, the body is out of its way as well.
function placeFor(door, hand, grip, arms, tall, round, toes, near, shifted = 0, goes = false) {
  const { h, s } = signsOf(door), k = sign(hand), drop = grip.y - tall + .03, far = ((s > 0 ? .98 : .9) - near) * (arms.upper + arms.fore) + .55 * arms.palm;
  const apart = near < 0, room = Math.max(0, near), flat = Math.sqrt(Math.max(apart ? .12 : .06, far * far - drop * drop));
  const acrossLatch = h * k < 0, beside = goes ? .08 : apart ? .08 : .17;
  const pivot = new Vector3(h * door.width / 2, 0, s * door.wall / 2);
  let best;
  const turn = s < 0 ? 75 : 0;
  for (let yaw = -turn; yaw <= turn; yaw += 5) for (let x = -1.4; x <= 1.4; x += .02) for (let z = -1.3; z < -.25; z += .02) {
    const c = Math.cos(yaw * degree), n = Math.sin(yaw * degree), shoulder = new Vector3(x + k * arms.half * c, 0, z - k * arms.half * n), dx = grip.x - shoulder.x, dz = grip.z - shoulder.z;
    const ahead = dx * n + dz * c, aside = dx * c - dz * n; // from the shoulder
    let cost = 8 * (Math.hypot(dx, dz) - flat) ** 2 + 2.5 * (aside + .04 * k) ** 2 + (yaw * degree) ** 2 * .3 + 10 * Math.max(0, .12 - ahead) ** 2;
    if (door.opens === 'pull') cost += (apart ? 1.5 : 6) * (x + h * (door.width / 2 + beside)) ** 2
      + 95 * Math.max(0, door.width + round * (goes ? .6 : acrossLatch ? .7 : 1) - .55 * room - Math.hypot(x - pivot.x, z - pivot.z)) ** 2
      + (goes ? 0 : 120) * Math.max(0, door.width + .055 - .45 * room - Math.hypot(x + h * .1 * c + toes * n - pivot.x, z - h * .1 * n + toes * c - pivot.z)) ** 2;
    else cost += 12 * (x + h * (passing(door, round) + .03 - shifted)) ** 2 + 200 * Math.max(0, Math.abs(x) + round + (k * h > 0 ? .17 : .03) - door.width / 2) ** 2;
    cost += 500 * Math.max(0, toes + (s > 0 ? .02 : door.wall / 2) + z) ** 2;
    if (!best || cost < best.cost) best = { cost, x, z, yaw };
  }
  return best;
}

// Turn the trunk and the head for what the arm does. `lean` tips the chest
// forward, `look` from 0 to 1 takes the head towards the handle.
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld), turned = bone => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(bone.matrixWorld));
function attend(rig, lean, twist, look, point) {
  const { spine, neck, head } = rig, bones = [neck, head].map(l => l.b);
  const way = new Vector3(0, 0, 1).applyQuaternion(turned(spine[2].b).multiply(spine[2].q.clone().invert())).setY(0).normalize(), across = Y.clone().cross(way);
  const own = bones.map(turned);
  if (lean || twist) spine.forEach(l => { l.b.updateWorldMatrix(true, false); setWorld(l, new Quaternion().setFromAxisAngle(Y, twist / 3).multiply(new Quaternion().setFromAxisAngle(across, lean / 3)).multiply(turned(l.b)).multiply(l.q.clone().invert())); });
  if (!look && !lean && !twist) return;
  const facing = new Vector3(0, 0, 1).applyQuaternion(own[1].clone().multiply(head.q.clone().invert())), eye = at(head.b).add(new Vector3(0, .07, 0)), to = point.clone().sub(eye).normalize();
  const yaw = v => Math.atan2(v.dot(across), v.dot(way)), up = v => Math.asin(clamp(v.y, -1, 1));
  const side = look * clamp(yaw(to) - yaw(facing), -.78, .78), nod = look * clamp(up(to) - up(facing), -.52, .3) * .85;
  const turn = share => new Quaternion().setFromAxisAngle(Y, side * share).multiply(new Quaternion().setFromAxisAngle(across, -nod * share));
  [neck, head].forEach((l, i) => { l.b.parent.updateWorldMatrix(true, false); setWorld(l, turn([.45, 1][i]).multiply(own[i]).multiply(l.q.clone().invert())); });
}

function effort(t, e, lean) {
  const near = ease((t - e.reach) / REACH) * (1 - ease((t - e.release) / .55));
  const back = ease((t - e.open) / .66);
  return { lean: near * (lean[0] + (lean[1] - lean[0]) * back), near, back };
}

// The figure without its working arm: the walk to the door, then through it.
function poseBody(plan, t) {
  const { skeleton, rig, approach, passage, leaves, saved } = plan, mix = ease((t - leaves) / plan.merge);
  for (const [bone, , q] of saved) bone.quaternion.copy(q);
  if (mix < 1) evaluateLocomotionPose(skeleton, approach, t);
  if (mix > 0) {
    const from = mix < 1 && skeleton.bones.map(lent);
    plan.walkOn(passage, Math.max(0, t - leaves));
    if (from) {
      for (const [bone, p, q] of from) { bone.position.lerp(p, 1 - mix); bone.quaternion.slerp(q, 1 - mix); }
      skeleton.bones[0].updateWorldMatrix(true, true);
    }
  }
  if (!plan.look) return;
  const { events: e } = plan, push = plan.door.opens === 'push', stress = effort(t, e, plan.lean), ahead = ease((t - e.open - .12) / .78);
  const point = plan.look.clone().lerp(plan.through, ahead);
  const look = ease((t - e.reach + .48) / .42) * (1 - ease((t - e.release) / .7));
  const follow = push ? stress.near * ease(plan.leaf(t).angle / 16) : 0;
  const turn = push ? plan.twist * follow * (1 - .6 * ease((t - e.onLeaf + .15) / .5)) : stress.near * (plan.twist * stress.back + plan.reachTurn * (1 - ease((t - e.swap + .07) / .23)));
  attend(rig, stress.lean, turn, look, point);
}

// Thrown where another way to stand may still help.
class Tight extends RangeError {}
const spentTight = (message, options) => Object.assign(new Tight(message, options), { spent: true });
export function planDoor(human, options = {}) {
  if (!human?.skeleton) throw new TypeError('Expected a human from assembleHuman');
  const given = readPassage(options);
  adultsOnly(human, 'Door poses');
  const { state, entry = state?.pose ?? {} } = human;
  const before = [human.root, ...human.skeleton.bones].map(lent);
  try {
    return findPassage(human, given);
  } catch (error) {
    if (human.state !== state) {
      human.setPose(entry);
      restore(before);
    }
    throw error;
  }
}

function findPassage(human, given) {
  let first;
  const { door, wish } = given, pull = door.opens === 'pull', type = door.handle.type;
  const tries = pull ? [[0, false, true], [0, false, true, undefined, 1], [0, false, true, undefined, 2], [0, false, true, undefined, 3], [0, true, true], [0]] : [[0]];
  if (pull && type !== 'pull_bar') tries.push([0, false, false, 29], [0, false, false, 24], [0, false, false, 20]);
  tries.push([8], [-6]);
  // Last for a push: a line nearer the hinges, for broad shoulders.
  if (!pull) tries.push([0, false, false, undefined, .04], [8, false, false, undefined, .05], [-6, false, false, undefined, .08]);
  if (wish === 'auto') tries.push([0, true]);
  if (pull && type === 'pull_bar') tries.push([14]);
  let spent = false;
  for (const [more, other, keepHandle, spring, aside] of tries) try {
    // The later ways to step back were already tried.
    if (pull && aside && spent) continue;
    return planWith(human, given, more, other, keepHandle, spring, aside);
  } catch (error) {
    if (!(error instanceof Tight)) throw error;
    if (keepHandle && !other) spent = !!error.spent;
    if (!first || (error.cause?.angle ?? -1) > (first.cause?.angle ?? -1)) first = error;
  }
  if (pull && door.width < .9 && wish !== 'auto' && wish !== door.hingeSide) {
    throw new RangeError(`Cannot clear this narrow pull door with the ${wish} hand. Try the ${door.hingeSide} hinge-side hand or a wider door`, { cause: first.cause });
  }
  throw new RangeError(first.message, { cause: first.cause });
}

function readPassage(options) {
  checkObjectOptions(options, OPTIONS);
  const { through = 1.4, hand: wish = 'auto', close = false, speed, seed = 0, walker, lever } = options, door = readDoor(options.door), start = options.start ?? { distance: 2 };
  if (!['auto', 'left', 'right'].includes(wish)) throw new RangeError("Expected hand 'auto', 'left' or 'right'");
  if (close !== false && close !== 'behind') throw new RangeError("Expected close false or 'behind'");
  if (!(through >= .6 && through <= 20)) throw new RangeError('Expected through from 0.6 to 20 m');
  if (!Number.isFinite(seed)) throw new TypeError('Expected a finite seed');
  checkObjectOptions(start, ['x', 'z', 'yaw', 'distance']);
  if (start.distance !== undefined && (start.x !== undefined || start.z !== undefined)) throw new TypeError('Use either start.distance or start.x and start.z');
  if (start.distance !== undefined ? !(start.distance >= .8 && start.distance <= 30) : !Number.isFinite(start.x) || !Number.isFinite(start.z)) throw new RangeError('Expected start { x, z, yaw } or { distance } from 0.8 to 30 m');
  if (start.yaw !== undefined && !Number.isFinite(start.yaw)) throw new TypeError('Expected a finite start.yaw');
  if (lever !== undefined && !(lever >= .26 && lever <= .6)) throw new RangeError('Expected lever from 0.26 to 0.6 m');
  return { through, wish, close, speed, seed, walker, lever, door, start };
}

function planWith(human, { through, wish, close, speed, seed, walker, lever, door, start }, more, other, keepHandle, spring, aside = 0) {
  const { skeleton } = human, { h, s } = signsOf(door);
  human.setPose({});
  const rig = rigFor(skeleton), arms = measureArms(skeleton, rig), tall = shoulderHeight(rig, arms), saved = skeleton.bones.map(lent);
  const upright = { spineWeight: .24 };
  const world = new Matrix4().makeRotationAxis(Y, door.yaw * degree).setPosition(door.position.x, 0, door.position.z), inward = world.clone().invert();
  const out = (x, z) => new Vector3(x, 0, z).applyMatrix4(world), heading = yaw => -(door.yaw + yaw) * degree;
  // Half the breadth of the trunk, and how far the hanging arms stick out.
  const home = human.root.matrixWorld.clone().invert(), standing = bodyCapsules(human).map(c => ({ ...c, a: new Vector3(...c.a).applyMatrix4(home), b: new Vector3(...c.b).applyMatrix4(home) }));
  const reachOf = (list, axis) => Math.max(...list.flatMap(c => [c.a, c.b].map(p => Math.abs(p[axis] - standing[0].a[axis] * (axis === 'z')) + c.radius)));
  const trunk = standing.filter(c => c.side === null || c.part === 'thigh' || c.part === 'shoulder'), breadth = reachOf(trunk, 'x') + CLOTH, half = reachOf(standing.filter(c => !/_\d/.test(c.part)), 'x') + CLOTH;
  const spare = door.width - (breadth + half);
  if (spare < .06) throw new RangeError(`This person needs a door of ${(breadth + half + .06).toFixed(2)} m or wider`);

  // The hand on the side of the handle, from where each one stands: straight in
  // front of a leaf that goes away, beside the latch for one that comes closer.
  const latch = h > 0 ? 'right' : 'left', firstHand = door.opens === 'push' ? latch : door.hingeSide;
  const hand = wish !== 'auto' ? wish : other ? (firstHand === 'left' ? 'right' : 'left') : firstHand, k = sign(hand);
  const leafHand = s > 0 ? door.hingeSide : hand, split = leafHand !== hand;
  const working = split ? [hand, leafHand] : [hand];
  const narrowCross = s < 0 && k !== h && door.width < .9;
  const { type, height, backset } = door.handle;
  const face = s * door.wall / 2 - (s + 1) * door.thickness / 2;
  const spindle = new Vector3(-h * (door.width / 2 - backset) + (type === 'lever' ? h * LEVER.grip : 0), height,
    face - { lever: LEVER.out, knob: KNOB.out, pull_bar: s < 0 ? PULL_BAR.out : PUSH_PLATE.thick }[type]);
  const grip = spindle.clone();
  // The hand can take a tall bar higher up, with less downward reach.
  if (s < 0 && type === 'pull_bar' && more >= 0) grip.y += clamp((tall - height - .3) * .55, -.08, .1);
  // How far the trunk leans to the handle, in degrees: more for a low one.
  const flat = Math.sqrt(Math.max(0, (arms.upper + arms.fore + .4 * arms.palm) ** 2 - (tall - grip.y) ** 2));
  const bow = clamp(Math.asin(clamp((.46 - flat) / .5)) / degree, 4, 8);
  // The step moves the torso. It stays over the feet as the arm works.
  const lean = (s > 0 ? [bow, 4] : [bow + 1, keepHandle ? Math.min(8, bow + 2) : 4]).map(a => a * degree);
  const tipped = (y, a) => Math.max(0, y - .95 * rig.legLength) * Math.sin(a);
  const depth = c => reachOf(standing.filter(p => p.part === c), 'z');
  const closeIn = (s > 0 ? .24 : 0) + (more > 0 ? .13 : 0) + (s < 0 && k !== h && more >= 0 ? .13 : 0);
  const front = Math.max(depth('foot'), depth('chest') + tipped(tall - .08, lean[0])) + CLOTH + CLEAR + .03;
  const stance = placeFor(door, hand, grip, arms, tall, Math.max(.2, breadth), front,
    s < 0 && more < 0 ? -.12 : closeIn, s > 0 ? aside : 0, keepHandle);
  const stop = out(stance.x, stance.z);
  const from = start.distance !== undefined ? out(stance.x * .6, stance.z - start.distance) : new Vector3(start.x, 0, start.z);
  const startYaw = start.distance !== undefined ? heading(start.yaw ?? 0) : -(start.yaw ?? door.yaw) * degree;
  const approach = planFootsteps({ ...s > 0 && { weightBias: 1e-6 * h }, skeleton, startPos: from, startYaw, targetPos: stop, targetYaw: heading(stance.yaw), seed, ...speed !== undefined && { speed }, ...walker && { walker } });
  if (!approach.steps.length) throw new RangeError('Expected a start away from the door');
  const feet = side => ({ position: approach.feet[side].position, yaw: approach.feet[side].yaw });
  const swing = Math.min(door.maxAngle, 88), free = -h * ((door.thickness + door.width * Math.cos(swing * degree)) / 2 + .025);
  const guarded = new WeakSet();
  // A push: one short step carries the weight on to the front foot. There the
  // walk nearly stops for `pause` seconds while the hands change over, and then
  // the other foot swings through.
  const follow = (by, pause) => {
    // A little to the side of the latch, where the leaf has already left room.
    const x = stance.x - h * .008;
    const plan = most => planFootsteps({ skeleton, startPos: stop, startYaw: heading(stance.yaw), leftFoot: feet('left'), rightFoot: feet('right'), targetPos: out(x, through),
      waypoints: [out(-h * Math.max(0, passing(door, breadth) - .07) + h * by, 0)], enableApa: false, weightBias: .02 * h, targetYaw: heading(0), seed: seed + 2,
      speed: Math.min(speed ?? 9, approach.speed ?? 9, .75), ...walker && { walker }, load: s => ({ maxStep: s < most ? most : 9 }) });
    // The shoe lands short of the leaf as it stands while the hands change. Near
    // the hinges it has moved less.
    const room = ({ steps: [{ side }] }) => clamp((side === door.hingeSide ? .035 : .135) - depth('foot') - stance.z, .18, .32);
    const lead = ({ steps: [{ from, to }] }) => from.position.distanceTo(to.position);
    let most = .4, walk = plan(most);
    for (let i = 0; i < 3 && Math.abs(lead(walk) - room(walk)) > .01; i++) walk = plan(most = clamp(most * room(walk) / lead(walk), .2, .7));
    const [one, two] = walk.steps, slow = one.land + .9 * (two.lift - one.land) - .3, lost = x => x <= 0 ? 0 : x >= 1 ? x - .5 : x * x * x - x ** 4 / 2;
    const time = t => t - .88 * .3 * (lost((t - slow) / .3) - lost((t - slow - pause) / .3));
    return { walk, time, duration: walk.duration + .88 * pause };
  };
  // A pull: a step back from the leaf, round its edge and through. `sill` is how
  // far to the side of the hinges the path meets the wall, clear of both jambs.
  const onwards = (by, retreat, sideways, offset = 0, tuck = false, sill = 0) => {
    const turnAt = Math.min(-.40, stance.z - retreat), edgeX = free + h * by, atSill = free * .47 + h * (sill - offset);
    const yaw = heading(stance.yaw), backX = stance.x - h * .075, starts = { leftFoot: feet('left'), rightFoot: feet('right') };
    const back = retreat >= .16;
    const stepAt = back ? out(backX, turnAt) : out(edgeX, -.15), shift = stepAt.clone().sub(stop), ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
    const steppedFoot = side => {
      const { position, yaw } = feet(side);
      return { position: position.clone().add(shift).addScaledVector(ahead, .105 * sign(side) * h), yaw };
    };
    const prepared = back ? planFootsteps({ skeleton, startPos: stop, startYaw: yaw, targetPos: stepAt, targetYaw: yaw,
      ...starts, seed: seed + 1, speed: Math.min(speed ?? .82, .82), enableApa: false, weightBias: .35 * h,
      standing: { plants: { left: steppedFoot('left'), right: steppedFoot('right') }, mark: { x: stepAt.x, z: stepAt.z, yaw: -yaw }, habit: -h }, ...walker && { walker } }) : null;
    const waypoints = [out(edgeX, turnAt + (back ? .10 : 0)), out(atSill, .17)];
    const dogleg = back ? Math.hypot(backX - edgeX, .10) : Math.hypot(stance.x - edgeX, stance.z - turnAt);
    const toSill = dogleg + Math.hypot(edgeX - atSill, turnAt - .17) * turnAt / (turnAt - .17);
    // Turn the shoulders as the feet cross a gap left by a partly open leaf.
    const load = distance => {
      const turn = ease((distance - toSill + .55) / .42) * (1 - ease((distance - toSill - .15) / .42));
      return { face: k * sideways * degree * turn, swing: 1 - (offset ? .75 * turn : 0) };
    };
    const walk = planFootsteps({ skeleton, startPos: prepared ? stepAt : stop, startYaw: yaw,
      ...(prepared ? { leftFoot: prepared.feet.left, rightFoot: prepared.feet.right } : starts), targetPos: out(free, through), waypoints, enableApa: false,
      targetYaw: heading(0), seed: seed + 2, speed: Math.min(speed ?? 9, approach.speed ?? 9, retreat < 0 ? 1.02 : .95), ...walker && { walker }, ...sideways && { load } });
    const preparedFor = prepared?.duration;
    const route = prepared ? { prepared, preparedFor, walk, duration: preparedFor + walk.duration } : walk;
    if (tuck) guarded.add(route);
    return route;
  };

  // A pull with one hand: back with the leaf until the handle is straight in
  // front of the shoulder at `angle`, then on past the free edge.
  const backWith = (angle, over, far, side, wait, clear, face) => {
    const held = grip.clone().applyMatrix4(leafIn(door, angle).multiply(leafIn(door, 0).invert()));
    const reachOut = Math.sqrt(Math.max(.04, (far * (arms.upper + arms.fore)) ** 2 - (tall - held.y) ** 2)) + .6 * arms.palm;
    // Outside the sweep of the free edge.
    const x = held.x - k * arms.half - h * over, wide = Math.abs(x - h * door.width / 2), round = door.width + front + clear;
    const stepAt = out(x, Math.min(held.z - reachOut, stance.z - .1, -door.wall / 2 - Math.sqrt(Math.max(0, round ** 2 - wide ** 2)))), yaw = heading(-h * face);
    const ahead = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw)), across = new Vector3(ahead.z, 0, -ahead.x);
    // One step with each foot, or two for a longer way.
    const parts = Math.ceil(stepAt.distanceTo(stop) / .46), backwards = [];
    let foot = { left: feet('left'), right: feet('right') };
    for (let i = 1; i <= parts; i++) {
      const place = stop.clone().lerp(stepAt, i / parts);
      const plant = side => ({ position: place.clone().addScaledVector(across, sign(side) * .1).addScaledVector(ahead, -.04 * sign(side) * h), yaw });
      const step = planFootsteps({ skeleton, startPos: stop.clone().lerp(stepAt, (i - 1) / parts), startYaw: i > 1 ? yaw : heading(stance.yaw), targetPos: place, targetYaw: yaw, leftFoot: foot.left, rightFoot: foot.right, seed: seed + i,
        speed: Math.min(speed ?? .9, .9), enableApa: false, weightBias: .35 * h, standing: { plants: { left: plant('left'), right: plant('right') }, mark: { x: place.x, z: place.z, yaw: -yaw }, habit: -h }, ...walker && { walker } });
      foot = step.feet;
      backwards.push({ plan: step, until: step.steps.at(-1).land + (i < parts ? .08 : wait) });
    }
    const walk = planFootsteps({ skeleton, startPos: stepAt, startYaw: yaw, leftFoot: foot.left, rightFoot: foot.right, targetPos: out(-h * .5 * side, through), waypoints: [out(-h * side, -.08)], stepWidth: .15,
      enableApa: false, targetYaw: heading(0), seed: seed + 2, speed: Math.min(speed ?? 9, approach.speed ?? 9, 1), ...walker && { walker } });
    const parted = [...backwards, { plan: walk, until: walk.duration }];
    return { parts: parted, duration: parted.reduce((sum, { until }) => sum + until, 0) };
  };

  // The body at every fifteenth of a second, in the frame of the opening.
  const landed = approach.steps.at(-1).land, grasp = landed + LAND, reach = grasp - REACH, unlatch = grasp + CLOSE - .06;
  const inside = capsules => capsules.map(c => ({ ...c, a: new Vector3(...c.a).applyMatrix4(inward).toArray(), b: new Vector3(...c.b).applyMatrix4(inward).toArray(), radius: c.radius + CLOTH }));
  const bone = (name, side) => skeleton.getBoneByName(name + '_' + side[0]);
  const shoulderBone = bone('upperarm', hand), wristBone = bone('hand', hand), panelShoulder = bone('upperarm', leafHand);
  const leftFoot = bone('foot', 'left'), rightFoot = bone('foot', 'right');
  const walkOn = (route, t) => {
    if (route.time) evaluateLocomotionPose(skeleton, route.walk, route.time(t));
    else if (route.parts) {
      let i = 0, own = t;
      while (i < route.parts.length - 1 && own > route.parts[i].until) own -= route.parts[i++].until;
      const mix = i ? 1 - ease(own / .18) : 0, before = i && route.parts[i - 1];
      if (mix) evaluateLocomotionPose(skeleton, before.plan, Math.min(before.plan.duration, before.until + own));
      const from = mix && skeleton.bones.map(lent);
      evaluateLocomotionPose(skeleton, route.parts[i].plan, own);
      if (mix) {
        for (const [bone, p, q] of from) { bone.position.lerp(p, mix); bone.quaternion.slerp(q, mix); }
        skeleton.bones[0].updateWorldMatrix(true, true);
      }
    }
    else if (!route.prepared) evaluateLocomotionPose(skeleton, route, t);
    else {
      const { prepared, preparedFor, walk } = route;
      const onward = t - preparedFor;
      if (onward <= 0) evaluateLocomotionPose(skeleton, prepared, t);
      else if (onward >= .18) evaluateLocomotionPose(skeleton, walk, onward);
      else {
        evaluateLocomotionPose(skeleton, prepared, preparedFor);
        const from = skeleton.bones.map(lent), mix = 1 - ease(onward / .18);
        evaluateLocomotionPose(skeleton, walk, onward);
        for (const [bone, p, q] of from) { bone.position.lerp(p, mix); bone.quaternion.slerp(q, mix); }
        skeleton.bones[0].updateWorldMatrix(true, true);
      }
    }
    if (!guarded.has(route)) return;
    // Keep the hand that just let go close to the waist until it is past the
    // leaf. A full walking swing can carry it back into the open door.
    const hips = at(rig.pelvis.b), z = hips.clone().applyMatrix4(inward).z;
    const tuck = ease(t / .52) * (1 - ease((z - .25) / .64));
    if (!(tuck > 0)) return;
    const chest = turned(rig.spine[2].b).multiply(rig.spine[2].q.clone().invert());
    const position = at(wristBone).lerp(hips.add(new Vector3(-k * .04, .13, .16).applyQuaternion(chest)), tuck);
    const elbowPole = at(shoulderBone).add(new Vector3(k * .24, -.55, -.22).applyQuaternion(chest));
    solveHandChain(skeleton, hand, { position, elbowPole }, { spine: false });
  };
  const sampled = (route, t) => {
    walkOn(route, t);
    const chest = rig.spine[2], forward = new Vector3(0, 0, 1).applyQuaternion(turned(chest.b).multiply(chest.q.clone().invert())).transformDirection(inward).setY(0).normalize();
    const foot = [at(leftFoot).applyMatrix4(inward), at(rightFoot).applyMatrix4(inward)];
    return { capsules: inside(bodyCapsules(human).filter(c => !/_\d/.test(c.part))), shoulder: at(shoulderBone).applyMatrix4(inward), panel: at(panelShoulder).applyMatrix4(inward), forward, foot };
  };
  const track = route => Array.from({ length: Math.ceil(route.duration / STEP) + 1 }, (_, i) => sampled(route, Math.min(route.duration, i * STEP)));
  const one = track(approach);
  const merge = s > 0 ? .42 : MERGE;
  let passage, two;
  const mixed = (i, n) => {
    const a = one[Math.min(i, one.length - 1)], b = two[clamp(i - n, 0, two.length - 1)], w = ease((i - n) * STEP / merge);
    if (w === 0) return a;
    if (w === 1) return b;
    const lerp = (p, q) => p.map((x, j) => x + (q[j] - x) * w);
    return { shoulder: a.shoulder.clone().lerp(b.shoulder, w), panel: a.panel.clone().lerp(b.panel, w), forward: a.forward.clone().lerp(b.forward, w), foot: a.foot.map((p, j) => p.clone().lerp(b.foot[j], w)),
      capsules: a.capsules.map((c, j) => ({ ...c, a: lerp(c.a, b.capsules[j].a), b: lerp(c.b, b.capsules[j].b) })) };
  };

  // How the hand holds, found where it takes hold and then fixed to the handle.
  const shoulderAtHold = one[Math.min(one.length - 1, Math.round(grasp / STEP))].shoulder;
  const natural = takeHandle(door, hand, grip, shoulderAtHold, arms), toHandle = handleIn(door, 0).invert();
  const skin = drawnHandSkin(skeleton, hand), scale = wristBone.getWorldScale(new Vector3()).x;
  const panelSkin = split ? drawnHandSkin(skeleton, leafHand) : skin, panelScale = split ? bone('hand', leafHand).getWorldScale(new Vector3()).x : scale;
  const leafFace = face + (s < 0 ? door.thickness : 0);
  const fitFlat = panelSkin ? flatFitter(panelSkin, panelScale, s, leafFace, s > 0) : hold => hold;
  // A knob turns the way in which the palm comes to look up.
  const sense = type === 'knob' ? k * h : 1;
  // And on the leaf: heights, ways to point the fingers, heel near or far.
  const pullFrom = k !== h ? 8 : spring || (more > 0 ? 18 : more < 0 ? 24 : LEAF.pull.from);
  // On a push the handle goes away from the person, who stands still for the
  // change of hands. How far the arm follows it depends on how low it is.
  const along = Math.sqrt(Math.max(0, (.93 * (arms.upper + arms.fore)) ** 2 - (tall - grip.y - .04) ** 2));
  const handOver = clamp(Math.asin(clamp((along - .12) / door.width)) / degree, 10, LEAF.push.from);
  const limits = keepHandle ? { ...LEAF.pull, ...LEAF.keep, from: swing }
    : s < 0 ? { ...LEAF.pull, from: pullFrom }
    // A plate is so near the edge that the forearm would soon meet the jamb.
    : { ...LEAF.push, from: Math.max(10, handOver - (type === 'pull_bar' ? 5 : 0) + clamp(-more, -4, 5)) };
  // The palm at the height of the breastbone and well inside the latch edge. The
  // elbow stays bent and hangs, so the forearm rises to the leaf. With the
  // fingers turned a little inward the wrist can lay the whole palm on it.
  const handleHeight = grip.y;
  const patches = (lever ? [[.08, lever], [.14, lever], [.08, lever + .05], [.14, lever + .05]] : [[.08, .26], [.14, .26], [.08, .32], [.14, .32]]).map(([below, fromHinge]) => [tall - below, door.width - fromHinge]);
  const alignAt = limits.from + (more >= 14 ? 20 : 0);
  const fromEdge = shoulderAtHold.clone().applyMatrix4(leafIn(door, 0).multiply(leafIn(door, alignAt).invert()));
  const edge = s < 0 ? edgeHolds(door, hand, fromEdge, arms, handleHeight + .025) : null;
  const panel = (points, rolls, pitch = [4, 14, 28], best = 0) => points.flatMap(([y, inset]) => rolls.flatMap(roll => pitch.map(off =>
    ({ hold: onLeaf(door, y, inset, roll, off, arms.palm), bent: Math.abs(roll - best) / (s > 0 ? 250 : 450) + (off / 62) ** 2 }))));
  // On a pull, the palm can also press the far face near the latch edge, with
  // the wrist outside the slab. This keeps the elbow free as the body turns.
  const flats = edge ? [...edge.holds, ...panel([[handleHeight + .055, .055], [handleHeight - .025, .085]], [54, 75, 96, 114])]
    : panel(patches, [-44, -32, -56, -20], [-5], -36);
  const touch = flats[0].hold;
  let held = natural, flatly = touch;
  const carry = (matrix, hold = held) => {
    const m = matrix.multiply(toHandle), turn = p => p.clone().transformDirection(m);
    return { position: hold.position.clone().applyMatrix4(m), fingerDir: turn(hold.fingerDir), palmNormal: turn(hold.palmNormal) };
  };
  // Lift clear of the handle, going round the latch edge for a pull.
  const goOver = (matrix, u) => {
    const w = ease(u), q = basis(held).slerp(basis(flatly), w);
    const position = held.position.clone().lerp(flatly.position, w);
    if (s > 0) position.z -= .055 * Math.sin(Math.PI * clamp(u)) ** 2;
    else {
      // Move outside the latch before crossing to the other face.
      const outside = -h * (door.width / 2 + plan.around);
      const beyond = plan.around > .24 ? .78 : plan.around > .18 ? .68 : .58;
      const round = ease(u / .42) * (1 - ease((u - beyond) / (1 - beyond)));
      position.x += (outside - position.x) * round;
      position.z = held.position.z + (flatly.position.z - held.position.z) * ease((u - .27) / (plan.around > .24 ? .37 : .46));
    }
    return carry(matrix, { position, fingerDir: new Vector3(0, 0, 1).applyQuaternion(q), palmNormal: Y.clone().applyQuaternion(q) });
  };

  const turnTime = Math.max(.34, door.handle.turn * 1.875 / 188);
  const latched = type === 'pull_bar' ? grasp + CLOSE : unlatch + turnTime;
  const curve = choice => opening(swing, limits, choice, turnTime);
  const bodyGap = (i, n, t, e, a, details = false) => {
    const body = mixed(i, n), bend = effort(t, e, lean).lean, { x, z } = body.forward;
    const tip = p => { const by = tipped(p[1], bend); return [p[0] + x * by, p[1], p[2] + z * by]; };
    const leaned = bend ? body.capsules.map(c => ({ ...c, a: tip(c.a), b: tip(c.b) })) : body.capsules;
    const { leaf, frame, nearest } = clearance(door, leaned, a, t < e.release + .4 ? working : null);
    if (details) {
      const mm = n => Math.round(n * 1000);
      return { angle: Math.round(a), leafMm: mm(leaf), frameMm: mm(frame), nearest: nearest?.part, side: nearest?.side, seconds: t.toFixed(2) };
    }
    return Math.min(leaf, frame);
  };
  const length = arms.upper + arms.fore, search = (room, advance) => {
    const found = [];
    const first = Math.ceil(landed / STEP) - (s > 0 ? 3 : advance ? 2 : 0);
    const waits = s < 0 ? [0, .14, .28, .42] : [0, .16, .32];
    for (const wait of waits) for (let n = first; n < first + 40; n += s > 0 ? 1 : 2) for (let span = s < 0 ? 1.9 : 2.2; span < (s < 0 ? 4.2 : 4); span += s < 0 ? .23 : .3) {
      const open = latched + wait, { angle, loose, swap, onLeaf, at: angleAtTime } = curve({ open, span }), end = n + two.length;
      const e = { reach, open, release: Infinity };
      let least = Infinity, angleAt = angle, strain = 0;
      for (let i = Math.floor(Math.min(open / STEP, n)); i <= end; i += s > 0 ? 1 : 2) {
        const t = i * STEP, a = angleAt(t);
        if (e.release === Infinity) {
          const flat = t > onLeaf, turning = s < 0 && !keepHandle && t > swap && t < onLeaf;
          const body = mixed(i, n), frame = handleIn(door, a);
          const wrist = (turning ? goOver(frame, (t - swap) / limits.transfer) : carry(frame, flat ? touch : held)).position;
          const shoulder = (flat ? body.panel : body.shoulder).clone().addScaledVector(body.forward, tipped(tall, effort(t, e, lean).lean));
          const away = wrist.distanceTo(shoulder) / length;
          if (a > Math.min(limits.most, swing - 1)) {
            e.release = Math.max(keepHandle ? open : onLeaf, angleAtTime(Math.min(limits.most, swing - 1)));
            angleAt = loose(e.release);
          } else if (turning) strain += 2 * STEP * 36 * Math.max(0, .45 - away) ** 2;
          else if (t >= open && (t < swap || flat && a < limits.least + 8)) {
            // A palm pushes with a bent elbow. That takes room between the
            // shoulder and the leaf, or the forearm would lie along it.
            const [most, reachCost] = keepHandle ? [.86, 600] : s < 0 ? [.94, 32] : flat ? [.8, 150] : [.94, 150];
            // The trunk keeps up with the leaf, so that the hand stays in front
            // of the shoulder and does not trail towards the latch.
            let off = 1, aside = 0;
            if (flat && s > 0) {
              const leaf = leafIn(door, a).invert(), palmX = wrist.applyMatrix4(leaf).x;
              shoulder.applyMatrix4(leaf);
              off = (-door.thickness - shoulder.z) / length;
              aside = Math.max(0, h * (shoulder.x - palmX) - .10) / length;
            }
            strain += STEP * 500 * aside ** 2;
            strain += (s > 0 ? 1 : 2) * STEP * (Math.max(0, away - most) ** 2 * reachCost + Math.max(0, .45 - away) * 4 + Math.max(0, .55 - off) * 12);
          }
        }
        least = Math.min(least, bodyGap(i, n, t, e, a));
        if (least < room - SPARE) break;
      }
      if (least >= room - SPARE && Number.isFinite(e.release)) {
        const leaves = n * STEP, shift = Math.abs(leaves - open + (keepHandle ? 0 : s > 0 ? .61 : type === 'pull_bar' ? .42 : .26));
        const [l, r] = mixed(Math.round(angleAtTime(47) / STEP), n).foot;
        const lead = s > 0 ? Math.abs(l.z - r.z) : h * (l.z - r.z);
        const bearing = s > 0 ? l.z > r.z ? l : r : h > 0 ? r : l;
        const planted = Math.max(0, bearing.y - (bearing === l ? rig.left.height : rig.right.height) - .014);
        const step = 3.2 * (Math.max(0, .15 - lead) + Math.max(0, lead - .30)) + 6 * planted;
        found.push({ cost: (s > 0 ? .3 : .64) * shift + 1.1 * wait + .23 * span + strain + step + (keepHandle ? 12 * Math.max(0, .05 - least) : 0), leaves, open, span, swap, onLeaf, release: e.release, room, strain, step, least });
      }
    }
    return found;
  };
  const twist = h * (s > 0 ? 27 : 9) * degree, reachTurn = s < 0 && more > 0 ? -k * 8 * degree : 0;
  const fingerBone = bone('middle_01', hand);
  const plan = { retreat: 1, around: .15, leave: s < 0 ? .78 : LEAVE, door, hand, leafHand, stance: { x: stop.x, z: stop.z, yaw: door.yaw + stance.yaw }, approach, walkOn, skeleton, rig, saved, lean, twist, reachTurn, world, merge, through: out(free, through).setY(tall + .12) };
  let elbowGuide;
  // During the handover and the release the wrist can give towards its
  // forearm, before the next hold needs to fix its direction again.
  plan.wrist = t => {
    const { onLeaf, release } = plan.events;
    if (!split) return [giveWay(t)].filter(Boolean);
    return [t > onLeaf - .1 ? null : giveWay(t), layFlat(t), t > release ? giveWay(t, leafHand) : null].filter(Boolean);
  };
  const giveWay = (t, side = hand) => {
    const { grasp, swap, onLeaf, release } = plan.events, wristBone = bone('hand', side), elbowBone = bone('lowerarm', side), fingerBone = bone('middle_01', side);
    const free = 1 - ease((t - grasp + .14) / .14) + ease((t - swap) / .055) * (1 - ease((t - onLeaf + .055) / .055)) + ease((t - release) / .09);
    const edge = s < 0 && !keepHandle ? ease((t - onLeaf + .055) / .055) * (1 - ease((t - release) / .09)) : 0;
    if (!free && !edge) return null;
    const wrist = at(wristBone), fingers = at(fingerBone).sub(wrist), fore = wrist.sub(at(elbowBone));
    const bend = fingers.angleTo(fore);
    const give = Math.max(free * Math.max(0, bend - 92 * degree), edge * clamp(bend - 94 * degree, 0, 4 * degree));
    if (!(give > 0)) return null;
    const axis = fingers.cross(fore).normalize(), q = new Quaternion().setFromAxisAngle(axis, give);
    axis.applyQuaternion(turned(wristBone.parent).invert());
    wristBone.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, give));
    wristBone.updateWorldMatrix(false, true);
    return { side, q };
  };
  // Off the leaf, the wrist keeps the bend it had on it and loses that slowly.
  // Following the leaf any longer would turn the hand over as the arm drops.
  const part = (wrist, share) => {
    if (!(share > 0) || !plan.parting) return null;
    const up = turned(wrist.parent), q = new Quaternion().slerp(plan.parting, share);
    wrist.quaternion.premultiply(q);
    wrist.updateWorldMatrix(false, true);
    return { side: leafHand, q: up.clone().multiply(q).multiply(up.invert()) };
  };
  // The forearm turns and the hand pivots on the leaf as it opens. The palm
  // keeps lying on it: the last few degrees come from the wrist.
  const layFlat = t => {
    if (!panelSkin) return null;
    const { onLeaf, release } = plan.events, wrist = bone('hand', leafHand);
    if (t > release) return part(wrist, 1 - ease((t - release - .06) / .45));
    const share = ease((t - onLeaf + .24) / .18);
    if (!(share > 0)) return null;
    const leaf = world.clone().multiply(leafIn(door, plan.leaf(t).angle)), normal = new Vector3(0, 0, 1).transformDirection(leaf);
    // The hold as it was fitted, turned about the normal of the leaf to where
    // the arm has the fingers now.
    const { palm } = panelSkin.model, now = basis({ fingerDir: palm.along.clone().applyQuaternion(turned(wrist)), palmNormal: palm.normal.clone().applyQuaternion(turned(wrist)) });
    const wish = basis(carry(world.clone().multiply(handleIn(door, plan.leaf(t).angle)), flatly)), off = now.clone().multiply(wish.clone().invert());
    const spin = new Quaternion().setFromAxisAngle(normal, 2 * Math.atan2(off.x * normal.x + off.y * normal.y + off.z * normal.z, off.w));
    const q = new Quaternion().slerp(spin.multiply(wish).multiply(now.invert()), share), up = turned(wrist.parent);
    const turn = by => {
      wrist.quaternion.premultiply(up.clone().invert().multiply(by).multiply(up));
      wrist.updateWorldMatrix(false, true);
    };
    turn(q);
    // Where the wrist would bend back too far, the hand pivots on the leaf and
    // its fingers turn upwards, in line with the forearm.
    const heel = at(wrist), fingers = at(bone('middle_01', leafHand)).sub(heel).normalize(), fore = heel.sub(at(wrist.parent)).normalize();
    const over = fingers.angleTo(fore) / degree - 89, give = over < 0 ? 0 : over < 4 ? over * over / 8 : over - 2;
    if (give) {
      const out = fingers.dot(normal), into = fore.dot(normal), flatFingers = fingers.clone().addScaledVector(normal, -out), flatFore = fore.clone().addScaledVector(normal, -into);
      const size = flatFingers.length() * flatFore.length(), between = flatFingers.angleTo(flatFore);
      const goal = Math.acos(clamp((Math.cos((over + 89 - give) * degree) - out * into) / size, -1, 1));
      // A forearm square to the leaf has no direction along it, and no pivot
      // would straighten the wrist.
      const slanted = ease((size - .1) / .3);
      const axis = flatFingers.cross(flatFore).normalize(), pivot = new Quaternion().setFromAxisAngle(axis, share * slanted * clamp(between - goal, 0, 50 * degree));
      turn(pivot);
      q.premultiply(pivot);
    }
    return { side: leafHand, q };
  };
  const setTimes = choice => {
    const { leaves, open, swap, onLeaf, release } = choice;
    // The handle is level again when the hand leaves it.
    const angleAt = curve(choice).loose(release);
    const returnFrom = Math.min(swap - turnTime, release, s < 0 && type === 'lever' && (more > 0 || spring) ? open + .10 : Infinity);
    const turnAt = t => sense * door.handle.turn * ease((t - unlatch) / turnTime) * (1 - ease((t - returnFrom) / turnTime));
    Object.assign(plan, { leaves, events: { reach, arrive: landed, grasp, unlatch, open, swap: Math.min(swap, release), onLeaf: Math.min(onLeaf, release), release, pass: 0 } });
    plan.leaf = t => ({ angle: angleAt(t), handle: turnAt(t) });
    plan.look = at({ matrixWorld: world.clone().multiply(handleIn(door, 0)) });
    // A palm for a plate is flat before it lands. For a bar or a knob the
    // fingers are half bent when they come, and close as the palm meets it.
    const early = type === 'lever' ? .5 : .35, shaped = t => plate ? ease((t - grasp + .34) / .2) : early * ease((t - grasp + .45) / .2) + (1 - early) * ease((t - grasp + .2) / (CLOSE + .2));
    // The hand comes from in front of the handle, on the side of its own back,
    // so that no finger has to go through the bar or the leaf. A palm for a
    // plate comes a little higher.
    plan.targets = t => {
      const weight = ease((t - reach) / (REACH - .08)) * (1 - ease((t - release - (split ? .04 : 0)) / plan.leave));
      if (!(weight > 0)) return {};
      const { angle, handle } = plan.leaf(t);
      const leaf = new Matrix4().extractRotation(world.clone().multiply(leafIn(door, angle)));
      const arrive = (plate ? new Vector3(0, .024, -.1) : new Vector3(0, 0, -.07).addScaledVector(held.palmNormal, -.08)).multiplyScalar(1 - ease((t - grasp + (plate ? .3 : .2)) / (plate ? .3 : .2)));
      if (split) {
        // The latch hand lets go near its own side. The hinge hand comes up
        // from below to take the panel while it waits.
        // Both first and last move straight off the leaf and on to it. The old
        // hand goes down to the body only once its fingers are clear. It draws back
        // no further than the arm reaches, or the elbow would jerk straight.
        const change = (t - swap) / limits.transfer, touch = ease((change + .12) / 1);
        const gone = t - swap, off = ease(gone / .2), aside = ease((gone - .04) / .28), down = ease((gone - .12) / .45), letGo = ease((gone - .26) / .5);
        const old = carry(world.clone().multiply(handleIn(door, angle, handle)));
        old.position.add(arrive.addScaledVector(new Vector3(0, 0, -.06), off).addScaledVector(new Vector3(h * .15, 0, 0), aside).addScaledVector(new Vector3(0, -.2, -.17 * Math.min(plan.retreat, 1)), down).applyMatrix4(leaf));
        const next = carry(world.clone().multiply(handleIn(door, angle)), flatly);
        const back = ease((t - release) / .28), sink = ease((t - release - .08) / .85);
        // While the arm comes up, leave room for the forearm on this side
        // of the stopped leaf. Only the heel of the palm meets it at the end.
        next.position.add(new Vector3(-h * .055, -.11, -.11 - .55 * plan.around).multiplyScalar(1 - touch)
          .addScaledVector(new Vector3(0, 0, -.235), back).addScaledVector(new Vector3(0, -.2, -.03 * plan.retreat), sink).applyMatrix4(leaf));
        const protract = (position, shoulder, share) => ({ protract: 13 * share * ease((position.distanceTo(at(shoulder)) / length - .83) / .17) });
        return {
          [hand]: { ...old, weight: weight * (1 - letGo), shoulder: protract(old.position, shoulderBone, weight * (1 - letGo)), grasp: { ...held.grasp, amount: shaped(t) * (1 - down) },
            elbowPole: plan.elbow(t, old), contact: 1 - ease(change / .15), holdOrientation: true },
          [leafHand]: { ...next, weight: weight * touch, shoulder: protract(next.position, panelShoulder, weight * touch), grasp: { ...flatly.grasp, amount: ease((change + .1) / .6) * (1 - ease((t - release - .1) / .2)) },
            elbowPole: plan.elbow(t, next, leafHand), contact: ease((change - .86) / .14), holdOrientation: true },
        };
      }
      // It arrives a little early, so that it lies still when the leaf moves on.
      const over = keepHandle ? -1 : Math.min(1, (Math.min(t, release) - swap) / (.94 * limits.transfer)), matrix = world.clone().multiply(handleIn(door, angle, over > 0 ? 0 : handle));
      const goal = over > 0 ? goOver(matrix, over) : carry(matrix), on = over > .5, hold = on ? flatly : held;
      // Off a bar the hand goes back the way it came, as far as the shoulder is still on that side.
      const backwards = s < 0 && over <= 0 && type === 'pull_bar' ? 1 - (plan.beyond ?? 0) : 0, left = t - release;
      const withdraw = keepHandle && type !== 'pull_bar' ? new Vector3(0, -.02, -.10) : s < 0 ? new Vector3(-h * .10, -.02, .02) : new Vector3(0, 0, -.075);
      arrive.addScaledVector(withdraw, (1 - backwards) * plan.retreat * ease(left / (s < 0 ? .55 : .3)))
        .addScaledVector(new Vector3(0, -.01, -.14).addScaledVector(held.palmNormal, -.06), backwards * ease(left / .25))
        // Then past the free edge, before the leaf that swings on gets there.
        .addScaledVector(new Vector3(-h * .14, 0, 0), backwards * plan.retreat * ease((left - .1) / .34)).applyMatrix4(leaf);
      const fingers = on ? ease((over - .52) / .48) : shaped(t) * (1 - ease(over / .46));
      const contact = 1 - ease(over / .15) + ease((over - .85) / .15);
      const position = goal.position.add(arrive);
      // The body walks on faster than the hand comes after it. The arm follows before it is quite straight.
      if (s < 0 && left > 0) {
        const joint = at(shoulderBone), line = position.clone().sub(joint), far = line.length(), over = .03 * Math.log1p(Math.exp((far - .97 * length) / .03));
        position.addScaledVector(line, -ease(left / .05) * over / far);
      }
      const reaches = s < 0 && (door.width < .9 || type === 'lever' || more >= 14);
      const shoulder = reaches ? { protract: (type === 'lever' ? 13 : 8) * weight * ease((position.distanceTo(at(shoulderBone)) / length - .83) / .17) } : undefined;
      return { [hand]: { position, fingerDir: goal.fingerDir, palmNormal: goal.palmNormal, shoulder, weight, grasp: { ...hold.grasp, amount: fingers * (1 - backwards * (.55 * ease(left / .2) + .45 * ease((left - .3) / .3)) - (1 - backwards) * ease(left / (s < 0 ? .35 : .16))) },
        elbowPole: plan.elbow(t, goal), contact, holdOrientation: true } };
    };
    plan.elbow = (t, { position }, side = hand) => {
      // The elbow goes out and back as the leaf comes closer.
      const back = ease((t - open - .1) / .5);
      const shoulder = at(side === hand ? shoulderBone : panelShoulder), chest = turned(rig.spine[2].b).multiply(rig.spine[2].q.clone().invert());
      const elbow = s < 0 ? new Vector3(k * (.38 - .11 * back), -.85, -.36 - .65 * back)
        : new Vector3((side === leafHand ? .34 : .05) * sign(side), -.85, -.35);
      const natural = shoulder.add(elbow.applyQuaternion(chest));
      if (s < 0 && !keepHandle && t > swap - .16) {
        const side = -.055 + .08 * ease((t - swap) / limits.transfer) - (more > 0 ? .14 : 0);
        const around = new Vector3(-h * (door.width + .20), position.y - .22, side).applyMatrix4(world.clone().multiply(leafIn(door, angleAt(t))));
        natural.lerp(around, ease((t - swap + .16) / .20) * (1 - ease((t - release) / .6)));
      }
      if (elbowGuide && t >= elbowGuide.from && t <= elbowGuide.to) {
        const x = (t - elbowGuide.from) / elbowGuide.step, i = Math.floor(x), { points, from, to } = elbowGuide;
        const guide = points[i].clone().lerp(points[Math.min(i + 1, points.length - 1)], x - i);
        natural.lerp(guide, ease((t - from) / .12) * (1 - ease((t - to + .3) / .3)));
      }
      return natural;
    };
  };
  // A wrist cannot always follow the leaf as far as the arm could. Try how the
  // hand can lie on the handle, and let go when no way is left.
  const plate = type === 'pull_bar' && s > 0, bar = !plate && type !== 'knob';
  const axis = type === 'lever' ? X : bar ? Y : new Vector3(0, 0, 1);
  const slants = plate ? [0] : bar ? [0, -28, 28, -50, 50, ...keepHandle && type === 'lever' ? [-14, 14] : []] : [0, -18, 18, -34, 34];
  const shift = type === 'lever' ? .016 : .083;
  const shifts = bar ? type === 'lever' ? [h * shift, h * .006, -h * .006] : [-shift, Math.min(shift, .125 + height - grip.y)] : [];
  // A hand on a knob also points up more or less.
  const across = natural.fingerDir.clone().cross(natural.palmNormal).normalize(), pitches = type === 'knob' ? [-16, 16, -32, 32] : [];
  const seeds = [...slants.map(slant => [slant, 0, 0]), ...shifts.map(slide => [0, slide, 0]), ...pitches.map(pitch => [0, 0, pitch])];
  const rolls = plate ? [0, -16, 16, -30, 30] : type === 'lever' ? [0, -16, 16, -32, 32, -52, 52, -68, 68] : [0, -24, 24, -50, 50, -76, 76];
  const holds = seeds.flatMap(([slant, slide, pitch]) => {
    const seed = vary(vary(natural, grip, across, pitch), grip, axis, 0, slant);
    seed.position.addScaledVector(axis, slide);
    return rolls.map(roll => {
      const hold = vary(seed, grip, axis, roll);
      const load = type === 'lever' ? .42 * Math.max(0, hold.palmNormal.y + .78) : 0;
      return { hold, seed, roll, bent: (Math.abs(roll) + Math.abs(slant) + Math.abs(pitch)) / (type === 'knob' ? 160 : 480) + load };
    });
  });
  const metalFit = skin && !plate ? handleFitter(skin, scale, door, spindle) : hold => hold;
  const plateFit = skin && plate ? flatFitter(skin, scale, 1, spindle.z) : metalFit;
  const leafFit = hold => skin && edge && hold.grasp.type !== 'flat_palm' ? fitGrip(skin, scale, hold, edge.edge, [edge.edge], .32) : fitFlat(hold);
  const fitted = new WeakMap(), fittedSeeds = new WeakMap();
  const fitWay = (way, fit) => {
    if (!fitted.has(way.hold)) {
      let hold;
      if (way.seed) {
        if (!fittedSeeds.has(way.seed)) fittedSeeds.set(way.seed, fit(way.seed));
        hold = vary(fittedSeeds.get(way.seed), grip, axis, way.roll);
      } else hold = fit(way.hold);
      fitted.set(way.hold, { hold, bent: way.bent + 6 * (hold.fit ?? 0) + 16 * (hold.heelGap ?? 0) + 35 * Math.max(0, (hold.depth ?? 0) - .0025) });
    }
    return fitted.get(way.hold);
  };
  // How long each way to hold lasts, from one moment to another.
  const lasting = (list, from, to, slack, put, side, coarse) => {
    const ways = list.map(way => ({ ...way, until: to, worst: 0 }));
    const step = coarse ? 3 * STEP : s > 0 ? STEP / 3 : STEP / 2, count = Math.ceil((to - from) / step);
    for (let i = 0; i <= count; i++) {
      if (!ways.some(way => way.until === to)) break;
      const t = Math.min(to, from + i * step);
      poseBody(plan, t);
      const back = skeleton.bones.map(lent);
      for (const way of ways) {
        if (way.until < to) continue;
        put(way.hold);
        const target = plan.targets(t)[side];
        const done = solveHandChain(skeleton, side, { ...target, grasp: undefined, weight: 1 }, upright);
        const parts = bodyCapsules(human), angle = plan.leaf(t).angle, panel = s > 0 && from === plan.events.onLeaf;
        const arm = inside(armOf(parts, [side], panel)), air = clearance(door, arm, angle, null);
        const { positionError, orientationError, wristFlex, wristDeviation } = done;
        const tilt = panel ? done.palmNormal.angleTo(target.palmNormal) : 0;
        const give = coarse ? .018 : 0;
        // A forearm that lies along the leaf cannot push it, and its sleeve goes in.
        const toLeaf = panel && world.clone().multiply(leafIn(door, angle)).invert();
        const along = panel ? Math.max(0, .64 + done.elbow.clone().sub(done.position).transformDirection(toLeaf).z) : 0;
        const moves = s < 0 && t > plan.events.open;
        const canTurn = keepHandle ? .52 : coarse ? .29 : !moves ? (t > plan.events.open ? .16 : .1)
          : type === 'lever' ? .245 : .13;
        const straight = (panel || s < 0 && t > plan.events.open + .1) && target.position.distanceTo(done.shoulder) > (panel ? .97 : .978) * length;
        const condition = straight || positionError > .002 + give ? 'reach' : (panel ? orientationError > .8 || tilt > .56 : orientationError > canTurn) ? 'wrist angle' : air.leaf + slack + give < 0 || along > .2 + give ? 'leaf clearance' : air.frame + CLOTH + give < 0 ? 'frame clearance' : null;
        if (condition) {
          const reach = target.position.distanceTo(done.shoulder), pelvis = at(rig.pelvis.b).applyMatrix4(inward);
          const trunk = clearance(door, inside(parts.filter(c => c.side === null)), angle, null);
          const mm = n => Math.round(n * 1000);
          Object.assign(way, { until: t - step, failure: { condition, side, holding: from === grasp ? 'hardware' : 'leaf', angle: Math.round(angle), shoulderToHoldMm: mm(reach), reachLeftMm: mm(length - reach),
            wristErrorDeg: Math.round(orientationError / degree), pelvisInOpeningMm: [mm(pelvis.x), mm(pelvis.z)], trunkToLeafMm: mm(trunk.leaf), armToLeafMm: mm(air.leaf), armToFrameMm: mm(air.frame),
            seconds: t.toFixed(2), startedStep: plan.leaves.toFixed(2), stanceInOpeningMm: [mm(stance.x), mm(stance.z)] } });
        } else {
          const raised = Math.max(0, done.elbow.y - done.shoulder.y + (panel ? .19 : .05));
          const knob = (type === 'knob' || keepHandle) && from === grasp ? (type === 'knob' && keepHandle ? .7 : .24) * Math.hypot(wristFlex, wristDeviation) : 0;
          const heldBend = panel ? done.fingerDir.angleTo(done.position.clone().sub(done.elbow)) / degree : 50;
          const extension = .012 * Math.max(0, 40 - heldBend, heldBend - 62);
          way.worst = Math.max(way.worst, positionError * 8 + (panel ? tilt + .3 * orientationError : orientationError) + (panel ? 4 : 2.5) * raised + knob + extension + 3 * along);
        }
        restore(back);
      }
    }
    return ways.sort((a, b) => b.until - a.until || a.bent + a.worst - b.bent - b.worst);
  };
  const shortlist = (list, from, to, slack, put, fit, minimum, side) => {
    const panel = s > 0 && from === plan.events.onLeaf;
    if (panel) {
      // Start with the shaped hand. A long reach with air under the heel
      // cannot push a door, even if the wrist gets to the right part of it.
      const shaped = list.map(way => fitWay(way, fit));
      const contact = shaped.filter(way => (way.hold.heelGap ?? 0) <= .004);
      const rough = lasting(contact.length ? contact : shaped, from, to, slack, put, side, true);
      const options = rough.filter(way => way.until >= minimum - 3 * STEP).slice(0, 12);
      const checked = lasting(options.length ? options : rough.slice(0, 4), from, to, slack, put, side, false);
      const score = way => way.bent + way.worst + .22 * (to - way.until);
      return checked.filter(way => way.until >= minimum).sort((a, b) => score(a) - score(b))[0] ?? checked[0];
    }
    const rough = lasting(list, from, to, slack, put, side, true);
    const finalists = rough.filter(way => way.until >= minimum - 3 * STEP).slice(0, 5);
    const tried = lasting((finalists.length ? finalists : rough.slice(0, 2)).map(way => fitWay(way, fit)), from, to, slack, put, side, false)[0];
    if (tried.until >= minimum || !list[0].seed) return tried;
    const shaped = lasting(list.map(way => fitWay(way, fit)), from, to, slack, put, side, true).slice(0, 5);
    const again = lasting(shaped, from, to, slack, put, side, false)[0];
    return again.until >= tried.until ? again : tried;
  };
  const wrists = choice => {
    if (!keepHandle && choice.release <= choice.onLeaf) return null;
    setTimes(choice);
    const end = Math.min(choice.swap, choice.release);
    const angleAt = curve(choice).angle;
    let minimum = keepHandle ? choice.open : choice.onLeaf;
    while (minimum < choice.release && angleAt(minimum) < limits.least) minimum += STEP;
    const one = shortlist(holds, grasp, end, plate ? CLEAR : CLOTH / 2, hold => { held = hold; }, plateFit, keepHandle ? minimum : end, hand);
    held = one.hold;
    if (keepHandle) return { ...choice, hold: one.hold, flat: touch, release: one.until, failure: one.failure };
    if (one.until < choice.swap) return { ...choice, release: one.until, failure: one.failure };
    const two = shortlist(flats, choice.onLeaf, choice.release, CLOTH, hold => { flatly = hold; }, leafFit, minimum, leafHand);
    flatly = two.hold;
    return { ...choice, hold: one.hold, flat: two.hold, release: two.until, failure: two.failure };
  };
  // A different line through the opening also changes how long the wrist can follow.
  const routes = s > 0 ? [[0, .5, CLEAR], [0, .7, CLEAR], [.04, .8, .012], [-.04, .8, .012], [0, .9, .012]]
    : [[-.10, .21, CLEAR, 28], [-.16, .29, .012, 35], [-.14, .16, CLEAR / 3, 24], [-.12, .09, CLEAR, 23], [-.19, .10, .012], [-.10, 0, CLEAR / 3], [.02, .10, CLEAR / 3, 37]];
  if (narrowCross) routes.push([-.07, -.12, .012, 35], [-.04, -.05, CLEAR / 3, 43]);
  if (s < 0 && type === 'pull_bar') {
    routes.unshift([-.13, .32, .012, 28], [-.16, .38, CLEAR / 3, 35]);
    routes.push([-.10, .04, CLEAR / 3, 52, .08], [-.17, .09, CLEAR / 3, -40, .11], [-.12, .02, .012, 0, 0, true], [-.12, .04, CLEAR / 3, 35, .07, true]);
  }
  if (s < 0 && more >= 14) routes.push([-.07, -.10, .012, 35], [-.08, .14, CLEAR / 3, -43]);
  // Leave enough distance between shoulder and wrist to round the latch
  // without folding the elbow against itself. This selects the walking line.
  const folded = Math.hypot(arms.upper - arms.fore, 2 * Math.sqrt(arms.upper * arms.fore) * Math.cos(144 * degree / 2));
  const canTurn = choice => {
    if (s > 0 || keepHandle) return true;
    setTimes(choice);
    for (let t = choice.swap; t <= choice.onLeaf; t += STEP / 2) {
      poseBody(plan, t);
      if (plan.targets(t)[hand].position.distanceTo(at(shoulderBone)) < folded) return false;
    }
    return true;
  };
  let best, closePassage, gotRoom = false, reached = 0, limiting;
  // Several pushes compete at a time, since the length of the pause decides how
  // well the body follows the leaf. A pull takes the first line that works.
  const alone = [[.10, .3, 0], [.10, .3, 15], [.18, .3, 15], [.18, .3, 15, .04], [.26, .3, 15], [.18, .8, 15], [.18, .8, 30]].slice(aside).map(([clear, wait, face, over = 0]) => [50, over, .84, .03, wait, clear, face]);
  const groups = keepHandle && s < 0 ? alone.map(route => [route]) : s > 0 ? [routes.slice(0, 2), routes.slice(2)] : routes.flatMap(([by, retreat, room, turn = 0, offset = 0, tuck = false]) => [.08, .03].map(sill => [[by, retreat, room, turn, offset, tuck, sill]]));
  for (const group of groups) {
    const found = group.flatMap(route => {
      const [by, retreat, room, sideways, offset, tuck, sill] = keepHandle ? [0, 0, .012] : route;
      held = natural;
      flatly = touch;
      passage = plan.passage = keepHandle ? backWith(...route) : s > 0 ? follow(by + aside, retreat) : onwards(by, retreat, sideways, offset, tuck, sill);
      two = track(passage);
      const line = { passage, two, pause: retreat, across: STEP * two.findIndex(({ capsules }) => capsules.every(c => Math.min(c.a[2], c.b[2]) - c.radius > door.wall / 2)) };
      return search(room, retreat < 0).map(choice => ({ ...choice, ...line }));
    }).sort((a, b) => a.cost - b.cost), tried = new Set();
    gotRoom ||= !!found.length;
    for (const choice of found) {
      ({ passage, two } = choice);
      plan.passage = passage;
      const { across } = choice, timing = `${choice.pause} ${Math.round((choice.leaves - choice.open) / .16)} ${Math.round(choice.span / .32)}`;
      if (tried.has(timing)) continue;
      if (tried.size === (s > 0 || keepHandle ? 8 : 4)) break;
      tried.add(timing);
      const now = wrists({ ...choice, release: Math.min(choice.release, choice.leaves + across - STEP) });
      if (!now) continue;
      const angleAt = curve(now).loose(now.release), turned = angleAt(now.release);
      if (turned >= reached) { reached = turned; limiting = now.failure; }
      if (turned < limits.least || best && turned <= best.turned) continue;
      if (!canTurn(now)) {
        if (turned === reached) limiting = { condition: 'room to bend the elbow', angle: Math.round(turned) };
        continue;
      }
      const n = Math.round(now.leaves / STEP), e = { reach, open: now.open, release: now.release };
      let minimumGap = Infinity;
      for (let i = Math.floor(now.open / STEP); i < n + two.length; i++) {
        const t = i * STEP;
        const a = angleAt(t), gap = bodyGap(i, n, t, e, a);
        if (gap < minimumGap && gap < now.room && turned === reached && limiting) limiting.passage = bodyGap(i, n, t, e, a, true);
        minimumGap = Math.min(gap, minimumGap);
        if (minimumGap < (s < 0 ? CLOSE_ROOM : CLEAR / 3 - SPARE)) break;
      }
      if (minimumGap >= now.room - SPARE) best = { ...now, turned };
      else if (s < 0 && minimumGap >= CLOSE_ROOM && (!closePassage || turned > closePassage.turned)) {
        closePassage = { ...now, turned, minimumGap };
      }
      if (best?.turned >= limits.least + 8) break;
    }
    if (best) break;
  }
  best ??= closePassage;
  if (!best) {
    restore(saved);
    if (!gotRoom) throw spentTight('No way through this door without touching it. Give a wider door, a larger maxAngle or the other hand');
    throw spentTight(`The hand follows to ${Math.round(reached)}°${limiting ? ' before it runs out of ' + limiting.condition : ''}. Try the other hand, another handle height or a wider door`, { cause: limiting });
  }
  ({ passage, two, flat: flatly, hold: held } = best);
  plan.passage = passage;
  setTimes(best);
  const { events } = plan, end = Math.max(plan.leaves + passage.duration, events.release + .65);
  if (best.minimumGap !== undefined) {
    // At a close pass check the actual pose, including its turn and lean.
    for (let t = events.open; t <= end; t += STEP / 2) {
      poseBody(plan, t);
      const { leaf, frame } = clearance(door, inside(bodyCapsules(human)), plan.leaf(t).angle, t < events.release + .4 ? working : null);
      if (Math.min(leaf, frame) < 0) {
        restore(saved);
        throw new Tight('There is too little space to turn around the free edge. Try a wider door', { cause: { condition: 'body clearance', angle: Math.round(best.turned), mm: Math.round(1000 * Math.min(leaf, frame)) } });
      }
    }
  }
  // When the whole body is past the opening.
  events.pass = plan.leaves + STEP * two.findIndex(({ capsules }) => capsules.every(c => Math.min(c.a[2], c.b[2]) - c.radius > door.wall / 2));
  plan.duration = end;
  if (close === 'behind') {
    // The leaf falls shut by itself, as with a closer, once it meets nobody.
    const shut = 2.6, clear = from => { for (let t = from; t <= from + shut; t += STEP) if (clearance(door, mixed(Math.round(t / STEP), Math.round(plan.leaves / STEP)).capsules, plan.leaf(t).angle * (1 - ease((t - from) / shut))).leaf < .06) return false; return true; };
    let from = events.release + .65;
    while (from < end + STEP && !clear(from)) from += STEP;
    if (from >= end + STEP) { restore(saved); throw new RangeError('The door cannot close: walk further through'); }
    const opening = plan.leaf;
    plan.leaf = t => { const now = opening(t); return { ...now, angle: now.angle * (1 - ease((t - from) / shut)) }; };
    events.close = from; events.shut = from + shut;
    plan.duration = Math.max(end, from + shut);
  }
  // Then the arm goes back to its swing. Where the leaf or the frame would catch
  // it, the hand first draws back further from the handle.
  const late = Math.min(plan.duration, events.release + plan.leave + .25);
  // The arm goes round the latch edge, including the elbow. Sample its path
  // with the leaf as an obstacle, then give that path to the continuous arm.
  const guideElbow = () => {
    if (s > 0) return;
    const from = door.width < .9 ? events.grasp : Math.max(events.grasp, events.swap - .17);
    const to = Math.min(late, Math.max(events.onLeaf + .30, events.release + .35));
    const n = Math.ceil((to - from) / (STEP / 2)), step = (to - from) / n;
    const points = Array.from({ length: n + 1 }, (_, i) => {
      const t = from + i * step;
      poseBody(plan, t);
      const matrix = world.clone().multiply(leafIn(door, plan.leaf(t).angle));
      const capsules = Array.from({ length: 10 }, (_, j) => {
        const x = -h * (door.width - .04 * j), a = new Vector3(x, 0, door.thickness / 2).applyMatrix4(matrix);
        return { a, end: a.clone().addScaledVector(Y, door.height), radius: door.thickness / 2 };
      });
      try {
        return solveHandChain(skeleton, hand, { ...plan.targets(t)[hand], grasp: undefined, weight: 1 }, { ...upright, capsules }).elbow;
      } catch (error) {
        // The edge passes too close to the shoulder for a way of its own. The
        // elbow stays where it was, and the clearance below judges that.
        if (!(error instanceof RangeError)) throw error;
        return null;
      }
    });
    const first = points.find(Boolean);
    if (first) points.forEach((point, i) => { points[i] = point ?? points[i - 1] ?? first; });
    elbowGuide = first && { from, to, step, points };
  };
  // Who has gone round the free edge of a pull by then cannot draw the hand back
  // to the side it came from. It slips off past the edge.
  if (s < 0) {
    poseBody(plan, events.release);
    plan.beyond = ease(.5 + at(shoulderBone).applyMatrix4(world.clone().multiply(leafIn(door, plan.leaf(events.release).angle)).invert()).z / .1);
  }
  const leaving = split ? ['index', 'middle', 'ring'].map(name => [bone(name + '_03', leafHand), bone(name + '_02', leafHand)]) : [];
  let kept;
  for (const [retreat, around] of s < 0 ? [[1.5, .15], [1.5, .23], [2.6, .19], [1, .10], [3.5, .26], [1.5, .30]]
    : [[1, .10], [1.7, .17], [2.7, .24], [1.3, .055], [3.6, .10], [.4, .10]]) {
    Object.assign(plan, { retreat, around });
    elbowGuide = undefined;
    if (kept) guideElbow();
    const arm = planArmMotion(skeleton, plan.targets, { ...upright, from: Math.max(0, reach - .1), to: late, pose: t => poseBody(plan, t) });
    if (split && panelSkin) {
      poseBody(plan, events.release);
      arm.solve(events.release);
      const { q } = layFlat(events.release), up = turned(bone('lowerarm', leafHand));
      plan.parting = up.clone().invert().multiply(q).multiply(up);
    }
    let air = Infinity, drift = 0, hurry = 0, highElbow = 0, pierced = 0, thinAt, nearest, before;
    for (let t = reach; t < late + .4; t += STEP / 2) {
      poseBody(plan, t);
      if (t < late) {
        const result = arm.solve(t);
        const holding = t > grasp + CLOSE && t < events.swap - .02 ? hand : t > events.onLeaf + .02 && t < events.release - .02 ? leafHand : null;
        if (holding && result[holding]) {
          const { positionError, elbow, shoulder } = result[holding];
          drift = Math.max(drift, positionError);
          if (t >= events.open) highElbow = Math.max(highElbow, elbow.y - shoulder.y + .05);
        }
        plan.wrist(t);
        if (type === 'lever' && s < 0 && t >= events.swap && t <= events.onLeaf + STEP) {
          const knuckle = at(fingerBone);
          if (before) hurry = Math.max(hurry, 2 * before.distanceTo(knuckle) / STEP);
          before = knuckle;
        }
        // The hand that leaves a pushed leaf turns its fingers down in front of it.
        if (split && t > events.release && t < events.release + .5) {
          const into = world.clone().multiply(leafIn(door, plan.leaf(t).angle)).invert();
          for (const [last, one] of leaving) {
            const end = at(last), { x, z } = end.addScaledVector(end.clone().sub(at(one)), .8).applyMatrix4(into);
            pierced = Math.max(pierced, .008 + Math.min(-h * x, door.width + h * x, z + door.thickness, -z));
          }
        }
      }
      const arms = armOf(bodyCapsules(human), working, s > 0 && t > events.swap);
      const { leaf, frame, nearest: piece } = clearance(door, inside(arms), plan.leaf(t).angle, null);
      const gap = Math.min(frame + .001, leaf + (s > 0 && t > events.onLeaf ? .005 : 0) + (type === 'pull_bar' && s > 0 && t < events.release + .3 ? CLEAR : 0));
      if (gap < air) { air = gap; thinAt = t; nearest = frame < leaf ? 'frame' : `${piece?.side} ${piece?.part}`; }
    }
    const cost = Math.max(0, -air - .006) + 2 * Math.max(0, drift - .002) + .01 * Math.max(0, hurry - 5.6) + .13 * highElbow + pierced;
    if (!kept || cost < kept.cost) kept = { arm, retreat, around, air, thinAt, nearest, elbowGuide, drift, hurry, cost };
    if (cost === 0) break;
  }
  if (kept.air < -CLOTH - .002) {
    restore(saved);
    throw new Tight('The arm cannot go round the edge without touching the leaf or frame', { cause: { condition: 'arm clearance', nearest: kept.nearest, angle: Math.round(best.turned), mm: Math.round(1000 * (kept.air + CLOTH)), time: kept.thinAt.toFixed(2), swap: events.swap.toFixed(2), onLeaf: events.onLeaf.toFixed(2) } });
  }
  if (kept.drift > (keepHandle && type === 'knob' ? .0045 : .006)) {
    restore(saved);
    throw new Tight('The hand cannot keep its hold while the body turns through the opening', { cause: { condition: 'slip', angle: Math.round(best.turned), mm: Math.round(1000 * kept.drift) } });
  }
  if (kept.hurry > 6) {
    restore(saved);
    throw new Tight('The hand needs more time to go round the edge', { cause: { condition: 'handover speed', angle: Math.round(best.turned), metresPerSecond: +kept.hurry.toFixed(2) } });
  }
  plan.arm = kept.arm;
  plan.retreat = kept.retreat;
  plan.around = kept.around;
  elbowGuide = kept.elbowGuide;
  plan.gripDepth = held.depth;
  plan.palmFitGap = flatly.heelGap;
  restore(saved);
  plan.help = createHelperDriver(human);
  return { duration: plan.duration, events, hand, leafHand, stance: plan.stance, door: t => plan.leaf(clamp(t, 0, plan.duration)), spec: door, own: plan };
}

// Pose the figure at `t` seconds. Returns how far the leaf is open and the handle
// is turned, in degrees, as createDoor(spec).set takes them.
export function evaluateDoor(human, { own }, t) {
  if (own?.skeleton !== human?.skeleton) throw new TypeError('Expected the figure and a plan that planDoor made for it');
  if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
  adultsOnly(human, 'Door poses');
  const time = clamp(t, 0, own.duration);
  poseBody(own, time);
  const { from, to } = own.arm;
  const hand = time > from && time < to ? own.arm.solve(time) : null;
  if (hand) {
    for (const { side, q } of own.wrist(time)) hand[side]?.quaternion.premultiply(q);
  }
  own.help();
  human.root.updateMatrixWorld(true);
  return { ...own.leaf(time), hand };
}
