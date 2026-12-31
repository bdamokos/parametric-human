// Plan in the object's rest frame. The wrist transform maps the calibrated
// skin of this particular hand into that frame, including stature scale.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, anglesOf } from '../shared/hand-model.mjs';
import { handSkin, onObject, patch, patchNormal, patchPoint, poseSkin, relax, restingHand } from '../shared/hand-contact.mjs';
import { solveGrip } from './grip.mjs';
import { planHandshape, readHandshape } from './handshapes.mjs';
import { gripTarget, solveFingerGrasp } from './hand-ik.mjs';
import { closePads } from './pad-grip.mjs';
import { partDistance } from './part-distance.mjs';
import { clamp, DEG, finite, triple } from './vectors.mjs';
import { vec } from './object-motion.mjs';

const basis = (a, b) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(a, b, a.clone().cross(b)));
const mix = (a, b, u) => a.map((v, i) => v + (b[i] - v) * u);

// A different purchase may work. Invalid input should fail immediately.
export class GripError extends RangeError {}

export function handFrame(model, along, normal) {
  return basis(along, normal).multiply(basis(model.palm.along, model.palm.normal).invert()).normalize();
}

export function surface(parts, wrist, turn, scale, clearance = 0) {
  const outside = partDistance(parts), inverse = turn.clone().invert();
  const p = new Vector3(), xyz = [];
  return (points, i) => {
    p.fromArray(points, i).applyQuaternion(turn).multiplyScalar(scale).add(wrist);
    const near = outside(p.toArray(xyz));
    p.fromArray(near.normal).applyQuaternion(inverse).toArray(near.normal);
    near.gap = (near.gap - clearance) / scale;
    return near;
  };
}

function gaps(skin, distance, scale) {
  const near = Array(6).fill(Infinity);
  for (const palm of [true, false]) onObject(skin, distance, ({ gap }, a, b) => {
    const d = Math.min(skin.region[a], skin.region[b]);
    if (a !== b && gap > -.0005) return;
    near[d] = Math.min(near[d], gap * scale);
  }, palm);
  return near;
}

// Check the whole closed hand against the trim. An index can be perfectly
// seated on a bar while its tip is on the other side of a drawer front.
export function obstruction({ model, values }, parts, wrist, turn) {
  if (!parts.length) return;
  const skin = handSkin(model.skeleton, model.side), scale = model.hand.getWorldScale(new Vector3()).x;
  poseSkin(skin, values);
  for (const part of parts) {
    const near = gaps(skin, surface([part], wrist, turn, scale), scale);
    if (Math.min(...near) < -.001) return part.id;
  }
}

// Thumb, index and middle finger pinch a small cap. A lid takes all five
// pads on its wall under an arched palm.
function cap({ skin, scale, size, spec }) {
  const { model } = skin, { part, yaw } = spec, centre = vec(part.center ?? [0, 0, 0]);
  if (part.type !== 'cylinder' || part.horizontal || part.radius > .7 * size)
    throw RangeError('Cap requires a round lid within hand span');
  if (part.radius < .28 * size) {
    // The two fingers bend over the cap and bring the palm close to it. The
    // others curl loosely above it.
    const values = anglesOf(model, { thumb: { abduct: 42, flex: 20, roll: 52, mcp: 4, ip: 10 },
      index: { mcp: 22, pip: 64, dip: 16, spread: 2 }, middle: { mcp: 26, pip: 66, dip: 16, spread: 0 },
      ring: { mcp: 50, pip: 74, dip: 36, spread: -2, cup: 4 }, pinky: { mcp: 52, pip: 76, dip: 36, spread: -6, cup: 10 } });
    const gap = 2 * part.radius / scale;
    relax(skin, values, values.slice(), ['index', 'middle'].map(d => ({ a: 'thumb.pulp.pad', b: d + '.pulp.pad', slide: .2, face: .5, gap })),
      { steps: 24, loose: 2, stride: .055 });
    const [thumb, index, middle] = ['thumb', 'index', 'middle'].map(d => patchPoint(skin, patch(skin, d + '.pulp.pad')));
    // The three pads lie in the plane of the cap, below the knuckles.
    const up = index.clone().sub(thumb).cross(middle.clone().sub(thumb)).normalize();
    if (up.dot(model.palm.normal) > 0) up.negate();
    const across = index.lerp(middle, .5), forward = across.clone().sub(thumb);
    forward.addScaledVector(up, -forward.dot(up)).normalize();
    const turn = basis(up.clone().cross(forward), up).invert();
    const wrist = centre.clone().addScaledVector(across.lerp(thumb, .5).applyQuaternion(turn), -scale);
    return { wrist, turn, values, held: [0, 1, 2], narrow: true, height: .28 * part.height,
      open: mix(values, restingHand(model), .32), retreat: new Vector3(0, .057, -.012) };
  }
  const normal = new Vector3(0, -1, 0);
  const along = new Vector3(0, 0, 1).applyAxisAngle(normal, model.sign * yaw);
  const turn = handFrame(model, along, normal);
  // The fingers curl over the far rim while the thumb lies along the near
  // side, leaving room for the palm just above the lid.
  const values = anglesOf(model, {
    thumb: { abduct: 42, flex: 20, roll: 40, mcp: 10, ip: 25 },
    index: { mcp: 0, pip: 65, dip: 30, spread: 13 }, middle: { mcp: 0, pip: 65, dip: 30, spread: 3 },
    ring: { mcp: 2, pip: 67, dip: 30, spread: -9, cup: 5 }, pinky: { mcp: -6, pip: 70, dip: 30, spread: -30, cup: 12 },
  });
  poseSkin(skin, values);
  const across = patchPoint(skin, patch(skin, 'middle.pad')).addScaledVector(model.palm.along, -part.radius / scale);
  const wrist = centre.clone().addScaledVector(across.applyQuaternion(turn), -scale);
  return { wrist, turn, values, held: [0, 1, 2, 3, 4], height: .20 * part.height, level: 60,
    palm: .005, opposed: 130, retreat: new Vector3(0, .09, -.037) };
}

