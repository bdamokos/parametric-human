// A baby that lies in the carrycot of a pram or sits strapped into a
// pushchair. Angles in degrees, metres, seconds.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { pramBed } from '../props/pram-models.mjs';
import { readAid } from '../shared/aids.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { fitRider } from '../solvers/ride.mjs';
import { V, at, bothSides, checkFigure, checkSeed, checkTime, cloudOf, deg, drift, infantBreath, keepPose, limb, looseFists, nudge, posed, putDown, tucked } from './body.mjs';

const { clamp } = MathUtils;
// How deep a baby lies in the mattress, and what stays free below the crown.
const SINK = .004, CROWN = .03, WALL = .008, APRON = .855;
// On its back: the head points ahead under the hood and the face up.
const SUPINE = new Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2).premultiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI));

// Legs apart and bent. One loose fist lies up beside the cheek and the other
// lower on the blanket, further out with more `spread`; `raised` is the side
// of the first. In a swaddling blanket all of them lie straight.
function posture(wrapped, { bend, spread }, raised) {
  if (wrapped) return bothSides({ hip: { raise: 6, abduct: 1 }, knee: { flex: 10 }, ankle: { flex: 14 }, ...tucked });
  const arm = (splay, ahead, fore) => { const [shoulder, elbow] = limb([Math.sin(splay * deg), -Math.cos(splay * deg), ahead], fore); return { shoulder, elbow }; };
  const up = arm(spread + 12, .10, [-.012 * spread, .74, .42]), down = arm(spread - 4, .22, [-.026 * spread, .44, .60]);
  const joints = bothSides({ hip: { raise: 26 + bend, abduct: 18, twist: 16 }, knee: { flex: 45 + 1.7 * bend }, ankle: { flex: 18 }, wrist: { flex: 14 }, clavicle: { protract: 5 } }, (s, name) => name === 'knee' && s !== raised ? .9 : 1);
  for (const s of ['l', 'r']) {
    const { shoulder, elbow } = s === raised ? up : down;
    joints['shoulder_' + s] = shoulder;
    joints['elbow_' + s] = elbow;
    joints['wrist_' + s] = s === raised ? { flex: 22 } : { flex: 6 };
  }
  return joints;
}

// Fits a baby to the bed of a pram once. `incline` curls the back up off the
// mattress towards the pusher. Under the `blanket` of the apron the legs lie
// still, without it they kick a little.
export function fitBabyInPram(baby, pram = 'pram', options = {}) {
  checkFigure(baby, true);
  const record = readAid(pram);
  if (record.model !== 'pram') throw new RangeError(record.label + ' has no carrycot. Expected a pram');
  expectNames(options, ['incline', 'blanket', 'seed'], 'the options of fitBabyInPram');
  const { incline = 16, blanket = true, seed = 0 } = options;
  if (!(incline >= 0 && incline <= 25)) throw new RangeError('Expected incline from 0 to 25 degrees');
  checkSeed(seed);
  const wrapped = baby.outfit === 'swaddle', points = cloudOf(baby, .015, () => true), restore = keepPose(baby);
  const lean = 12 * drift(0, seed, 7, 0), raised = lean < 0 ? 'r' : 'l', turned = Math.sign(lean || 1) * Math.max(8, Math.abs(lean));
  const shape = { bend: 0, spread: 26 };
  let entry, list, low, extent;
  // Fold the legs of a long baby and take in its arms until it fits.
  for (let pass = 0; pass < 14; pass++) {
    entry = { ...!wrapped && { fingers: looseFists }, joints: { ...posture(wrapped, shape, raised), pelvis: { lean: -2 }, spine: { lean: incline }, head: { pitch: 14 - .4 * incline, yaw: turned } } };
    putDown(baby, entry, V(0, 0, 0), SUPINE);
    list = posed(points).map((p, i) => ({ p, kind: points[i].kind }));
    low = Math.min(...list.map(({ p }) => p.y));
    extent = { feet: Math.min(...list.map(({ p }) => p.z)), crown: Math.max(...list.map(({ p }) => p.z)), wide: Math.max(...list.map(({ p }) => Math.abs(p.x))) };
    const long = extent.crown - extent.feet > 2 * pramBed.halfLength - CROWN - .01, high = pramBed.y - SINK + Math.max(...list.filter(q => q.kind === 'leg').map(({ p }) => p.y)) - low > APRON;
    const wide = extent.wide > pramBed.halfWidth + WALL;
    if (wrapped || !(long || high || wide)) break;
    if (high) shape.bend -= 3; else if (long) shape.bend += 5;
    if (wide) shape.spread = Math.max(4, shape.spread - 4);
  }
  const crown = Math.min(pramBed.z + pramBed.halfLength - CROWN, extent.crown - extent.feet + pramBed.z - pramBed.halfLength + CROWN + .02);
  const position = V(0, pramBed.y - SINK - low, crown - extent.crown);
  baby.setPose(entry);
  const pelvis = at(baby.bones.pelvis);
  restore();
  // How thick the clothed trunk is from the mattress up.
  const back = Math.max(...list.filter(q => q.kind === 'trunk').map(({ p }) => p.y)) - low;
  return { entry, position, quaternion: SUPINE.clone(), pelvis, incline, blanket, seed, wrapped, back };
}

