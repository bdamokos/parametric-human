// A calm face at rest. The head of a child's brow lies no higher than its tail,
// or the child looks worried. The lower lip meets the upper one all the way to
// the corner of the mouth.
import { MathUtils } from 'three';
import { shapeBrows } from '../face-features.mjs';
import { applyShape } from '../face-shape.mjs';
import { chartAt } from '../mouth/chart.mjs';

export const CALM = 'calm';
const mm = .001, { smoothstep } = MathUtils, { abs, exp, max, min } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);

// How far each part of the brow goes up, in millimetres from the midline.
const BROW = [[8, -4], [20, -3.2], [30, -.8], [42, 1.6], [52, 3], [60, 3.8]];
function rise(wide) {
  const next = BROW.findIndex(([at]) => at > wide);
  if (next < 1) return BROW.at(next && -1)[1];
  const [[from, low], [to, high]] = [BROW[next - 1], BROW[next]];
  return MathUtils.lerp(low, high, (wide - from) / (to - from));
}

// Returns the metadata with one more identity target, whose weight is one.
export function* applyCalm(parts, meta, identity, own) {
  return yield* applyShape(parts, meta, identity, CALM, (landmarks, eye, { mesh, points, chart }) => {
    const seam = points.filter((p, i) => abs(chartAt(chart, i)?.[0] ?? 9) < 1.3);
    // Past 13 the fill fades out towards the lips of an adult. The brows of a
    // teenager are calm in the base already.
    const teenFade = 1 - smoothstep(meta.age, 13, 18);
    const corner = max(...seam.map(p => p[0])), fill = (3 - 1.5 * smoothstep(meta.age, 4, 13)) * teenFade;
    // On the round forehead of the youngest the head of the brow lies higher.
    const lower = 1.5 * (1 - smoothstep(meta.age, 4, 7));
    // Where the lips meet at this distance from the midline.
    const level = wide => {
      let sum = 0, weights = 0;
      for (const [px, py] of seam) {
        const w = bell((abs(px) - min(wide, corner)) / mm, 1.2);
        sum += w * py;
        weights += w;
      }
      return sum / weights;
    };
    return {
      move(x, y, z, out) {
        const near = bell((abs(x) - .9 * corner) / mm, 4.5);
        if (near < .001) return out.set(0, 0, 0);
        // Fullest just inside the corner, at the seam. The nose and the chin stay,
        // and the skin above the upper lip comes along without a ridge.
        const h = (y - level(abs(x))) / mm, below = smoothstep(-h, -9, 1.5) * (1 - smoothstep(-h, 2, 11));
        return out.set(0, 0, mm * fill * below * near * smoothstep(z, landmarks.parting[2] - .034, landmarks.parting[2] - .022));
      },
      ...!meta.sex && { lay: skin => shapeBrows({}, skin, points, mesh.geometry.index, eye, wide => rise(wide) - lower * (1 - smoothstep(wide, 14, 32))) },
    };
  }, own);
}

// The same as the `settle` of a form, with its weight set.
export function* settleCalm(parts, meta, identity, own) {
  const calm = yield* applyCalm(parts, meta, identity, own);
  identity[CALM] = 1;
  return calm;
}
