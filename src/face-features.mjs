// The kind of each feature: a hooded lid or a deep crease, a hump on the nose,
// round wings, a peaked lip, ears that stand out, a second chin. Fields of the
// same sort as in face-shape.mjs, tighter around their feature. Lengths are in
// millimetres and `wide` counts from the midline to either side.
import { MathUtils } from 'three';
import { contract } from './contract.mjs';
import { adultForm } from './families.mjs';

const { smoothstep, lerp } = MathUtils, { abs, exp, hypot, max, min, sign } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);
// A smooth hump, one at its middle. Ways out are in widths. Nothing is left past six of them.
export function hump(p, q = 0, r = 0) {
  const far = p * p + q * q + r * r;
  return far > 40 ? 0 : exp(-.5 * far);
}
// Largest at `at`, and none on the midline.
const aside = (x, at) => x / at * exp(.5 * (1 - (x / at) ** 2));

const PARTS = {
  eyes: ['lid_crease', 'lid_hood', 'inner_fold', 'eye_opening', 'eye_width', 'eye_depth'],
  brows: ['brow_thickness', 'brow_arch', 'brow_gap', 'brow_slant'],
  nose: ['nose_tip', 'nose_wings', 'nostrils', 'nose_hump', 'nose_root', 'nose_breadth'],
  mouth: ['lip_balance', 'lip_bow', 'lip_seam', 'mouth_corners', 'mouth_projection', 'cheek_fold'],
  ears: ['ear_size', 'ear_angle', 'ear_lobe'],
  outline: ['chin_fat', 'jowls', 'jaw_angle', 'forehead_slope', 'forehead_width'],
};
export const fine = Object.values(PARTS).flat();
// Every trait of a face, zero where nothing is said.
export const amounts = (value, names = contract.face.traits) => Object.fromEntries(names.map(name => [name, value?.[name] ?? 0]));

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
// height] from the middle of the eye, the form of the figure, and the ear:
// the lobe and the side of the skull. Returns null without any of these traits.
export function featureFields(value, marks, centre) {
  const v = amounts(value), mm = p => p.map(c => c * 1000);
  const [eyes, nose, mouth, ears, rest] = ['eyes', 'nose', 'mouth', 'ears', 'outline'].map(part => PARTS[part].some(name => v[name]));
  if (!(eyes || nose || mouth || ears || rest)) return null;
  const eye = centre.toArray().map(c => c * 1000), [tip, base, root, upper, parting, chin] = ['tip', 'base', 'root', 'upper', 'parting', 'chin'].map(name => mm(marks[name]));
  const { lids, ear, form = adultForm } = marks, over = heightOf(lids.upper), under = heightOf(lids.lower);
  const lobe = mm(ear.lobe), skull = ear.skull * 1000, corner = ear.corner * 1000;
  // How far back the eye sits, and how far forward the mouth.
  const sunk = -(v.eye_depth < 0 ? 1.1 : 2.5) * v.eye_depth - form.eyeEnds.depth[v.eye_depth < 0 ? 0 : 1] * v.eye_depth ** 3, jut = 2.0 * v.mouth_projection;
  const { temple } = form.eyeEnds;
  // A heavy upper hood drops the fold while positive eye_opening lifts the margin into a stare; couple them.
  const effOpen = v.eye_opening - .75 * max(0, v.lid_hood) * max(0, v.eye_opening);
  // An eye of another shape rests a little narrower, unless it is to be wide open. This comes in evenly.
  const shaped = min(1, 2.5 * ['lid_crease', 'lid_hood', 'inner_fold', 'eye_width', 'eye_depth'].reduce((sum, name) => sum + abs(v[name]), 0));
  const gap = form.lids.gap * shaped * (1 - min(1, max(0, effOpen))) * max(0, over(0) - under(0) - 8.1);

  const saddle = max(3, root[2] - eye[2] - form.eyeEnds.root);

  function lid(a, b, c, out) {
    const rho = hypot(a, b, c), high = over(a), low = under(a), t = b - high, middle = .5 * (high + low);
    if (rho > 34 + 12 * temple) return;
    // Towards the temple a deep eye runs out slowly, or the rim of its socket shows as an edge.
    const slow = temple * smoothstep(a, 6, 22);
    out[2] += sunk * (1 - smoothstep(rho + (1 - slow) * max(0, -c - 4) * smoothstep(rho, 13, 16), 17, 32 + 12 * slow));
    if (rho > 34) return;
    // The skin in front and beside the eye, not the lining behind the lids.
    const face = max(smoothstep(c, -8, -2), smoothstep(rho, 14, 17)), near = 1 - smoothstep(rho, 24, 33);
    const front = smoothstep(rho, 13.4, 15.2) * smoothstep(c, -3, 3) * near;
    const along = smoothstep(a, -17, -10) * (1 - smoothstep(a, 11, 21));

    // Adult skin folds by itself in upper-lid.mjs and inner-fold.mjs.
    const [crease, hood, web] = form.lidsFolded ? [max(0, v.lid_crease), min(0, v.lid_hood), min(0, v.inner_fold)] : [v.lid_crease, v.lid_hood, v.inner_fold], fold = 3.6 - 1.2 * hood;
    out[2] += crease * front * along * (1.5 * bell(t - fold - 2.7, 1.8) - 2.1 * bell(t - fold, 1.1));
    const hang = smoothstep(t, 1.8, 4.6) * (1 - smoothstep(t, 7.5, 17)) * front * smoothstep(a, -16, -7) * (1 - smoothstep(a, 15, 26)) * (1 + .025 * a);
    // The fold slides down round the eyeball, never into it.
    const down = (hood > 0 ? 3.1 : 1.9) * hood * hang;
    out[1] -= down;
    out[2] += down * max(.5, .75 * b / max(c, 6)) + .2 * max(0, down);
    out[2] -= 2 * v.eye_depth * bell(t - 7.5, 3.4) * front * along;

    const inner = web * hump((a + 15.5) / 4.2, (b - 1.5) / 5) * near * face;
    out[0] += 4 * inner;
    out[1] -= 2.2 * inner;
    out[2] += 2.4 * inner;

    // The margins slide on the eyeball, staying over the top of the iris without closing into slits.
    const band = max(0, 1 - (a / 16.5) ** 2) * smoothstep(c, 0, 5), top = smoothstep(b - middle, -1, 1);
    const wide = max(0, effOpen) ** 2, lift = form.lids.upper[effOpen < 0 ? 0 : 1] + wide * form.eyeEnds.open[0];
    const drop = form.lids.lower[effOpen < 0 ? 0 : 1] + wide * form.eyeEnds.open[1];
    const upperSlide = (effOpen * lift - .55 * gap) * (1 - smoothstep(t, 0, 9));
    const lowerSlide = (-effOpen * drop + .45 * gap) * (1 - smoothstep(low - b, 0, 8));
    const slide = band * lerp(lowerSlide, upperSlide, top);
    out[1] += slide;
    out[2] -= slide * b / max(c, 6);
    const long = (v.eye_width < 0 ? .5 : 1) * v.eye_width * (smoothstep(a, 0, 13) * 2.5 - smoothstep(-a, 2, 15) * 1.1) * (1 - smoothstep(rho, 16, 28)) * face;
    out[0] += long;
    out[2] -= .45 * abs(long);
  }

  function bridge(x, wide, y, z, out) {
    const side = sign(x), half = (tip[1] + root[1]) / 2, deep = (tip[2] + root[2]) / 2;
    out[0] += 2.9 * v.nose_tip * aside(x, 7) * hump((y - tip[1]) / 6.5, (z - tip[2] + 6) / 8);
    out[2] -= .5 * v.nose_tip * hump(x / 3, (y - tip[1]) / 5, (z - tip[2]) / 6);

    const wings = v.nose_wings, round = hump((wide - 14.5) / 3.6, (y - base[1] - 5) / 4.6, (z - tip[2] + 12) / 6.5);
    const above = hump((wide - 15.5) / 3.4, (y - base[1] - 12.5) / 2.4, (z - tip[2] + 14) / 7), behind = hump((wide - 19.5) / 2.2, (y - base[1] - 5) / 5.5, (z - tip[2] + 19) / 5);
    out[0] += side * wings * (2.8 * round - 1.5 * above - .6 * behind);
    out[2] += wings * (.9 * round - .9 * above - 1.4 * behind);

    const rim = hump((wide - 11.5) / 4, (y - base[1] - 1) / 3.4, (z - tip[2] + 12) / 7), column = hump(x / 3, (y - base[1]) / 4, (z - tip[2] + 10) / 7);
    out[1] += v.nostrils * (2.8 * rim - 1.8 * column);
    out[0] += side * 1.2 * v.nostrils * rim * smoothstep(wide, 0, 4);

    out[2] += 3.3 * v.nose_hump * bell(x, 6.5) * (bell(y - half - 3.5, 5) - .35 * bell(y - tip[1], 5)) * bell(z - deep, 16);
    out[2] += (v.nose_root < 0 ? saddle : 4.2) * v.nose_root * hump(x / 6.5, (y - root[1] - 1) / 8.5, (z - root[2]) / 12);
    out[0] += 2.2 * v.nose_breadth * aside(x, 10) * hump((y - half) / 11, (z - deep + 4) / 12);
  }

  function lips(x, wide, y, z, out) {
    const h = y - parting[1], side = sign(x), near = bell(z - parting[2] - 4, 11);
    out[1] += .42 * v.lip_balance * h * sign(h) * hump(x / 19, h / 9) * near;
    // Keep upper-lip fullness from forming a forward shelf; lower lip can project softly.
    const balOut = v.lip_balance > 0 ? .45 : .85;
    out[2] += balOut * abs(v.lip_balance) * hump(x / 16, (h - 6 * sign(v.lip_balance)) / 4.5) * near;
    const border = upper[1] - parting[1] + 3.2;
    out[1] += v.lip_bow * bell(h - border, 3) * near * (1.3 * bell(wide - 5.8, 2.6) - 1.2 * bell(x, 2.6) - .5 * bell(wide - 14, 5));
    // Both lips bend together, so they stay closed.
    const seam = hump(h / 6, (z - parting[2]) / 16);
    out[1] += .5 * v.lip_seam * seam * (.7 * bell(wide - 13, 5) - 1.3 * bell(x, 6.5));
    const end = hump((wide - corner) / 7, h / 7, (z - parting[2] + 8) / 16);
    out[1] += (v.mouth_corners < 0 ? .95 : 1.15) * v.mouth_corners * end;
    out[2] += jut * hump(x / 25, h / 15, (z - parting[2]) / 24);
    // Natural resting lip contour: soft two-lobe lower lip, slight upper-lip overlap, recessed corners.
    if (form.lipsLobed) {
      const lower = smoothstep(-h, 0, 4) * bell(h + 5.5, 4.5) * near;
      out[2] += lower * (.32 * bell(wide - 7.5, 4.5) - .55 * bell(x, 4.5));
      out[2] += .32 * smoothstep(h, 0, 3.5) * bell(h - 4, 3.8) * bell(x, 12) * near;
      const recess = 1.2 * max(0, 1 + .7 * min(0, v.mouth_projection)) * max(0, 1 + .5 * min(0, v.lips));
      out[2] -= recess * hump((wide - corner) / 5.5, h / 5.5, (z - parting[2] + 6) / 10);
    }

    // From the wing of the nose past the corner of the mouth.
    const from = [18.5, base[1] + 5], to = [corner + 9, parting[1] - 9], length = hypot(to[0] - from[0], to[1] - from[1]);
    const [u, w] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length], s = ((wide - from[0]) * u + (y - from[1]) * w) / length, d = -(wide - from[0]) * w + (y - from[1]) * u;
    const run = smoothstep(s, -.12, .2) * (1 - smoothstep(s, .75, 1.15)) * smoothstep(z, parting[2] - 34, parting[2] - 20);
    const cheek = v.cheek_fold * run * (1.7 * bell(d - 5.5, 4) - 1.1 * bell(d, 1.8));
    out[2] += cheek;
    out[0] += .4 * side * cheek;
  }

  function outer(x, wide, y, z, out) {
    const side = sign(x);
    if (ears && wide > min(skull, lobe[0] - 10.5) && y > lobe[1] - 19) {
      const high = eye[1] + 9, mid = [.45 * lobe[1] + .55 * high, lobe[2] - 8], up = smoothstep(y, lobe[1], mid[0]), start = lerp(lobe[0] - 10.5, skull, up);
      const own = smoothstep(wide, start, start + 4 + 3 * up) * smoothstep(y, lobe[1] - 19, lobe[1] - 11) * (1 - smoothstep(y, high + 1, high + 9)) * bell(max(0, abs(z - mid[1]) - 26), 8) * (1 - (1 - up) * smoothstep(z - lobe[2], 3, 9));
      const out2 = v.ear_angle, size = v.ear_size;
      out[0] += side * (out2 > 0 ? 6.5 : 3.6) * out2 * own * (.2 + .15 * up + .65 * smoothstep(mid[1] + 14 - z, 0, 30));
      // A small ear shrinks towards its lobe, which stays on the jaw.
      out[1] += own * (.17 * size * (y - (size > 0 ? mid[0] : lobe[1])) - (v.ear_lobe > 0 ? 3.4 : 1.4) * v.ear_lobe * bell(y - lobe[1] + 4, 7));
      out[2] += own * .17 * size * (z - mid[1] - 12);
    }
    const jaw = v.jaw_angle * hump((wide - skull + 11) / 13, (y - parting[1] + 6) / 15, (z - eye[2] + 66) / 24);
    out[0] += side * 4.4 * jaw;
    out[1] -= 5.5 * jaw;

    // A second chin hangs behind the first, wider than it, with a fold between the two and one above the throat.
    const fat = v.chin_fat, full = max(0, fat), below = y - chin[1], back = z - chin[2];
    const sack = hump(x / (fat > 0 ? 33 : 27), max(0, below) / 5 + min(0, below + 14) / 10, (back + (fat > 0 ? 23 : 27)) / 15);
    out[1] -= (fat > 0 ? 13 : 3) * fat * sack;
    out[2] += (fat > 0 ? 7 : 1) * fat * sack;
    out[1] += 3.4 * full * hump(x / 24, below / 5, (back + 10) / 3.5);
    out[2] -= 2.5 * full * hump(x / 36, (below + 33) / 5, (back + 38) / 16);
    const sag = v.jowls * hump((wide - corner - 13) / 9, (y - parting[1] + 21) / 10, (z - parting[2] + 30) / 18);
    out[0] += side * 3.6 * sag;
    out[1] -= 4 * sag;
    out[2] += 2.4 * sag;

    const b = y - eye[1], c = z - eye[2];
    out[2] -= 6 * v.forehead_slope * bell(b - 62, 21) * smoothstep(c, -60, 0);
    out[0] += side * 6 * v.forehead_width * hump((b - 40) / 24, (c + 42) / 34) * smoothstep(wide, 18, 50);
  }

  // Every part fades out before its border: the normals would show the smallest step.
  const part = [0, 0, 0], fade = (d, size) => 1 - smoothstep(d, .75 * size, size);
  const join = (share, out) => { out[0] += share * part[0]; out[1] += share * part[1]; out[2] += share * part[2]; };
  return { sunk, jut, add(x, y, z, out) {
    const wide = abs(x), a = wide - eye[0], b = y - eye[1], c = z - eye[2];
    if (eyes && abs(a) < 34 && abs(b) < 32) {
      lid(a, b, c, part.fill(0));
      part[0] *= sign(x);
      join(1, out);
    }
    const above = y - (root[1] + base[1]) / 2, tall = (root[1] - base[1]) / 2 + 26;
    // Nothing is left of the nose and the mouth at the back of the head.
    const front = z > parting[2] - 110;
    if (nose && front && wide < 34 && abs(above) < tall) {
      bridge(x, wide, y, z, part.fill(0));
      join(fade(wide, 34) * fade(abs(above), tall), out);
    }
    const h = abs(y - parting[1]);
    if (mouth && front && h < 48 && wide < 62) {
      lips(x, wide, y, z, part.fill(0));
      join(fade(h, 48) * fade(wide, 62), out);
    }
    if (ears || rest) outer(x, wide, y, z, out);
    return out;
  } };
}