// The head swings after the pram as a damped pendulum: its angle is what the
// last second and a half of shoves still leave of it.
const LAG = { rate: 2 * Math.PI * .9, damping: .4, length: .5, span: 1.4, step: .1 };
function lag(motion, t) {
  const { rate: w, damping: z, length, span, step } = LAG, wd = w * Math.sqrt(1 - z * z), sum = { along: 0, across: 0 };
  for (let s = step / 2; s < span; s += step) {
    const share = Math.exp(-z * w * s) * Math.sin(wd * s) / wd * step, { along = 0, across = 0 } = motion(Math.max(0, t - s));
    sum.along += share * along;
    sum.across += share * across;
  }
  for (const k in sum) sum[k] = 9 * Math.tanh(sum[k] / length / deg / 9);
  return sum;
}

// The baby at time t in the `thing` that `evaluatePush`, `samplePushedThing` or
// `evaluatePassenger` returned. `life` is an idle life to blink with, `look` a point in the world
// to look at and `motion` that of `rideMotion(plan)`, which sways the head.
export function evaluateBabyInPram(baby, fit, thing, t, options = {}) {
  checkTime(t);
  if (!thing?.position?.isVector3 || !thing.quaternion?.isQuaternion) throw new TypeError('Expected the `thing` of evaluatePush or samplePushedThing');
  expectNames(options, ['life', 'look', 'motion'], 'the options of evaluateBabyInPram');
  const { life, look, motion } = options, { seed, wrapped, blanket } = fit, asleep = baby.expression === 'sleeping', calm = asleep ? .35 : 1;
  const breath = infantBreath(t, seed, asleep), sway = motion ? lag(motion, t) : { along: 0, across: 0 };
  const move = (channel, size, rate) => size * calm * drift(t, seed, channel, rate);
  const more = { spine: { lean: .5 * breath }, head: { pitch: move(0, 1.6) - .3 * breath, yaw: move(1, 5, .06), tilt: move(2, 1.5) } };
  // Speeding up, the pram runs ahead with the crown of the head in front.
  more.head.pitch += .35 * sway.along;
  more.head.tilt += .5 * sway.across;
  more.head.yaw += .8 * sway.across;
  if (!wrapped) ['l', 'r'].forEach((s, i) => {
    more['shoulder_' + s] = { raise: move(3 + i, 3), abduct: move(5 + i, 2) };
    more['elbow_' + s] = { flex: move(7 + i, 5, .13) };
    more['wrist_' + s] = { flex: move(9 + i, 5, .17) };
    more['knee_' + s] = { flex: move(11 + i, blanket ? 1 : 6, .19) };
  });
  const position = fit.position.clone(), quaternion = fit.quaternion.clone(), rock = thing.parts?.carrycot;
  // In a vehicle the carrycot rocks on the chassis, and the baby with it.
  if (rock) {
    const hinge = V(...pramBed.hinge), turn = new Quaternion().setFromAxisAngle(V(...rock.axis), rock.angle);
    position.sub(hinge).applyQuaternion(turn).add(hinge);
    quaternion.premultiply(turn);
  }
  position.applyQuaternion(thing.quaternion).add(thing.position);
  quaternion.premultiply(thing.quaternion).normalize();
  let entry = { ...fit.entry, joints: nudge(fit.entry.joints, more) };
  if (look && !asleep) {
    if (!look.isVector3) throw new TypeError('Expected look as a Vector3');
    entry.gaze = { target: look.clone().sub(position).applyQuaternion(quaternion.clone().invert()).add(fit.pelvis), headWeight: .5, weight: 1 };
  }
  if (life) entry = life.sample(t, { pose: entry, stance: false }).pose;
  putDown(baby, entry, position, quaternion);
  return { position, quaternion };
}

// Fits a baby that can sit to a pushchair, for `evaluateRide`, `rideAlong` and
// `strapIn`. A `cushion` in metres fills the seat behind and below it, because
// the seat is cut for a child of two. The other options are those of fitRider.
export function fitBabyInPushchair(baby, pushchair = 'pushchair', options = {}) {
  checkFigure(baby, true);
  const record = readAid(pushchair, 'seat');
  if (record.model !== 'pushchair') throw new RangeError('Expected a pushchair, not ' + record.label);
  expectNames(options, ['cushion', 'back', 'slouch', 'hands'], 'the options of fitBabyInPushchair');
  const { cushion = .02, back = 18, slouch = .5, hands = 'lap' } = options;
  if (!(cushion >= 0 && cushion <= .08)) throw new RangeError('Expected cushion from 0 to 0.08 m');
  if (baby.outfit === 'swaddle') throw new RangeError('A swaddled baby lies in a pram. Expected a sleepsuit or a snowsuit in a pushchair');
  if (baby.ageMonths < 6) throw new RangeError('A baby under 6 months cannot sit up yet. Use fitBabyInPram');
  const fit = fitRider(baby, record, { back, slouch, hands }), trunk = cloudOf(baby, .015, kind => kind === 'trunk');
  // Clothes lie on the cushion: their back on the backrest, which leans too.
  const { contacts: { back: [, , rest] } } = record;
  baby.setPose(fit.pose);
  const hip = at(baby.bones.pelvis).y, behind = Math.min(...posed(trunk).filter(p => Math.abs(p.y - hip) < .04).map(p => p.z));
  const shift = V(0, cushion, clamp(rest + cushion - behind, -.06, .12));
  const { pose } = fit;
  pose.surfaceY += shift.y;
  pose.root = { ...pose.root, z: pose.root.z + shift.z };
  for (const places of Object.values(fit.rests)) for (const place of Object.values(places)) {
    place.position.add(shift);
    if (place.elbowPole instanceof Vector3) place.elbowPole.add(shift);
  }
  baby.setPose(pose);
  return Object.assign(fit, { cushion });
}
