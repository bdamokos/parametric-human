// Sagittal outline of the helix, in ear-local millimetres. Offset its
// supporting lines by the tube radius so the tube rolls over the rim.
import { CubicBezierCurve3, MathUtils } from 'three';
import { point as v } from './kit.mjs';

const { max, min, sin, cos, sqrt } = Math, { lerp, smoothstep, degToRad, clamp } = MathUtils;

export function earPath({ surfaces, side }, { top, skin }, start, end, kind) {
  const classic = kind === 'hearing_aid_classic', implant = kind === 'cochlear_implant';
  const rim = surfaces.flatMap(({ vertices }) => vertices.filter(p =>
    side * p.x > 2 && p.y >= top - 14 && p.y <= top && p.z > -34 && p.z < 10));
  const crest = rim.reduce((a, b) => b.y > a.y ? b : a, rim[0] ?? v(side * 7, top, -8));
  const front = rim.reduce((a, b) => b.z > a.z ? b : a, rim[0] ?? v(side * 3, top - 12, 4));
  // The rays from just below the rim meet the nearest offset tangent.
  // This follows the broad curve without copying bumps in the skin mesh.
  const cy = top - 15, cz = lerp(crest.z, -9, .5);
  const lines = [];
  for (let angle = -55; angle <= 90; angle += 5) {
    const y = cos(degToRad(angle)), z = sin(degToRad(angle));
    const distance = rim.length ? max(...rim.map(p => (p.y - cy) * y + (p.z - cz) * z)) : 14;
    lines.push({ y, z, distance });
  }
  // Stay outside the spectacle temple at the crest and curl inward at
  // the root of the helix where the hook meets the front of the ear.
  const path = [start], bend = Math.atan2(start.z - cz, start.y - cy);
  const x = clamp(side * crest.x - 1.8, 3.75, 4.95);
  const gauge = classic ? 1.15 : implant ? 1.05 : .78;
  for (let i = 1; i <= 9; i++) {
    const angle = lerp(bend, degToRad(72), i / 9), y = cos(angle), z = sin(angle);
    const gap = gauge + .61 + .13 * (1 - smoothstep(i, 1, 4));
    let r = Infinity;
    for (const n of lines) {
      const along = n.y * y + n.z * z;
      if (along > 0) r = min(r, (n.distance + gap) / along);
    }
    const lateral = lerp(lerp(start.x, x, smoothstep(i, 0, 3)), side * front.x, smoothstep(i, 6, 10));
    path.push(v(lateral, cy + y * r, cz + z * r));
  }
  // Round off the corners of the measured outline.
  const raw = path.slice();
  for (let i = 1; i < path.length - 1; i++) {
    const middle = raw[i - 1].clone().lerp(raw[i + 1], .5);
    path[i] = raw[i].clone().lerp(middle, .42);
  }
  if (implant) return path;

  // Find the tragus in front of the ear canal. Turn into the concha
  // through the notch above it, from the crease along the front of the ear.
  let tragus = v(-Infinity, 21, 3);
  for (let y = 18; y <= 25; y += .5) for (let z = 1; z <= 4; z += .5) {
    const h = skin(y, z);
    if (h > tragus.x) tragus = v(h, y, z);
  }
  const a = path.at(-1), radius = (classic ? 1.05 : .55) + .57;
  const descent = new CubicBezierCurve3(a,
    v(lerp(a.x, end.x, 1 / 3), a.y - 7, a.z + 2.2),
    v(lerp(a.x, end.x, 2 / 3), max(end.y + .5, tragus.y + 2.5), tragus.z + 1.4), end);
  // Slide a ball along the lead, easing each station outward just enough
  // to clear the skin under the entire section, including the coarser LOD.
  for (let k = 1; k < 6; k++) {
    const p = descent.getPoint(k / 6);
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const depthSquared = 1 - (i * i + j * j) / 9;
      if (depthSquared < 0) continue;
      const x = skin(p.y + i * radius / 3, p.z + j * radius / 3);
      p.x = max(p.x, x + radius * sqrt(depthSquared));
    }
    path.push(p);
  }
  path.push(end);
  return path;
}
