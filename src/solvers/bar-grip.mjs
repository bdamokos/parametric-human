// A hand closed round a bar that lies across the palm: a steering wheel, a
// handlebar. The fit is made once on the figure's own skin and then goes along
// with the bar. Metres, radians. Method: docs/vehicles.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { handSkin, poseSkin } from '../shared/hand-contact.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { anglesOf, handModel } from '../shared/hand-model.mjs';
import { closeFist, closeHand, handTurn, rod } from './control-grip.mjs';
import { preparedWrap } from './handshapes.mjs';

const degree = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// From a closed hand to one that slides along the bar, and to one that has let go.
const LOOSE = { mcp: 9, pip: 12, dip: 6 }, OPEN = { mcp: 34, pip: 48, dip: 24 };
const opened = (model, values, by, thumb) => Float64Array.from(values, (v, i) => {
  const { digit, control, low, high } = model.angles[i];
  return clamp(v - (digit === 'thumb' ? thumb[control] ?? 0 : by[control] ?? 0) * degree, low, high);
});
const THUMBS = {
  // Round the bar, against the fingers.
  round: { shape: { abduct: 32, flex: 15, roll: 22, mcp: 21, ip: 30 }, touch: null },
  // Along it, as on a steering wheel.
  along: { shape: { abduct: 20, flex: -4, roll: 14, mcp: 10, ip: 8 }, touch: k => new Vector3(-k * .068, .75, -.66) },
};

// A bar bent to a ring of radius `ring`, whose middle lies `tip` radians round
// the bar from where the palm looks.
export function ringRod(ring, radius, tip = 0) {
  const inward = new Vector3(0, -Math.cos(tip), -Math.sin(tip)), centre = inward.clone().multiplyScalar(ring), across = new Vector3(1, 0, 0).cross(inward), rel = new Vector3();
  return (p, normal) => {
    rel.copy(p).sub(centre);
    const h = rel.dot(across), flat = Math.sqrt(Math.max(1e-12, rel.lengthSq() - h * h));
    normal.copy(rel).addScaledVector(across, -h).multiplyScalar(1 - ring / flat).addScaledVector(across, h);
    const far = normal.length() || 1e-9;
    normal.multiplyScalar(1 / far);
    return far - radius;
  };
}

// The frame of the bar: X along it, the hand above with its palm down and its
// fingers to +Z. `lever` is a rod { a, b, radius } in the same frame for the
// index and the middle finger.
export function fitBar(skeleton, side, radius, { thumb = 'round', lever, solid = rod([-.12, 0, 0], [.12, 0, 0], radius) } = {}) {
  const model = handModel(skeleton, side), k = model.sign, scale = model.hand.getWorldScale(new Vector3()).x, skin = handSkin(skeleton, side);
  if (!model.complete || !skin?.members.every(ids => ids.length)) throw RangeError('This figure has no hands that can hold a bar');
  const palm = model.bind.middle_01.p.length() * scale, turn = handTurn(model, new Vector3(0, 0, 1), new Vector3(0, -1, 0)), curl = { mcp: 62, pip: 85, dip: 50 }, way = THUMBS[thumb];
  const wrap = preparedWrap(model, radius / scale) ?? anglesOf(model, { index: curl, middle: curl, ring: curl, pinky: curl }), values = thumb === 'round' ? wrap : anglesOf(model, { thumb: way.shape }, wrap);
  const pads = ['index.pad', 'middle.pad', 'ring.pad', 'pinky.pad'], spot = way.touch?.(k), at = spot && new Vector3(spot.x * palm / .09, spot.y * radius, spot.z * radius);
  const touches = [{ patch: 'palm', solid, weight: .4, face: .05 }, ...pads.map(patch => ({ patch, solid, weight: .12, face: .05 })), { patch: 'thumb.pad', solid, weight: .2, face: .1, ...at && { at, slide: .012 } }];
  const held = closeFist(skin, { position: inPalm(skin, radius / scale).multiplyScalar(-scale).applyQuaternion(turn), turn, values, scale, solids: [solid], hold: { shift: .012, turn: .08 }, touches });
  const grip = { side, radius, scale, model, held, loose: opened(model, held.values, LOOSE, { flex: 6, mcp: 4 }), open: opened(model, held.values, OPEN, { abduct: -8, flex: 18, mcp: 10, ip: 12 }) };
  if (lever) {
    const blade = rod(lever.a, lever.b, lever.radius), reach = anglesOf(model, { index: { mcp: 34, pip: 44, dip: 22 }, middle: { mcp: 38, pip: 48, dip: 24 } }, held.values);
    grip.lever = closeHand(skin, { position: held.position, turn: held.turn, values: reach, scale, solids: [solid, blade], hold: { shift: .006, turn: .05 }, loose: ['index', 'middle'],
      touches: ['index.pad', 'middle.pad'].map(patch => ({ patch, solid: blade, weight: .3, face: .05 })) });
  }
  return grip;
}

// Where the middle of a bar lies that rests on the palm and on the roots of the
// stretched fingers, from the hand joint. Or of a ball in the hollow of the palm,
// `back` from there.
export function inPalm(skin, radius, { back = .008, ball = false } = {}) {
  const { model, posed, region } = skin, { along, normal } = model.palm, x = model.bind.middle_01.p.dot(along) - back, p = new Vector3(), across = along.clone().cross(normal), mid = ball ? .5 * model.bind.middle_01.p.dot(across) : 0;
  poseSkin(skin, anglesOf(model, { ...HANDSHAPES.flat.angles, thumb: { abduct: 30, flex: -22, roll: 10, mcp: 0, ip: 0 } }));
  let y = -Infinity;
  for (let i = 0; i < skin.count; i++) if (region[i]) {
    const off = Math.hypot(p.fromArray(posed, 3 * i).dot(along) - x, ball ? p.dot(across) - mid : 0);
    if (Math.abs(off) < radius) y = Math.max(y, p.dot(normal) + Math.sqrt(radius ** 2 - off ** 2));
  }
  return along.clone().multiplyScalar(x).addScaledVector(across, mid).addScaledVector(normal, y);
}

// Where the hand joint is, with which turn, for a bar whose frame stands at
// `at`, `turn`.
export function onBar({ held }, at, turn) {
  return { position: held.position.clone().applyQuaternion(turn).add(at), quaternion: turn.clone().multiply(held.turn) };
}
// The frame of a bar from the way it runs, X, and from the way that the palm
// looks. The left palm on a level bar ahead has X to the left.
export function barTurn(along, palm) {
  const x = along.clone().normalize(), y = palm.clone().negate(), z = x.clone().cross(y.addScaledVector(x, -y.dot(x)).normalize());
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}