// A drawer pull may leave room for only the fingertips behind the rail.
// Seat the index and middle pads on the far face and lift the bent fingers
// out vertically before opening the hand away from the drawer front.
function pull(skin, scale, centre, radius) {
  const { model } = skin;
  const turn = handFrame(model, new Vector3(0, 0, 1), new Vector3(0, -1, 0));
  const finger = { mcp: 22, pip: 62, dip: 18 };
  const values = anglesOf(model, {
    thumb: { abduct: 13, flex: 0, roll: 12, mcp: 14, ip: 9 },
    index: { ...finger, spread: 3 }, middle: finger,
    ring: { ...finger, spread: -2 }, pinky: { ...finger, spread: -6 },
  });
  poseSkin(skin, values);
  const pad = name => patchPoint(skin, patch(skin, name + '.pad')).applyQuaternion(turn).multiplyScalar(scale);
  const wrist = centre.sub(pad('index').lerp(pad('middle'), .5).setX(0));
  wrist.z += radius;
  return { wrist, turn, values, open: values, held: [1, 2, 3], retreat: new Vector3(0, .068, 0) };
}

function wrap({ skin, scale, size, side, spec }) {
  const { model } = skin, { part, offset = 0, yaw = 0 } = spec;
  const { radius, height, center = [0, 0, 0], horizontal } = part;
  if (part.type !== 'cylinder') throw TypeError('Wrap requires a cylinder');
  if (radius * 2 > size * 1.15) throw RangeError('Cylinder too wide for this hand');
  if (Math.abs(finite(offset, 'offset')) >= height / 2) throw RangeError('Grip outside handle');
  const radial = horizontal ? new Vector3(-model.sign, 0, 0) : new Vector3(0, 1, 0);
  const along = new Vector3(0, 0, 1).applyAxisAngle(radial, finite(yaw, 'yaw') * -model.sign);
  const normal = along.clone().cross(radial).multiplyScalar(model.sign);
  // Keep the palm facing the cylinder. Changing the angle along its
  // axis moves the wrist above a low grip or sideways on a rail.
  along.addScaledVector(radial, -Math.tan(spec.pitch ?? 0)).normalize();
  const turn = handFrame(model, along, normal);
  const centre = vec(center).addScaledVector(radial, offset * (horizontal ? -model.sign : 1));
  if (spec.shallow) return pull(skin, scale, centre, radius);
  // A slim vessel lies close under the knuckles, where every link of the
  // fingers can reach the wall. A wide one sits further out in a small hand,
  // or the thumb wedges against it and slides up. So does a hand that slopes
  // down to it. A tall lid is held nearer the fingertips, which spares the
  // wrist above it.
  const vessel = spec.opposed && part.fixed, tilt = spec.pitch ?? 0;
  const reach = vessel ? Math.max((.87 + .62 * tilt) * size, .46 * size + (1.25 + 1.3 * tilt) * radius) : spec.opposed ? .83 * size + .6 * radius : .9 * size;
  const wrist = centre.clone().addScaledVector(along, -reach).addScaledVector(normal, -radius - .23 * size);
  solveFingerGrasp(model.skeleton, side, { type: 'cylinder', radius });
  // The vessel lies at the roots of the fingers, so that the thumb has room
  // to come round the near side. Start it nearly straight and turned to face
  // the wall. A thumb that starts bent wedges its base against the vessel
  // and slides up beside it. The fingers close evenly along the wall from an
  // open hand. From a fist round a bar they would settle on their tips and
  // arch over it, and from inside the wall they would slip off sideways.
  const measured = model.measure();
  const facing = spec.opposed ? anglesOf(model, { thumb: { abduct: 42, flex: 15, roll: 52, mcp: 0, ip: 10 } }, measured) : measured;
  const wish = vessel ? anglesOf(model, {
    index: { mcp: 45, pip: 40, dip: 25, spread: -6 }, middle: { mcp: 47, pip: 42, dip: 25, spread: 0 },
    ring: { mcp: 45, pip: 40, dip: 25, spread: -2 }, pinky: { mcp: 41, pip: 36, dip: 20, spread: -5 },
  }, facing) : undefined;
  const bent = { mcp: 20, pip: 20, dip: 15 };
  const values = vessel ? anglesOf(model, { index: bent, middle: bent, ring: bent, pinky: bent }, wish) : facing;
  const held = [0, 1, 2, 3, 4];
  const retreat = normal.clone().multiplyScalar(-.042).addScaledVector(along, -.077);
  // Oppose the fingers across the wall. The thumb pad should come
  // round onto the glass even if the base of the thumb touches first.
  let spots;
  if (spec.opposed || spec.glass) {
    const out = along.clone().negate().addScaledVector(normal, .34);
    out.addScaledVector(radial, -out.dot(radial));
    out.normalize();
    // The opposed thumb lies flat on the wall, level with the index finger
    // and with its whole pad below the edge of a short lid.
    const up = spec.opposed ? Math.min(.3 * size, height / 2 - offset - .08 * size) : .3 * size;
    const point = centre.addScaledVector(radial, up).addScaledVector(out, radius);
    spots = [spec.opposed ? { place: 'thumb.pulp.pad', point, normal: out, slide: .7, face: 1 }
      : { place: 'thumb.pad', point, normal: out, slide: .7 }];
  }
  // A diagonal drinking grip points uphill. Back the hand out beside
  // the glass without following that slope down through the table.
  if (spec.liftToFace && !horizontal) retreat.y = Math.max(0, retreat.y);
  // Open just enough for the wall to pass the fingertips. Keep the
  // thumb on the same relaxed curve as the other fingers.
  const open = spec.steady || spec.liftToFace && !horizontal ? mix(values, restingHand(model), .74) : undefined;
  return { wrist, turn, values, wish, normal, held, retreat, open, spots };
}

