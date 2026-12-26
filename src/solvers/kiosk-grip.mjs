import { Matrix4, Quaternion, Vector3 } from 'three';

import { createPhone } from '../props/phones.mjs';
import { CARD_SIZE, createTapCard, createTapWatch } from '../props/kiosk.mjs';
import { handSkin, patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { anglesOf } from '../shared/hand-model.mjs';
import { handFrame } from './object-grasp.mjs';
import { planHandshape } from './handshapes.mjs';
import { PHONE_HOLDS, planPhoneHold } from './phone-hold.mjs';

const v = (x, y, z) => new Vector3(x, y, z);
const basis = (across, along, face) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, along, face));
const vector = values => v(...values);

export function buttonFingers(model, rest) {
  return anglesOf(model, {
    thumb: { abduct: 13, flex: 10, roll: 22, mcp: 15, ip: 16 },
    index: { mcp: 4, pip: 9, dip: 7, spread: 0 },
    middle: { mcp: 46, pip: 57, dip: 29, spread: 0 },
    ring: { mcp: 54, pip: 65, dip: 34, spread: -2 },
    pinky: { mcp: 58, pip: 63, dip: 38, spread: -6 },
  }, rest);
}

function cardGrip(model, scale) {
  const skin = handSkin(model.skeleton, model.side), card = createTapCard();
  const { values } = planHandshape(model.skeleton, model.side, 'key_pinch');
  const a = 'thumb.pad', b = 'index.middle.radial', thumb = patch(skin, a), index = patch(skin, b);
  const gap = (CARD_SIZE.depth + .0002) / scale;
  relax(skin, values, values.slice(), [{ a, b, gap, slide: .35 }], { steps: 24, loose: 2, stride: .055 });
  poseSkin(skin, values);
  const face = patchNormal(skin, index).sub(patchNormal(skin, thumb)).normalize();
  const along = model.palm.along.clone().projectOnPlane(face).normalize();
  // Fit the near edge in the pinch. The reader meets the exposed end, where
  // neither the thumb nor the bent knuckle is between card and antenna.
  const position = patchPoint(skin, thumb).lerp(patchPoint(skin, index), .5)
    .addScaledVector(along, (CARD_SIZE.length / 2 - .007) / scale);
  return { ...card, values, position, quaternion: basis(along.clone().cross(face), along, face) };
}

function phoneGrip(model, scale) {
  const phone = createPhone('smartphone');
  const half = [phone.width, phone.height, phone.depth].map(m => m / 2);
  const sign = -model.sign;
  const raised = phone.raised.map(([x, y, w, h, rise]) => ({
    center: [sign * x, y, -half[2]],
    half: [w / 2, h / 2, rise],
  }));
  const wraps = phone.width <= .95 * .754 * (model.bind.middle_02.p.length()) * scale;
  const hold = planPhoneHold(model.skeleton, model.side, { half, raised, scale, hold: wraps ? PHONE_HOLDS.wrap : PHONE_HOLDS.along });
  const unmirror = xyz => vector(xyz).multiply(v(sign, 1, 1));
  const quaternion = handFrame(model, unmirror(hold.dir), unmirror(hold.palm)).invert();
  return { ...phone, values: hold.values, quaternion, position: unmirror(hold.wrist).negate().applyQuaternion(quaternion).divideScalar(scale) };
}

function watchGrip(model, scale, points, rest) {
  const { hand, palm } = model, face = palm.normal.clone().negate(), along = palm.along;
  const across = along.clone().cross(face), centre = -.021 / scale, p = v();
  const inverse = hand.matrixWorld.clone().invert();
  let top = .016 / scale, bottom = -.015 / scale, wide = .022 / scale;
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).applyMatrix4(inverse);
    if (Math.abs(p.dot(along) - centre) > .007 / scale) continue;
    top = Math.max(top, p.dot(face));
    bottom = Math.min(bottom, p.dot(face));
    wide = Math.max(wide, Math.abs(p.dot(across)));
  }
  const position = along.clone().multiplyScalar(centre).addScaledVector(face, top + .006 / scale);
  const watch = createTapWatch(wide * scale + .002, (top - bottom) * scale / 2 + .002);
  const values = anglesOf(model, {
    index: { mcp: 28, pip: 42, dip: 28 }, middle: { mcp: 34, pip: 52, dip: 29 },
    ring: { mcp: 42, pip: 56, dip: 32 }, pinky: { mcp: 49, pip: 58, dip: 34 },
  }, rest);
  return { ...watch, position, values, quaternion: basis(across, along, face) };
}

export function kioskGrip(mode, model, scale, points, rest) {
  if (mode === 'card') return cardGrip(model, scale);
  if (mode === 'phone') return phoneGrip(model, scale);
  return watchGrip(model, scale, points, rest);
}
