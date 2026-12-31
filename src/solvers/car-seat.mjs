// A person on the driver's seat of a car: how the seat and the column are set for
// this body, and the body on them with its feet on the pedals. All in the frame of
// the car. Metres, radians, degrees in pose entries. Method: docs/vehicles.md.
import { Quaternion, Vector3 } from 'three';
import { contactSurfaces, drapes } from '../shared/cloth.mjs';
import { hand, hipOf, pedalAt, plain, readCar, rimOf } from '../shared/vehicle.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { X, Y, Z, poseLeg, rigFor, rotation, setWorld, sides } from './locomotion-rig.mjs';

export const at = b => b.getWorldPosition(new Vector3());
export const sign = side => side === 'left' ? 1 : -1;
export const vec = p => new Vector3(...p);
export const mix = (a, b, u) => a + (b - a) * u;
export { clamp, degree, smooth };

// The cushion gives by so much under a person, and the backrest.
const SINK = { cushion: .055, back: .03 };
// Clothes that hang down there are at most so thick once somebody sits on them.
const FLAT = .025;
// The seat surfaces around the hip point of the record: below it, and behind it.
const SEAT = { below: .095, behind: .115 };
// Bend of the left knee with the clutch on the floor, and of an arm on the rim.
const KNEE = 27, ARM = .8;

const armBone = /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/;
// Points of the skin and the clothes as they are now, without the arms. `loose`
// says whether a point is on a coat, a skirt or a robe, `bare` whether it is skin.
export function* trunkPoints({ skeleton }, near, reach) {
  const arm = skeleton.bones.map(b => armBone.test(b.name)), p = new Vector3();
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (mesh.skeleton !== skeleton || !skinIndex) continue;
    for (let i = 0; i < position.count; i++) {
      if ([0, 1, 2, 3].some(j => arm[skinIndex.getComponent(i, j)] && skinWeight.getComponent(i, j) > .1)) continue;
      p.loose = Boolean(mesh.userData.hangs) || mesh.material.name === 'Garment_outerwear';
      p.bare = mesh.material.name === 'Human_skin';
      if (mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).distanceTo(near) < reach) yield p;
    }
  }
}

// The pose entry of the trunk. `lean` forward, `side` to the left and `twist` to
// the left come on top of the backrest. Angles in degrees.
export function seated(driver, { lean = 0, side = 0, twist = 0, head = {}, rise = 0 } = {}) {
  const { back, offset, hip } = driver, spine = -(back - 9) + lean;
  return { seat: true, root: { x: hip.x, y: hip.y + rise + offset.y, z: hip.z + offset.z }, joints: {
    pelvis: { lean: -(back + 7) + .35 * lean }, spine: { lean: spine, side, twist },
    head: { pitch: -.92 * spine + (head.pitch ?? 0), yaw: head.yaw ?? 0, tilt: -.6 * side + (head.tilt ?? 0) },
    ...Object.fromEntries([['l', driver.setting ? driver.bend.left : [76, 62]], ['r', driver.setting ? driver.bend.right : [76, 62]]].flatMap(([s, [raise, flex]]) =>
      [['hip_' + s, { raise, abduct: 4 }], ['knee_' + s, { flex }], ['shoulder_' + s, { raise: 35, abduct: 8 }], ['elbow_' + s, { flex: 50 }]])),
  } };
}

// The points of a shoe that meet a floor and a pad: under the heel and the ball.
export function shoe(leg) {
  const { ball, height, sole, heel } = leg, under = sole?.points.filter(p => Math.abs(p.z - ball.z) < .04 && Math.abs(p.x - ball.x) < .045);
  return { heel: heel.clone(), ball: new Vector3(ball.x, (under?.length ? Math.min(...under.map(p => p.r)) : 0) - height, ball.z) };
}