function press({ skin, scale, spec }) {
  const { model } = skin, { part } = spec;
  if (!part.half) throw TypeError('Press requires a button face');
  const values = anglesOf(model, {
    thumb: { abduct: 4, flex: 7, roll: 14, mcp: 15, ip: 18 },
    index: { mcp: 3, pip: 9, dip: 3, spread: 3 }, middle: { mcp: 45, pip: 60, dip: 26 },
    ring: { mcp: 56, pip: 69, dip: 36 }, pinky: { mcp: 62, pip: 72, dip: 44 },
  });
  const dir = new Vector3(0, .22, 1).normalize();
  const normal = new Vector3(-model.sign, -.45, .099).normalize();
  const turn = handFrame(model, dir, normal)
    .premultiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), spec.pitch ?? 0));
  relax(skin, values, values.slice(), [], { steps: 14 });
  const tip = new Vector3(0, 0, -Infinity), v = new Vector3();
  for (const i of skin.members[1]) {
    v.fromArray(skin.posed, i * 3).applyQuaternion(turn);
    if (v.z > tip.z) tip.copy(v);
  }
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(tip, -scale);
  wrist.z -= part.half[2] - .00018;
  return { wrist, turn, values, held: [1], open: values, retreat: new Vector3(0, 0, -.048) };
}

// A writing grip bears on the thumb-side edge of a curled finger. The
// index steers from above, joined by the middle finger for a quadrupod.
function pen({ skin, scale, spec }) {
  const { model } = skin, { part, offset = 0 } = spec;
  if (part.type !== 'cylinder' || part.radius > .012 || Math.abs(offset) > part.height / 2)
    throw RangeError('Writing requires a slender shaft');
  const four = spec.style === 'quadrupod';
  // Four fingers start close to where they end. Then the first fit settles
  // with all of them on the barrel. From farther off it stops with the ring
  // finger just short, and rounding decides which way the search closes it.
  const values = anglesOf(model, {
    thumb: four ? { abduct: 16, flex: 13, roll: 21, mcp: 18, ip: 10 } : { abduct: 14, flex: 7, roll: 23, mcp: 13, ip: 7 },
    index: four ? { mcp: 47, pip: 46, dip: 6, spread: -2 } : { mcp: 49, pip: 44, dip: 5, spread: 2 },
    middle: four ? { mcp: 52, pip: 50, dip: 10, spread: 1 } : { mcp: 52, pip: 67, dip: 25, spread: 3 },
    ring: four ? { mcp: 58, pip: 62, dip: 50, spread: 2, cup: 5 } : { mcp: 54, pip: 85, dip: 50, spread: -1, cup: 4 },
    pinky: { mcp: 58, pip: 96, dip: 55, spread: 0, cup: 14 },
  });
  poseSkin(skin, values);
  // Start with a bent index. Aim back towards its base, then set the
  // angle of the shaft to the last link before seating the other pads.
  const { normal, radial, along } = model.palm;
  const distal = model.digits.index.at(-1).p.clone().sub(patchPoint(skin, patch(skin, 'index.tip'))).normalize();
  const y = normal.clone().negate().addScaledVector(radial, four ? .68 : .4).addScaledVector(along, four ? -.15 : -.34);
  const angle = (four ? 44 : 34) * DEG;
  y.addScaledVector(distal, -y.dot(distal)).normalize().multiplyScalar(Math.sin(angle)).addScaledVector(distal, Math.cos(angle));
  const pad = patch(skin, 'index.pad');
  const inward = patchNormal(skin, pad).addScaledVector(radial, four ? -.58 : -.5);
  inward.addScaledVector(y, -inward.dot(y)).normalize();
  const mid = patchPoint(skin, pad);
  if (four) {
    // Both steering fingers lie above the barrel. Shift it about
    // half a finger's width towards the supporting ring finger.
    mid.lerp(patchPoint(skin, patch(skin, 'middle.pad')), .5).addScaledVector(radial, -.09 * skin.size);
  }
  mid.addScaledVector(inward, part.radius / scale);
  const turn = basis(y.clone().cross(along).normalize(), y).invert();
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(mid.applyQuaternion(turn), -scale);
  wrist.y += offset;
  const retreat = new Vector3();
  if (four) {
    // The thumb closes opposite the index and middle finger by itself.
    // Pulled lower down the barrel it bends back at both joints.
    return { wrist, turn, values, held: [0, 1, 2, 3], retreat };
  }
  const point = new Vector3(0, (part.center?.[1] ?? 0) + offset - .005, 0);
  const spots = [{ place: 'thumb.pad', point, normal: new Vector3(0, 1, 0), slide: .29 }];
  return { wrist, turn, values, spots, held: [0, 1, 2], retreat };
}

function tripod({ skin, scale, side, spec }, fitted = false) {
  const { model } = skin, { part } = spec;
  // A broad hand can straddle the flat handle in the initial scoop
  // pose. Start with room for its full width between the three pads,
  // then seat them against the actual rectangular section.
  const flat = spec.style === 'scoop';
  const radius = flat ? part.half[0] : part.radius;
  const offset = flat ? .037 - part.half[1] : spec.offset ?? 0;
  if (!flat && (part.type !== 'cylinder' || radius > .012 || Math.abs(offset) > part.height / 2))
    throw RangeError('Tripod requires a slender shaft');
  const gap = 2 * radius / scale;
  const goals = ['index', 'middle'].map(d => ({ a: 'thumb.pulp.pad', b: d + '.pulp.pad', slide: .2, face: .4, gap }));
  const shape = fitted ? { ...readHandshape('tripod'), contacts: goals } : 'tripod';
  const { values } = planHandshape(model.skeleton, side, shape, { tries: fitted ? 2 : 1 });
  relax(skin, values, values.slice(), goals, { steps: 24, loose: 2, stride: .055 });
  const point = name => patchPoint(skin, patch(skin, name));
  // The shaft runs where the three fingertips meet. A little further back a
  // thin one goes into the middle finger.
  const mid = point('thumb.pulp.pad').lerp(point('index.pulp.pad').lerp(point('middle.pulp.pad'), .5), .5);
  // From the pads towards the web of the thumb. The shaft continues past
  // the pinch in both directions, so the palm and tucked fingers count too.
  const { normal, radial, along } = model.palm;
  const y = radial.clone().multiplyScalar(.69).addScaledVector(normal, -.68).addScaledVector(along, -.28).normalize();
  const z = along.clone().addScaledVector(y, -along.dot(y)).normalize();
  const turn = basis(y.clone().cross(z), y).invert();
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(mid.applyQuaternion(turn), -scale);
  wrist.y += offset;
  const open = anglesOf(model, { thumb: { abduct: 33, flex: 2, mcp: 2, ip: 0 },
    index: { mcp: 35, pip: 22 }, middle: { mcp: 37, pip: 24 } }, values);
  return { wrist, turn, values, held: [0, 1, 2], open, retreat: new Vector3(.045 * model.sign, .024, -.052) };
}

