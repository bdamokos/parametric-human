// MIT code · CC0 1.0 procedural geometry. The harness of a pushchair, for close
// views: webbing out of slots in the seat, pads, slides and a buckle. Metres.
import { CatmullRomCurve3 } from 'three';
import { outline, v } from './parts.mjs';

// `on(u, t, up)` is a point of the seat: `u` across from -1 to 1, `t` along it
// from the top, and `up` above its cloth. The seat is `long` and `w` wide each side.
export function harness(b, on, w, long) {
  const at = (u, t, up) => {
    const p = on(u, t, up);
    return { p, n: on(u, t, up + .01).sub(p).normalize() };
  };
  // A flat band of cloth through places on the seat, `half` as wide as it is.
  // A `hem` is the folded end of webbing.
  const band = (material, places, half, { thick = .0008, count = 26, round = false, hem = false } = {}) => {
    const line = new CatmullRomCurve3(places.map(q => q.p)), last = places.length - 1;
    b.loft(material, Array.from({ length: count + 1 }, (_, i) => {
      const k = i / count, p = line.getPoint(k), a = Math.min(last - 1, Math.floor(k * last)), n = places[a].n.clone().lerp(places[a + 1].n, k * last - a);
      const along = line.getTangent(k), across = along.clone().cross(n).normalize(), up = across.clone().cross(along).normalize();
      const end = round ? Math.max(.03, Math.sqrt(Math.max(0, 1 - Math.abs(2 * k - 1) ** 5))) : 1;
      return outline(12, half * end, thick * (round ? Math.sqrt(end) : hem && k > .84 ? 2.6 : 1), round ? 2.6 : 8, (x, y) => p.clone().addScaledVector(across, x).addScaledVector(up, y));
    }));
  };
  // A bound slot, `turn`ed from across to along the seat.
  const slot = (u, t, half, turn = 0) => {
    const ring = (k, up) => outline(20, half * k, .0032 * k, 3, (x, y) => on(u + (x * Math.cos(turn) + y * Math.sin(turn)) / w, t + (x * Math.sin(turn) - y * Math.cos(turn)) / long, up));
    b.cord('lining', ring(1.12, .0006), .0019, { closed: true });
    b.loft('webbing', [ring(1, .0005), ring(.02, .0005)]);
  };
  // The buckle lies on the belly: x to the left, y down the seat, z out of it.
  const middle = at(0, .43, .026), down = on(0, .47, .026).sub(on(0, .39, .026)).normalize(), left = down.clone().cross(middle.n).normalize();
  const place = (x, y, z) => middle.p.clone().addScaledVector(left, x).addScaledVector(down, y).addScaledVector(middle.n, z), flat = (x, y, z) => ({ p: place(x, y, z), n: middle.n });
  const plate = (material, x, y, z, a, c, high, power = 3.5) => b.loft(material, [[-1, .02], [-1, .9], [-.55, 1], [.5, 1], [.85, .95], [1, .84], [1, .02]].map(([h, k]) => outline(24, a * k, c * k, power, (p, q) => place(x - p, y + q, z + h * high))));
  // Webbing goes through a frame with a bar in its middle.
  const slide = (places, half) => {
    const [from, to] = places.map(q => q.p), along = to.clone().sub(from), n = places[0].n, across = along.clone().cross(n).normalize();
    const corner = (s, k) => from.clone().addScaledVector(along, k).addScaledVector(across, s * half);
    b.cord('plastic', [[-1, 0], [0, -.08], [1, 0], [1.05, .5], [1, 1], [0, 1.08], [-1, 1], [-1.05, .5]].map(([s, k]) => corner(s, k)), .0021, { closed: true });
    b.rod('plastic', corner(-1, .5).toArray(), corner(1, .5).toArray(), .0018);
  };

  plate('plastic', 0, 0, .002, .0235, .026, .0075, 2.8);
  plate('plastic', 0, 0, .0095, .0145, .0165, .0018, 2.4);
  for (const k of [-1, 1]) {
    plate('mark', k * .0192, 0, .0092, .0026, .0085, .0016, 2.6);
    // Over the shoulder: out of its slot, under a pad, through a slide to a tongue.
    const shoulder = [at(k * .36, .125, -.004), at(k * .355, .134, .0022), at(k * .33, .18, .008), at(k * .28, .25, .010), at(k * .19, .32, .012), at(k * .115, .365, .018), flat(k * .0135, -.038, .001)];
    slot(k * .36, .125, .0165);
    band('webbing', shoulder, .0115);
    const pad = [at(k * .35, .145, .0085), at(k * .32, .19, .011), at(k * .28, .24, .0125), at(k * .235, .285, .0135)];
    band('fabric', pad, .0225, { thick: .0062, round: true });
    for (const s of [-1, 1]) b.cord('fabric', Array.from({ length: 13 }, (_, i) => {
      const j = i / 12, f = Math.sqrt(1 - Math.abs(2 * j - 1) ** 5), line = new CatmullRomCurve3(pad.map(q => q.p)), p = line.getPoint(j), side = line.getTangent(j).cross(pad[Math.round(3 * j)].n).normalize();
      return p.addScaledVector(side, s * .0225 * f);
    }), .0017);
    slide([at(k * .165, .335, .0145), at(k * .14, .351, .0165)], .0155);
    plate('plastic', k * .0125, -.029, .001, .0092, .0125, .0024);
    // Across the lap, with the loose end of the webbing folded and sewn.
    const lap = [at(k * .70, .475, -.004), at(k * .67, .472, .0022), at(k * .57, .461, .0065), at(k * .45, .447, .012), flat(k * .052, .006, .0015)];
    slot(k * .70, .475, .0165, Math.PI / 2 - k * .25);
    band('webbing', lap, .0115);
    band('webbing', [flat(k * .053, .0065, .004), at(k * .44, .4505, .0165), at(k * .51, .455, .0125), at(k * .59, .4635, .0095)], .0112, { hem: true });
    slide([flat(k * .046, .006, .003), flat(k * .060, .0075, .003)], .0155);
    plate('plastic', k * .034, .004, .0015, .0125, .0105, .0024);
  }
  // Between the legs, with a pad behind the buckle.
  slot(0, .63, .020);
  band('webbing', [at(0, .632, -.004), at(0, .622, .0022), at(0, .57, .018), at(0, .52, .026), flat(0, .034, 0), flat(0, .018, 0)], .015);
  band('fabric', [at(0, .60, .0095), at(0, .56, .021), at(0, .52, .0275), flat(0, .046, -.001)], .025, { thick: .0055, round: true });
}
