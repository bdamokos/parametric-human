import { pixels } from '../shared/pixels.mjs';
import { finish as settle, rows } from '../shared/pose-grid.mjs';
import { grain, noise } from './materials-grain.mjs';

// The pattern covers 64 mm. "depth" is its black-to-white relief in mm.
// Sheen is the contribution of the soft surface fibres at grazing angles.
export const fabrics = {
  cotton: { ends: 152, picks: 132, depth: .14, rough: .85, sheen: .104, specular: .29 },
  crepe: { ends: 84, picks: 76, depth: .254, rough: .81, sheen: .095, specular: .29,
    crimp: .68, slub: .113, fuzz: .043, fibres: 1200, sheenRoughness: .68 },
  poplin: { ends: 192, picks: 116, depth: .096, rough: .74, sheen: .09, specular: .35, crimp: .7 },
  oxford: { ends: 84, picks: 108, depth: .183, rough: .76, sheen: .108, specular: .33,
    slub: .078, fibres: 780, fuzz: .033, sheenRoughness: .69 },
  linen: { ends: 88, picks: 80, depth: .29, rough: .81, sheen: .13, specular: .32, slub: .113 },
  canvas: { ends: 80, picks: 72, depth: .31, rough: .89, sheen: .068, specular: .25, slub: .078 },
  twill: { ends: 116, picks: 104, repeat: 4, floats: 2, depth: .21, rough: .8, sheen: .102, specular: .32 },
  denim: { ends: 104, picks: 80, repeat: 4, floats: 3, depth: .31, rough: .86, sheen: .082,
    specular: .27, slub: .113, fibres: 850, fuzz: .053 },
  wool: { ends: 116, picks: 100, repeat: 4, floats: 2, depth: .235, rough: .83, sheen: .191,
    specular: .28, crimp: .67, fibres: 3600, fuzz: .061 },
  hopsack: { ends: 112, picks: 104, depth: .297, rough: .768, sheen: .116, crimp: .97,
    specular: .27, slub: .132, fibres: 3300, fuzz: .042, sheenRoughness: .64 },
  cashmere: { ends: 36, picks: 48, knit: true, depth: .426, rough: .879, sheen: .207,
    specular: .24, crimp: .85, fibres: 11300, fuzz: .056, sheenRoughness: .73 },
  tweed: { ends: 96, picks: 80, repeat: 4, floats: 2, depth: .245, rough: .87, sheen: .175,
    specular: .25, slub: .125, fibres: 5200, fuzz: .077 },
  melton: { ends: 92, picks: 84, repeat: 4, floats: 2, depth: .24, rough: .9, sheen: .229,
    specular: .24, crimp: .28, slub: .061, fibres: 10800, fuzz: .094 },
  knit: { ends: 28, picks: 38, knit: true, depth: .53, rough: .88, sheen: .172,
    specular: .28, fibres: 3300, fuzz: .046 },
  rib: { ends: 32, picks: 46, knit: true, depth: .54, rough: .865, sheen: .17,
    specular: .29, fibres: 2900, fuzz: .048 },
  pique: { ends: 50, picks: 60, knit: true, depth: .4, rough: .84, sheen: .119, specular: .29 },
  fleece: { ends: 62, picks: 76, knit: true, depth: .33, rough: .91, sheen: .201,
    specular: .21, crimp: .57, fibres: 8300, fuzz: .087 },
  satin: { ends: 190, picks: 135, repeat: 5, floats: 4, depth: .086, rough: .526, sheen: .144,
    specular: .38, anisotropy: .51, crimp: .69, slub: .032, fuzz: .026 },
  nylon: { ends: 168, picks: 140, depth: .108, rough: .532, sheen: .062, specular: .56,
    crimp: .68, slub: .024, fuzz: .021 },
  leather: { ends: 76, picks: 69, depth: .183, rough: .505, sheen: .018, specular: .61, fuzz: .028 },
  calfskin: { ends: 108, picks: 89, depth: .14, rough: .416, sheen: .015, specular: .66, fuzz: .024 },
  suede: { depth: .194, rough: .856, sheen: .272, specular: .32, fibres: 7300, fuzz: .088 },
};

const { cos, floor, PI, sin, sqrt } = Math;