// Lay a table knife or holding fork across the palm, braced under the
// extended index. For a scoop the shaft passes over the middle finger,
// under the thumb. Measure both bearing points on this hand's skin.
function flatware({ skin, scale, spec }, curled = false) {
  const { model } = skin, { part, style } = spec;
  if (!part.half) throw TypeError('Expected a flat utensil handle');
  const cutting = style === 'cutting';
  const fork = cutting && spec.serving;
  const values = anglesOf(model, cutting ? {
    thumb: { abduct: 14, flex: 9, roll: 24, mcp: 12, ip: 15 },
    index: { mcp: curled ? 23 : 12, pip: 10, dip: 3, spread: 12 }, middle: { mcp: 57, pip: 81, dip: 44, spread: -1 },
    ring: { mcp: 66, pip: 92, dip: 51, spread: -2 }, pinky: { mcp: 72, pip: 94, dip: 53, spread: -5 },
  } : {
    thumb: { abduct: 29, flex: 16, roll: 44, mcp: 18, ip: 12 },
    index: { mcp: 43, pip: 26, dip: 12, spread: 1 }, middle: { mcp: 55, pip: 41, dip: 24, spread: 1 },
    ring: { mcp: 56, pip: 51, dip: 30, spread: -3 }, pinky: { mcp: 59, pip: 55, dip: 34, spread: -8 },
  });
  const span = cutting ? 2 * part.half[0] + .007 : 2 * part.half[2] + .006;
  const goals = [{ a: 'thumb.pad', b: 'middle.middle.radial', gap: span / scale, slide: .28, face: cutting ? .18 : .36 }];
  relax(skin, values, values.slice(), goals, { steps: 24, loose: 2, stride: .055 });
  const point = name => patchPoint(skin, patch(skin, name)).multiplyScalar(scale);
  const { along, radial, normal } = model.palm;
  // The axis joins the pressure point with the pinch behind it. The
  // index bears down on the spine while the thumb steadies the side.
  const pinch = point('thumb.pad').lerp(point('middle.middle.radial'), .5);
  const centre = cutting ? point('index.pad').addScaledVector(normal, part.half[2]) : pinch;
  // The butt sits diagonally across the palm, inside the curled fingers.
  let y;
  if (curled) y = along.clone().negate().addScaledVector(radial, -.50).addScaledVector(normal, -.23);
  else if (cutting) y = point('palm').addScaledVector(radial, -.14 * skin.size * scale)
    .addScaledVector(normal, part.half[2]).sub(centre);
  else y = radial.clone().multiplyScalar(.54).addScaledVector(normal, -.27).addScaledVector(along, -.76);
  y.normalize();
  const down = cutting ? normal.clone().addScaledVector(radial, -.28) : point('middle.middle.radial').sub(point('thumb.pad'));
  const turn = basis(y.clone().cross(down).normalize(), y).invert();
  const wrist = vec(part.center).addScaledVector(centre.applyQuaternion(turn), -1);
  // Leave the fingertip on the flat of the handle, short of the
  // blade or curved neck. A bent index needs less room at the end.
  const inset = !cutting ? .037 : !fork ? .015 : curled ? .005 : .022;
  wrist.y -= part.half[1] - inset;
  // Close around the shaft from outside. Starting with a fist can
  // put the handle inside the middle and ring fingers of a broad hand.
  const close = cutting && !curled;
  const start = close ? anglesOf(model, {
    middle: { mcp: 46, pip: 57, dip: 27 }, ring: { mcp: 51, pip: 62, dip: 33 }, pinky: { mcp: 61, pip: 72, dip: 38 },
  }, values) : values;
  return { wrist, turn, values: start, wish: close ? values : undefined, held: fork ? [0, 1, 2, 3] : cutting ? [0, 1, 2] : [0, 1],
    normal: cutting ? new Vector3(0, 0, 1) : undefined, retreat: new Vector3(0, .036, -.071) };
}

// Reach round the post, crook the fingers back into the opening
// and brace the thumb on the upper rail.
function hook({ skin, size, spec, parts }) {
  const { model } = skin, { part } = spec;
  const rail = parts.find(p => p.id === spec.thumbRest);
  if (!rail) throw RangeError('Unknown thumb rest ' + spec.thumbRest + '. Choose from ' + parts.map(p => p.id).join(', '));
  if (!rail.half || !part.half) throw RangeError('Expected a box post and upper rail');
  const normal = new Vector3(-model.sign, 0, 0);
  const along = new Vector3(0, -Math.sin(spec.pitch), Math.cos(spec.pitch));
  const turn = handFrame(model, along, normal);
  const wrist = vec(part.center).addScaledVector(along, -.965 * size).addScaledVector(normal, -part.half[0] - .35 * size);
  wrist.y += .003;
  const wish = anglesOf(model, {
    thumb: { abduct: 11, flex: -22, roll: 19, mcp: 8, ip: 8 },
    index: { mcp: 32, pip: 86, dip: 61, spread: 3 }, middle: { mcp: 36, pip: 88, dip: 66 },
    ring: { mcp: 36, pip: 91, dip: 52, spread: -3 }, pinky: { mcp: 33, pip: 83, dip: 44, spread: -5 },
  });
  const top = vec(rail.center).addScaledVector(normal, -.009);
  top.y += rail.half[1] - .002;
  const spots = [{ place: 'thumb.pad', point: top, normal: new Vector3(0, 1, 0) }];
  for (const [d, height] of [['index', .27], ['middle', .04], ['ring', -.17]]) {
    const point = vec(part.center).addScaledVector(normal, part.half[0] + (d === 'middle' ? .016 : .013));
    point.z -= part.half[2];
    point.y += height * size;
    // Keep the longer middle finger curling back through the opening.
    // It can touch the post on the far face while still outside the loop.
    spots.push({ place: d + '.tip', point, normal, slide: d === 'middle' ? .4 : .85 });
  }
  const open = anglesOf(model, {
    thumb: { abduct: 13, flex: -24, mcp: 4, ip: 4 },
    index: { mcp: 10, pip: 21, dip: 9 }, middle: { mcp: 11, pip: 22, dip: 11 },
    ring: { mcp: 13, pip: 26, dip: 12 }, pinky: { mcp: 18, pip: 33, dip: 16 },
  }, wish);
  // Start clear of the post. Each link has to travel around the far
  // face before a fingertip can come back through the opening.
  const values = open.slice();
  return { wrist, turn, values, wish, open, spots, rail, held: [1, 2], pads: [], retreat: new Vector3(.064 * model.sign, 0, -.040) };
}

