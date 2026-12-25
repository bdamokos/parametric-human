// Plan in the object's rest frame. The wrist transform maps the calibrated
// skin of this particular hand into that frame, including stature scale.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, anglesOf } from '../shared/hand-model.mjs';
import { handSkin, onObject, patch, patchNormal, patchPoint, poseSkin, relax, restingHand } from '../shared/hand-contact.mjs';
import { solveGrip } from './grip.mjs';
import { planHandshape, readHandshape } from './handshapes.mjs';
import { gripTarget, solveFingerGrasp } from './hand-ik.mjs';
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

export function surface(parts, wrist, turn, scale) {
  const outside = partDistance(parts), inverse = turn.clone().invert();
  const p = new Vector3(), xyz = [];
  return (points, i) => {
    p.fromArray(points, i).applyQuaternion(turn).multiplyScalar(scale).add(wrist);
    const near = outside(p.toArray(xyz));
    p.fromArray(near.normal).applyQuaternion(inverse).toArray(near.normal);
    near.gap /= scale;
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

// Lay the palm across the lid and flex around its edge. Measure the palm
// clearance again after curling because the knuckle pads move with it.
function cap({ skin, scale, size, spec, side }, wider) {
  const { model } = skin, { part, yaw } = spec;
  if (part.type !== 'cylinder' || part.horizontal || part.radius > .7 * size)
    throw RangeError('Cap requires a round lid within hand span');
  if (part.radius < .28 * size) {
    // The tight cap sits between the thumb and the side of a folded
    // index finger. Once it turns freely, oppose the fingertip pads.
    const braced = spec.brace;
    const { values } = planHandshape(model.skeleton, side, braced ? 'key_pinch' : 'pad_pinch');
    const a = 'thumb.pad', b = braced ? 'index.middle.radial' : 'index.pad';
    const gap = (2 * part.radius + (wider ? .009 : 0)) / scale;
    relax(skin, values, values.slice(), [{ a, b, gap, face: braced ? .1 : .5, slide: .5 }],
      { steps: 24, loose: 2, stride: .055 });
    const thumb = patchPoint(skin, patch(skin, a)), index = patchPoint(skin, patch(skin, b));
    const across = thumb.clone().sub(index).normalize();
    const up = model.palm.normal.clone().negate();
    up.addScaledVector(across, -across.dot(up)).normalize();
    const centre = thumb.lerp(index, .5);
    // Opposing the pads exactly can roll a large hand past the bottle
    // neck. Keep the heel high enough to fold the index beside the rim.
    if (braced) {
      const height = -centre.dot(up);
      const room = centre.dot(model.palm.normal) - height;
      if (room > 0) up.lerp(model.palm.normal.clone().negate(), clamp((.39 * skin.size - height) / room, 0, 1)).normalize();
    }
    const forward = model.palm.along.clone().addScaledVector(up, -model.palm.along.dot(up)).normalize();
    const turn = basis(up.clone().cross(forward), up).invert();
    const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(centre.applyQuaternion(turn), -scale);
    if (braced) {
      const normal = new Vector3(0, -1, 0);
      const spots = [a, b].map(place => ({ place, point: vec(part.center ?? [0, 0, 0]), normal, slide: place === a ? 1e4 : .6 }));
      return { wrist, turn, values, braced, spots, held: [0, 1], pads: [0],
        open: mix(values, restingHand(model), .52), retreat: new Vector3(0, .068, -.014) };
    }
    // Keep the pads opposed through a short lift. A full spread would
    // pull both fingertips far past the sides of a narrow neck.
    const open = mix(values, restingHand(model), .24);
    return { wrist, turn, values, open, held: [0, 1], retreat: new Vector3(0, .039, -.012) };
  }
  const normal = new Vector3(0, -1, 0);
  const along = new Vector3(0, 0, 1).applyAxisAngle(normal, model.sign * yaw);
  const turn = handFrame(model, along, normal);
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(along, -1.02 * size)
    .addScaledVector(normal, -part.height / 2 - .23 * size);
  const values = anglesOf(model, {
    thumb: { abduct: 42, flex: wider ? 13 : 21, roll: 35, mcp: 25, ip: 19 },
    index: { mcp: 17, pip: 52, dip: 27, spread: 5 }, middle: { mcp: 17, pip: 45, dip: 24 },
    ring: { mcp: 19, pip: 52, dip: 27, spread: -5 }, pinky: { mcp: 27, pip: 58, dip: 29, spread: -9 },
  });
  return { wrist, turn, values, normal, held: [0, 1, 2, 3, 4], retreat: new Vector3(0, .09, -.037) };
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
  const wrist = centre.clone().addScaledVector(along, -.9 * size).addScaledVector(normal, -radius - .23 * size);
  solveFingerGrasp(model.skeleton, side, { type: 'cylinder', radius });
  const values = model.measure();
  const held = [0, 1, 2, 3, 4];
  const retreat = normal.clone().multiplyScalar(-.042).addScaledVector(along, -.077);
  if (spec.steady) {
    // Oppose the fingers across the wall, with the thumb high on the
    // bottle. A contact near the base of the thumb leaves its tip free.
    const out = along.clone().negate().addScaledVector(normal, .34).normalize();
    const point = centre.addScaledVector(radial, .32 * size).addScaledVector(out, radius);
    const spots = [{ place: 'thumb.pad', point, normal: out, slide: .7 }];
    return { wrist, turn, values, normal, held, retreat, spots, open: mix(values, restingHand(model), .74) };
  }
  // A diagonal drinking grip points uphill. Back the hand out beside
  // the glass without following that slope down through the table.
  if (spec.liftToFace && !horizontal) retreat.y = Math.max(0, retreat.y);
  return { wrist, turn, values, normal, held, retreat };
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
    thumb: four ? { abduct: 16, flex: 17, roll: 21, mcp: 18, ip: 10 } : { abduct: 14, flex: 7, roll: 23, mcp: 13, ip: 7 },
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
  const goals = ['index.pad', 'middle.pad'].map(b => ({ a: 'thumb.pad', b, slide: .2, face: .4, gap }));
  const shape = fitted ? { ...readHandshape('tripod'), contacts: goals } : 'tripod';
  const { values } = planHandshape(model.skeleton, side, shape, { tries: fitted ? 2 : 1 });
  relax(skin, values, values.slice(), goals, { steps: 24, loose: 2, stride: .055 });
  const point = name => patchPoint(skin, patch(skin, name));
  const mid = point('thumb.pad').lerp(point('index.pad').lerp(point('middle.pad'), .5), .5);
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
  else if (fork) y = point('palm').addScaledVector(radial, -.14 * skin.size * scale)
    .addScaledVector(normal, part.half[2]).sub(centre);
  else if (cutting) y = pinch.sub(centre);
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
  const close = fork && !curled;
  const start = close ? anglesOf(model, {
    middle: { mcp: 46, pip: 57, dip: 27 }, ring: { mcp: 51, pip: 62, dip: 33 }, pinky: { mcp: 61, pip: 72, dip: 38 },
  }, values) : values;
  return { wrist, turn, values: start, wish: close ? values : undefined, held: fork ? [0, 1, 2, 3] : [0, 1],
    normal: fork ? new Vector3(0, 0, 1) : undefined, retreat: new Vector3(0, .036, -.071) };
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
  const wrist = vec(part.center).addScaledVector(along, -.99 * size).addScaledVector(normal, -part.half[0] - .35 * size);
  wrist.y += .003;
  const wish = anglesOf(model, {
    thumb: { abduct: 11, flex: -22, roll: 19, mcp: 8, ip: 8 },
    index: { mcp: 32, pip: 88, dip: 52, spread: 3 }, middle: { mcp: 36, pip: 92, dip: 53 },
    ring: { mcp: 36, pip: 91, dip: 52, spread: -3 }, pinky: { mcp: 33, pip: 83, dip: 44, spread: -5 },
  });
  const top = vec(rail.center).addScaledVector(normal, -.009);
  top.y += rail.half[1] - .002;
  const spots = [{ place: 'thumb.pad', point: top, normal: new Vector3(0, 1, 0) }];
  for (const [d, height] of [['index', .27], ['middle', .04], ['ring', -.17]]) {
    const point = vec(part.center).addScaledVector(normal, part.half[0] + .011);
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

// The bent index and thumb pad define the plane of the key bow.
function lateral({ skin, scale, side, spec, parts }) {
  const { model } = skin, { part } = spec;
  if (!part.half || part.half[1] > .009) throw RangeError('Lateral pinch requires a thin box across Y');
  const pinch = planHandshape(model.skeleton, side, 'key_pinch');
  const values = anglesOf(model, {
    middle: { mcp: 46, pip: 57, dip: 27 }, ring: { mcp: 48, pip: 62, dip: 30 }, pinky: { mcp: 50, pip: 66, dip: 33 },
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
  const pitch = spec.pitch ?? 0, steps = Math.ceil(Math.abs(pitch) / .16);
  const direction = new Vector3(1, 0, 0);
  for (let i = 0; i < steps; i++) {
    const tip = new Quaternion().setFromAxisAngle(direction, pitch / steps);
    wrist.sub(centre).applyQuaternion(tip).add(centre);
    turn.premultiply(tip);
    const distance = surface(parts, wrist, turn, scale);
    relax(skin, values, wish, [], { steps: 10, loose: 2, stride: .08, object: { distance, held: [0] } });
  }
  // Keep the pressure centred on opposite faces of the bow. At a
  // steep approach the nearest point alone can be on the blade.
  const spots = [a, b].map((place, i) => {
    const normal = new Vector3(0, i ? -1 : 1, 0);
    return { place, normal, point: centre.clone().addScaledVector(normal, part.half[1]), slide: .4 };
  });
  const open = anglesOf(model, { thumb: { abduct: 22, flex: -10, mcp: 3, ip: 6 },
    index: { mcp: 28, pip: 42, dip: 19 } }, values);
  return { wrist, turn, values, held: [0, 1], spots, open, retreat: new Vector3(0, 0, -.09) };
}
function opposed({ skin, scale, side, spec, parts, size }) {
  const { part, point, normal, style } = spec;
  const grip = solveGrip(part, { side, point, normal, style, handLength: size / .455, trim: parts.filter(p => p !== part) });
  if (!grip) throw RangeError('No opposed grip on ' + part.id);
  const target = gripTarget(grip);
  solveFingerGrasp(skin.model.skeleton, side, target.grasp);
  return { wrist: target.position, turn: handFrame(skin.model, target.fingerDir, target.palmNormal),
    values: skin.model.measure(), retreat: vec(triple(normal, 'normal')).normalize().multiplyScalar(.09),
    held: grip.pads.map(p => DIGITS.indexOf(p.digit)) };
}

// A narrow cap can lie beside the index knuckle. Follow the closest
// point on its rim so the web moves inwards as well as downwards.
function seatWeb({ skin, scale, spec, size }, distance, { wrist, turn }) {
  const away = new Vector3();
  let nearest = Infinity;
  onObject(skin, distance, ({ gap, normal }) => {
    if (gap < nearest) {
      nearest = gap;
      away.fromArray(normal);
    }
  }, true);
  wrist.addScaledVector(away.applyQuaternion(turn), clamp(.003 - nearest * scale, -.005, .005));
  wrist.y = Math.max((spec.part.center?.[1] ?? 0) + .21 * size, wrist.y);
}

function seatPalm(skin, distance, scale, wrist, normal) {
  for (let i = 0; i < 6; i++) {
    let nearest = Infinity;
    onObject(skin, distance, ({ gap }) => { nearest = Math.min(nearest, gap * scale); }, true);
    if (Math.abs(nearest - .0003) < .00015) break;
    wrist.addScaledVector(normal, clamp(nearest - .0003, -.012, .012));
  }
}

// A pinch must separate on both sides of the key before it can slide
// off the bow. Use the same wrist path when fitting and playing it.
export function withdrawal(open, separate = false) {
  return separate ? clamp((open - .18) / .82, 0, 1) : open * open;
}

// A clearance solve can put most of a curl in one short interval. Give
// each interval enough time for its fastest joint and the wrist together.
// A free reach can take longer. A transfer on a turning cap has a
// fixed window, so reserve time for the motion before easing its ends.
function pace(knots, seconds, fingerSpeed = 10, fixed = false) {
  const times = [0];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1], b = knots[i];
    let dt = Math.max(a.position.distanceTo(b.position) / .8, a.quaternion.angleTo(b.quaternion) / 7);
    for (let j = 0; j < a.digits.length; j++)
      dt = Math.max(dt, Math.abs(b.digits[j] - a.digits[j]) / fingerSpeed);
    times.push(times[i - 1] + dt);
  }
  const total = times.at(-1);
  if (fixed && total > seconds)
    throw new GripError('Not enough time to change grip on this cap without exceeding joint speeds.');
  // The quintic reach has a peak slope of 1.875. On a cap, ramp up
  // and down for at most a quarter of the window each, cruising between.
  const duration = fixed ? seconds : Math.max(1.875 * total, seconds);
  const ramp = fixed ? clamp(1 - total / duration, 0, .25) : 0;
  const travel = duration * (fixed ? 1 - ramp : 1 / 1.875);
  const steps = knots.length - 1;
  for (let i = 1; i <= steps; i++) times[i] += (travel - total) * i / steps;
  function at(u) {
    if (u <= 0 || u >= 1) return u;
    if (ramp) {
      const edge = Math.min(u, 1 - u);
      const along = edge < ramp ? edge * edge / (2 * ramp) : edge - ramp / 2;
      u = u < .5 ? along / (1 - ramp) : 1 - along / (1 - ramp);
    }
    const t = u * times[steps], i = times.findIndex(v => v >= t);
    return (i - 1 + (t - times[i - 1]) / (times[i] - times[i - 1])) / steps;
  }
  return { duration, at };
}

// Opening is planned backwards. Uncurl before drawing the wrist away,
// so that hooked fingertips leave on the same side as they arrived.
function opening({ skin, scale, spec }, { values, retreat, wrist, turn, open: custom, braced }, parts, separate) {
  const open = custom ?? anglesOf(skin.model, { thumb: { abduct: 34, flex: -18, roll: 14, mcp: 2, ip: 4 },
    index: { mcp: 5, pip: 14, dip: 6, spread: 5 }, middle: { mcp: 7, pip: 12, dip: 8, spread: 1 },
    ring: { mcp: 9, pip: 17, dip: 8, spread: -4 }, pinky: { mcp: 11, pip: 23, dip: 12, spread: -12 } });
  const from = wrist.clone(), outside = surface(parts, from, turn, scale);
  // The supporting thumb passes the protruding lid as it curls around
  // the jar. Leave room for its arc between samples, tapering to zero
  // as the hand takes the load.
  const overhang = spec.style === 'wrap' && spec.part.fixed &&
    parts.some(p => !p.fixed && p.radius > spec.part.radius);
  let clearance = 0;
  const distance = (points, i) => {
    const near = outside(points, i);
    near.gap -= clearance;
    return near;
  };
  const path = [values], current = values.slice();
  const steps = braced || spec.thumbRest || spec.style === 'lateral' || spec.style === 'wrap' ? 16 : 8;
  for (let i = 1; i <= steps; i++) {
    const u = i / steps;
    if (overhang) clearance = .0015 * Math.min(1, 2 * u) / scale;
    if (spec.style === 'lateral') clearance = .0008 * Math.min(1, 3 * u) / scale;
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
    path.push(current.slice());
  }
  const clock = pace(path.map((digits, i) => ({ digits, quaternion: turn,
    position: wrist.clone().addScaledVector(retreat, withdrawal(i / steps, separate)) })),
    separate ? .65 : spec.steady ? .72 : .51, separate ? 5 : spec.steady ? 6 : 10);
  const fingers = u => {
    const t = u * (path.length - 1), i = Math.min(Math.floor(t), path.length - 2);
    return mix(path[i], path[i + 1], t - i);
  };
  return Object.assign(fingers, { clock });
}

// Changing from the side of the folded index to its fingertip sweeps the
// knuckle across the neck. Fit that arc just as we do the closing hand.
// The cap is round so the changing turn about its axis cancels out.
export function changePinch(fit, seconds) {
  const { model, loose, spec: { part } } = fit;
  const skin = handSkin(model.skeleton, model.side), scale = model.hand.getWorldScale(new Vector3()).x;
  const centre = vec(part.center ?? [0, 0, 0]), pad = patch(skin, 'thumb.pad');
  const neck = { ...part, center: centre.clone().add(new Vector3(0, -.05, 0)).toArray(), height: part.height + .10 };
  if (fit.spec.varied) {
    // On the unloaded return the two pads spread around the same
    // axis. Fit the open posture on a sleeve 8 mm outside the skirt.
    const sleeve = { ...neck, radius: neck.radius + .008, height: neck.height + .016 };
    const distance = surface([sleeve], loose.wrist, loose.turn, scale);
    fit.unloaded = loose.values.slice();
    relax(skin, fit.unloaded, loose.values, [], { steps: 20, stride: .09, object: { distance, held: [0, 1] } });
  }
  // Pivot about the thumb as the side of the folded index rolls onto
  // its tip. Interpolating the wrist instead would lift both fingers.
  function thumb(grip) {
    poseSkin(skin, grip.values);
    return patchPoint(skin, pad).applyQuaternion(grip.turn).multiplyScalar(scale).add(grip.wrist).sub(centre);
  }
  const start = thumb(fit), end = thumb(loose);
  const steps = 24;
  const knots = Array.from({ length: steps + 1 }, (_, i) => {
    const u = i / steps, arc = 4 * u * (1 - u);
    const quaternion = fit.turn.clone().slerp(loose.turn, u);
    const digits = mix(fit.values, loose.values, u);
    for (const [control, degrees] of [['index.pip', 20], ['index.spread', 12]]) {
      const joint = model.find[control];
      digits[joint.index] = Math.max(joint.low, digits[joint.index] - arc * degrees * DEG);
    }
    const target = start.clone().lerp(end, u);
    const radius = (1 - u) * Math.hypot(start.x, start.z) + u * Math.hypot(end.x, end.z);
    const y = target.y;
    target.setY(0).setLength(radius).setY(y);
    poseSkin(skin, digits);
    const position = target.add(centre).addScaledVector(patchPoint(skin, pad).applyQuaternion(quaternion), -scale);
    return { position, quaternion, digits };
  });
  // Keep the thumb seated as the other fingers clear the neck. Use
  // neighbours as the preferred pose to avoid snapping over an edge.
  for (const iterations of [12, 5, 5]) {
    const path = knots.map(k => k.digits);
    for (let i = 1; i < steps; i++) {
      const knot = knots[i], wish = mix(path[i - 1], path[i + 1], .5);
      const distance = surface([neck], knot.position, knot.quaternion, scale);
      knot.digits = wish.slice();
      relax(skin, knot.digits, wish, [], { steps: iterations, stride: .09, object: { distance, held: [0] } });
    }
  }
  function between(a, b, u) {
    return { position: a.position.clone().lerp(b.position, u),
      quaternion: a.quaternion.clone().slerp(b.quaternion, u), digits: mix(a.digits, b.digits, u) };
  }
  // An index moving from the top to the side can cut through the rim
  // between two sound fits. Only split those intervals, then budget
  // time for the correction just like the rest of the motion.
  const path = [knots[0]];
  function append(a, b, depth = 0) {
    if (depth < 3) {
      const mid = between(a, b, .5);
      poseSkin(skin, mid.digits);
      const distance = surface([neck], mid.position, mid.quaternion, scale);
      if (skin.members[1].some(j => distance(skin.posed, 3 * j).gap * scale < -.0007)) {
        relax(skin, mid.digits, mid.digits.slice(), [], { steps: 10, stride: .09, object: { distance, held: [0] } });
        append(a, mid, depth + 1);
        append(mid, b, depth + 1);
        return;
      }
    }
    path.push(b);
  }
  for (let i = 1; i < knots.length; i++) append(knots[i - 1], knots[i]);
  const clock = pace(path, seconds, 10, true);
  return u => {
    const k = clock.at(u) * (path.length - 1), i = Math.min(path.length - 2, Math.floor(k));
    return between(path[i], path[i + 1], k - i);
  };
}

// A pad may stop against a neighbouring digit before it reaches a thin
// shaft. Move the shaft within the grip, then refit all three digits. For
// a wrap only slide along the hand, preserving palm depth.
function centreGrip(ctx, fit, distance, wish, contact) {
  const { skin, scale, spec } = ctx;
  const { wrist, turn, held, values } = fit;
  const flat = ['cutting', 'scoop'].includes(spec.style);
  const along = flat ? new Vector3(1, 0, 0) : skin.model.palm.along.clone().applyQuaternion(turn);
  const across = flat ? new Vector3(0, 0, 1) : skin.model.palm.normal.clone().applyQuaternion(turn);
  if (spec.style === 'cap') across.cross(along);
  const score = gaps => Math.max(-Math.min(...gaps), ...held.map(i => gaps[i]));
  const original = wrist.clone(), start = fit.wish ? values.slice() : wish;
  let best = { contact, wrist: original, values: values.slice() };
  // A low-resolution thumb can lose its single closest vertex. Check
  // the pad on a large wrap as well as the tip.
  const broad = spec.style === 'wrap' && spec.part.radius > .035 && contact[0] > -.0001;
  const offsets = spec.style === 'cap' ? [[0, .003], [0, -.003], [0, .006], [0, -.006]]
    : spec.writing || ['tripod', 'cutting', 'scoop'].includes(spec.style) ? [[0, .003], [0, -.003], [.004, 0], [-.004, 0]]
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
    relax(skin, values, wish, [], { steps: 24, loose: 2, stride: .08, object: { distance, held } });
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
  const scale = model.hand.getWorldScale(new Vector3()).x;
  // A low lid has no free underside while it is seated. Let the fingers
  // slide on its side without hooking under it and into the vessel.
  const parts = solids.filter(p => !!p.fixed === !!spec.part.fixed);
  if (spec.style === 'cap') {
    const { part } = spec, center = vec(part.center ?? [0, 0, 0]);
    center.y -= .05;
    parts[parts.indexOf(part)] = { ...part, center: center.toArray(), height: part.height + .10 };
  }
  const ctx = { skin, scale, size: skin.size * scale, spec, side, parts };
  const make = spec.writing ? pen : { __proto__: null, cap, wrap, loop, lateral, tripod, press, cutting: flatware, scoop: flatware, grip: opposed, pinch: opposed }[spec.style];
  if (!make) throw RangeError('Unknown handle style ' + spec.style);
  const fit = fitted && spec.style === 'scoop' ? tripod(ctx, true) : make(ctx, fitted);
  const { wrist, turn, normal, values, held } = fit;
  const handle = surface([spec.part], wrist, turn, scale);
  // The pulling fingertips must bear on the rail even when the drawer
  // front is closer. Check the surrounding trim separately at the wrist.
  const distance = spec.shallow ? handle : surface(parts, wrist, turn, scale);
  const toHand = turn.clone().invert();
  const wish = fit.wish ?? values.slice();
  const object = { distance, held: fit.pads ?? held };
  if (spec.style === 'cap' && !fit.braced) object.spots = held.map(i => ({ place: DIGITS[i] + '.pad',
    point: vec(spec.part.center ?? [0, 0, 0]).sub(wrist).applyQuaternion(toHand).divideScalar(scale),
    normal: model.palm.normal, slide: 1e4,
  }));
  poseSkin(skin, values);
  const passes = fit.braced ? 4 : normal ? 2 : 1;
  for (let i = 0; i < passes; i++) {
    if (normal) seatPalm(skin, distance, scale, wrist, normal);
    if (fit.braced) seatWeb(ctx, handle, fit);
    // Keep named contact patches on their targets as the wrist settles.
    if (fit.spots) object.spots = fit.spots.map(({ place, point, normal, slide }) => ({
      place, point: point.clone().sub(wrist).applyQuaternion(toHand).divideScalar(scale),
      normal: normal.clone().applyQuaternion(toHand), slide,
    }));
    relax(skin, values, wish, [], { steps: 24, loose: 1.6, stride: .08, object });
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
  if (spec.writing || ['tripod', 'wrap', 'cutting', 'scoop'].includes(spec.style) ||
      spec.style === 'cap' && held.length > 2 && held.some(d => Math.abs(contact[d]) > .001))
    contact = centreGrip(ctx, fit, distance, wish, contact);
  const load = spec.style === 'lateral' ? [0, 1] : spec.style === 'wrap' && !spec.shallow ? [0, 1, 2] : held;
  if (load.some(d => contact[d] > .001) || Math.min(...contact) < -.001) {
    // On a broad knuckle the side of the folded finger can hit the
    // skirt before the thumb reaches it. Start with a wider pinch.
    if (!fitted && fit.braced && contact[1] < -.001)
      return fitHandle(human, side, spec, solids, true);
    // On a thin lid a long thumb can hook under the rim. Start wider
    // and close from the side so the pad catches the skirt.
    if (!fitted && spec.style === 'cap' && held.length > 2 && contact[0] > .001)
      return fitHandle(human, side, spec, solids, true);
    // On a narrow palm the heel can run into the ring finger. Curl
    // the index a little and seat the handle closer to the thumb.
    if (!fitted && (spec.style === 'scoop' || spec.style === 'cutting' && spec.serving))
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
