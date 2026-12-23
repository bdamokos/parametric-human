// The kind of each feature: a hooded lid or a deep crease, a hump on the nose,
// round wings, a peaked lip, ears that stand out, a second chin. Fields of the
// same sort as in face-shape.mjs, tighter around their feature. Lengths are in
// millimetres and `wide` counts from the midline to either side.
import { MathUtils } from 'three';

const { smoothstep, lerp } = MathUtils, { abs, exp, hypot, max, min, sign } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);
// Largest at `at`, and none on the midline.
const aside = (x, at) => x / at * exp(.5 * (1 - (x / at) ** 2));

const PARTS = {
  eyes: ['lid_crease', 'lid_hood', 'inner_fold', 'eye_opening', 'eye_width', 'eye_depth'],
  brows: ['brow_thickness', 'brow_arch', 'brow_gap'],
  nose: ['nose_tip', 'nose_wings', 'nostrils', 'nose_hump', 'nose_root', 'nose_breadth'],
  mouth: ['lip_balance', 'lip_bow', 'lip_seam', 'mouth_corners', 'mouth_projection', 'cheek_fold'],
  ears: ['ear_size', 'ear_angle', 'ear_lobe'],
  outline: ['chin_fat', 'jowls', 'jaw_angle', 'forehead_slope', 'forehead_width'],
};
export const fine = Object.values(PARTS).flat();

// Height of a lid's rim over the way from the inner to the outer corner.
function heightOf(rim) {
  return a => {
    if (a <= rim[0][0]) return rim[0][1];
    for (let i = 1; i < rim.length; i++) if (a <= rim[i][0]) {
      const [p, q] = [rim[i - 1], rim[i]];
      return lerp(p[1], q[1], (a - p[0]) / (q[0] - p[0] || 1));
    }
    return rim.at(-1)[1];
  };
}

