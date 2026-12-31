import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, RepeatWrapping } from 'three';
import { pixels } from '../shared/pixels.mjs';
import { finish, rows } from '../shared/pose-grid.mjs';

const { smoothstep, lerp, clamp } = MathUtils;
const { PI, sin, cos, exp, abs, min, max, floor, hypot, atan2, sqrt } = Math;

function randomSource(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Every eye reads the same two maps. The last figure to let go frees them on
// the graphics card. The pixels of the last few wait for the next figure, since
// drawing them takes longer than fitting the eyes.
const held = new Map(), KEPT = 4;
export function* holdTexture(build) {
  if (!held.has(build)) {
    const texture = yield* build();
    // Another figure may have drawn it in the meantime.
    if (!held.has(build)) held.set(build, { texture, users: 0 });
  }
  const entry = held.get(build);
  entry.users++;
  return {
    texture: entry.texture,
    dispose() {
      if (--entry.users) return;
      entry.texture.dispose();
      held.delete(build);
      held.set(build, entry);
      const idle = [...held].filter(([, { users }]) => !users);
      for (const [old] of idle.slice(0, -KEPT)) held.delete(old);
    },
  };
}

// Melanin sits in front of a pale scattering stroma, so an iris is never as
// bright or as pure as a paint swatch. Keep the hue of the recipe and bring
// its luminance and its saturation into the measured range.
const DEFAULT = [.13, .07, .035];
export function irisTone(hex) {
  const c = hex ? new Color(hex) : new Color(...DEFAULT);
  const light = .2126 * c.r + .7152 * c.g + .0722 * c.b, top = max(c.r, c.g, c.b, 1e-4);
  const warm = smoothstep((c.r - c.b) / top, 0, .5), saturation = (top - min(c.r, c.g, c.b)) / top;
  const limit = lerp(.46, .8, warm), pure = limit * (1 - exp(-saturation / limit * 1.25)) / max(saturation, 1e-4);
  for (const key of ['r', 'g', 'b']) c[key] = top - min(1, pure) * (top - c[key]);
  const level = .17 * (1 - exp(-max(light, .004) / .17)) / (.2126 * c.r + .7152 * c.g + .0722 * c.b);
  for (const key of ['r', 'g', 'b']) c[key] = max(.0003, level * c[key]);
  return c;
}

// Pigment round the pupil and in the freckles: brown in a light eye, a warmer
// shade of the same brown in a dark one.
export function pigmentTone(tone) {
  const light = .2126 * tone.r + .7152 * tone.g + .0722 * tone.b;
  return new Color(.115, .066, .030).lerp(new Color(tone.r * .95, tone.g * .78, tone.b * .55), 1 - smoothstep(light, .05, .11));
}

function tiled(frequency, random) {
  const values = Array.from({ length: frequency }, () => 2 * random() - 1);
  return u => {
    const x = (u - floor(u)) * frequency, i = floor(x);
    return lerp(values[i % frequency], values[(i + 1) % frequency], smoothstep(x - i, 0, 1));
  };
}

// The iris in polar coordinates: angle across, pupil edge to root upwards, so
// the tissue compresses as the pupil opens. Every size draws the same fibres.
export const stroma = (width, height) => finish(drawnStroma(width, height));
function* drawnStroma(width, height) {
  const size = width * height, random = randomSource(90217);
  const sector = tiled(11, random), fan = tiled(47, random), zigzag = tiled(71, random), fine = tiled(211, random);
  const collar = u => .27 + .035 * sector(u) + .028 * zigzag(u) + .008 * fine(u);

  // Two sheets of fibres. Each later fibre lies over the earlier ones. The
  // sphincter round the pupil is fine and straight, the outer zone woven.
  function* sheet(count, spread, wander) {
    const light = new Float32Array(size).fill(.36), relief = new Float32Array(size);
    for (let k = 0; k < count; k++) {
      if (k % 64 === 63) yield;
      const start = random(), tone = .38 + .46 * random() ** 1.3, inner = random() < .42, edge = collar(start);
      const half = spread * (inner ? .55 : 1) * (.45 + .95 * random() ** 1.6), from = inner ? 0 : edge - .03, to = inner ? edge + .03 : 1.02;
      const a = random(), b = random(), c = 6.3 * random(), d = 6.3 * random();
      const lean = wander * (a - .5) * (inner ? .3 : 1), wave = wander * (inner ? .06 : .2), pitch = PI * (1 + 2 * b), depth = .35 * k / count;
      for (let y = max(0, floor(from * height)); y < min(height, to * height); y++) {
        const s = ((y + .5) / height - from) / (to - from), taper = smoothstep(s, 0, .06);
        const u = start + lean * s + wave * sin(pitch * s + c) * (.3 + s) + .0003 * sin(15 * s + d);
        const w = half * (.7 + .5 * sin(PI * min(1, s * 1.1))) * width + .35 * width / 1024, x0 = u * width, row = y * width;
        for (let x = Math.ceil(x0 - w); x <= x0 + w; x++) {
          const e = (x - x0) / w, round = 1 - e * e, i = row + (x + width) % width, cover = min(1, round * 1.6) * taper;
          light[i] += cover * (tone * (.6 + .4 * round) - light[i]);
          relief[i] += cover * (depth + .65 * round - relief[i]);
        }
      }
    }
    return { light, relief };
  }
  const deep = yield* sheet(500, .0036, .04), front = yield* sheet(2300, .0014, .024);

  // Crypts: lens-shaped gaps between the bundles, mostly by the collarette.
  const shift = new Float32Array(size), gap = new Float32Array(size);
  for (let k = 0; k < 60; k++) {
    const u0 = random(), root = k > 26, t0 = root ? .84 + .1 * random() : collar(u0) + .05 + .15 * random() ** 1.5;
    const long = root ? .02 + .02 * random() : .035 + .08 * random() ** 1.5, wide = root ? .0016 + .0014 * random() : .003 + .006 * random() ** 1.7;
    const lean = (random() - .5) * .012, deepest = root ? .45 : .4 + .5 * random();
    for (let y = max(0, floor((t0 - long) * height)); y < min(height, (t0 + long) * height); y++) {
      const s = ((y + .5) / height - t0) / long, a = wide * max(0, 1 - s * s) ** .7, centre = u0 + lean * s;
      for (let x = Math.ceil((centre - 3 * a) * width); x <= (centre + 3 * a) * width; x++) {
        const du = x / width - centre, i = y * width + ((x % width) + width) % width, m = abs(du);
        gap[i] = max(gap[i], deepest * (1 - smoothstep(m, .3 * a, 1.1 * a)));
        shift[i] = Math.sign(du) * (m < a ? .3 * m : .3 * a + 1.35 * (m - a)) - du;
      }
    }
  }
  yield;
  const column = f => Float32Array.from({ length: width }, (_, x) => f(x / width));
  const edges = column(collar), wide = column(u => sector(u + .31)), group = column(fan), scallop = column(fine);
  // Arcs where the stroma folds as the pupil opens.
  const folds = [.52, .63, .73, .83].map((at, k) => ({
    at: column(u => at + .014 * sector(u + .13 * k) + .006 * fan(u + .37 * k)),
    share: column(u => smoothstep(sector(u * 2 + .21 * k) + .55 * fan(u + .6 * k), -.35, .5)),
  }));
  const light = new Float32Array(size), relief = new Float32Array(size), brown = new Float32Array(size);
  yield* rows(height, y => {
    const t = (y + .5) / height, pupillary = exp(-(((t - .02) / .24) ** 2));
    for (let x = 0; x < width; x++) {
      const i = y * width + x, j = y * width + ((Math.round(x + shift[i] * width) % width) + width) % width;
      const open = gap[i], rise = (t - edges[x]) / .03, ridge = exp(-rise * rise), inside = 1 - smoothstep(rise, -.7, .7);
      let fold = 0;
      for (let k = 0; k < 4; k++) {
        const d = (t - folds[k].at[x]) / .012;
        if (d * d < 9) fold += exp(-d * d) * folds[k].share[x];
      }
      let value = front.light[j] + open * (.4 * deep.light[i] - front.light[j]);
      value *= (1 + .14 * wide[x] + .09 * group[x]) * (1 - .2 * fold) * (1 - .14 * inside);
      // The stroma is thickest and palest round the collarette.
      value = (value + .11 * ridge * (1 - open)) * (1.2 - .36 * smoothstep(t, .28, .85));
      const ruff = 1 - smoothstep(t, .012 + .010 * (1 + scallop[x]), .036 + .012 * (1 + scallop[x]));
      light[i] = value * (1 - .82 * ruff) * (1 - .6 * smoothstep(t + .012 * group[x], .80, .99));
      relief[i] = (1 - open) * (.6 + front.relief[j]) + open * .25 * deep.relief[i] + .75 * ridge - .3 * fold - .35 * inside;
      brown[i] = pupillary * max(0, .34 + .3 * wide[x] + .22 * group[x] + .5 * (value - .4)) + .10 * inside + ruff;
    }
  }, 4 * width);
  for (let k = 0; k < 16; k++) {
    const u0 = random(), t0 = .3 + .6 * random(), r = .002 + .005 * random(), strength = .35 + .5 * random();
    for (let y = max(0, floor((t0 - 8 * r) * height)); y < min(height, (t0 + 8 * r) * height); y++) for (let x = floor((u0 - 3 * r) * width); x < (u0 + 3 * r) * width; x++) {
      const d = hypot(x / width - u0, ((y + .5) / height - t0) * .32) / r, i = y * width + (x + width) % width;
      brown[i] = max(brown[i], strength * exp(-d * d));
    }
  }
  return { width, height, light, brown, relief };
}

// What the live eye reads: red is the brightness of the stroma, green the
// share of brown pigment, blue and alpha the slope of the relief outwards and
// around.
export function* irisMap() {
  const texture = mapped(null, 1024, 256, 'Iris stroma');
  texture.wrapS = RepeatWrapping;
  yield* pixels(texture.image, irisPixels);
  return texture;
}
function* irisPixels() {
  const { width, height, light, brown, relief } = yield* drawnStroma(1024, 256), data = new Uint8ClampedArray(4 * width * height);
  for (let y = 0, i = 0; y < height; y++) {
    const row = y * width, above = min(height - 1, y + 1) * width, below = max(0, y - 1) * width;
    for (let x = 0; x < width; x++, i++) {
      data[4 * i] = 255 * light[i];
      data[4 * i + 1] = 255 * brown[i];
      data[4 * i + 2] = 127.5 + 127 * (relief[above + x] - relief[below + x]);
      data[4 * i + 3] = 127.5 + 127 * (relief[row + (x + 1) % width] - relief[row + (x + width - 1) % width]);
    }
  }
  return new Uint8Array(data.buffer);
}

export function mapped(data, width, height, name) {
  const texture = new DataTexture(data && new Uint8Array(data.buffer), width, height);
  texture.name = name;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  texture.generateMipmaps = texture.needsUpdate = true;
  return texture;
}

// Where the white slides over the edge of the cornea it hides the light behind
// the iris: a soft dark ring, bluish on its outer side. RIM gives the start of
// the ring as a share of the iris angle and its darkness, COOL the colour that
// the white keeps at the very edge, HAZE how far that reaches in radians.
export const RIM = [.76, .82], COOL = [.62, .74, .92], HAZE = .10;

// The white of the eye, laid out by angle from the pupil up to SPAN with the
// nose to the left. Red is blood in the fine vessels, green a diffuse flush,
// blue and alpha the slope of the uneven wet surface.
export const SPAN = 1.95;
export const scleraMap = () => finish(whiteMap());
export function* whiteMap() {
  const texture = mapped(null, 1024, 1024, 'Sclera vessels');
  yield* pixels(texture.image, whitePixels);
  return texture;
}
function* whitePixels() {
  const size = 1024, random = randomSource(5471), blood = new Float32Array(size * size);
  const pixel = size / (2 * SPAN);
  function dot(x, y, r, strength) {
    const cx = (x / SPAN * .5 + .5) * size, cy = (y / SPAN * .5 + .5) * size, reach = r * pixel + 1;
    for (let j = max(0, Math.ceil(cy - reach)); j <= min(size - 1, cy + reach); j++) {
      for (let i = max(0, Math.ceil(cx - reach)); i <= min(size - 1, cx + reach); i++) {
        const cover = clamp(reach - hypot(i - cx, j - cy), 0, 1), k = j * size + i;
        blood[k] = max(blood[k], strength * cover);
      }
    }
  }
  // Vessels run from the corners towards the limbus, meander, fork and thin.
  function vessel(x, y, heading, r, strength, end, depth) {
    let bend = 0;
    for (let k = 0; k < 420; k++) {
      const angle = hypot(x, y);
      if (angle < end || angle > SPAN || r < .0011) return;
      bend = .8 * bend + .10 * (random() - .5);
      const home = atan2(-y, -x), turn = atan2(sin(home - heading), cos(home - heading));
      heading += bend + .045 * turn;
      x += .0055 * cos(heading);
      y += .0055 * sin(heading);
      dot(x, y, r, strength * (.75 + .25 * smoothstep(angle, end, end + .25)));
      r *= .9972;
      if (depth && random() < .016) vessel(x, y, heading + (random() < .5 ? -1 : 1) * (.35 + .5 * random()), .68 * r, .85 * strength, end + .12 * random(), depth - 1);
    }
  }
  for (let k = 0; k < 46; k++) {
    if (k % 6 === 5) yield;
    const nasal = k % 2, around = (nasal ? PI : 0) + 1.15 * (random() + random() - 1), far = 1.15 + .7 * random();
    vessel(far * cos(around), far * sin(around), around + PI + .5 * (random() - .5), .0022 + .0055 * random() ** 3,
      .18 + .5 * random() ** 2, .64 + .32 * random(), 3);
  }
  const cells = 48, noise = Array.from({ length: (cells + 1) ** 2 }, random);
  const swell = (x, y) => {
    const u = x * cells, v = y * cells, i = min(cells - 1, floor(u)), j = min(cells - 1, floor(v));
    const s = smoothstep(u - i, 0, 1), t = smoothstep(v - j, 0, 1), at = (a, b) => noise[(j + b) * (cells + 1) + i + a];
    return lerp(lerp(at(0, 0), at(1, 0), s), lerp(at(0, 1), at(1, 1), s), t);
  };
  const data = new Uint8ClampedArray(4 * size * size);
  yield* rows(size, j => {
    for (let i = 0; i < size; i++) {
      const k = j * size + i, x = (2 * i / size - 1) * SPAN, y = (2 * j / size - 1) * SPAN, angle = hypot(x, y);
      const u = i / size, v = j / size, h = 1 / size;
      const flush = smoothstep(angle, .7, 1.45) * (.5 + .5 * abs(x) / (angle + .001)) * (.7 + .6 * swell(u, v));
      const p = swell(u, v), dx = swell(min(1, u + h), v) - p, dy = swell(u, min(1, v + h)) - p;
      data[4 * k] = 255 * blood[k];
      data[4 * k + 1] = 255 * flush;
      data[4 * k + 2] = 127.5 + 900 * dx;
      data[4 * k + 3] = 127.5 + 900 * dy;
    }
  }, 4 * size);
  return new Uint8Array(data.buffer);
}
