import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat } from 'three';
import { later, pixels } from '../shared/pixels.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { IOR } from './anatomy.mjs';

const { cos, sin, sqrt, abs, max, min, PI, floor } = Math;

// The cornea focuses a lamp into a bright patch on the far side of the iris.
// Trace that once from the closed form: for each height of the lamp, send
// light through the dome and count where it lands. Values are relative to the
// same lamp shining straight down on a bare surface.
export const TILES = 16, WIDTH = 48, HEIGHT = 24, LOWEST = -.35;
const RINGS = 110, TURNS = 180;

export const causticMap = shape => finish(tracedLight(shape));
export function* tracedLight(shape) {
  const texture = new DataTexture(null, WIDTH, HEIGHT * (TILES + 1), RedFormat, HalfFloatType), { userData, image } = texture;
  yield* pixels(userData, () => traced(shape), 'table');
  later(image, () => Uint16Array.from(userData.table, v => DataUtils.toHalfFloat(v)));
  texture.name = 'Iris light';
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
function* traced(shape) {
  const { reach, irisAngle, iris, radius } = shape, end = 1.02 * irisAngle;
  const table = new Float32Array(WIDTH * HEIGHT * (TILES + 1)), area = (2 * iris.radius / WIDTH) * (iris.radius / HEIGHT);
  for (let tile = 0; tile < TILES; tile++) {
    yield;
    const lz = LOWEST + (1 - LOWEST) * tile / (TILES - 1), lx = sqrt(max(0, 1 - lz * lz)), first = tile * WIDTH * HEIGHT;
    for (let i = 0; i < RINGS; i++) {
      const a = end * (i + .5) / RINGS, c = cos(a), s = sin(a), r = reach(c), h = 1e-4;
      const slope = (reach(cos(a + h)) - reach(cos(a - h))) / (2 * h), size = sqrt(r * r + slope * slope);
      // Outward normal in the meridian plane, and the patch it stands on.
      const ns = (r * s - slope * c) / size, nz = (r * c + slope * s) / size;
      const patch = r * s * size * (end / RINGS) * (PI / TURNS);
      for (let j = 0; j < TURNS; j++) {
        const b = PI * (j + .5) / TURNS, x = cos(b), y = sin(b), nx = ns * x, ny = ns * y;
        const facing = nx * lx + nz * lz;
        if (facing <= .01) continue;
        const inner = sqrt(1 - (1 - facing * facing) / IOR ** 2), k = inner - facing / IOR;
        const dx = -lx / IOR - k * nx, dy = -k * ny, dz = -lz / IOR - k * nz;
        if (dz > -.05) continue;
        let px = r * s * x, py = r * s * y, pz = r * c, t = 0;
        for (let step = 0; step < 3; step++) {
          const qx = px + t * dx, qy = py + t * dy;
          t = (iris.depth - iris.fall * (qx * qx + qy * qy) / iris.radius ** 2 - pz) / dz;
        }
        px = (px + t * dx) / iris.radius;
        py = abs(py + t * dy) / iris.radius;
        if (px * px + py * py > 1.05) continue;
        const rs = (facing - IOR * inner) / (facing + IOR * inner), rp = (inner - IOR * facing) / (inner + IOR * facing);
        const flux = patch * facing * (1 - .5 * (rs * rs + rp * rp)) / area;
        const u = (.5 + .5 * px) * WIDTH - .5, v = py * HEIGHT - .5, i0 = floor(u), j0 = floor(v), fu = u - i0, fv = v - j0;
        for (const [di, dj, w] of [[0, 0, (1 - fu) * (1 - fv)], [1, 0, fu * (1 - fv)], [0, 1, (1 - fu) * fv], [1, 1, fu * fv]]) {
          const col = i0 + di, row = j0 + dj < 0 ? 0 : j0 + dj;
          if (col >= 0 && col < WIDTH && row < HEIGHT) table[first + row * WIDTH + col] += w * flux;
        }
      }
    }
  }
  yield;
  // Tidy the counting noise, and carry the rim values past the edge of the disc.
  const inside = (i, j) => ((i + .5) / WIDTH * 2 - 1) ** 2 + ((j + .5) / HEIGHT) ** 2 < 1;
  for (let pass = 0; pass < 2; pass++) for (let tile = 0; tile < TILES; tile++) {
    const first = tile * WIDTH * HEIGHT, source = table.slice(first, first + WIDTH * HEIGHT);
    for (let j = 0; j < HEIGHT; j++) for (let i = 0; i < WIDTH; i++) {
      let sum = 0, weight = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = abs(j + dj + .5) - .5;
        if (a < 0 || a >= WIDTH || b >= HEIGHT || !inside(a, b)) continue;
        const w = (di ? 1 : 2) * (dj ? 1 : 2);
        sum += w * source[b * WIDTH + a];
        weight += w;
      }
      if (weight) table[first + j * WIDTH + i] = sum / weight;
    }
  }
  yield;
  // Even light from all round: the mean over the sky, by distance from the pupil.
  const last = TILES * WIDTH * HEIGHT;
  for (let i = 0; i < WIDTH; i++) {
    const rho = min(.97, (i + .5) / WIDTH);
    let sum = 0;
    for (let tile = 0; tile < TILES; tile++) for (let k = 0; k < 16; k++) {
      const b = PI * (k + .5) / 16, x = floor((.5 + .5 * rho * cos(b)) * WIDTH), y = floor(rho * sin(b) * HEIGHT);
      sum += table[(tile * HEIGHT + y) * WIDTH + x] / 16;
    }
    const share = 2 * sum * (1 - LOWEST) / TILES;
    for (let j = 0; j < HEIGHT; j++) table[last + j * WIDTH + i] = share;
  }
  return table;
}
