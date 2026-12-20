import { Color, MathUtils } from 'three';

const { abs, sin, cos, PI, round } = Math;
const { lerp, smoothstep } = MathUtils;
const nickel = new Color('#898884');
const rounded = x => Math.sign(x) * abs(x) ** .25;

// A wing cut into the front of the waistband carries a gunmetal slider.
// The strap comes in from behind and folds back over the centre bar.
function adjuster({ panel, at, waistWidth, waist, main, edge, light, coarse }) {
  const scale = 1 / (.81 * waistWidth);
  const belt = (x, y, h, color, metal) => at(1 + .001 * x * scale, waist / 2 + .001 * y, .001 * h, color, metal);
  const wing = (u, v) => {
    const y = 2 * v - 1;
    return belt(lerp(-74 + 6 * abs(y), -6, u), y * lerp(17, 8, smoothstep(u, .09, .88)),
      3.6 + 1.65 * sin(PI * v) ** .31 + .64 * u, !v || v === 1 ? edge : main);
  };
  panel(15, 8, wing);
  // A bevel around both edges of the frame catches the light on the
  // polished corners, leaving the inside of the slot in shadow.
  const profile = [[1.7, 5], [1.7, 6.7], [1, 7.6], [-.8, 7.6], [-1.6, 6.8], [-1.6, 5]];
  panel(coarse ? 24 : 48, profile.length - 1, (u, v) => {
    const [offset, lift] = profile[round(v * (profile.length - 1))], angle = 2 * PI * u;
    return belt((9.5 + offset) * rounded(cos(angle)), (11.4 + offset) * rounded(sin(angle)),
      lift, nickel, .87);
  });
  panel(6, 5, (u, v) => belt(3.1 * (u - .5), 21 * (v - .5), 5 + 1.4 * sin(PI * u), nickel, .87));
  panel(16, 6, (u, v) => belt(lerp(4, 49, u), 15 * (v - .5),
    4.1 + .71 * sin(PI * v), !v || v === 1 ? edge : main));
  panel(20, 8, (u, v) => {
    const y = 2 * v - 1, x = lerp(-5.1, 41 - 6 * abs(y) ** 3, u);
    const lift = 5.4 + 3.32 * smoothstep(x, -5.1, -.8) * (1 - smoothstep(x, 12, 31));
    return belt(x, 7.6 * y, lift + .54 * sin(PI * v), !v || v === 1 || u === 1 ? edge : light);
  });
}

export function eveningPockets(ctx) {
  const { at, panel, waist, main, dark, edge, light } = ctx;
  adjuster(ctx);
  // Slender side opening just forward of the braid. Roll the lip back
  // against the pocket bag and sink each end under a short bar tack.
  const side = (u, v, h, color) => at(.638 + .228 * v + .067 * u,
    waist + .005 + .143 * v - .003 * u, h * (.52 + .48 * sin(PI * v) ** .38), color);
  panel(6, 22, (u, v) => side(u, v, [.0006, .002, .0031, .0032, .001, .0018, .0005][round(6 * u)],
    [main, main, light, main, dark, main, edge][round(6 * u)]));
  for (const end of [.01, .975]) panel(6, 2, (u, v) => side(u, end + .012 * v, .0036, edge));

  // Matching double jets at the seat. A short dart disappears into
  // each opening. No exposed buttons on the back of the trousers.
  panel(4, 9, (u, v) => at(1.86 + .052 * v + .028 * u * (1 - .85 * v),
    waist + .004 + .054 * v, .001 + .0011 * sin(PI * u), u === .75 ? edge : main));
  panel(20, 8, (u, v) => at(1.578 + .686 * u, waist + .052 + .012 * u + .012 * v,
    .00093 + .00196 * sin(2 * PI * v) ** 2 * (.36 + .64 * sin(PI * u) ** .25),
    v === .5 ? dark : !v || v === 1 ? edge : light));
}
