// Sizes a walking aid for its user, and finds where it stands and how the hand
// lies on it for a tip on the floor. Metres, radians.
// Method and sources: docs/walking-aids.md.
import { Quaternion, Vector3 } from 'three';
import { readAid } from '../shared/aids.mjs';
import { measureRoom } from './aid-room.mjs';
import { clamp, degree } from './footstep-plan.mjs';
import { Y, face, rigFor, rotation } from './locomotion-rig.mjs';
import { gripFrame } from './push.mjs';
import { forearmTo, measureArms, shouldersAt } from './push-plan.mjs';

const sign = side => side === 'left' ? 1 : -1;
const between = (a, b) => new Quaternion().setFromUnitVectors(a, b);
// The longest reach that still leaves the elbow a little bent.
const REACH = .995;
const POLE = [.35, -1, -.8];

// The hand on the grip in the frame of the aid, for a forearm that arrives from
// a given direction.
function handOn(aid, side, forearm, palm, x = 0) {
  return gripFrame({ handles: { type: 'grips', x: Math.abs(x), y: aid.support.length ?? 0, z: 0, radius: aid.support.grip.radius } }, [side, side], side, forearm, palm);
}

// A cuff holds the forearm to the crutch, so elbow and crutch are one lever.
function lever(aid, side, arms) {
  const a = aid.support.cuff.angle * degree, forearm = new Vector3(0, -Math.cos(a), Math.sin(a)), hand = handOn(aid, side, forearm, arms.palm);
  return { hand, elbow: hand.wrist.clone().addScaledVector(forearm, -arms.fore) };
}

const flexOf = (shoulder, wrist, { upper: a, fore: b }) => Math.acos(clamp((shoulder.distanceToSquared(wrist) - a * a - b * b) / (2 * a * b), -1, 1));

// Where the pad of a crutch rests: behind and below the joint of the shoulder.
const armpit = (aid, shoulder, side, arms, base) => new Vector3((-.012 * arms.scale + (aid.support.pad.out ?? 0)) * sign(side), -.10 * arms.scale, -.045 * arms.scale).applyQuaternion(base).add(shoulder);

// Where an aid for one hand stands: its tip is given, the hand follows from the
// shoulder. `follow` is the share of the way of the tip that the hand goes
// along with. When the arm is too short the tip leaves the floor by `gap`.
export function standAid(aid, side, arms, { shoulder, tip, yaw, follow = .42 }) {
  const k = sign(side), base = face(yaw), to = shoulder.clone().sub(tip), D = to.length(), L = aid.support.length;
  const world = p => p.clone().applyQuaternion(base);
  let turn, gap = 0;
  if (aid.support.cuff) {
    const { elbow, hand } = lever(aid, side, arms), R = elbow.length(), u = arms.upper, full = R + u;
    // The elbow never quite locks.
    const w = .003, x = (full - .001 - D) / w, d = x > 30 ? D : full - .001 - w * Math.log1p(Math.exp(x));
    gap = Math.max(0, D - d - .0025);
    const along = to.clone().normalize(), splay = (aid.support.beside.splay ?? 18) * degree, out = world(new Vector3(Math.sin(splay) * k, 0, -Math.cos(splay))), axis = along.clone().cross(out).normalize();
    turn = rotation(axis, Math.acos(clamp((R * R + d * d - u * u) / (2 * R * d), -1, 1))).multiply(between(world(elbow).normalize(), along)).multiply(base);
    return { ...place(aid, tip, along, gap, turn, hand), elbow: elbow.applyQuaternion(turn).add(tip).addScaledVector(along, gap) };
  }
  if (aid.support.pad) {
    const under = armpit(aid, shoulder, side, arms, base).sub(tip).normalize();
    turn = between(world(Y), under).multiply(base);
    const reach = p => tip.clone().add(p.clone().applyQuaternion(turn));
    let hand = handOn(aid, side, new Vector3(0, -.8, .6), arms.palm);
    const back = turn.clone().invert(), local = shoulder.clone().sub(tip).applyQuaternion(back);
    for (let i = 0; i < 2; i++) hand = handOn(aid, side, forearmTo(local, hand.wrist, arms, k, [.8, -.6, -1]), arms.palm);
    gap = Math.max(0, reach(hand.wrist).distanceTo(shoulder) - REACH * (arms.upper + arms.fore));
    return place(aid, tip, under, gap, turn, hand);
  }
  // A stick may lean freely. The hand keeps close below the shoulder and
  // follows the tip some of the way, as far as the arm reaches.
  let hand = handOn(aid, side, new Vector3(0, -.92, .4), arms.palm), up = Y.clone();
  const target = to.clone().multiplyScalar(1 - follow).add(world(new Vector3(.6 * aid.support.beside.out * k, 0, .05)));
  for (let i = 0; i < 3; i++) {
    const flat = Math.min(.6 * L, Math.hypot(target.x, target.z)), wish = target.clone().setY(0).setLength(flat || 1e-9).setY(Math.sqrt(L * L - flat * flat)).normalize();
    // Wrist and handle are a fixed step apart.
    const step = hand.wrist.clone().sub(new Vector3(0, L, 0)).applyQuaternion(between(world(Y), up).multiply(base)), aim = shoulder.clone().sub(tip).sub(step), D = aim.length(), r = REACH * (arms.upper + arms.fore);
    const s = .003, over = (L + r - .001 - D) / s, d = over > 30 ? D : L + r - .001 - s * Math.log1p(Math.exp(over));
    gap = Math.max(0, D - d - .0025);
    const most = Math.acos(clamp((d * d + L * L - r * r) / (2 * d * L), -1, 1)), now = wish.angleTo(aim.normalize());
    const w = .02, x = (most - now) / w, angle = most - w * (x > 30 ? x : Math.log1p(Math.exp(x)));
    up = now > 1e-6 && angle < now ? wish.applyAxisAngle(wish.clone().cross(aim).normalize(), now - Math.max(0, angle)) : wish;
    turn = between(world(Y), up).multiply(base);
    const local = shoulder.clone().sub(tip).applyQuaternion(turn.clone().invert());
    hand = handOn(aid, side, forearmTo(local, hand.wrist, arms, k, POLE), arms.palm);
  }
  return place(aid, tip, shoulder.clone().sub(tip).normalize(), gap, turn, hand);
}