// `marks` holds the landmarks of the profile, the rims of the lids as [along,
// height] from the middle of the eye, and the ear: the lobe and the side of the
// skull. Returns null without any of these traits.
export function featureFields(value, marks, centre) {
  const v = name => value[name] ?? 0, mm = p => p.map(c => c * 1000);
  const [eyes, nose, mouth, ears, rest] = ['eyes', 'nose', 'mouth', 'ears', 'outline'].map(part => PARTS[part].some(v));
  if (!(eyes || nose || mouth || ears || rest)) return null;
  const eye = centre.toArray().map(c => c * 1000), [tip, base, root, upper, parting, chin] = ['tip', 'base', 'root', 'upper', 'parting', 'chin'].map(name => mm(marks[name]));
  const { lids, ear } = marks, over = heightOf(lids.upper), under = heightOf(lids.lower);
  const lobe = mm(ear.lobe), skull = ear.skull * 1000, corner = ear.corner * 1000;
  // How far back the eye sits, and how far forward the mouth.
  const sunk = -(v('eye_depth') < 0 ? 1.6 : 2.5) * v('eye_depth'), jut = 3.4 * v('mouth_projection');

  function lid(a, b, c, out) {
    const rho = hypot(a, b, c), high = over(a), low = under(a), t = b - high, middle = .5 * (high + low);
    if (rho > 34) return;
    out[2] += sunk * (1 - smoothstep(rho + max(0, -c - 4) * smoothstep(rho, 13, 16), 17, 32));
    // The skin in front and beside the eye, not the lining behind the lids.
    const face = max(smoothstep(c, -8, -2), smoothstep(rho, 14, 17)), near = 1 - smoothstep(rho, 24, 33);
    const front = smoothstep(rho, 13.4, 15.2) * smoothstep(c, -3, 3) * near;
    const along = smoothstep(a, -17, -10) * (1 - smoothstep(a, 11, 21));

    const crease = v('lid_crease'), hood = v('lid_hood'), fold = 3.6 - 1.2 * hood;
    out[2] += crease * front * along * (1.5 * bell(t - fold - 2.7, 1.8) - 2.1 * bell(t - fold, 1.1));
    const hang = smoothstep(t, 1.8, 4.6) * (1 - smoothstep(t, 7.5, 17)) * front * smoothstep(a, -16, -7) * (1 - smoothstep(a, 15, 26)) * (1 + .025 * a);
    // The fold slides down round the eyeball, never into it.
    const down = (hood > 0 ? 3.1 : 1.9) * hood * hang;
    out[1] -= down;
    out[2] += down * max(.5, .75 * b / max(c, 6)) + .2 * max(0, down);
    out[2] -= 2 * v('eye_depth') * bell(t - 7.5, 3.4) * front * along;

    const inner = v('inner_fold') * bell(a + 15.5, 4.2) * bell(b - 1.5, 5) * near * face;
    out[0] += 4 * inner;
    out[1] -= 2.2 * inner;
    out[2] += 2.4 * inner;

    // The margins slide on the eyeball.
    const open = v('eye_opening') * max(0, 1 - (a / 16.5) ** 2) * smoothstep(c, 0, 5), top = smoothstep(b - middle, -1, 1);
    const slide = open * lerp(-.85 * (1 - smoothstep(low - b, 0, 8)), 1.35 * (1 - smoothstep(t, 0, 9)), top);
    out[1] += slide;
    out[2] -= slide * b / max(c, 6);
    const long = (v('eye_width') < 0 ? .5 : 1) * v('eye_width') * (smoothstep(a, 0, 13) * 2.5 - smoothstep(-a, 2, 15) * 1.1) * (1 - smoothstep(rho, 16, 28)) * face;
    out[0] += long;
    out[2] -= .45 * abs(long);
  }

  function bridge(x, wide, y, z, out) {
    const side = sign(x), half = (tip[1] + root[1]) / 2, deep = (tip[2] + root[2]) / 2;
    out[0] += 2.9 * v('nose_tip') * aside(x, 7) * bell(y - tip[1], 6.5) * bell(z - tip[2] + 6, 8);
    out[2] -= .5 * v('nose_tip') * bell(x, 3) * bell(y - tip[1], 5) * bell(z - tip[2], 6);

    const wings = v('nose_wings'), round = bell(wide - 14.5, 3.6) * bell(y - base[1] - 5, 4.6) * bell(z - tip[2] + 12, 6.5);
    const above = bell(wide - 15.5, 3.4) * bell(y - base[1] - 12.5, 2.4) * bell(z - tip[2] + 14, 7), behind = bell(wide - 19.5, 2.2) * bell(y - base[1] - 5, 5.5) * bell(z - tip[2] + 19, 5);
    out[0] += side * wings * (2.8 * round - 1.5 * above - .6 * behind);
    out[2] += wings * (.9 * round - .9 * above - 1.4 * behind);

    const rim = bell(wide - 11.5, 4) * bell(y - base[1] - 1, 3.4) * bell(z - tip[2] + 12, 7), column = bell(x, 3) * bell(y - base[1], 4) * bell(z - tip[2] + 10, 7);
    out[1] += v('nostrils') * (2.8 * rim - 1.8 * column);
    out[0] += side * 1.2 * v('nostrils') * rim * smoothstep(wide, 0, 4);

    out[2] += 3.3 * v('nose_hump') * bell(x, 6.5) * (bell(y - half - 3.5, 5) - .35 * bell(y - tip[1], 5)) * bell(z - deep, 16);
    out[2] += (v('nose_root') < 0 ? 3 : 4.2) * v('nose_root') * bell(x, 6.5) * bell(y - root[1] - 1, 8.5) * bell(z - root[2], 12);
    out[0] += 2.2 * v('nose_breadth') * aside(x, 10) * bell(y - half, 11) * bell(z - deep + 4, 12);
  }

  function lips(x, wide, y, z, out) {
    const h = y - parting[1], side = sign(x), near = bell(z - parting[2] - 4, 11);
    out[1] += .42 * v('lip_balance') * h * sign(h) * bell(x, 19) * bell(h, 9) * near;
    const border = upper[1] - parting[1] + 3.2;
    out[1] += v('lip_bow') * bell(h - border, 3) * near * (1.3 * bell(wide - 5.8, 2.6) - 1.2 * bell(x, 2.6) - .5 * bell(wide - 14, 5));
    // Both lips bend together, so they stay closed.
    const seam = bell(h, 6) * bell(z - parting[2], 16);
    out[1] += v('lip_seam') * seam * (.7 * bell(wide - 13, 5) - 1.3 * bell(x, 6.5));
    const end = bell(wide - corner, 7) * bell(h, 7) * bell(z - parting[2] + 8, 16);
    out[1] += 2.2 * v('mouth_corners') * end;
    out[2] += jut * bell(x, 25) * bell(h, 15) * bell(z - parting[2], 24);

    // From the wing of the nose past the corner of the mouth.
    const from = [18.5, base[1] + 5], to = [corner + 9, parting[1] - 9], length = hypot(to[0] - from[0], to[1] - from[1]);
    const [u, w] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length], s = ((wide - from[0]) * u + (y - from[1]) * w) / length, d = -(wide - from[0]) * w + (y - from[1]) * u;
    const run = smoothstep(s, -.12, .2) * (1 - smoothstep(s, .75, 1.15)) * smoothstep(z, parting[2] - 34, parting[2] - 20);
    const cheek = v('cheek_fold') * run * (1.7 * bell(d - 5.5, 4) - 1.1 * bell(d, 1.8));
    out[2] += cheek;
    out[0] += .4 * side * cheek;
  }

  function outer(x, wide, y, z, out) {
    const side = sign(x);
    if (ears && wide > min(skull, lobe[0] - 10.5) && y > lobe[1] - 19) {
      const high = eye[1] + 9, mid = [.45 * lobe[1] + .55 * high, lobe[2] - 8], up = smoothstep(y, lobe[1], mid[0]), start = lerp(lobe[0] - 10.5, skull, up);
      const own = smoothstep(wide, start, start + 4 + 3 * up) * smoothstep(y, lobe[1] - 19, lobe[1] - 11) * (1 - smoothstep(y, high + 1, high + 9)) * bell(max(0, abs(z - mid[1]) - 26), 8) * (1 - (1 - up) * smoothstep(z - lobe[2], 3, 9));
      const out2 = v('ear_angle'), size = v('ear_size');
      out[0] += side * (out2 > 0 ? 6.5 : 3.6) * out2 * own * (.2 + .15 * up + .65 * smoothstep(mid[1] + 14 - z, 0, 30));
      // A small ear shrinks towards its lobe, which stays on the jaw.
      out[1] += own * (.17 * size * (y - (size > 0 ? mid[0] : lobe[1])) - (v('ear_lobe') > 0 ? 3.4 : 1.4) * v('ear_lobe') * bell(y - lobe[1] + 4, 7));
      out[2] += own * .17 * size * (z - mid[1] - 12);
    }
    const jaw = v('jaw_angle') * bell(wide - skull + 11, 13) * bell(y - parting[1] + 6, 15) * bell(z - eye[2] + 66, 24);
    out[0] += side * 4.4 * jaw;
    out[1] -= 5.5 * jaw;

    const fat = v('chin_fat'), below = y - chin[1], back = z - chin[2];
    const sack = bell(x, 27) * bell(max(0, below), 5) * bell(min0(below + 14), 10) * bell(back + 27, 15);
    out[1] -= (fat > 0 ? 9 : 3) * fat * sack;
    out[2] += (fat > 0 ? 3 : 1) * fat * sack;
    out[1] += 1.6 * max(0, fat) * bell(x, 20) * bell(below, 5) * bell(back + 11, 3.5);
    const sag = v('jowls') * bell(wide - corner - 13, 9) * bell(y - parting[1] + 21, 10) * bell(z - parting[2] + 30, 18);
    out[0] += side * 3.6 * sag;
    out[1] -= 4 * sag;
    out[2] += 2.4 * sag;

    const b = y - eye[1], c = z - eye[2];
    out[2] -= 6 * v('forehead_slope') * bell(b - 62, 21) * smoothstep(c, -60, 0);
    out[0] += side * 6 * v('forehead_width') * bell(b - 40, 24) * bell(c + 42, 34) * smoothstep(wide, 18, 50);
  }

  // Every part fades out before its border: the normals would show the smallest step.
  const part = [0, 0, 0], fade = (d, size) => 1 - smoothstep(d, .75 * size, size);
  return { sunk, jut, add(x, y, z, out) {
    const wide = abs(x), side = sign(x), a = wide - eye[0], b = y - eye[1], c = z - eye[2];
    const join = share => part.forEach((d, k) => { out[k] += share * d; });
    if (eyes && abs(a) < 34 && abs(b) < 32) {
      lid(a, b, c, part.fill(0));
      part[0] *= side;
      join(1);
    }
    const above = y - (root[1] + base[1]) / 2, tall = (root[1] - base[1]) / 2 + 26;
    if (nose && wide < 34 && abs(above) < tall) {
      bridge(x, wide, y, z, part.fill(0));
      join(fade(wide, 34) * fade(abs(above), tall));
    }
    const h = abs(y - parting[1]);
    if (mouth && h < 48 && wide < 62) {
      lips(x, wide, y, z, part.fill(0));
      join(fade(h, 48) * fade(wide, 62));
    }
    if (ears || rest) outer(x, wide, y, z, out);
    return out;
  } };
}
const min0 = d => min(0, d);

