// Small woven, knitted and moulded surfaces, drawn from rules. Each repeats and
// has relief for a bump map or tones for a colour map.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';

const { PI, sin, cos, abs, floor, max, min, hypot } = Math, tau = 2 * PI;
const hash = (x, y) => { const v = sin(x * 127.1 + y * 311.7) * 43758.5453; return v - floor(v); };

function texture(size, tone, sRGB = false) {
  const data = new Uint8Array(4 * size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = tone(x / size, y / size, x, y), k = 4 * (y * size + x);
    data[k] = data[k + 1] = data[k + 2] = 255 * min(1, max(0, v));
    data[k + 3] = 255;
  }
  const map = new DataTexture(data, size, size);
  Object.assign(map, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
  if (sRGB) map.colorSpace = SRGBColorSpace;
  return map;
}

export const fabrics = {
  // Fine jersey over foam.
  jersey: () => texture(64, (x, y, i, j) => .5 + .28 * sin(tau * 8 * x) * (.6 + .4 * cos(tau * 8 * y + (floor(8 * x) % 2) * PI)) + .16 * (hash(i, j) - .5)),
  // Webbing with ribs along the strap.
  webbing: () => texture(64, (x, y) => .5 + .3 * sin(tau * 8 * x) + .2 * sin(tau * 16 * y + PI * floor(8 * x))),
  // The loop side of a hook-and-loop strap.
  loops: () => texture(128, (x, y, i, j) => .3 + .4 * hash(i, j) + .3 * hash(floor(i / 3), floor(j / 3) + 71)),
  // Open mesh with round holes.
  mesh: () => texture(64, (x, y) => {
    const u = 4 * x, v = 4 * y, near = (a, b) => hypot(u - a - 2 * Math.round((u - a) / 2), v - b - 2 * Math.round((v - b) / 2));
    return min(1, max(0, 2.4 * (min(near(0, 0), near(1, 1)) - .34)));
  }),
  // Spun-bonded web, pressed with small oval points.
  nonwoven: () => texture(128, (x, y, i, j) => {
    const u = 8 * x, v = 8 * y, a = u - Math.round(u), b = v - Math.round(v), c = u - .5 - Math.round(u - .5), d = v - .5 - Math.round(v - .5);
    const dot = max(1 - hypot(a / .3, b / .18), 1 - hypot(c / .18, d / .3), 0);
    return .72 - .55 * min(1, 2 * dot) + .16 * (hash(i, j) - .5) + .1 * (hash(floor((i + j) / 2), floor((i - j) / 5)) - .5);
  }),
  // Carbon cloth in a two by two twill, in tones for a colour map.
  twill: () => texture(64, (x, y) => {
    const u = 8 * x, v = 8 * y, over = ((floor(u) + floor(v)) % 4 + 4) % 4 < 2, across = over ? v - floor(v) : u - floor(u);
    return (over ? .92 : .5) * (.72 + .28 * sin(PI * across)) + .05 * sin(tau * 6 * across);
  }, true),
  // Ribs that run up a sock.
  rib: () => texture(64, (x, y) => .5 + .4 * sin(tau * 8 * x) + .1 * abs(sin(tau * 12 * y))),
};
