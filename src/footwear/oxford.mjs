import { MathUtils } from 'three';
import { retouch } from '../shared/pixels.mjs';

const { PI, sin } = Math;
const { lerp, smoothstep } = MathUtils;

// Buff the grain on the pair's own calfskin swatch. Leave the matte
// sample at the centre for the rubber, edge dressing and waxed thread.
export function polish(material) {
  if (!material.roughnessMap) {
    material.roughness = .27;
    return;
  }
  material.specularIntensity = .86;
  material.bumpScale *= .6;
  const { width } = material.roughnessMap.image, buff = (map, change) => retouch(map.image, data => {
    for (let i = 0; i < data.length; i += 4) {
      const x = i / 4 % width, y = Math.floor(i / 4 / width);
      if (Math.abs(x + .5 - width / 2) >= 1 || Math.abs(y + .5 - width / 2) >= 1) change(data, i);
    }
  });
  buff(material.roughnessMap, (data, i) => { data[i + 1] = Math.round(.62 * data[i + 1]); });
  buff(material.normalMap, (data, i) => { for (let k = i; k < i + 2; k++) data[k] = Math.round(lerp(128, data[k], .60)); });
}

// Space the punches along the *length* of the instep. A row is much
// taller over the vamp than it is at the mouth, especially on long feet.
function instep({ surface }) {
  const stations = [5.66, 6, 7, 8, 9, 10], lengths = [0];
  const points = stations.map(r => surface(0, r));
  for (let i = 1; i < stations.length; i++) {
    lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
  }
  return t => {
    const distance = t * lengths.at(-1), i = Math.max(1, lengths.findIndex(d => d >= distance));
    return lerp(stations[i - 1], stations[i], (distance - lengths[i - 1]) / (lengths[i] - lengths[i - 1]));
  };
}

export function oxford(ctx, { main, trim, shade, thread }) {
  const { surface, panel, stitches, cord, eyelet, simple, last } = ctx;
  // Structured toe puff and closed-lacing eyestay stay firm while the vamp creases.
  (last.firm ??= []).push(
    (theta, row) => {
      const x = theta / 1.08;
      return Math.abs(x) > 1.15 ? 0 : .85 * (1 - smoothstep(row - (3.4 - 2.9 * MathUtils.clamp(x, -1, 1) ** 2), -.2, .5));
    },
    (theta, row) => .78 * (1 - smoothstep(Math.abs(theta), .32, .58)) * smoothstep(row, 5.2, 5.9),
  );
  const row = instep(ctx);
  // Convert the distance from the slit to a local angle on the last.
  // The two folded edges meet at the base, ahead of the first bar.
  const at = (x, t) => {
    const r = row(t);
    const span = surface(.22, r).distanceTo(surface(-.22, r));
    return [x * .44 / span, r];
  };
  panel((u, t) => at((u - .5) * .010, .992 * t), 6, 22, shade, .00081);
  for (const sign of [-1, 1]) {
    const lip = (u, t) => {
      const slit = .00022 + .0016 * t ** 2;
      const spread = (.019 + .003 * t) * (.33 + .67 * smoothstep(t, 0, .18));
      return at(sign * (slit + spread * u), t);
    };
    // Skive the leather away on the outside so it flows into the single
    // uncut vamp. The inside turns over the tongue in a narrow roll.
    panel(lip, simple ? 6 : 12, 28, main, (u, t) =>
      .00026 + .00134 * (1 - smoothstep(u, .55, 1)) * smoothstep(t, 0, .089), sign < 0);
    cord(t => lip(.031, t), 28, main, t => .0006 + .00075 * smoothstep(t, 0, .1), .00058);
    stitches(t => lip(.139, .04 + .93 * t), 23, thread, .00178, .00029);
    stitches(t => lip(.73, .076 + .895 * t), 22, thread, .00134, .00028);
  }
  // The return runs underneath. Both ends of each visible bar turn
  // down into a blind eyelet, with the tie tucked behind the tongue.
  for (let i = 0; i < 5; i++) {
    const t = .145 + .181 * i, half = lerp(.0085, .0106, t);
    for (const sign of [-1, 1]) eyelet(at(sign * half, t), .00253, .00172, main, shade, .00042);
    cord(u => at((2 * u - 1) * half, t), simple ? 10 : 20, trim,
      u => .00293 - .00139 * (2 * u - 1) ** 10, .00103, .00092);
  }
  stitches(u => at(.010 * (u - .5), .043), 5, thread, .00117, .00044);

  // The topline and a single closed seam at the heel are the only
  // stitching visible around the quarters of a wholecut.
  stitches(t => [lerp(.43, 2 * PI - .43, t), 9.67], 82, thread, .00043, .00029);
  cord(t => [PI, .04 + 9.88 * t], 24, shade, .00022, .00058, .00033);
  for (const sign of [-1, 1]) {
    stitches(t => [PI + sign * (.038 + .012 * sin(PI * t)), .18 + 9.42 * t], 25, thread, .00044, .00031);
  }
}
