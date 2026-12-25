import { Float32BufferAttribute } from 'three';
import { addIdentity } from '../../geometry.mjs';

const { max, min } = Math;
const NAME = 'ptosis_brow';
const smooth = (x, a, b) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Millimetres that the edge of the lid comes down over the pupil, by the weight of
// `blink_l` or `blink_r`. The lids seat the edge on the eye, so it is not linear.
const DOWN = [[0, 0], [.9, .155], [1.7, .35], [2.44, .5], [3.5, .58], [4.5, .628], [5.05, .65]];
/** The resting weight of the lid for an amount from 0 to 1, which stands for 5 mm. */
export function droop(amount) {
  const k = DOWN.findIndex(([mm]) => mm >= 5 * amount), [a, from] = DOWN[max(0, k - 1)], [b, to] = DOWN[k];
  return b > a ? from + (to - from) * (5 * amount - a) / (b - a) : to;
}

// Whoever looks out from under a heavy lid lifts the brow on that side. The base
// has one target for both brows, so this figure gets the half of it as a shape of
// its own.
export function liftBrow(figure, { eye, amount }, own) {
  const sign = eye === 'l' ? 1 : -1;
  for (const mesh of new Set(figure.lod.flat())) {
    const { morphTargetDictionary: names, geometry: { morphAttributes: { position: moves, normal: tilts }, attributes: { position } } } = mesh;
    const parts = [['expr_brow_raise', .30], ['expr_inner_brow_raise', .14]].filter(([name]) => moves?.[names?.[name]]);
    if (!parts.length || !/^LOD[01]_(body|brows)$/.test(mesh.name)) continue;
    const half = targets => {
      const out = new Float32Array(3 * position.count);
      for (const [name, weight] of parts) {
        const delta = targets?.[names[name]];
        for (let i = 0; delta && i < position.count; i++) {
          const share = amount * weight * smooth(sign * position.getX(i), -.004, .016);
          if (share) for (let j = 0; j < 3; j++) out[3 * i + j] += share * delta.getComponent(i, j);
        }
      }
      return new Float32BufferAttribute(out, 3);
    };
    addIdentity(mesh, NAME, half(moves), half(tilts), own);
    mesh.morphTargetInfluences[mesh.morphTargetDictionary[NAME]] = 1;
  }
}