// The brow is a card on the skin. Thicker or thinner, arched or straight, close
// together or apart: move its points over the face, and keep each as far off
// the skin as it was. `points` and `skin` are in metres. Returns the new points.
export function shapeBrows(value, points, skin, index, eye) {
  const thick = value.brow_thickness ?? 0, arch = value.brow_arch ?? 0, gap = value.brow_gap ?? 0;
  if (!(thick || arch || gap)) return points;
  const wides = points.map(([x]) => abs(x)), start = min(...wides), end = max(...wides), faces = [];
  for (let k = 0; k < index.count; k += 3) {
    const face = [0, 1, 2].map(j => skin[index.getX(k + j)]);
    if (face.every(([x, y, z]) => abs(x) < .078 && y > eye.y && y < eye.y + .05 && z > eye.z - .04)) faces.push(face);
  }
  const depth = (x, y) => {
    let front = -Infinity;
    for (const [a, b, c] of faces) {
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (abs(area) < 1e-12) continue;
      const s = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, t = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) front = max(front, a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]));
    }
    return front;
  };
  return points.map(([x, y, z], i) => {
    const near = points.filter((p, j) => p[0] * x > 0 && abs(wides[j] - wides[i]) < .0025).map(p => p[1]), middle = (min(...near) + max(...near)) / 2;
    const u = (wides[i] - start) / (end - start);
    const to = x + sign(x) * .005 * gap * (1 - u) ** 1.5;
    const up = middle + (y - middle) * (1 + (thick > 0 ? .6 : .42) * thick) + .001 * arch * (2.7 * bell(u - .66, .19) - 1.1 * bell(u, .22) - 1.9 * smoothstep(u, .82, 1));
    const from = depth(x, y), at = depth(to, up);
    return [to, up, Number.isFinite(from) && Number.isFinite(at) ? z + at - from : z];
  });
}