function place(aid, tip, along, gap, quaternion, hand) {
  const position = tip.clone().addScaledVector(along, gap), world = p => p.clone().applyQuaternion(quaternion);
  return { position, quaternion, gap, wrist: world(hand.wrist).add(position), dir: world(hand.dir), normal: world(hand.normal) };
}

// Both hands on a frame.
export function standFrame(aid, arms, { position, quaternion, shoulders }) {
  const back = quaternion.clone().invert(), world = p => p.clone().applyQuaternion(quaternion), hands = {};
  for (const side of ['left', 'right']) {
    const local = shoulders[side].clone().sub(position).applyQuaternion(back);
    let hand = handOn(aid, side, new Vector3(0, -.8, .6), arms.palm, aid.support.grip.x);
    for (let i = 0; i < 2; i++) hand = handOn(aid, side, forearmTo(local, hand.wrist, arms, sign(side), POLE), arms.palm, aid.support.grip.x);
    hands[side] = { wrist: world(hand.wrist).add(position), dir: world(hand.dir), normal: world(hand.normal) };
  }
  return hands;
}

// How much farther the shoulder is from a tip than arm and aid together reach.
// Below zero there is room.
export function shortOf(aid, side, arms, shoulder, tip, yaw) {
  if (aid.support.cuff) {
    const R = lever(aid, side, arms).elbow.length(), u = arms.upper;
    return shoulder.distanceTo(tip) - Math.sqrt(u * u + R * R + 2 * u * R * Math.cos(9 * degree));
  }
  const step = new Vector3(.04 * sign(side), .8 * arms.palm, -.5 * arms.palm).applyQuaternion(face(yaw));
  if (aid.support.pad) {
    const under = armpit(aid, shoulder, side, arms, face(yaw)).sub(tip).normalize();
    return step.applyQuaternion(between(Y, under)).addScaledVector(under, aid.support.length).add(tip).distanceTo(shoulder) - REACH * (arms.upper + arms.fore);
  }
  if (aid.support.hands === 2) return shoulder.distanceTo(tip.clone().add(new Vector3(aid.support.grip.x * sign(side), aid.support.length, 0).applyQuaternion(face(yaw))).add(step)) - REACH * (arms.upper + arms.fore);
  const wrist = shoulder.clone().sub(tip).setLength(aid.support.length);
  return wrist.add(step.applyQuaternion(between(Y, wrist.clone().normalize()))).add(tip).distanceTo(shoulder) - REACH * (arms.upper + arms.fore);
}

export function readArms(skeleton, rig = rigFor(skeleton)) {
  const arms = measureArms(skeleton, rig);
  return { ...arms, scale: (arms.upper + arms.fore) / .52 };
}

// Wider for `q` from 0 to 1: the elbow goes outwards and takes the grip along,
// and the tip follows.
const spread = ({ beside, cuff, pad }, q) => cuff ? { out: beside.out + .08 * q, splay: 18 + 62 * q } : { out: beside.out + (pad ? .24 : .1) * q };

