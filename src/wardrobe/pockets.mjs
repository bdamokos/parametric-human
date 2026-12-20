import { MathUtils } from 'three';

const { abs, sin, PI } = Math;
const { lerp, smoothstep } = MathUtils;
const shade = (dye, light) => dye.clone().multiplyScalar(light);

// Put the topstitch in the cut itself. The row on either side sinks
// into the cloth, so the thread stays seated even across a fold.
function courses(length, count, seams, extra = []) {
  const rows = [0, length, ...extra];
  for (let i = 1; i < count; i++) {
    const d = length * i / count;
    if (seams.every(s => abs(d - s) > .002) && extra.every(s => abs(d - s) > .001)) rows.push(d);
  }
  for (const s of seams) rows.push(s - .00065, s, s + .00065);
  rows.sort((a, b) => a - b);
  return rows.map(d => ({ d, t: d / length, stitch: seams.includes(d),
    relief: seams.includes(d) ? .00027 : seams.some(s => abs(d - s) < .001) ? -.00016 : 0 }));
}

// Use the same graded pattern coordinates on the bodice and the moving
// skirt of the field coat. The latter is cut in arcs around the hip.
export function patchPocket({ grid, face, stud, main, trim, fine },
  { x, top, width, height, style, thread, metal }) {
  const field = style === 'field', western = style === 'western', denim = style === 'denim';
  const camp = style === 'camp', knit = style === 'knit', flap = !!metal, hand = Math.sign(x);
  const allowance = flap ? .016 : 0, depth = height - allowance;
  const gusset = field ? .009 : denim ? .004 : .0027;
  const fullness = field ? .011 : denim || camp ? .0115 : .010;
  const cloth = shade(main, 1.035), edge = shade(main, .70);
  const folds = field ? [.35, .375, .39, .61, .625, .65].map(t => t * width) : [];
  const across = courses(width, fine ? 16 : 10, [.0025, width - .0025], folds);
  const up = courses(depth, fine ? 14 : 9, [.0025, depth - .011]);
  const cols = across.length - 1, rows = up.length - 1;
  const col = u => across[Math.round(u * cols)], row = v => up[Math.round(v * rows)];
  const stitched = (a, b) => (a.stitch && b.d >= .0025) ||
    (b.stitch && a.d >= .0025 && a.d <= width - .0025);

  // A shallow curved mouth, with slightly higher outside corner. Ease
  // the cloth out of the three seams, leaving room down to the toe.
  function panel(u, v) {
    const a = col(u), b = row(v), r = 2 * a.t - 1, s = abs(r);
    const sag = knit ? .0052 + hand * .0007 : flap ? .001 : .0034;
    const mouth = top - allowance - sag * (1 - r * r) + (flap ? 0 : hand * r * .0014);
    const point = knit ? .014 * s ** 4 : field ? .005 * s ** 8 : camp ? .011 * s ** 5 :
      (western ? .016 : denim ? .013 : .010) * s;
    const bottom = top - height + point;
    const taper = (denim ? .006 : field ? 0 : .003) * (1 - b.t);
    const corner = (knit ? .008 : camp || field ? .004 : .0015) * (1 - b.t) ** 28;
    const X = x + r * (.5 * (width - taper) - corner);
    const Y = lerp(bottom, mouth, b.t);
    // The box pleat opens out below the facing. Its two folds run
    // through the front, tapering into the stitched foot.
    const pleat = field ? .0045 * (1 - smoothstep(s, .22, .30)) *
      smoothstep(b.t, .02, .17) * (1 - smoothstep(b.t, .68, .94)) : 0;
    const ease = fullness * (1 - s ** 2.4) * (.85 + .15 * b.t) * sin(PI / 2 * Math.min(b.t / .26, 1));
    const lift = gusset + ease + pleat + a.relief + b.relief;
    return { X, Y, lift };
  }
  const place = ({ X, Y, lift }) => face(X, Y, lift);
  grid(cols, rows, (u, v) => place(panel(u, v)), (u, v) => {
    const a = col(u), b = row(v);
    if (stitched(a, b)) return thread;
    if (field && abs(abs(a.t - .5) - .125) < .001) return trim;
    return !flap && b.t > 1 - .011 / depth ? main.clone().lerp(trim, .28) : cloth;
  });

  // Sew a continuous U to the shell. Reuse the exact edge stations,
  // including the mitres. A canvas bellows folds back inside halfway
  // out. There is deliberately no fourth return across the opening.
  function wall(u, v, t) {
    const { X, Y, lift } = panel(u, v);
    const tuck = (field ? .0035 : .00055) * sin(PI * t);
    return face(X + (x - X) * 2 * tuck / width, Y + tuck * (1 - row(v).t),
      lerp(-.00025, lift, t));
  }
  const wallDye = t => t === 1 ? edge : shade(main, .45 + .22 * t);
  for (const side of [0, 1]) {
    const turn = u => side ? 1 - u : u;
    grid(2, rows, (u, v) => wall(side, v, turn(u)), u => wallDye(turn(u)));
  }
  grid(cols, 2, (u, v) => wall(u, 0, v), (_, v) => wallDye(v));

  // Roll the free edge back on itself, then turn the facing down the
  // inside to the line of stitching. Its return never reaches the shell.
  const roll = [[0, 0], [.0007, -.00025], [.001, -.0009], [.00065, -.0015], [0, -.0018]];
  const turns = roll.length - 1 + rows - up.findIndex(b => b.d === depth - .011);
  grid(cols, turns, (u, v) => {
    const i = Math.round(v * turns), j = Math.max(0, i - roll.length + 1);
    const [rise, offset] = roll[i] ?? [0, i === turns ? 0 : -.0015];
    const { X, Y, lift } = panel(u, 1 - j / rows);
    return face(X, Y + rise, lift + offset);
  }, (_, v) => shade(main, v < .3 ? 1.12 : .61));
  if (!flap) return;

  // Hinge the flap above the mouth. The double layer arches clear of
  // the roll, with both ends open, then settles against the snap.
  const length = field ? .046 : western ? .054 : .048;
  const drop = field ? .005 : western ? .017 : .013;
  const flapRows = courses(length, fine ? 8 : 5, [.0025], [.015, length - .003]);
  const last = flapRows.length - 1, flapRow = v => flapRows[Math.round(last * v)];
  function leaf(u, v, back = 0) {
    const a = col(u), b = flapRow(v), r = 2 * a.t - 1;
    const end = abs(r) ** (field ? 5 : 1);
    const down = (length - drop * end) * (1 - b.t);
    const X = x + r * (width / 2 + .002 - .002 * (1 - b.t) ** 12);
    const seat = gusset + fullness * (1 - r * r) + (field ? .004 : 0);
    const arch = .0045 * smoothstep(b.t, .28, .63) + .007 * r * r;
    // The trucker's twin vertical seams pass underneath the hinge.
    const hinge = denim ? .005 : .0016;
    const lift = lerp(hinge, seat + arch + .0025, smoothstep(down, 0, .009));
    const thickness = lerp(hinge + .00025, .0018, smoothstep(down, 0, .002));
    return { X, Y: top - down, lift: lift + a.relief + b.relief - thickness * back };
  }
  const outer = western ? trim : shade(main, 1.11);
  grid(cols, last, (u, v) => place(leaf(u, v)),
    (u, v) => stitched(col(u), flapRow(v)) ? thread : outer);
  grid(cols, last, (u, v) => place(leaf(u, 1 - v, 1)), edge);
  for (const end of [0, 1]) {
    grid(1, last, (u, v) => place(leaf(end, v, end ? u : 1 - u)), edge);
    grid(cols, 1, (u, v) => place(leaf(u, end, end ? v : 1 - v)), edge);
  }
  const snap = leaf(.5, flapRows.findIndex(b => b.d === .015) / last);
  const radius = western ? .0056 : .0065;
  stud(snap.X, snap.Y, radius, metal, snap.lift + .0013, western ? .18 : .73);
}