// Sets the seat and the column for this person and finds how the body lies in it.
// `setting` fixes any of slide, lift, back, reach and rise.
// `tight` presses the trousers flat too.
export function sitIn(human, options, given = {}, tight = false) {
  const car = readCar(options), rig = rigFor(human.skeleton), { bones } = human, k = hand(car), setting = { ...plain, ...given };
  human.setPose({});
  const scale = rig.scale, driver = { human, car, rig, k, scale, back: car.seat.back + setting.back, offset: { y: 0, z: 0 }, hip: new Vector3(), soles: Object.fromEntries(sides.map(s => [s, shoe(rig[s])])) };
  const middle = () => at(bones.thigh_l).add(at(bones.thigh_r)).multiplyScalar(.5);
  // The head passes upright between the duck and the reclined driving
  // pose. Measure that height before sitting, including room for hair.
  const crown = () => { const { a, b, radius } = bodyCapsules(human).find(c => c.part === 'head'); return Math.max(a[1], b[1]) + radius + .02; };
  const upright = crown() - middle().y;
  // A root height that brings the hip joints to where they are asked for.
  const settle = () => { human.setPose(seated(driver)); const miss = middle(); driver.offset.y += driver.hip.y - miss.y; driver.offset.z += driver.hip.z - miss.z; human.setPose(seated(driver)); };
  settle(); settle();
  // How deep the seat is below the hip joints of this person, and how far behind.
  const a = driver.back * degree, normal = new Vector3(0, -Math.sin(a), -Math.cos(a)), along = new Vector3(0, Math.cos(a), -Math.sin(a));
  // A coat, a skirt or a robe hangs down there, and is flat under who sits on it.
  let below = 0, behind = 0, firm = 0;
  for (const p of trunkPoints(human, driver.hip.clone(), .72 * scale)) {
    if (Math.abs(p.x) > .2) continue;
    const up = p.dot(along);
    if (up > .02 && up < .52 * scale) behind = Math.max(behind, p.dot(normal));
    if (Math.abs(p.z) < .13 && p.length() < .24 * scale) { below = Math.max(below, -p.y); if (tight ? p.bare : !p.loose) firm = Math.max(firm, -p.y); }
  }
  const long = below > firm + FLAT;
  below = Math.min(below, firm + FLAT);
  // The seat comes as far forward as the clutch asks, and up for a short person.
  const seat = setting => { const [x, y, z] = hipOf(car, setting); return new Vector3(k * x, y + below - SINK.cushion - SEAT.below, z + (behind - SINK.back - SEAT.behind) / Math.cos(a)); };
  if (given.lift === undefined) {
    const room = car.roof - upright - seat(setting).y;
    setting.lift = clamp(Math.min(room, .395 * (1 - scale)), ...car.seat.lift);
  }
  if (given.slide === undefined) {
    const leg = rig.left, foot = clutchFoot(driver, 1), hip = seat(setting), reach = Math.sqrt(leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(KNEE * degree));
    const dx = foot.ankle.x - hip.x - Math.abs(leg.offset.x), dy = foot.ankle.y - hip.y;
    setting.slide = clamp(foot.ankle.z - Math.sqrt(Math.max(.01, reach ** 2 - dx * dx - dy * dy)) - hip.z, ...car.seat.slide);
  }
  driver.hip = seat(setting);
  driver.setting = setting;
  driver.bend = { left: [76, 62], right: [76, 62] };
  settle(); settle();
  // The entry gets the angles that the legs have at rest, for the clothes to fold by.
  const legs = placeFeet(driver, {});
  for (const side of sides) {
    const thigh = legs[side].knee.clone().sub(legs[side].hip);
    driver.bend[side] = [Math.atan2(thigh.z, -thigh.y) / degree, legs[side].kneeFlex / degree];
  }
  settle();
  // Whose head still meets the roof on the lowest seat sinks in deeper, and then leans further back.
  // In long clothes so does whoever could not sit upright there on the way in.
  const high = crown() - car.roof, tall = upright + driver.hip.y - car.roof;
  if (!tight && (high > 0 || long && tall > .02)) return sitIn(human, options, given, true);
  if (high > 0 && given.back === undefined) return sitIn(human, options, { ...given, back: Math.min(16, 3 + 300 * high) }, true);
  // The column comes out to the hands and up over the thighs.
  const { wheel } = car, arm = (rig.left.forearm.b.position.length() + rig.left.hand.b.position.length()) * scale, shoulder = at(bones.upperarm_l).add(at(bones.upperarm_r)).multiplyScalar(.5);
  if (given.rise === undefined) {
    const { at: c, up } = rimOf(car), low = vec(c).addScaledVector(vec(up), -wheel.radius);
    let lap = -Infinity;
    for (const p of trunkPoints(human, low, .22)) if (Math.abs(p.z - low.z) < .07) lap = Math.max(lap, p.y);
    setting.rise = clamp((lap + wheel.grip + .035 - low.y) / up[1], ...wheel.rise);
  }
  if (given.reach === undefined) {
    let best = Infinity;
    for (let r = wheel.reach[0]; r <= wheel.reach[1] + 1e-9; r += .005) {
      const c = vec(rimOf(car, { reach: r, rise: setting.rise }).at), far = Math.abs(Math.hypot(wheel.radius - Math.abs(at(bones.upperarm_l).x - driver.hip.x), c.y - .06 - shoulder.y, c.z - .06 - shoulder.z) / arm - ARM);
      if (far < best) { best = far; setting.reach = r; }
    }
  }
  driver.arm = arm;
  return driver;
}

