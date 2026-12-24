// The shape of an older face. Fat under the skin shrinks at the temples and
// below the eyes, and what is left slides against the smile fold and over the
// jaw. Lips turn in, the nose and the ears grow longer, the corners of the
// eyes move together. Smooth fields around the landmarks of the figure's own
// face, so all levels of detail and any identity go along.
import { MathUtils } from 'three';
import { applyShape } from '../face-shape.mjs';

export const AGED = 'aged';
const mm = .001, { smoothstep } = MathUtils, { abs, exp, hypot, max, min, sign } = Math;
const bell = (d, size) => exp(-.5 * (d / size) ** 2);
// From one side of a line to the other: 1 at `size` before it, -1 behind it.
const across = (d, size) => d / size * exp(.5 * (1 - (d / size) ** 2));

// Works in millimetres: `w` from the midline, `y` and `z` from the eye.
function fields(a, { tip, base, lower, parting, chin }, eye, [earX, earZ]) {
  const from = p => [(p[1] - eye.y) / mm, (p[2] - eye.z) / mm], ex = eye.x / mm;
  const [tipY, tipZ] = from(tip), [baseY, baseZ] = from(base), [mouthY] = from(parting), [chinY, chinZ] = from(chin), [lowerY, lipZ] = from(lower);
  // The depth of the corners of the mouth, wherever the lips meet.
  const mouthZ = lipZ - 8;
  // The red of the lower lip ends 1.6 times as far down as its fullest point. Under
  // a full lip the skin is as thin as under any other, so the pull stops at 8.5 mm.
  const lowerRed = min(8.5, 1.6 * max(2, mouthY - lowerY));
  // The smile fold, from the wing of the nose in a bow to beside the mouth.
  const fold = { x: 19, y: baseY + 4, dx: 15, dy: mouthY - 3 - baseY - 4 }, size = hypot(fold.dx, fold.dy);
  const { hollow, sag, clock, hood, bags } = a;
  // The lining of the cheeks stays on the teeth.
  return { lining: mm => 1 - smoothstep(mm, 0, 10), move(px, py, pz, out) {
    const side = sign(px) || 1, w = abs(px) / mm, y = (py - eye.y) / mm, z = (pz - eye.z) / mm;
    const near = (cx, cy, cz, sx, sy, sz) => bell(w - cx, sx) * bell(y - cy, sy) * bell(z - cz, sz);
    const front = smoothstep(z, -75, -35);
    let dx = 0, dy = 0, dz = 0, k;

    // Temples, the hollow below the eye and the cheek below the bone empty.
    k = near(66, 15, -33, 16, 15, 13) * hollow;
    dx -= 4.6 * k;
    dz -= 1.4 * k;
    k = near(ex + 2, -23, -4, 15, 7, 24) * hollow;
    dz -= 1.6 * k;
    // The groove from the inner corner of the eye, under the bag and out to the bone.
    k = bell(w - ex - 1, 13) * bell(y + 19 + .16 * (w - ex) - .012 * (w - ex) ** 2, 3.2) * smoothstep(z, -20, -6) * (.5 * hollow + .7 * bags);
    dz -= 1.7 * k;
    k = near(54, mouthY + 14, -34, 14, 16, 24) * hollow;
    dx -= 4.6 * k;
    dz -= 3.2 * k;

    // The cheek slides down until the smile fold holds it. Under the nostrils the
    // lip is too thin to sink in.
    const u = ((w - fold.x) * fold.dx + (y - fold.y) * fold.dy) / size, bow = 2.8 * max(0, 1 - (2 * u / size - 1) ** 2), off = ((w - fold.x) * -fold.dy + (y - fold.y) * fold.dx) / size - bow;
    const along = smoothstep(u, -8, 8) * (1 - smoothstep(u, size - 6, size + 10)) * front;
    k = along * max(0, 1 - exp(-(off + 2) / 5)) * bell(max(0, off - 7), 11) * sag;
    dz += 4.4 * k;
    k = near(ex + 12, -38, -14, 17, 15, 26) * sag;
    dy -= 2.6 * k;

    // The corner of the mouth turns down, and a fold runs from it to the jaw:
    // the cheek hangs over it, the chin lies behind. It opens into a soft dip.
    dy -= 1.5 * min(sag, 1.3) * near(24, mouthY - 1, mouthZ - 4, 6, 6, 12);
    const drop = (mouthY - 3 - y) / 30, beside = w - 25 - 6 * drop;
    k = smoothstep(drop, -.05, .3) * (1 - smoothstep(drop, .45, 1.25)) * max(0, 1 - exp(-(beside + 2) / 4.5)) * bell(max(0, beside - 5), 9) * front * min(sag, 1.4);
    dz += 3.5 * k;
    dx += 1.5 * k;
    // The jowl breaks the line of the jaw.
    k = near(44, chinY + 13, mouthZ - 36, 13, 12, 22) * sag;
    dy -= 7.5 * k;
    dx += 3.4 * k;
    // The skin below the chin fills the angle of the throat.
    k = bell(w, 26) * bell(y - chinY + 10, 15) * bell(z - lipZ + 54, 24) * sag;
    dy -= 5 * k;
    dz += 1.2 * k;
    // Two bands stand out on either side of the windpipe. They end where the skin
    // turns forward below the chin.
    k = bell(w - 13 - .1 * (chinY - y), 4.5) * smoothstep(chinY - y, 20, 44) * (1 - smoothstep(-y, 140, 172)) * smoothstep(z, chinZ - 75, chinZ - 45) * (1 - smoothstep(z, chinZ - 42, chinZ - 28)) * min(sag, 1.4);
    dz += 3.8 * k;

    // Lips: the red gets lower and rolls in, the skin above it longer.
    const wide = bell(w, 21), upper = y > mouthY, red = upper ? 7.5 : -lowerRed, share = upper ? a.upperRed : a.lowerRed;
    const t = (y - mouthY) / red, inside = t < 1 ? t : max(0, 1 - (t - 1) / 1.1);
    k = wide * smoothstep(z, mouthZ - 24, mouthZ - 8);
    dy += .9 * red * share * inside * k;
    // Only the front of the lips, not what lies on the teeth or the folds above and below.
    dz += 9 * share / (1 - .9 * share) * bell(t - .75, .7) * (1 - smoothstep(t, 1, 1.75)) * wide * smoothstep(z, mouthZ - 6, mouthZ + 3);
    dy -= .35 * a.lipSkin * wide * bell(y - mouthY, 10) * smoothstep(z, mouthZ - 24, mouthZ - 8);

    // The tip of the nose sinks and its wings spread a little.
    k = bell(w, 14) * bell(y - baseY - 5, y < baseY + 5 ? 10 : 13) * smoothstep(z, baseZ - 14, tipZ - 4);
    dy -= a.noseLength * k;
    dz -= .25 * a.noseLength * k * smoothstep(z, baseZ, tipZ);
    dx += .9 * clock * w / 17 * bell(w - 12, 9) * bell(y - baseY - 6, 8) * smoothstep(z, baseZ - 18, baseZ);

    // Ears grow down from where they are held, most at the lobe.
    const ear = smoothstep(w, earX - 11, earX - 4) * smoothstep(z, earZ - 54, earZ - 40) * (1 - smoothstep(z, earZ + 2, earZ + 12)) * smoothstep(y, -72, -55);
    if (ear) {
      dy += ear * a.earLength * (-.75 * smoothstep(-y, -22, 40) + .12 * smoothstep(y, 0, 24));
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
    // The skin above rests on the upper lid, most on its outer half.
    dy -= a.upperLid * (k + .55 * bell(w - ex - 9, 4.5) * smoothstep(z, -14, -4)) * bell(y - 5, 4);
    k = bell(w - ex - 7, 11) * bell(y - 11.5, 4.4) * (1 - smoothstep(y, 14, 19)) * smoothstep(z, -30, -12) * smoothstep(r, 12.5, 16) * hood;
    dy -= 3.1 * k;
    dz += 1.7 * k;
    k = bell(w - ex + 1, 11) * bell(y + 13.5, 3.8) * smoothstep(z, -20, -6) * bags;
    dz += 2 * k;
    dy -= .7 * k;

    return out.set(side * dx * mm, dy * mm, dz * mm);
  } };
}

/** Give a figure in its bind pose the shape of its age, or return null at 25 and below. */
export function applyAge(parts, meta, identity, amounts, own) {
  if (!amounts?.clock) return null;
  // The front of the ear, from the midline and in depth.
  const { position, offsets } = meta.landmarks.ear_l;
  const ear = k => Object.entries(offsets).reduce((sum, [name, by]) => sum + (identity[name] ?? 0) * by[k], position[k]);
  return applyShape(parts, meta, identity, AGED, (landmarks, eye) => fields(amounts, landmarks, eye, [ear(0) / mm, (ear(2) - eye.z) / mm]), own);
}