// Loose ends, brushed nap, and little coloured neps in carded wool.
// Deposit tapered fibres bilinearly across texels, wrapping at both seams.
function* finish(name, count, random, surface, albedo, size) {
  const mask = size - 1, resolution = size / 512;
  const wool = ['tweed', 'melton', 'wool', 'cashmere', 'hopsack'].includes(name);
  for (let i = 0; i < count; i++) {
    if (i % 2048 === 2047) yield;
    const fleck = wool && random() < (name === 'tweed' ? .113 : .036);
    let x = size * random(), y = size * random();
    const length = resolution * ((fleck ? 3 : 5) + floor(random() * (fleck ? 6 : 12)));
    const direction = name === 'suede' || name === 'denim' ? PI / 2 + (random() - .5) * .81 : random() * PI;
    const dx = cos(direction), dy = sin(direction), curve = (random() - .5) * .26;
    const dye = (random() - .46) * (fleck ? 174 : 44);
    const tint = fleck ? (random() - .5) * 78 : 0;
    for (let step = 0; step < length; step++) {
      const t = (step + .5) / length, amount = 4 * t * (1 - t);
      const ix = floor(x), iy = floor(y), fx = x - ix, fy = y - iy;
      for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
        const weight = amount * (j ? fy : 1 - fy) * (k ? fx : 1 - fx);
        const p = ((iy + j & mask) * size + (ix + k & mask)) * 4;
        surface[p] += weight * (fleck ? 66 : 33);
        albedo[p] += weight * (dye + tint);
        albedo[p + 1] += weight * dye;
        albedo[p + 2] += weight * (dye - tint);
        if (fleck) {
          // A nep catches several adjacent fibres along its path.
          const q = ((iy + j + 1 & mask) * size + (ix + k & mask)) * 4;
          albedo[q] += .72 * weight * (dye + tint);
          albedo[q + 1] += .72 * weight * dye;
          albedo[q + 2] += .72 * weight * (dye - tint);
        }
      }
      x += dx - (t - .5) * curve * dy;
      y += dy + (t - .5) * curve * dx;
    }
  }
}

function* generate(name, size = 512) {
  const mask = size - 1;
  const spec = fabrics[name], { fuzz = .038, fibres = 0, depth, rough } = spec;
  let seed = 3921;
  for (const c of name) seed = Math.imul(seed, 31) + c.charCodeAt(0);
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const sample = grain(name, spec, random), drift = noise(random, 11), nap = noise(random, 83);
  const pixels = new Uint8ClampedArray(4 * size * size);
  const normal = new Uint8ClampedArray(pixels.length), surface = new Uint8ClampedArray(pixels.length);
  const out = { height: 0, shade: 0, tint: 0, angle: -.25 };
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const p = j * size + i, k = 4 * p, u = (i + .5) / size, v = (j + .5) / size;
      sample(u, v, out);
      const dye = drift(u, v), grain = nap(u, v), fibre = 2 * random() - 1;
      const variation = fuzz * (grain + .81 * fibre * (512 / size));
      const shade = out.shade + variation + (.012 + .56 * fuzz) * dye;
      pixels[k] = (shade + out.tint) * 255;
      pixels[k + 1] = shade * 255;
      pixels[k + 2] = (shade - out.tint) * 255;
      pixels[k + 3] = 255;
      surface[k] = (out.height + 1.18 * variation) * 255;
      surface[k + 1] = (rough - .151 * (out.height - .5) + .043 * grain + .036 * dye + .024 * fibre) * 255;
      // B carries the local yarn angle for the studio's loose fibres.
      // The quarter-turn bias keeps the two directions away from the seam.
      surface[k + 2] = (out.angle + .25) * 255;
      surface[k + 3] = 255;
    }
  }, 4 * size);
  yield* finish(name, fibres, random, surface, pixels, size);
  yield;
  // R = height, G = absolute roughness. The tangent normal uses a wrapped
  // central difference in millimetres. PNG rows increase *downwards*, so
  // encode +Y towards the preceding row and reverse it for Three's raw UVs.
  const scale = depth * size / (2 * 64 * 255);
  const height = (i, j) => surface[((j & mask) * size + (i & mask)) * 4];
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const p = j * size + i, k = 4 * p;
      const x = scale * (height(i - 1, j) - height(i + 1, j));
      const y = scale * (height(i, j + 1) - height(i, j - 1));
      const n = 127.5 / sqrt(1 + x * x + y * y);
      normal[k] = 127.5 + n * x;
      normal[k + 1] = 127.5 + n * y;
      normal[k + 2] = 127.5 + n;
      normal[k + 3] = 255;
    }
  });
  return { size, albedo: new Uint8Array(pixels.buffer), normal: new Uint8Array(normal.buffer),
    surface: new Uint8Array(surface.buffer) };
}

// The still capture samples the same 64 mm cloth at 16 texels/mm.
export const studioSwatch = name => settle(generate(name, 1024));

// Six swatches of 3 MiB cover two typical outfits.
const swatches = new Map();
export function* weaving(name) {
  let tile = swatches.get(name), made;
  if (!tile) {
    tile = { size: 512 };
    for (const kind of ['albedo', 'normal', 'surface']) yield* pixels(tile, function* () { return (made ??= yield* generate(name))[kind]; }, kind);
  }
  swatches.delete(name);
  swatches.set(name, tile);
  if (swatches.size > 6) swatches.delete(swatches.keys().next().value);
  return tile;
}
export const swatch = name => settle(weaving(name));
