// Medical scrubs: a boxy V-neck top worn over drawstring trousers, both cut
// from the same light twill.
import { MathUtils } from 'three';
import { details, shade } from '../wardrobe/coat-details.mjs';
import { tails } from '../wardrobe/coat-tails.mjs';
import { pantsPattern } from '../wardrobe/pants.mjs';
import { neckline } from '../wardrobe/shirt-collars.mjs';
import { made } from '../shared/pose-grid.mjs';
import { upper } from '../wardrobe/upper.mjs';

const { abs, ceil, max, min, round, sin, PI } = Math;
const { lerp, smoothstep } = MathUtils;
const bell = x => Math.exp(-x * x);
const cloth = { weave: 'twill', color: '#4a80b0' };

// A row of thread: each stitch stands up in the middle and dips into the cloth
// where the needle went through. `at` takes metres across and the share along.
function topstitch({ grid, fine }, at, length, main) {
  const count = 2 * ceil(length / (fine ? .0036 : .012)), crown = shade(main, 1.16), dip = shade(main, .62);
  grid(1, count, (u, v) => at((u - .5) * .0009, v, fine && round(v * count) % 2 ? .0007 : .0003),
    (_, v) => !fine || round(v * count) % 2 ? crown : dip);
}

// Distance from the cut edge and height over the shirt, from the turned-in
// back of the facing round its rolled edge to the outer seam.
const facing = [[.006, -.0018], [.0008, -.0016], [0, .0002], [.0006, .0020], [.0025, .0029], [.008, .0028], [.014, .0027], [.020, .0027],
  [.0252, .0028], [.0272, .0022], [.028, .0003]];
// It is of the same cloth unless the recipe names a colour for the trim.
function vBand(ctx) {
  const { grid, options, level, simple, front } = ctx, main = options.trim ? ctx.trim : ctx.main, at = neckline(ctx), fine = !level && !simple, last = facing.length - 1;
  // Closer together at the V than behind the neck.
  const around = u => { const s = 2 * u - 1; return PI * s * (.45 + .55 * s * s); };
  // On the chest the band keeps its width at right angles to the slanting edge,
  // and its two sides run on until they meet in the middle.
  const lay = (angle, d, lift) => {
    const side = angle < 0 ? -1 : 1, a = at(angle, 0, 0), b = at(angle + side * .1, 0, 0), run = Math.hypot(b.x - a.x, b.y - a.y);
    const [x, y] = [(b.y - a.y) / run, abs(b.x - a.x) / run];
    return abs(angle) < 1e-6 ? front(0, a.y - d / y, lift) : front(a.x + side * x * d, a.y - y * d, lift);
  };
  const place = (angle, d, lift) => {
    const chest = 1 - smoothstep(abs(angle), .8, 1.4), p = at(angle, d, lift);
    return chest && lift > 0 ? p.lerp(lay(angle, d, lift), chest) : p;
  };
  const tone = [.5, .5, .8, 1.04, 1.04, 1.02, 1.02, 1.02, 1, .84, .5].map(t => shade(main, t));
  grid(fine ? 128 : 64, last, (u, v) => place(around(u), ...facing[round(v * last)]), (_, v) => tone[round(v * last)]);
  for (const d of [.0040, .0195, .0245]) topstitch({ grid, fine }, (w, v, lift) => place(around(v), d + w, .0029 + lift), .5, main);
  // The two sides meet in a mitre at the point of the V.
  grid(2, 10, (u, v) => { const p = place(0, .0015 + .0255 * v, .0030); p.x += (u - .5) * .0014; return p; }, u => shade(main, u === .5 ? .45 : .9));
}

