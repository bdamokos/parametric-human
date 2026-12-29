import { CatmullRomCurve3, MathUtils } from 'three';

const { PI, sin, cos } = Math;
const { lerp, smoothstep } = MathUtils;
const mirrored = [-1, 1];

// A separate tongue under the quarters. Keep both ends of each lace
// below the eyelet rim and cross the flat laces at different heights.
export function laceUp(ctx, colors, { eyes, stay, tongue, laces, metal, bars, hooks, badge }) {
  const { last, panel, stitches, cord, eyelet, simple } = ctx;
  const { thread, shade } = colors;
  const low = eyes[0][1] - .54, high = eyes.at(-1)[1] + .46;
  const narrow = bars ? .118 : .15, side = eyes[0][0] + narrow;
  // The lace stays are doubled. They bend with the vamp and hardly crease.
  (last.firm ??= []).push((theta, row) => .75 * (1 - smoothstep(Math.abs(theta), side, side + .3)) * smoothstep(row, low - .35, low + .25));
  const tongueCut = (u, t) => [
    (2 * u - 1) * lerp(eyes[0][0] + .08, eyes.at(-1)[0] + .07, t),
    lerp(low - .17, last.rows - .04 - .23 * (2 * u - 1) ** 4, t),
  ];
  // The foam thins under the lacing and swells again at the folded lip.
  const padding = bars ? .00064 : .00175;
  panel(tongueCut, 16, last.rows * 2, tongue, (u, t) => .0014 + sin(u * PI) *
    (.00105 + padding * MathUtils.smoothstep(t, .81, .98)));
  cord(u => tongueCut(.018 + .964 * u, 1), 18, tongue,
    u => .0016 + sin(u * PI) * (.0008 + padding), bars ? .00086 : .00144);
  stitches(u => tongueCut(.07 + .86 * u, .962), 13, thread, .0026 + padding);
  if (badge) {
    panel((u, t) => [lerp(-.18, .18, u), last.rows - .76 + .55 * t], 6, 3, badge, .00495);
  }
  for (const s of mirrored) {
    const rail = (u, t) => {
      const row = lerp(low, high, t);
      const i = Math.max(0, eyes.findLastIndex(([, r]) => r < row));
      const [x0, r0] = eyes[i], [x1, r1] = eyes[i + 1] ?? eyes[i];
      const x = r0 === r1 ? x0 : lerp(x0, x1, Math.max(0, (row - r0) / (r1 - r0)));
      const width = narrow + .05 * t;
      return [s * (x + (2 * u - 1) * width + .11 * u * sin(PI * t)), row];
    };
    panel(rail, 9, last.rows * 2, stay, .0029, s < 0);
    stitches(t => rail(.88, t), last.rows * 3, thread, .00324);
    if (bars || last.court) stitches(t => rail(.12, t), 28, thread, .00316, .00034);
    for (const [i, [x, r]] of eyes.entries()) {
      if (hooks && i >= eyes.length - hooks) {
        // The last three pairs on a hiking boot are open speed hooks.
        eyelet([s * (x + .12), r], .004, .00315, metal, shade);
        cord(t => [s * (x + .12 - .18 * sin(PI * t)), r - .34 * cos(PI * t)],
          10, metal, t => .003 + .0047 * sin(PI * t), .00134);
      } else {
        eyelet([s * x, r], bars ? .00265 : .00383, .003, metal, shade);
      }
    }
  }
  const width = bars ? .0011 : hooks ? .00154 : .00224;
  const thickness = bars ? .001 : hooks ? .00125 : .00067;
  function lace(i, j, height, over = 0) {
    const [xa, ra] = eyes[i], [xb, rb] = eyes[j];
    // Pull each end into the throat of its eyelet, with a second short
    // arch only where the upper lace has to cross the lower one.
    cord(t => [lerp(-xa, xb, t), lerp(ra, rb, t) - .036 * sin(PI * t)], simple ? 8 : 18, laces,
      t => lerp(height, .00304, (2 * t - 1) ** 10) + over * sin(PI * t) ** 5, width, thickness);
  }
  for (let i = 0; i < eyes.length; i++) {
    if (bars && i === eyes.length - 1) break;
    if (bars || !i) lace(i, i, .00454);
    else {
      lace(i, i - 1, .00477);
      lace(i - 1, i, .0054, hooks ? .0027 : .00166);
    }
  }
  bow(ctx, eyes.at(-1), laces, width, thickness, bars, hooks);
}