// Whether tube and fist pass beside hips and clothes when a person stands. The
// widths are by height above the hip joints.
function clears(aid, arms, shoulder, hips, width) {
  const { length: L, shaft, grip, beside: { out, ahead }, cuff } = aid.support, { position, quaternion } = standAid(aid, 'left', arms, { shoulder, tip: new Vector3(arms.half + out, 0, ahead), yaw: 0 }), top = cuff ? L : shoulder.y - .2 * arms.scale;
  const free = (y, r) => { const p = new Vector3(0, y, 0).applyQuaternion(quaternion).add(position); return p.x - r - .015 > width(p.y - hips); };
  if (!free(L, grip.radius + .02)) return false;
  for (let y = .35 * hips; y < top; y += .04) if (!free(y, shaft)) return false;
  return true;
}

// An aid at the right height for a person who stands upright: the elbow bends by
// `elbow` degrees with the hand on the grip. `offset` sets it wrong on purpose,
// in metres. The result is the record with more in its `support`: `length`, the
// height of the grip above the tip, `bend` of the elbow, and `crease`, the height
// of the grip above the wrist crease of a hanging arm.
export function fitAid({ skeleton }, type = 'stick', { elbow, length, offset = 0 } = {}) {
  const record = readAid(type, 'support'), base = record.support, rig = rigFor(skeleton), arms = readArms(skeleton, rig), bend = (elbow ?? base.elbow) * degree;
  if (!(bend > 0 && bend < 90 * degree)) throw RangeError('Expected an elbow from 0 to 90 degrees');
  if (base.hands === 2 && !base.grip.x) throw RangeError(`${record.label} needs \`support.grip.x\`, from the middle to the left grip`);
  const hips = rig.legLength * .995 + (rig.left.height + rig.right.height) / 2, { y, z } = shouldersAt(arms, 0, 0);
  const shoulder = new Vector3(arms.half, hips + y, z), room = base.hands === 1 && measureRoom(skeleton, rig.scale, .105 * rig.legLength);
  // A pad rests against the ribs, where they are wider than the armpit.
  const press = base.pad ? clamp(room.width(shoulder.y - hips - .17 * arms.scale) + .022 - arms.half + .012 * arms.scale, 0, .08) : 0;
  const sizes = (L, q) => ({ ...record, support: { ...base, length: L, beside: { ...base.beside, ...spread(base, q) }, ...(base.pad && { pad: { ...base.pad, out: press } }) } });
  const bent = (L, q) => {
    const aid = sizes(L, q), { out, ahead } = aid.support.beside;
    if (base.hands === 2) return flexOf(shoulder, standFrame(aid, arms, { position: new Vector3(0, 0, ahead), quaternion: new Quaternion(), shoulders: { left: shoulder, right: shoulder.clone().setX(-shoulder.x) } }).left.wrist, arms);
    return flexOf(shoulder, standAid(aid, 'left', arms, { shoulder, tip: new Vector3(arms.half + out, 0, ahead), yaw: 0 }).wrist, arms);
  };
  const grip = q => {
    let [a, b] = [.35 * hips, 1.25 * hips];
    for (let i = 0; i < 30; i++) { const mid = (a + b) / 2; if (bent(mid, q) < bend) a = mid; else b = mid; }
    return a;
  };
  const at = q => length ?? grip(q);
  // As close as hips and clothes allow.
  let wide = 0;
  if (room && !clears(sizes(at(0), 0), arms, shoulder, hips, room.width)) {
    let [a, b] = [0, 1];
    for (let i = 0; i < 7; i++) { const mid = (a + b) / 2; if (clears(sizes(at(mid), mid), arms, shoulder, hips, room.width)) b = mid; else a = mid; }
    wide = b;
  }
  length = at(wide) + offset;
  if (!(length > .3 && length < 1.4)) throw RangeError('Expected a handle height from 0.3 to 1.4 m');
  const aid = sizes(length, wide);
  Object.assign(aid.support, { bend: bent(length, wide) / degree, crease: length - (shoulder.y - arms.upper - arms.fore) });
  // Distance from the grip to the elbow and to the armpit decides where cuff
  // and pad go.
  if (base.cuff) {
    const { elbow, hand } = lever(aid, 'left', arms), along = hand.wrist.clone().sub(elbow).normalize(), centre = elbow.clone().addScaledVector(along, base.cuff.below + .025);
    // The flesh of a forearm lies a little to the inside of its bones.
    centre.x -= .006 * arms.scale;
    aid.support.cuff = { ...base.cuff, centre: centre.toArray(), radius: clamp(room.sleeve(base.cuff.below + .025) + .001, .044 * arms.scale, .08) };
  }
  if (base.pad) aid.support.pad.height = armpit(aid, shoulder, 'left', arms, new Quaternion()).distanceTo(new Vector3(arms.half + aid.support.beside.out, 0, aid.support.beside.ahead)) - base.pad.below + .035;
  return aid;
}
