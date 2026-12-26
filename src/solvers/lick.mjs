// Plan the grip once in the hand's own coordinates. The touch solver puts the
// wrist on the moving head frame. Read back the hand after arm limits and
// clothing have been resolved, so the tongue follows the actual surface.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { handSkin, patch, patchNormal, patchPoint, poseSkin, relax } from '../shared/hand-contact.mjs';
import { planHandshape } from './handshapes.mjs';
import { fitHandle, handFrame } from './object-grasp.mjs';
import { createTouch } from './touch.mjs';
import { GRIPS } from './touch-grips.mjs';
import { smoothstep } from './vectors.mjs';

const vec = (x, y, z) => new Vector3(x, y, z);
const rotation = (pitch, yaw, roll) => new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, 'ZXY'));
const ease = (a, b, x) => smoothstep((x - a) / (b - a));

function grasp(figure, hand, handle, scale) {
  const { wrist, turn, values } = fitHandle(figure, hand, { part: handle, style: handle.taper ? 'wrap' : 'tripod' }, [handle]);
  if (handle.taper) {
    // Start with a cylindrical wrap. The little finger closes further towards
    // the point of the cone, and the index opens at the wide end.
    const skin = handSkin(figure.skeleton, hand), p = vec(), inverse = turn.clone().invert();
    wrist.x += skin.model.sign * .002;
    const distance = (points, i) => {
      p.fromArray(points, i).multiplyScalar(scale).applyQuaternion(turn).add(wrist);
      const radius = handle.radius + handle.taper * (p.y - handle.center[1]);
      const r = Math.hypot(p.x, p.z) || 1e-8;
      p.set(p.x / r, -handle.taper, p.z / r).normalize().applyQuaternion(inverse);
      return { normal: p.toArray(), gap: (r - radius) / scale };
    };
    relax(skin, values, values.slice(), [], { steps: 48, loose: 1.8, stride: .07, object: { distance, held: [0, 1, 2, 3, 4], round: true } });
  }
  return { wrist, turn, values };
}

function finger(figure, hand, sign, cut, scale) {
  const skin = handSkin(figure.skeleton, hand);
  const index = { mcp: 15, pip: 13, dip: 5, spread: 3 };
  const { model, values } = planHandshape(figure.skeleton, hand, { angles: { ...GRIPS.index.angles, index } });
  poseSkin(skin, values);
  const turn = handFrame(model, vec(-sign * .69, .72, 0).normalize(), vec(0, 0, -1));
  const pad = patch(skin, cut ? 'index.pulp.pad' : GRIPS.index.patch);
  const normal = patchNormal(skin, pad), tip = patchPoint(skin, pad).multiplyScalar(scale);
  const wrist = tip.clone().negate().applyQuaternion(turn);
  // The anatomical pad is a patch of triangles. Its average normal is useful
  // for aiming, but a tangent through the average can cut a rounded fingertip.
  const mesh = figure.lod[0].find(m => m.material.name === 'Human_skin');
  const { skinIndex } = mesh.geometry.attributes, ids = [];
  const distal = figure.skeleton.bones.indexOf(figure.bones['index_03_' + hand[0]]);
  for (let i = 0; i < skinIndex.count; i++) if (skinIndex.getX(i) === distal) ids.push(i);
  function surface(q) {
    const out = normal.clone().applyQuaternion(q), point = vec(), p = vec();
    let best = -Infinity;
    for (const i of ids) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.dot(out) > best) { point.copy(p); best = p.dot(out); }
    }
    return { point, normal: out };
  }
  return { wrist, turn, values, surface };
}

export function prepareLick(figure, item, hand, toHead) {
  const cut = item === 'papercut', bare = cut || item === 'finger';
  if (!bare && !['lollipop', 'ice-cream'].includes(item?.kind)) throw RangeError('Expected a treat, finger or papercut');
  createTouch(figure);
  const name = 'hand_' + hand[0], bone = figure.bones[name], sign = hand === 'left' ? 1 : -1;
  const scale = bone.getWorldScale(vec()).x;
  const fit = bare ? finger(figure, hand, sign, cut, scale) : grasp(figure, hand, item.handle, scale);
  const cone = item.kind === 'ice-cream', flat = !bare && item.depth !== item.radius;
  const frame = toHead.clone().multiply(new Matrix4().makeRotationX(Math.PI / 2)).scale(vec(1e3, 1e3, 1e3));
  const headTurn = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(frame));
  return (phase, pose, entry) => {
    const near = ease(0, .38, phase) * ease(1, .62, phase), away = 1 - near;
    const ready = ease(.14, .39, phase) * ease(.86, .61, phase);
    const stroke = ease(.39, .61, phase) * 2 - 1;
    const spin = bare ? rotation((cut ? -.16 : -.29) + .08 * stroke, -.3 * sign, (cut ? .02 : -.21) * sign)
      : rotation(flat ? -.04 : -.18 + .12 * away, -1.63 * sign, (cone ? -.4 : -.61) * sign);
    const q = spin.clone().multiply(fit.turn), depth = bare ? 0 : item.depth;
    const reach = cone ? .022 : bare ? .017 : .019;
    const at = vec(sign * (.004 + .087 * away), -.011 - .15 * away - (cone ? .001 : 0) + (bare ? .002 * stroke : 0), reach + depth + .097 * away);
    const p = fit.wrist.clone().applyQuaternion(spin).add(at);
    const spec = { frame: 'head', weight: 1, digits: Array.from(fit.values),
      position: p.divideScalar(scale).applyMatrix4(frame).toArray(), quaternion: headTurn.clone().multiply(q).toArray() };
    const { joints, eyes, morphs, hands } = entry;
    const pitch = (cut ? 11 : 7) * near, tilt = (cut ? 8 : 4) * sign * near;
    const action = { ...entry, hands: { ...hands, [name]: spec }, joints: { ...joints,
      head: { ...joints?.head, pitch: (joints?.head?.pitch ?? 0) + pitch, tilt: (joints?.head?.tilt ?? 0) + tilt } },
      eyes: { pitch: 23 + 4 * away, ...eyes }, morphs: { expr_lid_tighten: (cut ? .42 : .16) * near,
        ...(cut ? { expr_brow_furrow: .72 * near, expr_inner_brow_raise: .48 * near } : {}), ...morphs } };
    const target = () => {
      const turn = bone.getWorldQuaternion(new Quaternion()), wrist = bone.getWorldPosition(vec());
      if (bare) return fit.surface(turn);
      const rot = turn.multiply(fit.turn.clone().invert());
      const center = wrist.sub(fit.wrist.clone().applyQuaternion(rot));
      // Spinning a round handle need not turn a flat candy edge-on.
      if (flat) rot.multiply(rotation(0, 1.63 * sign, 0));
      const root = item.root;
      root.position.copy(center);
      root.quaternion.copy(rot);
      if (root.parent) {
        root.parent.worldToLocal(root.position);
        root.quaternion.premultiply(root.parent.getWorldQuaternion(new Quaternion()).invert());
      }
      root.updateMatrixWorld(true);
      const normal = vec(0, (cone ? .07 : 0) + stroke * (cone ? .22 : flat ? .075 : .39), -1).normalize()
        .applyQuaternion(headTurn).applyQuaternion(figure.bones.head.getWorldQuaternion(new Quaternion()));
      const point = item.surface(normal.clone().applyQuaternion(rot.clone().invert())).applyQuaternion(rot).add(center);
      return { point, normal };
    };
    const result = pose({ protrusion: ready, curl: stroke * (cut ? .16 : .42), target }, action);
    if (!result.active) target();
    return result;
  };
}
