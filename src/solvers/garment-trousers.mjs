// The cuff and its turnback are on the same straight grain as the shin.
// Precompute the pull along that grain and the flattening of the front
// break. No per-vertex skinning or world-to-bind inversion at frame time.
import { MathUtils, Vector3 } from 'three';

const { smoothstep } = MathUtils;

// Bare ankles and elastic jogger bands have no tailored break.
function freeCuff(position, { rest, boots, contact }, { side, knee, ankle, length, width }, moving) {
  const p = new Vector3();
  const up = knee.clone().sub(ankle).normalize();
  const front = new Vector3(0, -up.z, up.y);
  const offsets = [], shifts = [];
  for (let i = 0; i < position.count; i++) {
    p.fromArray(rest, 3 * i);
    if (p.x * ankle.x <= 0) continue;
    p.sub(knee);
    const h = length + p.dot(up);
    const pull = 1 - smoothstep(h, width, .201);
    if (!pull) continue;
    const face = smoothstep(p.dot(front), .006, .06);
    const fold = face * Math.exp(-(((h - width - .038) / .025) ** 2));
    offsets.push(3 * i);
    moving[i] = 1;
    shifts.push(up.x * pull, up.y * pull - front.y * .12 * fold, up.z * pull - front.z * .12 * fold, face);
  }
  const weights = new Float32Array(shifts), indices = new Uint32Array(offsets);
  return (lift, controls) => {
    // The top of the foot can still lift the front of a loose cuff.
    const ankleBend = controls['ankle_' + side];
    const tongue = boots ? 0 : Math.min(.055, -.102 * Math.sin(ankleBend * MathUtils.DEG2RAD)) - contact;
    const extra = Math.max(0, tongue - lift);
    if (lift + extra < 1e-7) return;
    const buffer = position.array;
    for (let i = 0; i < indices.length; i++) {
      const k = indices[i], j = 4 * i, pull = lift + extra * weights[j + 3];
      buffer[k] += pull * weights[j];
      buffer[k + 1] += pull * weights[j + 1];
      buffer[k + 2] += pull * weights[j + 2];
    }
  };
}

function cuff({ bones }, position, data, leg, moving, fitted) {
  const { side } = leg;
  const upper = bones['thigh_' + side], lower = bones['calf_' + side], foot = bones['foot_' + side];
  const p = new Vector3(), q = new Vector3(), r = new Vector3();
  if (fitted) fitted.mark(moving);
  const apply = fitted ? lift => fitted.apply(lift, true) : freeCuff(position, data, leg, moving);
  let lift = 0;
  return ({ dt, settle, stride, controls, hidden }) => {
    p.setFromMatrixPosition(upper.matrixWorld);
    q.setFromMatrixPosition(lower.matrixWorld);
    r.setFromMatrixPosition(foot.matrixWorld);
    p.sub(q).normalize();
    q.sub(r).normalize();
    const bend = 1 - p.dot(q);
    const step = smoothstep(bend, .002, .41);
    const seat = smoothstep(bend, .38, 1.37);
    const reach = smoothstep(side === 'l' ? stride : -stride, .023, .34);
    const target = (.012 * step + .006 * reach) * (1 - seat) + .032 * seat;
    lift = settle ? target : lift + (target - lift) * -Math.expm1(-dt * (target > lift ? 24 : 14));
    return hidden ? null : () => apply(lift, controls);
  };
}

export function trouserMotion(figure, mesh, data, moving) {
  const [left, right] = data.legs.map((leg, i) =>
    cuff(figure, mesh.geometry.attributes.position, data, leg, moving, data.cuffs?.[i]));
  // Each leg takes a while where the cloth breaks on the shoe.
  function* lay(legs) {
    for (const lay of legs) {
      yield* lay() ?? [];
      yield;
    }
  }
  return frame => {
    const legs = [left(frame), right(frame)];
    return frame.hidden ? null : lay(legs);
  };
}
