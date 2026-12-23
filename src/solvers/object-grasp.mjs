// Plan in the object's rest frame. The wrist transform maps the calibrated
// skin of this particular hand into that frame, including stature scale.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, anglesOf } from '../shared/hand-model.mjs';
import { handSkin, onObject, patch, patchNormal, patchPoint, poseSkin, relax, restingHand } from './hand-contact.mjs';
import { solveGrip } from './grip.mjs';
import { planHandshape } from './handshapes.mjs';
import { gripTarget, solveFingerGrasp } from './hand-ik.mjs';
import { partDistance } from './part-distance.mjs';
import { clamp, DEG, finite, triple } from './vectors.mjs';
import { vec } from './object-motion.mjs';

const basis = (a, b) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(a, b, a.clone().cross(b)));
const mix = (a, b, u) => a.map((v, i) => v + (b[i] - v) * u);

function handFrame(model, along, normal) {
  return basis(along, normal).multiply(basis(model.palm.along, model.palm.normal).invert()).normalize();
}

function surface(parts, wrist, turn, scale) {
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
    near[d] = Math.min(near[d], gap * scale);
  }, palm);
  return near;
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
  const turn = handFrame(model, along, normal);
  const centre = vec(center).addScaledVector(radial, offset * (horizontal ? model.sign : 1));
  const wrist = centre.addScaledVector(along, -.9 * size).addScaledVector(normal, -radius - .23 * size);
  solveFingerGrasp(model.skeleton, side, { type: 'cylinder', radius });
  const values = model.measure();
  const held = [0, 1, 2, 3, 4];
  return { wrist, turn, values, normal, held, retreat: normal.clone().multiplyScalar(-.042).addScaledVector(along, -.077) };
}

// Lay a thin bow between the thumb pad and the side of the folded index.
// Find both axes on the bent hand. Using the plane of a flat palm here
// would place the near edge in the first knuckle.
function lateral({ skin, scale, side, spec }) {
  const { model } = skin, { part } = spec;
  if (!part.half || part.half[1] > .009) throw RangeError('Lateral pinch requires a thin box across Y');
  const { values } = planHandshape(model.skeleton, side, 'key_pinch');
  const gap = 2 * part.half[1] / scale;
  const a = 'thumb.pad', b = 'index.middle.radial';
  const wish = values.slice();
  relax(skin, values, wish, [{ a, b, gap, slide: .4 }], { steps: 24, loose: 2, stride: .055 });
  const upper = patch(skin, a), lower = patch(skin, b);
  const y = patchNormal(skin, lower).sub(patchNormal(skin, upper)).normalize();
  const z = model.palm.along.clone().addScaledVector(y, -model.palm.along.dot(y)).normalize();
  const turn = basis(y.clone().cross(z), y).invert();
  const mid = patchPoint(skin, upper).lerp(patchPoint(skin, lower), .5);
  const wrist = vec(part.center ?? [0, 0, 0]).addScaledVector(mid.applyQuaternion(turn), -scale);
  const open = anglesOf(model, { thumb: { abduct: 18, flex: -10, mcp: 3, ip: 6 } }, values);
  return { wrist, turn, values, held: [0], open, retreat: new Vector3(0, 0, -.09) };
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

function seatPalm(skin, distance, scale, wrist, normal) {
  for (let i = 0; i < 6; i++) {
    let nearest = Infinity;
    onObject(skin, distance, ({ gap }) => { nearest = Math.min(nearest, gap * scale); }, true);
    if (Math.abs(nearest - .0003) < .00015) break;
    wrist.addScaledVector(normal, clamp(nearest - .0003, -.012, .012));
  }
}

// Opening is planned backwards. Uncurl before drawing the wrist away,
// so that hooked fingertips leave on the same side as they arrived.
function opening({ skin, scale }, { values, retreat, wrist, turn, open: custom }, parts) {
  const open = custom ?? anglesOf(skin.model, { thumb: { abduct: 34, flex: -18, roll: 14, mcp: 2, ip: 4 },
    index: { mcp: 5, pip: 14, dip: 6, spread: 5 }, middle: { mcp: 7, pip: 12, dip: 8, spread: 1 },
    ring: { mcp: 9, pip: 17, dip: 8, spread: -4 }, pinky: { mcp: 11, pip: 23, dip: 12, spread: -12 } });
  const from = wrist.clone(), distance = surface(parts, from, turn, scale);
  const path = [values], current = values.slice();
  for (let i = 1; i <= 8; i++) {
    const u = i / 8;
    from.copy(wrist).addScaledVector(retreat, u * u);
    const wish = mix(values, open, Math.min(1, u * 1.65));
    relax(skin, current, wish, [], { steps: 6, stride: .09, object: { distance } });
    path.push(current.slice());
  }
  return u => {
    const t = u * (path.length - 1), i = Math.min(Math.floor(t), path.length - 2);
    return mix(path[i], path[i + 1], t - i);
  };
}

export function fitHandle(human, side, spec, solids) {
  const skin = handSkin(human.skeleton, side);
  if (!skin) throw TypeError('Manipulation requires fitted hand skin');
  const { model } = skin;
  const scale = model.hand.getWorldScale(new Vector3()).x;
  const parts = solids.filter(p => !!p.fixed === !!spec.part.fixed);
  const ctx = { skin, scale, size: skin.size * scale, spec, side, parts };
  const make = { wrap, lateral, grip: opposed, pinch: opposed }[spec.style];
  if (!make) throw RangeError('Unknown handle style ' + spec.style);
  const fit = make(ctx);
  const { wrist, turn, normal, values, held } = fit;
  const distance = surface(parts, wrist, turn, scale);
  const wish = values.slice();
  poseSkin(skin, values);
  for (let i = 0; i < (normal ? 2 : 1); i++) {
    if (normal) seatPalm(skin, distance, scale, wrist, normal);
    relax(skin, values, wish, [], { steps: 24, loose: 1.6, stride: .08, object: { distance, held } });
  }
  const contact = gaps(skin, distance, scale);
  const fingers = opening(ctx, fit, parts);
  const rest = restingHand(model);
  return { ...fit, side, spec, model, contact, rest, fingers };
}