// The brow is a card on the skin. Thicker or thinner, arched or straight, close
// together or apart, rising or falling outwards: move its points over the face,
// and keep each as far off the skin as it was. `points` and `skin` are in
// metres. `rise(wide)` lifts the brow by millimetres on top, by its distance
// from the midline, and `later` is the skin where its folds have changed it.
// Returns the new points.
export function shapeBrows(value, points, skin, index, eye, rise, later) {
  const thick = value.brow_thickness ?? 0, arch = value.brow_arch ?? 0, gap = value.brow_gap ?? 0, slant = value.brow_slant ?? 0;
  if (!(thick || arch || gap || slant || rise || later)) return points;
  const wides = points.map(([x]) => abs(x)), start = min(...wides), end = max(...wides), faces = [], after = later ? [] : faces;
  for (let k = 0; k < index.count; k += 3) {
    const ids = [0, 1, 2].map(j => index.getX(k + j)), face = ids.map(i => skin[i]);
    if (!face.every(([x, y, z]) => abs(x) < .078 && y > eye.y && y < eye.y + .05 && z > eye.z - .04)) continue;
    faces.push(face);
    if (later) after.push(ids.map(i => later[i]));
  }
  const depth = (faces, x, y) => {
    let front = -Infinity;
    for (const [a, b, c] of faces) {
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (abs(area) < 1e-12) continue;
      const s = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, t = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) front = max(front, a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]));
    }
    return front;
  };
  // An arch peaks over the outer half of the eye. Keep heads level and outer tails lifted off a sad droop.
  const bow = u => .001 * arch * (arch > 0 ? 2.2 * bell(u - .66, .19) - .9 * bell(u, .22) - 1.3 * smoothstep(u, .82, 1) : 1.7 * bell(u - .5, .2) + .3 * bell(u, .2) - 1.8 * smoothstep(u, .7, 1)) + .0038 * slant * (u - .42);
  return points.map(([x, y, z], i) => {
    const near = points.filter((p, j) => p[0] * x > 0 && abs(wides[j] - wides[i]) < .0025).map(p => p[1]), middle = (min(...near) + max(...near)) / 2;
    const u = (wides[i] - start) / (end - start);
    const to = x + sign(x) * .005 * gap * (1 - u) ** 1.5;
    const up = middle + (y - middle) * (1 + (thick > 0 ? .6 : .42) * thick) + bow(u) + .001 * (rise?.(1000 * wides[i]) ?? 0);
    const from = depth(faces, x, y), at = depth(after, to, up);
    return [to, up, Number.isFinite(from) && Number.isFinite(at) ? z + at - from : z];
  });
}