// A vertical handle pinched between two pads. Centre the post between the
// opposed pads, with the thumb towards the person and the index behind it.
function loop(ctx) {
  const { skin, scale, side, spec } = ctx;
  if (spec.thumbRest) return hook(ctx);
  const { model } = skin, { part } = spec;
  if (!part.half || part.half[2] > .013) throw RangeError('Expected a narrow vertical handle');
  const { values } = planHandshape(model.skeleton, side, 'pad_pinch');
  const a = 'thumb.pad', b = 'index.pad';
  relax(skin, values, values.slice(), [{ a, b, gap: 2 * part.half[2] / scale, slide: .5, face: .5 }],
    { steps: 24, loose: 2, stride: .055 });
  const first = patch(skin, a), second = patch(skin, b);
  const z = patchNormal(skin, first).sub(patchNormal(skin, second)).normalize();
  const x = model.palm.radial.clone().cross(z).normalize();
  const turn = basis(x, z.clone().cross(x)).invert();
  const mid = patchPoint(skin, first).lerp(patchPoint(skin, second), .5);
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(mid.applyQuaternion(turn), -scale);
  const open = anglesOf(model, { thumb: { abduct: 21, flex: -5, mcp: 2, ip: 3 },
    index: { mcp: 42, pip: 48, dip: 20 } }, values);
  return { wrist, turn, values, held: [0, 1], open,
    retreat: new Vector3(.075 * model.sign, .017, -.05) };
}

// Balance a piece of food between the distal pads, with the unused
// fingers resting in their own loose curve.
function snack({ skin, scale, spec }) {
  const { model } = skin, { part, offset = 0 } = spec;
  if (Math.abs(finite(offset, 'offset')) >= part.height / 2)
    throw RangeError('Grip outside food');
  const values = anglesOf(model, {
    thumb: { abduct: 32, flex: 14, roll: 48, mcp: 9, ip: 8 },
    index: { mcp: 39, pip: 35, dip: 10, spread: 5 }, middle: { mcp: 47, pip: 56, dip: 22, spread: -3 },
    ring: { mcp: 49, pip: 63, dip: 28, spread: -5 }, pinky: { mcp: 47, pip: 62, dip: 28, spread: -10 },
  });
  const a = 'thumb.pulp.pad', b = 'index.pulp.pad';
  relax(skin, values, values.slice(), [{ a, b, gap: 2 * part.radius / scale, slide: .26, face: .8 }],
    { steps: 24, loose: 2, stride: .055 });
  const thumb = patchPoint(skin, patch(skin, a)), index = patchPoint(skin, patch(skin, b));
  const turn = handFrame(model, new Vector3(0, 0, 1), new Vector3(-model.sign, 0, 0));
  const across = thumb.clone().sub(index).normalize().applyQuaternion(turn);
  const out = across.clone().setY(0).normalize();
  turn.premultiply(new Quaternion().setFromUnitVectors(across, out));
  const centre = vec(part.center ?? [0, 0, 0]);
  centre.y += offset;
  const middle = thumb.lerp(index, .5);
  const wrist = centre.clone().addScaledVector(middle.clone().applyQuaternion(turn), -scale);
  // Roll the wrist around the opposed pads to free the other fingers.
  // The pads and the axis of the food stay put during this adjustment.
  let clearance = Math.min(...gaps(skin, surface([part], wrist, turn, scale), scale).slice(2));
  const first = turn.clone();
  for (const roll of [.16, -.16, .32, -.32]) {
    if (clearance >= .005) break;
    const tilted = new Quaternion().setFromAxisAngle(out, roll).multiply(first);
    const shifted = centre.clone().addScaledVector(middle.clone().applyQuaternion(tilted), -scale);
    const next = Math.min(...gaps(skin, surface([part], shifted, tilted, scale), scale).slice(2));
    if (next <= clearance) continue;
    clearance = next;
    wrist.copy(shifted);
    turn.copy(tilted);
  }
  const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), spec.yawDeg === undefined ? 0 : spec.yaw);
  wrist.sub(centre).applyQuaternion(yaw).add(centre);
  turn.premultiply(yaw);
  out.applyQuaternion(yaw);
  const spots = [a, b].map((place, i) => {
    const normal = out.clone().multiplyScalar(i ? -1 : 1);
    return { place, normal, point: centre.clone().addScaledVector(normal, part.radius - .0006), slide: .42, face: .9 };
  });
  return { wrist, turn, values, held: [0, 1], spots,
    retreat: new Vector3(.070 * model.sign, .012, -.034).applyQuaternion(yaw) };
}

