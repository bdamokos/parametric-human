import { MathUtils } from 'three';

const { sin, cos, PI } = Math;
const { smoothstep } = MathUtils;
const bell = x => Math.exp(-x * x);
export const band = .042;

// The jersey feeds into a shorter rib. Release the extra width just
// above the seam, with a low roll on one hip and a longer diagonal on
// the other. The band itself stays under tension.
export function blouse(a, gap, folds, pull, t) {
  const h = gap - band, side = sin(a);
  const ease = smoothstep(h, -.003, .019);
  const high = .023 + .009 * sin(3 * a + .7) - .005 * sin(5 * a);
  const roll = (.007 + .0036 * folds) * bell((h - high) / .020);
  const bias = h - .034 + .035 * side - .009 * cos(2 * a);
  const drag = (.0058 * bell(bias / .014) - .0032 * bell((bias - .018) / .012))
    * bell((a + .36) / .71);
  const pinch = h - .028 - .020 * sin(3 * a - .7);
  const tuck = .0052 * bell(pinch / .013) * bell((a - .83) / .44);
  return ease * (pull + (roll + drag + tuck) * (1 - .69 * side ** 6) * smoothstep(t, 0, .28));
}

// Keep the gauge change on the same continuous surface. Only the rib
// face needs three or four samples per wale. The last courses roll under
// the hem and go back to the wider spacing of the body.
export function hoodieHem({ main, trim, stripe, level, simple }, fit, stitch, sew) {
  const { length, rim } = fit, fine = !simple && !level;
  const cols = fine ? 104 : 56, samples = fine ? 4 : 3;
  let prev = rim;
  function course(h, dye, lift = 0, rib = 0) {
    const count = rib ? cols * 2 * samples : cols;
    const row = [];
    for (let i = 0; i < count; i++) {
      const a = 2 * PI * i / count - PI;
      const wale = rib * cos(2 * PI * i / samples);
      const color = rib ? dye.clone().multiplyScalar(1 + .083 * wale) : dye;
      const id = stitch({ a, d: length - h, lift: lift + .00029 * wale }, color);
      row.push({ a, id });
    }
    sew(prev, row);
    prev = row;
  }
  const steps = Math.ceil((length - band - .013) / (fine ? .007 : .012));
  for (let i = 1; i <= steps; i++) course(length - i * (length - band - .013) / steps, main);
  course(band + .008, main);
  course(band + .004, main, .0006);
  course(band + .0016, main.clone().multiplyScalar(.93));
  course(band, stripe ?? trim.clone().multiplyScalar(.67), -.0006);
  if (stripe) course(band - .0022, stripe, .0004);
  course(band - .0025, trim, .0006, .48);
  course(band - .005, trim, .0011, 1);
  course(.021, trim, .0014, 1);
  course(.004, trim, .001, 1);
  course(.0013, trim, .0008, .53);
  course(0, trim, -.0002);
  const inside = trim.clone().multiplyScalar(.69);
  course(.0003, inside, -.0015);
  course(.002, inside, -.0026);
  course(.010, inside, -.003);
}
