import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { neckline } from './shirt-collars.mjs';

const { sin, cos, PI } = Math;

// Knit up from the shoulder seam and turn the fabric over itself.
// The front dips under the jaw. Wide ribs run around the turn too.
export function foldedNeck(ctx) {
  const { grid, level, neck, main, trim } = ctx;
  const at = neckline(ctx), ribs = level ? 40 : 64;
  const room = worldPoint(ctx.figure.bones.head).y - neck.y;
  const drop = MathUtils.clamp(.132 - room, .009, .042);
  const hem = trim.clone().multiplyScalar(.69);
  const rows = [
    [.010, .68, -.018], [.010, .79, -.014], [.011, 1, -.008],
    [.012, 1, -.004], [.010, .96, .001], [.009, .92, .012],
    [.009, .88, .028], [.008, .86, .039], [.005, .84, .043],
    [.001, .84, .044], [-.003, .85, .041], [-.004, .90, .034],
    [-.005, 1, .013],
  ];
  grid(2 * ribs, rows.length - 1, (u, v) => {
    const a = (2 * u - 1) * PI, j = Math.round(v * (rows.length - 1));
    const [rise, amount, h] = rows[j];
    const q = at(a, .013, .001);
    const front = cos(a);
    const radius = Math.max(.065, Math.hypot(q.x, q.z - neck.z - .018));
    const r = MathUtils.clamp(radius, .067, .079) + rise + .0007 * Math.cos(2 * PI * ribs * u);
    const p = new Vector3(r * sin(a), neck.y + h + .013 - front * .014
        - drop * MathUtils.smoothstep(front, .05, .91) * (.93 + h * 2),
      neck.z + .022 + h * .21 + (r + .004) * front);
    return q.lerp(p, amount);
  }, (u, v) => {
    const row = Math.round(v * (rows.length - 1));
    if (row === 0 || row === 12) return hem;
    const shade = row <= 2 || row >= 10 ? trim : main;
    return shade.clone().multiplyScalar(1 + .055 * cos(2 * PI * ribs * u));
  });
}
