import { ClampToEdgeWrapping, MeshPhysicalMaterial, SRGBColorSpace } from 'three';
import { IOR } from './anatomy.mjs';
import { HEIGHT, TILES, WIDTH } from './caustic.mjs';
import { COOL, HAZE, mapped, RIM, SPAN } from './pigment.mjs';

const { PI, acos, atan2, cos, exp, floor, hypot, max, min, round, sin, sqrt } = Math;
const smooth = (x, a, b) => {
  const t = max(0, min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Lids and lashes take some of the light, as in the live eye.
const SHADE = .8;
const encode = v => 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);

// The eye as a picture, for programs that can't run the live shader: iris,
// pupil and white as they look from the front through the cornea. The picture
// is round, with the pupil in the middle, and gives the iris the most room.
const ROOM = .35;
const place = angle => angle * (1 + ROOM) / (angle + ROOM * SPAN), angleAt = r => r * ROOM * SPAN / (1 + ROOM - r);

// How far from the axis a straight look at this angle meets the iris, in
// radii of the iris.
function seen({ reach, iris }, angle) {
  const c = cos(angle), s = sin(angle), r = reach(c), h = 1e-4, slope = (reach(cos(angle + h)) - reach(cos(angle - h))) / (2 * h), size = hypot(r, slope);
  const out = (r * s - slope * c) / size, up = (r * c + slope * s) / size, bend = sqrt(1 - (1 - up * up) / IOR ** 2) - up / IOR;
  const dx = -bend * out, dz = -1 / IOR - bend * up;
  let t = 0;
  for (let i = 0; i < 3; i++) t = (iris.depth - iris.fall * ((r * s + t * dx) / iris.radius) ** 2 - r * c) / dz;
  return (r * s + t * dx) / iris.radius;
}

// A smooth look-up in a map with bytes. `u` goes round, `v` stops at the ends.
function reader({ data, width, height }) {
  const out = [0, 0, 0, 0];
  return (u, v) => {
    const x = (u - floor(u)) * width - .5, y = max(0, min(height - 1, v * height - .5)), i = floor(x), j = floor(y), fx = x - i, fy = y - j;
    const a = (i + width) % width, b = (i + 1) % width, up = min(height - 1, j + 1);
    for (let c = 0; c < 4; c++) {
      const low = data[4 * (j * width + a) + c] * (1 - fx) + data[4 * (j * width + b) + c] * fx, high = data[4 * (up * width + a) + c] * (1 - fx) + data[4 * (up * width + b) + c] * fx;
      out[c] = (low + fy * (high - low)) / 255;
    }
    return out;
  };
}

// With `paints`, what layers add to the eye, each eye has a picture of its own,
// the left one first.
function draw(shape, { eyeIris, eyeWhite, eyeCaustic, eyeTone, eyePigment }, pupil, size, paints) {
  const eyes = paints.length ? 2 : 1, wide = eyes * size, data = new Uint8ClampedArray(4 * wide * size), limit = shape.irisAngle, stroma = reader(eyeIris.image), white = reader(eyeWhite.image);
  const light = eyeCaustic.userData.table.subarray(TILES * WIDTH * HEIGHT, TILES * WIDTH * HEIGHT + WIDTH), steps = 1024, end = limit + .06;
  const depths = Float32Array.from({ length: steps + 1 }, (_, i) => seen(shape, end * i / steps)), tones = [eyeTone, eyePigment].map(c => c.toArray());
  for (let side = 0; side < eyes; side++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const k = 4 * (j * wide + side * size + i), x = 2 * (i + .5) / size - 1, y = 2 * (j + .5) / size - 1, r = hypot(x, y), angle = angleAt(min(1, r)), around = atan2(y, x);
    const inside = 1 - smooth(angle, limit - .034, limit + .034), color = [0, 0, 0];
    if (inside < 1) {
      const far = angle / SPAN, [vessel, flush] = white(.5 + .5 * far * x / r, .5 + .5 * far * y / r), limbus = .55 * (1 - smooth(angle, limit, limit + .16)), clear = smooth(angle, limit, limit + HAZE);
      [[.62, .48, .10, .05], [.562, .468, .85, .30], [.505, .452, .75, .30]].forEach(([plain, near, red, wash], c) => {
        color[c] = (1 - inside) * (plain + limbus * (near - plain)) * (COOL[c] + clear * (1 - COOL[c])) * exp(-vessel * red - flush * wash);
      });
      for (const { white: add } of paints) add?.(side, { vessel, flush, angle, limbus: limit }).forEach((share, c) => { color[c] *= share; });
    }
    if (inside > 0) {
      const at = min(steps, round(angle / end * steps)), rho = depths[at], soft = max(.004, .6 * (depths[min(steps, at + 4)] - depths[max(0, at - 4)]) * (angleAt(min(1, r + 2 / size)) - angle) * steps / (end * 8));
      const [value, brown] = stroma(around / (2 * PI), max(.004, min(.996, (rho - pupil) / (1 - pupil))));
      const lit = inside * light[min(WIDTH - 1, floor(max(0, rho) * WIDTH))], open = smooth(rho, pupil - soft, pupil + soft), shade = lit * (1 - .75 * smooth(rho, .97, 1.08)) * (1 - RIM[1] * smooth(angle / limit, RIM[0], 1)) * open;
      const iris = [0, 1, 2].map(c => value * 2.35 * (tones[0][c] + brown * (tones[1][c] - tones[0][c])));
      for (const { iris: add, lens } of paints) {
        // The right eye reads its picture upside down.
        add?.(side, { around: around - side * PI, across: (rho - pupil) / (1 - pupil), light: value, brown }, iris);
        const seen = lens?.(side), rim = lit * (1 - open) * (1 - .6 * smooth(rho / pupil, .5, 1));
        for (let c = 0; seen && c < 3; c++) color[c] += rim * seen[c];
      }
      for (let c = 0; c < 3; c++) color[c] += shade * iris[c];
    }
    for (let c = 0; c < 3; c++) data[k + c] = encode(SHADE * color[c]);
    data[k + 3] = 255;
  }
  const map = mapped(data, wide, size, 'Eye');
  map.colorSpace = SRGBColorSpace;
  map.wrapS = map.wrapT = ClampToEdgeWrapping;
  return map;
}

// Where each vertex lies in the picture. The right eye reads it upside down,
// so its nose side stays the nose side and no fibre shows twice alike.
function layout({ array, count }, eyes) {
  const uv = new Float32Array(2 * count);
  for (let i = 0; i < count; i++) {
    const [x, y, z, side] = array.subarray(4 * i, 4 * i + 4), flat = hypot(x, y), r = place(min(SPAN, acos(z / hypot(flat, z)))) * (side ? -.5 : .5) / (flat || 1);
    uv.set([(.5 + r * x + (eyes - 1) * side) / eyes, .5 + r * y], 2 * i);
  }
  return uv;
}

// `plain()` gives the live eye as `{ material, uv }` with the pupil it has now.
export function paintedEye(mesh, shape, live, size) {
  let uv, material, drawn, pictures;
  const shed = () => {
    material?.map.dispose();
    material?.dispose();
    material = undefined;
  };
  return {
    plain() {
      const pupil = live.userData.pupil.value, paints = live.userData.layers.flatMap(({ paint }) => paint ?? []), eyes = paints.length ? 2 : 1, key = [pupil, ...paints.map(paint => paint.key())].join('|');
      if (!material || key !== drawn) {
        shed();
        if (eyes !== pictures) uv = undefined;
        pictures = eyes;
        material = new MeshPhysicalMaterial({ name: live.name, map: draw(shape, live.userData.eye, pupil, size, paints), roughness: live.roughness, ior: live.ior });
        drawn = key;
      }
      return { material, uv: uv ??= layout(mesh.geometry.attributes.eyeSpace, eyes) };
    },
    dispose: shed,
  };
}
