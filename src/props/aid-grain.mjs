// MIT code · CC0 1.0 procedural. The grain of moulded plastic, powder-coated
// tubes and woven cloth, as normal maps that repeat.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three';

export const GRAIN = .032; // metres under one turn of the UVs
const SIZE = 256, kinds = {
  Thing_plastic: 'moulded', Thing_grip: 'moulded', Thing_rubber: 'moulded', Thing_cushion: 'moulded', Thing_pad: 'moulded', Thing_frame: 'powder', Thing_fabric: 'weave', Thing_lining: 'weave', Thing_webbing: 'weave', Thing_aluminium: 'powder',
};
// How many texels one bump covers, and the slope of its sides.
const shapes = { moulded: [1, .04], powder: [3, .011], weave: [0, .28] };

export function repeating(pixels, size, tile) {
  const map = new DataTexture(pixels, size, size, RGBAFormat);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.repeat.setScalar(GRAIN / tile);
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  map.anisotropy = 8;
  return map;
}

function bumps(kind) {
  const [reach, slope] = shapes[kind], wrap = i => (i + SIZE) % SIZE;
  let state = 1, height = Float32Array.from({ length: SIZE * SIZE }, () => (state = Math.imul(state, 48271) >>> 0) / 2 ** 32);
  if (kind === 'weave') {
    // Yarns over and under one another, 1 mm apart, none quite like the next.
    const yarns = 32, step = 2 * Math.PI * yarns / SIZE;
    height = height.map((v, i) => {
      const x = i % SIZE, y = Math.floor(i / SIZE), over = (Math.floor(x * yarns / SIZE) + Math.floor(y * yarns / SIZE)) % 2;
      return .15 * v + Math.abs(Math.sin((over ? x : y) * step / 2)) * (.8 + .2 * height[(over ? Math.floor(x * yarns / SIZE) : 97 + Math.floor(y * yarns / SIZE)) * 7]);
    });
  }
  for (let pass = 0; reach && pass < 6; pass++) {
    const from = height, [dx, dy] = pass % 2 ? [0, 1] : [1, 0];
    height = from.map((_, i) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += from[wrap(i % SIZE + k * dx) + SIZE * wrap(Math.floor(i / SIZE) + k * dy)];
      return sum / (2 * reach + 1);
    });
  }
  const tilt = (i, dx, dy) => { const x = i % SIZE, y = Math.floor(i / SIZE); return height[wrap(x - dx) + SIZE * wrap(y - dy)] - height[wrap(x + dx) + SIZE * wrap(y + dy)]; };
  let total = 0;
  for (let i = 0; i < height.length; i++) total += tilt(i, 1, 0) ** 2 + tilt(i, 0, 1) ** 2;
  const scale = slope / Math.sqrt(total / (2 * height.length)), pixels = new Uint8Array(4 * height.length);
  for (let i = 0; i < height.length; i++) {
    const x = scale * tilt(i, 1, 0), y = scale * tilt(i, 0, 1), length = Math.hypot(x, y, 1);
    pixels.set([x, y, 1].map(v => 127.5 * (v / length + 1)), 4 * i);
    pixels[4 * i + 3] = 255;
  }
  return pixels;
}

const drawn = {};
// Gives the materials of a light model their grain. Returns the textures.
export function addGrain(materials) {
  const maps = {};
  for (const m of Object.values(materials)) {
    const kind = kinds[m.name];
    if (kind) m.normalMap = maps[kind] ??= repeating(drawn[kind] ??= bumps(kind), SIZE, GRAIN);
  }
  return Object.values(maps);
}
