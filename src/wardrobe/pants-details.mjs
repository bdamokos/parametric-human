import { MathUtils } from 'three';

const { abs, sin, cos, PI, round } = Math;
const { lerp, smoothstep } = MathUtils;

export function closure({ grid, fit, spec, family, waistWidth, stud, stitch, coarse, main, trim,
  dark, edge, light, thread, copper, horn }) {
  const { legs, width } = fit, { style, waist } = spec;
  const denim = style === 'denim';
  // The left hip is +X. Traditional women's tailoring closes right over
  // left. Jeans and utility pants keep a left overlap on either block.
  const reverse = !spec.elastic && (family !== 'female' || denim || style === 'cargo');
  function front(x, d, ...args) {
    if (reverse) x = -x;
    const belt = 3 / PI * Math.asin(Math.min(.97, abs(x) / waistWidth));
    const t = lerp(belt, abs(x) / width, smoothstep(d, .030, .103));
    return [legs[x < 0 ? 1 : 0], t - .5, d, ...args];
  }
  const buttonAt = (...args) => stud(front, ...args, reverse);
  if (spec.elastic) {
    for (const sign of [-1, 1]) {
      const centre = .014 * sign;
      buttonAt(centre, waist / 2, .004, .0052, edge);
      const n = coarse ? 9 : 15;
      grid(coarse ? 5 : 8, n + 2, (u, v) => {
        const i = round((n + 2) * v), metal = i > n;
        const t = i === n + 2 ? 1.14 : Math.min(i / n, 1), r = metal ? .003 : .0025;
        const x = centre + sign * .009 * sin(3.28 * t) + .0021 * t;
        const d = waist / 2 + t * (.084 + sign * .012);
        return front(x + r * cos(2 * PI * u), d, .008 + r * sin(2 * PI * u)
          + .003 * sin(PI * t / 1.14), metal ? edge : trim, metal ? .61 : 0);
      }, false, true);
    }
  } else {
    // Fly shield and folded leading edge. The overlap grows out of the
    // waistband before tapering back into the rise at the lower bartack.
    const length = fit.fork - waist - .051;
    const fly = (u, v, lift, color) => {
      const end = 1 - v ** 5;
      return front(lerp(-.036 * end - .0005, .003, u), waist + .001 + length * v,
        .001 + (lift + .0036 * smoothstep(u, 0, .79)) * (1 - smoothstep(v, .80, 1)), color);
    };
    grid(10, 15, (u, v) => fly(u, v, 0, u === 1 ? edge : main), reverse);
    grid(2, 15, (u, v) => fly(.986 + .025 * u, v, -.0035 * u, u ? dark : light), reverse);
    for (const x of denim ? [.16, .245] : [.19]) {
      stitch(length, (u, v, color, lift) => fly(x + .027 * u, v * .973, lift, color), reverse);
    }
    if (denim) grid(2, 2, (u, v) => front(-.013 + .013 * u, waist + length - .004 + .0021 * v, .002, thread), reverse);

    const end = style === 'linen' ? .087 : style === 'dinner' ? .064 : style === 'pleated' ? .050 : .015;
    grid(12, 8, (u, v) => front(lerp(-.020, end - .008 * abs(2 * v - 1) ** 3, u),
      .003 + (waist - .004) * v, .003 + .002 * smoothstep(u, 0, .42) + .001 * sin(PI * v),
      u === 1 || v === 1 ? edge : main), reverse);
    // A concealed hook and bar leave the extended tab plain.
    if (style === 'dinner') return;
    const centre = .5 * waist;
    for (const button of style === 'linen' ? [end - .015, end - .050] : [end - .015]) {
      // Reinforced horizontal buttonhole with the loaded end under the
      // shank. Two lengths of thread seat a four-hole horn button.
      grid(8, 4, (u, v) => front(button - .015 + .019 * u, centre + .0036 * (v - .5),
        .0062 + .0005 * sin(2 * PI * v) ** 2, v === .5 ? dark : edge), reverse);
      buttonAt(button, centre, .0065, .0084, denim ? copper : horn);
      if (!denim && !coarse) for (const x of [-.00165, .00165]) {
        for (const y of [-.00165, .00165]) buttonAt(button + x, centre + y, .0076, .00092, dark);
        grid(3, 5, (u, v) => front(button + x + .00085 * (u - .5), centre + .0033 * (v - .5),
          .00775 + .00062 * sin(PI * v) + .0002 * sin(PI * u), thread), reverse);
      }
    }
  }
}