// Two bights, two free ends and a double wrap around the pinched centre.
// The control points are on the curved last, so the bow follows the ankle
// on a boot and lies back against the sloping tongue of a low shoe.
function bow({ last, simple, cord, frame, tube, cords }, [eye, row], color, width, thickness, dress, hooks) {
  const boot = last.rows > 10, scale = dress ? .78 : 1;
  const height = dress ? .009 : hooks ? .0145 : .012, point = [0, row];
  const { p, u, n } = frame(point, height), v = n.clone().cross(u);
  const steps = simple ? 12 : 24;
  const wrap = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, a = PI * (1 + 4 * t);
    const normal = n.clone().multiplyScalar(cos(a)).addScaledVector(v, sin(a));
    const centre = p.clone().addScaledVector(u, (t - .5) * 3.8 * width);
    return { point, p: centre.addScaledVector(normal, .0034 * scale), n: normal };
  });
  tube(wrap, color, width, thickness);

  for (const s of mirrored) {
    cord(t => [s * eye * (1 - t), row + .09 * sin(PI * t)], simple ? 6 : 10,
      color, t => lerp(.0031, height - .0016, t), width, thickness);

    // Interpolate the centreline in space, keeping the binding and contact
    // normal tied to the same patch of upper as each section of the lace.
    function strand(knots, loop) {
      const points = knots.map(([x, y, lift]) => {
        const point = [s * x * scale, row + y * scale * (boot ? 1.65 : 1)];
        return { point, ...frame(point, height + lift * scale) };
      });
      const curve = new CatmullRomCurve3(points.map(k => k.p));
      const count = loop ? steps : simple ? 8 : 16;
      const path = Array.from({ length: count + 1 }, (_, i) => {
        const t = i / count, at = t * (points.length - 1), j = Math.min(points.length - 2, Math.floor(at));
        const a = points[j], b = points[j + 1];
        const point = a.point.map((x, k) => lerp(x, b.point[k], at - j));
        return { point, p: curve.getPoint(t), n: a.n.clone().lerp(b.n, at - j).normalize() };
      });
      const tip = loop ? null : {
        from: count * .75, radius: dress ? .0012 : .00165, color: color.clone().multiplyScalar(.58),
      };
      const section = tube(path, color, width, thickness, tip);
      cords.push({ ...section, rings: path.length, loop, foot: last.sign, normals: path.map(k => k.n) });
    }
    const skew = s * last.sign;
    strand([
      [0, .08, .0006], [.31, .38, .004], [.59, .45, .005],
      [.71 + skew * .045, -.06, .003], [.61, -.57, .001],
      [.29, -.35, .0015], [0, -.07, .0005],
    ], true);
    const drop = (boot ? 2.48 : 2.12) + skew * .16;
    strand([
      [0, -.05, -.001], [.18, -.4, -.001], [.29, -.94, .0006],
      [.38, -drop * .75, .0003], [.42 + skew * .04, -drop, -.0012],
    ], false);
  }
}

// Toe and counter patches have a different boundary on every pattern.
// f(x) is the edge height, with x running from -1 to 1 around the patch.
export function overlay({ panel, stitches }, centre, span, f, color, thread, relief = .00165) {
  const cut = (u, t) => [centre + span * (2 * u - 1), lerp(.03, f(2 * u - 1), t)];
  panel(cut, 32, 10, color, relief);
  if (thread) stitches(u => cut(.02 + .96 * u, .949), 45, thread, relief + .00038);
  return cut;
}

export function backSeam({ last, panel, stitches }, color, thread, width = .17) {
  const tape = (u, v) => [PI + width * (2 * u - 1), .1 + (last.rows - .2) * v];
  panel(tape, 5, last.rows * 2, color, .0029);
  for (const u of [.17, .83]) stitches(t => tape(u, t), last.rows * 2, thread, .00325);
}

// A folded webbing loop rising above the back of a boot, with the
// two ends buried in the collar. Both ends share the collar weights.
export function pullTab({ last, vertex, strip }, color, stripe) {
  const top = last.rows;
  const path = [[top - 1, 0, -.002], [top, 0, -.006], [top, .008, -.006],
    [top, .011, -.004], [top, .012, -.001], [top, .011, .002], [top, .008, .003], [top, -.003, .002]];
  let previous;
  for (const [row, y, z] of path) {
    const line = [-.008, -.003, -.0028, .0028, .003, .008].map((x, i) => {
      const p = last.ring(PI, row);
      p.x += x;
      p.y += y;
      p.z += z;
      return vertex(p, i === 2 || i === 3 ? stripe : color, [PI, row], true);
    });
    if (previous) strip(previous, line);
    previous = line;
  }
}