// A flat patch: turned edges, a wide hem at the mouth and two rows of stitches
// round the other three sides. `pen` sews off a narrow slot, metres from the
// side nearest the middle of the body.
function patch({ grid, face, fine, main }, { x, top, width, height, pen, room = .004 }) {
  const side = Math.sign(x), hem = .022, seam = pen && -side * (width / 2 - pen);
  const line = (length, step, extra) => {
    const n = ceil(length / step), all = [0, .0006, .003, .0065, length - .0065, length - .003, length - .0006, length, ...extra];
    for (let i = 1; i < n; i++) { const d = length * i / n; if (all.every(e => abs(e - d) > .0025)) all.push(d); }
    return all.sort((a, b) => a - b);
  };
  const across = line(width, fine ? .007 : .014, pen ? [-.003, 0, .003].map(d => seam + width / 2 + d) : []);
  const down = line(height, fine ? .008 : .016, [hem - .001, hem + .001]);
  // The cloth is sewn flat at its sides and stands off a little towards the mouth.
  const lift = (X, d) => {
    const from = min(width / 2 - abs(X), pen ? abs(X - seam) * 1.6 : 1), end = height - d;
    const full = room * smoothstep(from, .004, .3 * width) * smoothstep(end, .004, .55 * height);
    const dent = pen ? .0011 * bell((X - seam) / .0016) : 0;
    return .0022 + full - dent - .0006 * bell((d - hem) / .0014);
  };
  // Corners at the bottom are cut off a little and turned.
  const corner = (X, d) => X * (1 - .16 * smoothstep(d, height - .011, height) ** 2 * (abs(X) / (width / 2)) ** 6);
  const place = (X, d, h) => face(x + corner(X, d), top - d, h);
  const cols = across.length - 1, rows = down.length - 1, edge = shade(main, .6), light = shade(main, 1.03);
  const X = u => across[round(u * cols)] - width / 2, D = v => down[round(v * rows)];
  grid(cols, rows, (u, v) => {
    const a = X(u), d = D(v), rim = !(u % 1) || v === 1;
    return place(a, d, rim ? .0001 : lift(a, d));
  }, (u, v) => !(u % 1) || v === 1 ? edge : abs(D(v) - hem) < .0012 ? shade(main, .86) : pen && abs(X(u) - seam) < .0005 ? shade(main, .8) : light);
  // The mouth is folded over to the inside.
  const roll = [[0, 0], [-.0009, -.0007], [0, -.0014], [.018, -.0016]];
  grid(cols, 3, (u, v) => {
    const [d, h] = roll[round(3 * v)], a = X(u), rim = !(u % 1);
    return place(a, d, max(.0002, rim ? .0002 : lift(a, 0) + h));
  }, (_, v) => shade(main, [1, 1.05, .6, .4][round(3 * v)]));
  const sew = (from, to) => topstitch({ grid, fine }, (w, v, h) => {
    const a = lerp(from[0], to[0], v), d = lerp(from[1], to[1], v), flat = from[1] === to[1];
    const p = flat ? [a, d + w] : [a + w, d];
    return place(...p, lift(...p) + h);
  }, Math.hypot(to[0] - from[0], to[1] - from[1]), main);
  for (const e of [.0028, .0088]) {
    const w = width / 2 - e;
    sew([-w, .001], [-w, height - e]);
    sew([w, .001], [w, height - e]);
    sew([-w, height - e], [w, height - e]);
  }
  sew([-width / 2 + .003, hem], [width / 2 - .003, hem]);
  if (pen) sew([seam, .001], [seam, height - .003]);
}

function chest(ctx) {
  vBand(ctx);
  const { grid, main, level, simple } = ctx;
  patch({ grid, main, fine: !level && !simple, face: details(ctx).face }, { x: .083, top: .285, width: .104, height: .125, pen: .030 });
}

// Every piece sewn on is a sheet of its own. Take away the two that were laid
// just before vertex `next`, and leave the rest of the cloth.
function unpick(geometry, next) {
  const index = geometry.index.array, parent = Uint32Array.from({ length: geometry.attributes.position.count }, (_, i) => i);
  const root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let k = 0; k < index.length; k += 3) for (const j of [1, 2]) {
    const a = root(index[k]), b = root(index[k + j]);
    parent[max(a, b)] = min(a, b);
  }
  const last = root(next - 1), first = root(last - 1), kept = [];
  for (let k = 0; k < index.length; k += 3) if (![first, last].includes(root(index[k]))) kept.push(index[k], index[k + 1], index[k + 2]);
  geometry.setIndex(kept);
}

// The skirt of the camp shirt has the straight hem and the side vents. Its
// button band and button have no place on a pullover, and two pockets go on.
function* skirt(ctx) {
  let next;
  const hung = yield* made(tails('camp', {
    trim({ grid, front, main, level, simple, shoulder, neck, belt, length }) {
      const sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
      const sheet = (...piece) => { const { first } = grid(...piece); next ??= first; };
      const face = (x, y, lift) => front(x * sx, belt + y * sy, lift);
      for (const side of [-1, 1]) patch({ grid: sheet, face, main, fine: !level && !simple },
        { x: side * .094, top: -.004, width: .128, height: length / sy - .026, room: .006 });
    },
  })(ctx));
  unpick(hung.mesh.geometry, next);
  return hung;
}

export const scrubs = {
  scrub_top: upper({ ...cloth, sleeve: .78, ease: .019, neck: -.034, vee: .082, veeWidth: .080, extend: skirt, decorate: chest }),
  scrub_trousers: pantsPattern({
    ...cloth, style: 'scrub', trim: '#e9edf0', thread: true, elastic: true,
    waist: .036, cuff: .024, knee: .088, opening: .086, ease: .024,
  }),
};