// The bent index and thumb pad define the plane of the key bow.
function lateral({ skin, scale, side, spec, parts }) {
  const { model } = skin, { part } = spec;
  if (!part.half || part.half[1] > .009) throw RangeError('Lateral pinch requires a thin box across Y');
  const pinch = planHandshape(model.skeleton, side, 'key_pinch');
  // The other fingers fold away from what the key turns in.
  const values = anglesOf(model, {
    middle: { mcp: 64, pip: 68, dip: 27 }, ring: { mcp: 58, pip: 65, dip: 30 }, pinky: { mcp: 58, pip: 66, dip: 33 },
  }, pinch.values);
  const gap = 2 * part.half[1] / scale;
  const a = 'thumb.pad', b = 'index.middle.radial';
  const wish = values.slice();
  relax(skin, values, wish, [{ a, b, gap, slide: .4 }], { steps: 24, loose: 2, stride: .055 });
  const upper = patch(skin, a), lower = patch(skin, b);
  const y = patchNormal(skin, lower).sub(patchNormal(skin, upper)).normalize();
  const z = model.palm.along.clone().addScaledVector(y, -model.palm.along.dot(y)).normalize();
  const turn = basis(y.clone().cross(z), y).invert();
  const mid = patchPoint(skin, upper).lerp(patchPoint(skin, lower), .5);
  const centre = vec(part.center ?? [0, 0, 0]);
  const wrist = centre.clone().addScaledVector(mid.applyQuaternion(turn), -scale);
  // Follow the two faces as the hand tips. Applying a large angle in one
  // step can put the thumb pad through the bow and onto its underside.
  const pitch = spec.pitch ?? 0, slight = pitch > 0 && pitch < 20 * DEG, steps = Math.ceil(Math.abs(pitch) / (slight ? .08 : .16));
  const direction = new Vector3(1, 0, 0), up = new Vector3(0, 1, 0);
  const above = centre.clone().addScaledVector(up, part.half[1]);
  // The highest skin on the bent index moves towards its tip as the hand
  // tilts. Seat it inside the bow's footprint so the flat underside has
  // skin to bear on even when the broadest point shifts along the finger.
  const rest = centre.clone().add(new Vector3(0, -part.half[1], -.4 * part.half[2]));
  const highest = () => {
    const points = skin.members[1].map(i => new Vector3().fromArray(skin.posed, 3 * i).multiplyScalar(scale).applyQuaternion(turn).add(wrist));
    const top = Math.max(...points.map(p => p.y)), near = points.filter(p => p.y > top - .0008);
    return near.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(near.length).setY(top);
  };
  for (let i = 0; i < steps; i++) {
    const tip = new Quaternion().setFromAxisAngle(direction, pitch / steps);
    wrist.sub(centre).applyQuaternion(tip).add(centre);
    turn.premultiply(tip);
    if (slight) wrist.sub(highest().sub(rest));
    const distance = surface(parts, wrist, turn, scale);
    const hold = slight ? { spots: spotsInHand({ spots: [{ place: a, point: above, normal: up, slide: .4 }], wrist, turn }, scale) } : { held: [0] };
    relax(skin, values, wish, [], { steps: 10, loose: 2, stride: .08, object: { distance, ...hold } });
  }
  // Keep the pressure centred on opposite faces of the bow. At a
  // steep approach the nearest point alone can be on the blade.
  const spots = [a, b].map((place, i) => {
    const normal = new Vector3(0, i ? -1 : 1, 0);
    return { place, normal, point: centre.clone().addScaledVector(normal, part.half[1]), slide: .4 };
  });
  // The index finger stays where the bow has come to lie on it.
  if (slight) {
    const index = spots[1].point.copy(patchPoint(skin, lower)).multiplyScalar(scale).applyQuaternion(turn).add(wrist);
    index.y = centre.y - part.half[1];
    spots[0].point.y += .00035;
  }
  const open = anglesOf(model, { thumb: { abduct: 22, flex: -10, mcp: 3, ip: 6 },
    index: { mcp: 28, pip: 42, dip: 19 } }, values);
  return { wrist, turn, values, held: [0, 1], spots, open, retreat: new Vector3(0, 0, -.09) };
}
function opposed({ skin, scale, side, spec, parts, size }) {
  const { part, point, normal, style, reverse } = spec;
  const grip = solveGrip(part, { side, point, normal, style, reverse, handLength: size / .455, trim: parts.filter(p => p !== part) });
  if (!grip) throw RangeError('No opposed grip on ' + part.id);
  const target = gripTarget(grip);
  solveFingerGrasp(skin.model.skeleton, side, target.grasp);
  return { wrist: target.position, turn: handFrame(skin.model, target.fingerDir, target.palmNormal),
    values: skin.model.measure(), retreat: vec(triple(normal, 'normal')).normalize().multiplyScalar(.09),
    held: grip.pads.map(p => DIGITS.indexOf(p.digit)) };
}

function seatPalm(skin, distance, scale, wrist, normal, clearance = .0003) {
  for (let i = 0; i < 6; i++) {
    let nearest = Infinity;
    onObject(skin, distance, ({ gap }) => { nearest = Math.min(nearest, gap * scale); }, true);
    if (Math.abs(nearest - clearance) < .00015) break;
    wrist.addScaledVector(normal, clamp(nearest - clearance, -.012, .012));
  }
}

// A pinch must separate on both sides of the key before it can slide
// off the bow. Use the same wrist path when fitting and playing it.
export function withdrawal(open, separate = false) {
  return separate ? clamp((open - .18) / .82, 0, 1) : open * open;
}

// A clearance solve can put most of a curl in one short interval. Give
// each interval enough time for its fastest joint and the wrist together.
function pace(knots, seconds, fingerSpeed) {
  const times = [0];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1], b = knots[i];
    let dt = Math.max(a.position.distanceTo(b.position) / .8, a.quaternion.angleTo(b.quaternion) / 7);
    for (let j = 0; j < a.digits.length; j++)
      dt = Math.max(dt, Math.abs(b.digits[j] - a.digits[j]) / fingerSpeed);
    times.push(times[i - 1] + dt);
  }
  const total = times.at(-1);
  // The quintic reach has a peak slope of 1.875.
  const duration = Math.max(1.875 * total, seconds);
  const travel = duration / 1.875;
  const steps = knots.length - 1;
  for (let i = 1; i <= steps; i++) times[i] += (travel - total) * i / steps;
  function at(u) {
    if (u <= 0 || u >= 1) return u;
    const t = u * times[steps], i = times.findIndex(v => v >= t);
    return (i - 1 + (t - times[i - 1]) / (times[i] - times[i - 1])) / steps;
  }
  return { duration, at };
}

