// Steps through the space round a body. Each moves points along one way only and
// never past each other, so no chain of them can push skin through skin, and
// points in one place always go together. A step is a way, an axis or a direction,
// and a function that tells how far a point goes. Places are given on a body of a
// fixed size, with the hip joints as the middle: `u` out to the side, `v` up, `w` forward.
import { MathUtils } from 'three';

const { abs, min } = Math, { lerp, smoothstep } = MathUtils;
export const X = 0, Y = 1, Z = 2;

// One hump that ends smoothly, with its own reach down and up.
export const bell = (t, middle, down, up = down) => {
  const r = (t - middle) / (t < middle ? down : up);
  return r > -1 && r < 1 ? (1 - r * r) ** 2 : 0;
};
// The same with a rounder top. Below `edge` one and a half it ends more steeply on its lower side.
export const dome = (t, middle, down, up = down, edge = 1.5) => {
  const r = (t - middle) / (t < middle ? down : up);
  return r > -1 && r < 1 ? (1 - r * r) ** (r < 0 ? edge : 1.5) : 0;
};
// The skin of the back and the front of the trunk, with the sides in between.
export const behind = w => 1 - smoothstep(w, -.075, .05);
export const before = w => smoothstep(w, -.03, .08);
// Out to the side, none in the middle, and none on the arms.
export const aside = (u, v) => {
  const near = lerp(.245, .18, smoothstep(v, .2, .34)), s = min(u / .17, 1);
  return s * (2 - s) * (1 - smoothstep(u, near, near + .07));
};
export const trunk = (u, v) => 1 - smoothstep(u, lerp(.22, .16, smoothstep(v, .2, .34)), lerp(.29, .23, smoothstep(v, .2, .34)));

// How much of a point goes with the arms and with the head, for the few steps that must not touch what lies beside them.
const NOTHING = { arm: 0, head: 0 };
export function holds({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }) {
  const arm = skeleton.bones.map(bone => /^(upperarm|lowerarm)_/.test(bone.name)), head = skeleton.bones.map(bone => /^(head|jaw|eye)/.test(bone.name)), held = { ...NOTHING };
  return i => {
    held.arm = held.head = 0;
    for (let k = 0; k < 4; k++) {
      const joint = skinIndex.getComponent(i, k), by = skinWeight.getComponent(i, k);
      if (arm[joint]) held.arm += by;
      if (head[joint]) held.head += by;
    }
    return held;
  };
}

/** The steps one after the other, for a point in metres of the body in its bind pose. */
export function chain(steps, { hip, size }) {
  const p = [0, 0, 0];
  return (x, y, z, out, held = NOTHING) => {
    p[0] = abs(x) / size;
    p[1] = (y - hip[1]) / size;
    p[2] = (z - hip[2]) / size;
    const [u, v, w] = p;
    for (const [way, by] of steps) {
      const far = by(p[0], p[1], p[2], held);
      if (!far) continue;
      if (way.length) for (let k = 0; k < 3; k++) p[k] += far * way[k];
      else p[way] += far;
    }
    out[0] = (x < 0 ? -size : size) * (p[0] - u);
    out[1] = size * (p[1] - v);
    out[2] = size * (p[2] - w);
  };
}
