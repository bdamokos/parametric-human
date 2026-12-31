// The shape of an older face. Fat under the skin shrinks at the temples and
// below the eyes, and what is left slides against the smile fold and over the
// jaw. Lips turn in, the nose and the ears grow longer, the corners of the
// eyes move together. Smooth fields around the landmarks of the figure's own
// face, so all levels of detail and any identity go along.
import { MathUtils } from 'three';
import { applyShape } from '../face-shape.mjs';
import { chartAt, onHead } from '../skin/chart.mjs';
import { CORNER, SMILE } from '../skin/creases.mjs';

export const AGED = 'aged';
const mm = .001, { smoothstep } = MathUtils, { abs, exp, hypot, max, min, sign, sqrt } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);
// From one side of a line to the other: 1 at `size` before it, -1 behind it.
const across = (d, size) => d / size * exp(.5 * (1 - (d / size) ** 2));

// Where a line of the flat map of the face runs on this figure, on average over both
// sides: points `[w, y, u]`, with `u` the length up to there. The folds drawn on the
// skin follow the same lines.
export function lineOn({ mesh, points }, path, eye) {
  const { uv } = mesh.geometry.attributes, spots = [], out = [];
  for (let i = 0; i < uv.count; i++) if (onHead(uv.getX(i), uv.getY(i))) {
    const [s, t] = chartAt(uv.getX(i), uv.getY(i));
    if (abs(s) < .2 && t > .38 && t < .75) spots.push([abs(s), t, abs(points[i][0]) / mm, (points[i][1] - eye.y) / mm]);
  }
  const at = k => path[max(0, min(path.length - 1, k))];
  for (let i = 0; i + 1 < path.length; i++) for (let k = i ? 1 : 0; k <= 4; k++) {
    const q = k / 4, [s, t] = [0, 1].map(j => {
      const [a, b, c, d] = [-1, 0, 1, 2].map(n => at(i + n)[j]);
      return .5 * (2 * b + (c - a) * q + (2 * a - 5 * b + 4 * c - d) * q * q + (3 * b - a - 3 * c + d) * q ** 3);
    });
    // Skin lies nearly evenly on the map close by, so a weighted mean about the middle of its weights will do.
    let sum = 0, ms = 0, mt = 0, w = 0, y = 0;
    const near = spots.map(p => [exp(-((p[0] - s) ** 2 + (p[1] - t) ** 2) / .013 ** 2), p]).filter(([k]) => k > 1e-4);
    for (const [k, p] of near) { sum += k; ms += k * p[0]; mt += k * p[1]; w += k * p[2]; y += k * p[3]; }
    ms /= sum; mt /= sum; w /= sum; y /= sum;
    let ss = 2e-5 * sum, st = 0, tt = ss, sw = 0, tw = 0, sy = 0, ty = 0;
    for (const [k, p] of near) {
      const a = p[0] - ms, b = p[1] - mt;
      ss += k * a * a; st += k * a * b; tt += k * b * b;
      sw += k * a * (p[2] - w); tw += k * b * (p[2] - w); sy += k * a * (p[3] - y); ty += k * b * (p[3] - y);
    }
    const det = ss * tt - st * st, a = s - ms, b = t - mt, flat = (u, v) => (a * (u * tt - v * st) + b * (v * ss - u * st)) / det;
    const next = [w + flat(sw, tw), y + flat(sy, ty)], last = out.at(-1);
    out.push([...next, last ? last[2] + hypot(next[0] - last[0], next[1] - last[1]) : 0]);
  }
  return out;
}
// How far along such a line a point lies, and how far outside it. Both run on past its ends.
// Nearby segments blend smoothly so the derivative stays continuous on the concave side of bends.
export function besideLine(line, w, y) {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = line[i], [c, d] = line[i + 1], p = c - a, q = d - b, size = hypot(p, q), t = ((w - a) * p + (y - b) * q) / size;
    const held = max(i ? 0 : -Infinity, min(i + 2 < line.length ? size : Infinity, t));
    const r = sqrt((w - a - held * p / size) ** 2 + (y - b - held * q / size) ** 2 + 1e-4);
    if (r < best) best = r;
  }
  let sum = 0, along = 0, cx = 0, cy = 0, tx = 0, ty = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b, u] = line[i], [c, d] = line[i + 1], p = c - a, q = d - b, size = hypot(p, q), t = ((w - a) * p + (y - b) * q) / size;
    const held = max(i ? 0 : -Infinity, min(i + 2 < line.length ? size : Infinity, t));
    const px = a + held * p / size, py = b + held * q / size;
    const r = sqrt((w - px) ** 2 + (y - py) ** 2 + 1e-4), weight = exp(-(r - best) / 1.2);
    sum += weight;
    along += weight * (u + t);
    cx += weight * px;
    cy += weight * py;
    tx += weight * p / size;
    ty += weight * q / size;
  }
  const dx = w - cx / sum, dy = y - cy / sum, norm = hypot(tx, ty) || 1;
  return [along / sum, (tx * dy - ty * dx) / norm];
}