// Opening is planned backwards. Uncurl before drawing the wrist away,
// so that hooked fingertips leave on the same side as they arrived.
function opening({ skin, scale, spec }, { values, retreat, wrist, turn, open: custom, narrow }, parts, separate) {
  const open = custom ?? anglesOf(skin.model, { thumb: { abduct: 34, flex: -18, roll: 14, mcp: 2, ip: 4 },
    index: { mcp: 5, pip: 14, dip: 6, spread: 5 }, middle: { mcp: 7, pip: 12, dip: 8, spread: 1 },
    ring: { mcp: 9, pip: 17, dip: 8, spread: -4 }, pinky: { mcp: 11, pip: 23, dip: 12, spread: -12 } });
  const from = wrist.clone(), outside = surface(parts, from, turn, scale);
  // The supporting thumb passes the lid on a jar. With a tilted grip
  // the little finger swings in beside the bottle. Leave room for
  // these arcs between samples until the hand takes the load.
  const support = spec.style === 'wrap' && spec.part.fixed &&
    (spec.steady || parts.some(p => !p.fixed && p.radius > spec.part.radius));
  let clearance = 0;
  const distance = (points, i) => {
    const near = outside(points, i);
    near.gap -= clearance;
    return near;
  };
  const path = [values], current = values.slice(), caught = [];
  const steps = narrow || spec.thumbRest || spec.style === 'lateral' || spec.style === 'wrap' ? 16 : 8;
  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
    if (support) clearance = .0015 * Math.min(1, 2 * u) / scale;
    if (spec.style === 'lateral') clearance = .0008 * Math.min(1, 3 * u) / scale;
    // At halfway the fingers have just let go of a small cap. The
    // wrist rises with them so the bent index can clear the skirt.
    if (narrow) clearance = .008 * Math.min(1, 2 * u) / scale;
    from.copy(wrist).addScaledVector(retreat, withdrawal(u, separate));
    const wish = mix(values, open, separate ? u : Math.min(1, u * 1.65));
    if (separate) {
      // Separate the two pads slightly first. Straighten the index
      // during withdrawal. The other three fingers need not spread.
      for (const { index, digit } of skin.model.angles) {
        const amount = digit === 'thumb' ? Math.min(1, 2 * u) : digit === 'index' ? u : 0;
        wish[index] = values[index] + amount * (open[index] - values[index]);
      }
    }
    relax(skin, current, wish, [], { steps: 6, stride: .09, object: { distance } });
    // The curled little finger of a large hand can catch on the vessel as the
    // wrist draws back. It opens as far as it must to come clear, but earlier.
    if (support) gaps(skin, outside, scale).forEach((gap, d) => { if (gap < -.0008 && DIGITS[d]) caught.push([i, DIGITS[d]]); });
    path.push(current.slice());
  }
  for (const [i, digit] of caught.reverse()) if (i < steps)
    for (const a of skin.model.angles) if (a.digit === digit) path[i][a.index] = path[i + 1][a.index];
  const clock = pace(path.map((digits, i) => ({ digits, quaternion: turn,
    position: wrist.clone().addScaledVector(retreat, withdrawal(i / steps, separate)) })),
    separate ? .65 : spec.steady ? .72 : .51, separate ? 5 : spec.steady ? 6 : 10);
  const fingers = u => {
    const t = u * (path.length - 1), i = Math.min(Math.floor(t), path.length - 2);
    return mix(path[i], path[i + 1], t - i);
  };
  return Object.assign(fingers, { clock });
}

// The places on the object where named patches rest, seen from the hand.
function spotsInHand({ spots, wrist, turn }, scale) {
  const toHand = turn.clone().invert();
  return spots.map(({ point, normal, ...spot }) => ({ ...spot,
    point: point.clone().sub(wrist).applyQuaternion(toHand).divideScalar(scale),
    normal: normal.clone().applyQuaternion(toHand),
  }));
}

// A small change in wrist position can seat a pad left clear by the
// joint limits. On a wrap only slide along the hand, preserving palm depth.
function centreGrip(ctx, fit, distance, wish, contact) {
  const { skin, scale, spec } = ctx;
  const { wrist, turn, held, values } = fit;
  const flat = ['cutting', 'scoop'].includes(spec.style);
  const along = flat ? new Vector3(1, 0, 0) : skin.model.palm.along.clone().applyQuaternion(turn);
  const across = flat ? new Vector3(0, 0, 1) : skin.model.palm.normal.clone().applyQuaternion(turn);
  const score = gaps => Math.max(-Math.min(...gaps), ...held.map(i => gaps[i]));
  const original = wrist.clone(), start = fit.wish ? values.slice() : wish;
  let best = { contact, wrist: original, values: values.slice() };
  // A low-resolution thumb can lose its single closest vertex. Check
  // the pad on a large wrap as well as the tip.
  const broad = spec.style === 'wrap' && spec.part.radius > .035 && contact[0] > -.0001;
  const offsets = spec.writing || ['tripod', 'cutting', 'scoop'].includes(spec.style) ? [[0, .003], [0, -.003], [.004, 0], [-.004, 0]]
    : [[.003, 0], [-.003, 0]];
  // With four points of contact a large correction can lift the thumb
  // or ring finger off the other side of a slender handle.
  if (spec.style === 'cutting' || spec.style === 'quadrupod')
    offsets.push([0, .0015], [0, -.0015], [.002, 0], [-.002, 0]);
  // The straight index and the curled ring finger can lose contact
  // on opposite sides of a fork. Try a finer lateral adjustment.
  if (spec.style === 'cutting' && spec.serving) offsets.push([.001, 0], [-.001, 0]);
  for (const [a, b] of offsets) {
    if (score(best.contact) <= .0006 && (!broad || best.contact[0] < -.0001)) break;
    wrist.copy(original).addScaledVector(along, a).addScaledVector(across, b);
    values.set(start);
    relax(skin, values, wish, [], { steps: 24, loose: 2, stride: .08,
      object: { distance, held, spots: spec.opposed ? spotsInHand(fit, scale) : undefined } });
    const next = gaps(skin, surface([spec.part], wrist, turn, scale), scale);
    if (score(next) < score(best.contact) || broad && score(next) <= .0006 && next[0] < best.contact[0]) best = { contact: next, wrist: wrist.clone(), values: values.slice() };
  }
  wrist.copy(best.wrist);
  values.set(best.values);
  return best.contact;
}

