// The cut of a garment, apart from the body it is sewn for. A fitted piece is
// taken in at the waist and closes right over left. A straight one falls from the
// chest or the hip and closes left over right. Without a choice, a female base
// wears the fitted block of the pieces that have two and a male base the straight one.
export const CUTS = Object.freeze(['fitted', 'straight']);

export function readCut({ cut } = {}) {
  if (cut !== undefined && !CUTS.includes(cut)) throw new RangeError("Expected cut 'fitted' or 'straight', not " + cut);
  return cut;
}
export const isFitted = ({ figure, options }) => (options?.cut ?? (figure.meta.family === 'female' ? 'fitted' : 'straight')) === 'fitted';
/** How far a chosen cut goes beyond the block: 1 fitted, -1 straight, 0 when nobody chose. */
export const shaping = ({ options }) => options?.cut ? options.cut === 'fitted' ? 1 : -1 : 0;

/**
 * Let out a ring round a straight dress until it lies on the line from the chest to
 * the hip. `points` is the skin, `arm` tells whose vertices to leave out and `drop`
 * how far the ring is below the waist. Bodice and skirt cut the same ring at the
 * waist, so both arrive at the same seam.
 */
export function letOut(ring, points, arm, belt, drop = 0) {
  const share = Math.max(0, .16 - drop) / .35;
  const chest = { side: 0, front: -Infinity, back: Infinity }, hip = { ...chest };
  for (let i = 0; i < points.length / 3; i++) {
    const h = points[3 * i + 1] - belt, zone = h > .15 && h < .23 ? chest : h < -.10 && h > -.22 ? hip : null;
    if (!zone || arm(i)) continue;
    zone.side = Math.max(zone.side, Math.abs(points[3 * i]));
    zone.front = Math.max(zone.front, points[3 * i + 2]);
    zone.back = Math.min(zone.back, points[3 * i + 2]);
  }
  const line = (key, ease) => hip[key] + share * (chest[key] - hip[key]) + ease, zs = ring.map(({ p }) => p.z), front = Math.max(...zs), back = Math.min(...zs);
  const wide = Math.max(1, line('side', .014) / Math.max(...ring.map(({ p }) => Math.abs(p.x)))), middle = .5 * (front + back);
  const [ahead, behind] = [Math.max(front, line('front', .010)) - middle, middle - Math.min(back, line('back', -.010))].map(v => v / (.5 * (front - back)));
  for (const { p } of ring) {
    p.x *= wide;
    p.z = middle + (p.z - middle) * (p.z > middle ? ahead : behind);
  }
}