// --- Feet -----------------------------------------------------------------
// A foot as { ankle, pitch, yaw, toeBend }, toes up and outwards positive.
export const placed = (soles, side, pitch, yaw, point, on) => {
  const q = rotation(Y, -yaw).multiply(rotation(X, -pitch));
  return { ankle: on.clone().sub(soles[side][point].clone().applyQuaternion(q)), pitch, yaw, toeBend: 0 };
};
// The heel stays on its place on the floor and the ball of the foot meets the pad.
function heeled(driver, side, name, press, yaw, back = 0) {
  const { car, soles } = driver, pad = pedalAt(car, name, press), rest = pedalAt(car, name), t = rest.tilt * degree, { heel, ball } = soles[side], x = pad.at[0];
  // With the ball on the middle of the resting pad the heel comes to the floor.
  const long = ball.clone().sub(heel), size = Math.hypot(long.y, long.z), y = car.floor + .004;
  let from = 20 * degree, to = 80 * degree;
  const spot = new Vector3(x, y, rest.at[2] - Math.min(size * Math.cos(t), (rest.at[1] - y) / Math.tan(t)) - back);
  // Pitch up until the ball no longer goes through the pad.
  const gap = pitch => { const q = rotation(Y, -yaw).multiply(rotation(X, -pitch)), p = long.clone().applyQuaternion(q).add(spot), s = pad.tilt * degree; return (p.y - pad.at[1]) * Math.cos(s) - (p.z - pad.at[2]) * Math.sin(s); };
  for (let i = 0; i < 24; i++) { const m = (from + to) / 2; if (gap(m) < 0) from = m; else to = m; }
  return placed(soles, side, to, yaw, 'heel', spot);
}
// The whole leg pushes the clutch: the ball stays on the pad and the heel comes along.
function clutchFoot(driver, press) {
  const { car, soles } = driver, pad = pedalAt(car, 'clutch', press);
  return placed(soles, 'left', mix(50, 34, press) * degree, 4 * degree, 'ball', vec(pad.at));
}
const lift = (a, b, u, high) => { const w = smooth(u); return { ankle: a.ankle.clone().lerp(b.ankle, w).add(new Vector3(0, high * Math.sin(Math.PI * clamp(u, 0, 1)) ** 2, -.7 * high * Math.sin(Math.PI * clamp(u, 0, 1)) ** 2)), pitch: mix(a.pitch, b.pitch, w), yaw: mix(a.yaw, b.yaw, w), toeBend: 0 }; };

// Both feet for the pedals. `right` goes from the accelerator, 0, to the brake, 1,
// and `left` from its rest, 0, to the clutch, 1.
export function feetFor(driver, { gas = 0, brake = 0, clutch = 0, right = 0, left = 0 } = {}) {
  const on = heeled(driver, 'right', 'gas', gas, -7 * degree), stop = right > 0 && heeled(driver, 'right', 'brake', brake, -3 * degree);
  const rest = heeled(driver, 'left', 'rest', 0, 8 * degree);
  return { right: right <= 0 ? on : right >= 1 ? stop : lift(on, stop, right, .035), left: left <= 0 ? rest : left >= 1 ? clutchFoot(driver, clutch) : lift(rest, clutchFoot(driver, clutch), left, .05) };
}

// The angles of the legs from the middle of the hips to their feet, near enough for
// the clothes to fold by.
export function legsTo({ rig }, hips, yaw, feet) {
  const joints = {}, up = new Vector3(0, 1, 0);
  for (const side of sides) {
    const leg = rig[side], from = leg.offset.clone().setY(0).applyAxisAngle(up, yaw * degree).add(hips), way = feet[side].ankle.clone().sub(from).applyAxisAngle(up, -yaw * degree), d = clamp(way.length(), .1, leg.a + leg.b - 1e-4);
    const bend = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1)), knee = Math.asin(clamp(leg.b * Math.sin(bend) / d, -1, 1));
    joints['hip_' + side[0]] = { raise: clamp((Math.atan2(way.z, -way.y) + knee) / degree, -20, 115), abduct: clamp(sign(side) * Math.atan2(way.x, Math.hypot(way.y, way.z)) / degree, -15, 40) };
    joints['knee_' + side[0]] = { flex: clamp(bend / degree, 0, 140) };
  }
  return joints;
}

// Poses a figure with the middle of its hips at a point.
export function hipsAt({ human }, hips, entry) {
  human.setPose({ ...entry, root: { x: hips.x, y: 0, z: hips.z, ...entry.root } });
  human.root.position.add(hips.clone().sub(at(human.bones.thigh_l).add(at(human.bones.thigh_r)).multiplyScalar(.5)));
  human.root.updateMatrixWorld(true);
}

// Bends both legs to their feet in the pose that the trunk has now.
export function placeFeet(driver, pedals, feet = feetFor(driver, pedals), knees = {}) {
  const { rig } = driver;
  rig.pelvis.b.updateWorldMatrix(true, true);
  for (const side of sides) {
    const foot = feet[side];
    foot.hip = at(rig[side].hip.b);
    // Relaxed knees fall a little outwards.
    poseLeg(rig[side], foot, (knees[side] ?? 7) * -sign(side) * degree);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return feet;
}

// The clothes lie down once more on a body that a solver has bent.
export function dressUp({ human: { skeleton } }) {
  const worn = drapes.get(skeleton);
  worn?.lay();
  worn?.sleeves();
}

// Takes a figure that was posed in the frame of a vehicle along with it.
export function takeAlong({ root }, { position, quaternion }) {
  root.position.applyQuaternion(quaternion).add(position);
  root.quaternion.premultiply(quaternion);
  root.updateMatrixWorld(true);
}
export { Quaternion, Vector3, X, Y, Z, rotation, setWorld, sides };
