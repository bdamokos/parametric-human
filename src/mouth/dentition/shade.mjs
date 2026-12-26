// The dark between crowded teeth and towards the corners of the mouth.
import { Vector3 } from 'three';
import { smooth } from './gums.mjs';

const REACH = .003;

// How much of the light on a point the neighbours of its crown keep off, from 0 to 1.
function covered(p, n, crowns, points) {
  let most = 0;
  for (const { first, count } of crowns) for (let j = first; j < first + count; j += 3) {
    const x = points[3 * j] - p.x, y = points[3 * j + 1] - p.y, z = points[3 * j + 2] - p.z, far = Math.hypot(x, y, z);
    if (far < REACH && far > 1e-6) most = Math.max(most, (1 - far / REACH) * Math.min(1, .35 + Math.max(0, (x * n.x + y * n.y + z * n.z) / far)));
  }
  return most;
}

/**
 * How near each vertex of the teeth is to the margin of the gums, 1 where they
 * touch. `margin` lists the vertices of the margin in `gums`.
 */
export function nearGums(crowns, points, gums, margin, reach = .0011) {
  const near = new Float32Array(points.length / 3);
  for (const { first, count, centre, width, height } of crowns) {
    const far = (width + height) ** 2, own = margin.filter(j => (gums[3 * j] - centre.x) ** 2 + (gums[3 * j + 1] - centre.y) ** 2 + (gums[3 * j + 2] - centre.z) ** 2 < far);
    for (let i = first; i < first + count; i++) {
      let least = reach;
      for (const j of own) least = Math.min(least, Math.hypot(points[3 * i] - gums[3 * j], points[3 * i + 1] - gums[3 * j + 1], points[3 * i + 2] - gums[3 * j + 2]));
      near[i] = (1 - least / reach) ** 1.5;
    }
  }
  return near;
}

/**
 * One factor for each vertex of the teeth. The colours of the base already hold
 * the shade between neighbours of the even row `before`, so only what the places
 * in `after` add counts.
 */
export function shadeOf(crowns, before, after, gone) {
  const shade = new Float32Array(before.length / 3).fill(1), p = new Vector3(), n = new Vector3();
  crowns.forEach(crown => {
    if (gone.has(crown.number)) return;
    const row = crowns.filter(other => other.jaw === crown.jaw && other !== crown && !gone.has(other.number) && other.centre.distanceTo(crown.centre) < .5 * (crown.width + other.width) + .003);
    // The cheeks stand closer to each tooth further back.
    const corner = 1 - .45 * smooth(1.4, 5.5, crown.number % 10);
    for (let i = crown.first; i < crown.first + crown.count; i++) {
      const added = [after, before].map(points => {
        p.fromArray(points, 3 * i);
        n.copy(crown.out);
        return covered(p, n, row, points);
      });
      shade[i] = corner * (1 - .95 * Math.max(0, added[0] - added[1]));
    }
  });
  return shade;
}