// Works in millimetres: `w` from the midline, `y` and `z` from the eye.
function fields(a, { tip, base, lower, parting, chin }, eye, [earX, earZ], smile, corner) {
  const from = p => [(p[1] - eye.y) / mm, (p[2] - eye.z) / mm], ex = eye.x / mm;
  const [tipY, tipZ] = from(tip), [baseY, baseZ] = from(base), [mouthY] = from(parting), [chinY, chinZ] = from(chin), [lowerY, lipZ] = from(lower);
  // The depth of the corners of the mouth, wherever the lips meet.
  const mouthZ = lipZ - 8;
  // The red of the lower lip ends 1.6 times as far down as its fullest point. Under
  // a full lip the skin is as thin as under any other, so the pull stops at 8.5 mm.
  // A man's lower lip loses less than his upper one, and rolls in closer to the line between them.
  const lowerRed = min(8.5, 1.75 * max(2, mouthY - lowerY) * (a.lowerRed / a.upperRed || 1));
  // The cheek behind the smile fold flattens out round the corner of the mouth, the fold below the corner ends on the jaw.
  const size = (smile.find(p => p[1] < mouthY - 3) ?? smile.at(-1))[2], long = corner.at(-1)[2];
  const { hollow, sag, clock, hood, bags, wasted, slack } = a;
  const inBy = [[9, a.lowerRed], [6.5, a.upperRed]].map(([far, share]) => far * share / (1 - .9 * share)), turnedIn = upper => inBy[0] + upper * (inBy[1] - inBy[0]);
  // The lining of the cheeks stays on the teeth.
  return { lining: mm => 1 - smoothstep(mm, 0, 10), move(px, py, pz, out) {
    const side = sign(px) || 1, w = abs(px) / mm, y = (py - eye.y) / mm, z = (pz - eye.z) / mm;
    const near = (cx, cy, cz, sx, sy, sz) => bell(w - cx, sx) * bell(y - cy, sy) * bell(z - cz, sz);
    const front = smoothstep(z, -75, -35);
    let dx = 0, dy = 0, dz = 0, k;

    // Temples, the hollow below the eye and the cheek below the bone empty.
    k = near(66, 15, -33, 16, 15, 13) * (hollow + .45 * wasted);
    dx -= 4.6 * k;
    dz -= 1.4 * k;
    k = near(ex + 2, -23, -4, 15, 7, 24) * (hollow + .7 * wasted);
    dz -= 1.6 * k;
    // The groove from the inner corner of the eye, under the bag and out to the bone.
    k = bell(w - ex - 1, 13) * bell(y + 19 + .16 * (w - ex) - .012 * (w - ex) ** 2, 3.2) * smoothstep(z, -20, -6) * (.5 * hollow + .7 * bags);
    dz -= 1.7 * k;
    k = near(54, mouthY + 14, -34, 14, 16, 24) * (hollow + .9 * wasted);
    dx -= 2.5 * k;
    dz -= 1.8 * k;

    // The cheek slides down until the smile fold holds it. Under the nostrils the
    // lip is too thin to sink in.
    const beside = front > 0 && w < 80 && y < 0 && y > chinY - 25, [u, off] = beside ? besideLine(smile, w, y) : [0, 0];
    const along = beside ? smoothstep(u, -8, 8) * (1 - smoothstep(u, size - 4, size + 18)) * front : 0;
    k = along * max(0, 1 - exp(-(off + .5) / 5)) * bell(max(0, off - 7), 11) * sag;
    dz += 4.4 * k;
    k = near(ex + 12, -38, -14, 17, 15, 26) * sag;
    dy -= 3.8 * k;
    dz += 1.8 * k;

    // A gentle aged settling of the mouth corners (about 1 to 2 mm below the middle at 70 on level bases) without a bitter downturn.
    dy -= .25 * min(sag, 1.3) * near(24, mouthY - 1, mouthZ - 4, 6, 6, 12);
    const [below, aside] = beside ? besideLine(corner, w, y) : [0, 0];
    k = beside ? smoothstep(below, 0, .3 * long) * (1 - smoothstep(below, .5 * long, 1.2 * long)) * max(0, 1 - exp(-(aside + 1) / 9.5)) * bell(max(0, aside - 10), 12) * front * min(sag, 1.4) * (1 - .7 * along) : 0;
    dz += 2.1 * k;
    dx += .9 * k;
    // The jowl hangs over the jaw. Beside the chin a ligament holds the skin to
    // the bone, so the line of the jaw dips in between the two.
    const held = near(25, chinY + 5, lipZ - 24, 9, 13, 20);
    k = near(39, chinY + 12, mouthZ - 30, 13, 12, 22) * (1 - .72 * held) * (sag + .45 * slack);
    dy -= 6 * k;
    dx += 2.4 * k;
    k = held * min(sag, 1.4);
    dz -= .6 * k;
    dx -= .3 * k;
    // Behind the chin the skin fills the angle of the throat.
    k = bell(w, 24) * bell(y - chinY + 13, 14) * bell(z - lipZ + 56, 23) * smoothstep(chinZ - z, 2, 20) * (sag + .5 * slack);
    dy -= 6 * k;
    dz += 1.6 * k;
    // Two bands stand out on either side of the windpipe. They end where the skin
    // turns forward below the chin.
    k = bell(w - 13 - .1 * (chinY - y), 4) * smoothstep(chinY - y, 20, 44) * (1 - smoothstep(-y, 140, 172)) * smoothstep(z, chinZ - 75, chinZ - 45) * (1 - smoothstep(z, chinZ - 42, chinZ - 28)) * (min(sag, 1.4) + slack);
    dz += 3.8 * k;

    // Lips: the red gets lower and rolls in, the skin above it longer.
    const wide = bell(w, 21), upper = y > mouthY, red = upper ? 7.5 : -lowerRed, share = upper ? a.upperRed : a.lowerRed;
    const t = (y - mouthY) / red, inside = t < 1 ? t : max(0, 1 - (t - 1) / 1.1);
    k = wide * smoothstep(z, mouthZ - 24, mouthZ - 8);
    dy += .9 * red * share * inside * k;
    // Only the front of the lips, not what lies on the teeth or the folds above and below. From one lip
    // to the other the amount changes gradually, or a point on the line between them faces the wrong way.
    dz += turnedIn(smoothstep(y - mouthY, -1, 1)) * bell(t - .75, .7) * (1 - smoothstep(t, 1, 1.75)) * wide * smoothstep(z, mouthZ - 6, mouthZ + 3);
    dy -= .35 * a.lipSkin * wide * bell(y - mouthY, 10) * smoothstep(z, mouthZ - 24, mouthZ - 8);

    // The tip of the nose sinks and its wings spread a little.
    k = bell(w, 14) * bell(y - baseY - 5, y < baseY + 5 ? 10 : 13) * smoothstep(z, baseZ - 14, tipZ - 4);
    dy -= a.noseLength * k;
    dz -= .25 * a.noseLength * k * smoothstep(z, baseZ, tipZ);
    dx += .9 * clock * w / 17 * bell(w - 12, 9) * bell(y - baseY - 6, 8) * smoothstep(z, baseZ - 18, baseZ);

    // Ears grow down from where they are held, most at the lobe.
    const ear = smoothstep(w, earX - 11, earX - 4) * smoothstep(z, earZ - 54, earZ - 40) * (1 - smoothstep(z, earZ + 2, earZ + 12)) * smoothstep(y, -72, -55);
    if (ear) {
      dy += ear * a.earLength * (-.75 * smoothstep(-y, -22, 26) + .12 * smoothstep(y, 0, 24));
    }

    // Eyes: the inner corner moves out, the lower lid hangs, and skin from
    // above leans on the outer half of the fold.
    const r = hypot(w - ex, y, z), inner = ex - w;
    dx += 14 * a.eyeShorter * smoothstep(inner, 2, 12) * bell(inner - 13, 7) * bell(y + 2, 9) * smoothstep(z, -18, -6);
    k = 13 * a.eyeShorter * smoothstep(-inner, 4, 12) * bell(-inner - 13, 7) * bell(y, 9) * smoothstep(z, -22, -10);
    dx -= k;
    dz += .6 * k;
    k = bell(w - ex - 2, 9) * smoothstep(z, -6, 2);
    dy -= a.lowerLid * k * bell(y + 6.5, 4.5);
    // The skin above rests on the upper lid, staying below the brow peak so the outer brow keeps its natural line.
    dy -= a.upperLid * (k + .45 * bell(w - ex - 9, 4.5) * smoothstep(z, -14, -4)) * bell(y - 5, 4);
    k = bell(w - ex - 7, 10) * bell(y - 10, 3.4) * (1 - smoothstep(y, 12, 15.5)) * smoothstep(z, -28, -12) * smoothstep(r, 12.5, 16) * hood;
    dy -= 1.8 * k;
    dz += 1.3 * k;
    k = bell(w - ex + 1, 11) * bell(y + 13.5, 3.8) * smoothstep(z, -20, -6) * bags;
    dz += 2 * k;
    dy -= .7 * k;

    return out.set(side * dx * mm, dy * mm, dz * mm);
  } };
}

/** Give a figure in its bind pose the shape of its age, or return null at 25 and below. */
export function* applyAge(parts, meta, identity, amounts, own) {
  if (!amounts?.clock) return null;
  // The front of the ear, from the midline and in depth.
  const { position, offsets } = meta.landmarks.ear_l;
  const ear = k => Object.entries(offsets).reduce((sum, [name, by]) => sum + (identity[name] ?? 0) * by[k], position[k]);
  return yield* applyShape(parts, meta, identity, AGED, (landmarks, eye, skin) =>
    fields(amounts, landmarks, eye, [ear(0) / mm, (ear(2) - eye.z) / mm], ...[SMILE, CORNER].map(path => lineOn(skin, path, eye))), own);
}
