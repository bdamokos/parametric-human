import { Color } from 'three';
import { bow as tie } from '../shared/bow.mjs';
import { shade } from './coat-details.mjs';
import { black } from './dinner-lapel.mjs';

const { sin, cos, PI } = Math;

// A covered button has a domed face and all the gathers underneath.
// The much smaller shirt stud has a polished bezel and an onyx inset.
const dome = [[.2, -.56], [.2, .08], [.65, .09], [.87, .16], [.96, .24],
  [1, .34], [.98, .43], [.91, .53], [.76, .63], [.56, .71], [.30, .77], [.001, .79]];
const stud = [[.28, -.69], [.28, .03], [.92, .08], [1, .18], [1, .41],
  [.94, .49], [.84, .49], [.81, .46], [.73, .5], [.001, .54]];
const silver = new Color('#c7c4be'), onyx = new Color('#161519');

// A circular scrap of satin is stretched over the crown. Work back
// from its centre, allowing enough cloth to pull round the metal die.
const span = [.001];
for (let i = dome.length - 2; i >= 0; i--) {
  const [r, h] = dome[i], [outer, depth] = dome[i + 1];
  span.unshift(span[0] + Math.hypot(r - outer, h - depth));
}

export function shank({ grid, level, simple }, surface, radius, stone = false) {
  const centre = surface(0, 0, 0);
  const right = surface(radius, 0, 0).sub(surface(-radius, 0, 0)).normalize();
  const up = surface(0, radius, 0).sub(surface(0, -radius, 0)).projectOnPlane(right).normalize();
  const normal = right.clone().cross(up);
  if (normal.dot(surface(0, 0, .002).sub(centre)) < 0) normal.negate();
  const profile = stone ? stud : dome, rows = profile.length - 1;
  const row = v => Math.round(v * rows);
  const grain = (u, v) => {
    const r = radius * span[row(v)], angle = 2 * PI * u + .61;
    return [r * cos(angle), r * sin(angle)];
  };
  grid(level || simple ? 12 : radius > .008 ? 32 : 18, rows, (u, v) => {
    const [r, h] = profile[row(v)], angle = 2 * PI * u;
    const gather = !stone && row(v) >= 2 && row(v) <= 4 ? .018 * sin(7 * angle) : 0;
    return centre.clone().addScaledVector(right, radius * r * cos(angle))
      .addScaledVector(up, radius * r * sin(angle)).addScaledVector(normal, radius * (h + gather));
  }, (_, v) => stone ? row(v) < 7 ? silver : onyx : shade(black, .43 + .94 * sin(.64 * PI * v)),
  stone ? { metalness: (_, v) => row(v) < 7 ? .79 : .14 } : { grain });
}

export function bow(context, collar) {
  return tie(context, collar, light => shade(black, light));
}