export function fitHandle(human, side, spec, solids, fitted = false) {
  const skin = handSkin(human.skeleton, side);
  if (!skin) throw TypeError('Manipulation requires fitted hand skin');
  const { model } = skin;
  // The arm above the hand leaves rounding in its scale, and a grip with several
  // ways to close may take another one for it.
  const scale = Math.round(1e5 * model.hand.getWorldScale(new Vector3()).x) / 1e5;
  // Fingertips on a lid come down beside the neck and the shoulder of the
  // vessel. Everywhere else the hand and what it holds move together.
  const parts = solids.filter(p => spec.style === 'cap' || !!p.fixed === !!spec.part.fixed);
  const ctx = { skin, scale, size: skin.size * scale, spec, side, parts };
  const pinch = spec.part.bite && spec.point === undefined && spec.normal === undefined ? snack : opposed;
  const make = spec.writing ? pen : { __proto__: null, cap, wrap, loop, lateral, tripod, press, cutting: flatware, scoop: flatware, grip: opposed, pinch }[spec.style];
  if (!make) throw RangeError('Unknown handle style ' + spec.style);
  const fit = fitted && spec.style === 'scoop' ? tripod(ctx, true) : make(ctx, fitted);
  const { wrist, turn, normal, values, held } = fit;
  const handle = surface([spec.part], wrist, turn, scale);
  // The pulling fingertips must bear on the rail even when the drawer
  // front is closer. Check the surrounding trim separately at the wrist.
  const distance = spec.shallow ? handle : surface(parts, wrist, turn, scale);
  const wish = fit.wish ?? values.slice();
  // The key stays between two flat faces through the turn. Leave a small
  // margin on the fitted skin for the arm's residual orientation error.
  const object = { distance: spec.style === 'lateral' ? surface(parts, wrist, turn, scale, .00045) : distance, held: fit.pads ?? held };
  poseSkin(skin, values);
  const passes = spec.style === 'cap' ? 0 : normal ? 2 : 1;
  for (let i = 0; i < passes; i++) {
    if (normal) seatPalm(skin, distance, scale, wrist, normal);
    // Keep named contact patches on their targets as the wrist settles.
    if (fit.spots) object.spots = spotsInHand(fit, scale);
    relax(skin, values, wish, [], { steps: 24, loose: 1.6, stride: .08, object });
  }
  if (spec.style === 'cap') {
    closePads(ctx, fit, { ...fit, part: spec.part, wish, distance: () => surface(parts, wrist, turn, scale) });
    // At set-down the fingertips can hang below the cap. Stop the
    // wrist above the table and let the cap fall the last few mm.
    const point = new Vector3();
    let low = 0;
    for (let i = 0; i < skin.posed.length; i += 3)
      low = Math.min(low, point.fromArray(skin.posed, i).applyQuaternion(turn).y * scale + wrist.y);
    fit.overhang = Math.max(0, (spec.part.center?.[1] ?? 0) - spec.part.height / 2 - low);
  }
  if (fit.rail) {
    // Once through the opening, draw the fingers against the post.
    relax(skin, values, wish, [], { steps: 10, loose: 1.6, stride: .06, object: { ...object, held } });
    const rail = gaps(skin, surface([fit.rail], wrist, turn, scale), scale);
    if (rail[0] > .001 || Math.min(...gaps(skin, distance, scale)) < -.001)
      throw new GripError('No supporting grip on ' + fit.rail.id + '. Leave room for the thumb above the loop.');
  }
  let contact = gaps(skin, handle, scale);
  if (spec.style === 'tripod' && !spec.writing && !fitted && held.some(d => Math.abs(contact[d]) > .001))
    return fitHandle(human, side, spec, solids, true);
  if (spec.writing || ['tripod', 'wrap', 'cutting', 'scoop'].includes(spec.style))
    contact = centreGrip(ctx, fit, distance, wish, contact);
  const load = spec.style === 'lateral' ? [0, 1] : spec.style === 'wrap' && !spec.shallow ? [0, 1, 2] : held;
  if (load.some(d => contact[d] > .001) || Math.min(...contact) < -.001) {
    // On a narrow palm the heel can run into the ring finger. Curl
    // the index a little and seat the handle closer to the thumb.
    if (!fitted && (spec.style === 'scoop' || spec.style === 'cutting'))
      return fitHandle(human, side, spec, solids, true);
    const blocked = obstruction({ model, values }, parts.filter(p => p.id !== spec.part.id), wrist, turn);
    if (blocked) throw new GripError(blocked + ' is in the way. Leave more space around ' + spec.part.id);
    const digit = load.find(d => contact[d] > .001);
    const reason = digit === undefined ? 'The hand intersects the handle. Allow more space for the fingers.'
      : 'The ' + DIGITS[digit] + ' cannot reach its surface. Try moving the grip along the handle.';
    throw new GripError('No supporting grip for ' + side + ' hand on ' + spec.part.id + '. ' + reason);
  }
  const clearance = spec.style === 'wrap' && spec.part.fixed ? solids : parts;
  const fingers = opening(ctx, fit, clearance);
  const release = spec.style === 'lateral' ? opening(ctx, fit, clearance, true) : undefined;
  const rest = restingHand(model);
  return { ...fit, side, spec, model, contact, load, rest, fingers, release };
}
