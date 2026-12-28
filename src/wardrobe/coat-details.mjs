import { MathUtils } from 'three';
import { isFitted } from './cut.mjs';
import { patchPocket } from './pockets.mjs';

const { lerp } = MathUtils;
export const shade = (dye, light) => dye.clone().multiplyScalar(light);
// Positive X is the wearer's left. The buttonhole is worked into
// the forepart crossing over the centre, opposite the button bearer.
export const overlapSide = ctx => isFitted(ctx) ? -1 : 1;

// Offset from the turned edge and height above the underlap, in metres.
// The chest and the cutaway share this section at the waist seam.
export const frontTurn = [
  [0, .0005], [.0002, .002], [.0007, .0029], [.0015, .0032],
  [.004, .003], [.010, .0029], [.020, .00285], [.032, .0028], [.043, .00245],
  [.054, .00195], [.064, .00117], [.074, .00025], [.084, -.00085],
];

// Keep a full layer of wool across the fastening. The double breast
// extends past both button rows. Grade its width with the button pitch
// while keeping the rolled edge and the layer thickness in millimetres.
export function forepart(peak, sx, parted) {
  const turn = [[0, .0012], ...frontTurn.slice(1, 7)];
  const width = peak ? (parted ? .100 : .158) * sx : .032 + .071 * sx;
  const count = Math.ceil((width - .020) / .008);
  // Three times as fine where the worked buttonhole opens in a curve.
  const fine = peak ? 0 : Math.ceil(.026 / (width - .020) * count);
  for (let i = 1; i <= count + 2 * fine; i++) {
    const t = (i < 3 * fine ? i / 3 : i - 2 * fine) / count;
    turn.push([lerp(.020, width, t), lerp(.00285, .00125, MathUtils.smoothstep(t, .40, 1))]);
  }
  return turn;
}

// A pressed cap and rolled metal rim sit on a narrow post. The post
// goes through the flap, so a side view never exposes a gap underneath.
export function pressStud({ grid, level, simple }, at, radius, dye, metalness = .73) {
  const profile = [
    [.04, -.77, .35], [.31, -.77, .39], [.37, -.19, .5], [.91, -.17, .7],
    [1, -.08, .73], [.99, .15, .95], [.92, .23, 1.24], [.82, .22, 1.13],
    [.74, .11, .68], [.61, .10, .78], [.33, .13, 1.07], [.002, .14, .99],
  ];
  const row = v => profile[Math.round(v * (profile.length - 1))];
  grid(level || simple ? 12 : 24, profile.length - 1, (u, v) => {
    const [r, h] = row(v), a = u * Math.PI * 2;
    return at(radius * r * Math.cos(a), radius * r * Math.sin(a), radius * h);
  }, (_, v) => shade(dye, row(v)[2]), { metalness });
}

// Draft in metres on a .36 m shoulder span, .47 m waist-to-neck block.
// Grade the cut with the wearer, keeping the depth of folds and hardware.
export function details({ shoulder, neck, belt, level, simple, front, back, grid, band, main, trim, on, open = 0, figure, options }) {
  const fine = !level && !simple, sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const face = (x, y, z) => front(x * sx, belt + y * sy, z);
  const reverse = (x, y, z) => back(x * sx, belt + y * sy, z);
  const dark = shade(main, .38);
  const steps = length => Math.max(1, Math.ceil(length / (fine ? .011 : .017)));

  // A welt or seam follows the finished shell, including its waist folds.
  function strip([x, y], [X, Y], width, dye, lift = .003, surface = face, metalness = 0) {
    const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), roll = Math.min(.002, width * .13);
    grid(width < .005 ? 1 : 2 * Math.ceil(width / .028), steps(length), (u, v) => {
      const offset = (u - .5) * width / length;
      return surface(x + dx * v + dy * offset, y + dy * v - dx * offset, lift + roll * Math.sin(Math.PI * u));
    }, dye, { metalness });
  }

  // Turn a narrow rim down to the shell. Give it its own row of vertices
  // so both the edge thickness and its shadow survive at coarse detail.
  function turned(cols, rows, at, dye) {
    const remap = (u, n) => u === 0 || u === 1 ? u : .015 + .97 * (u * (n + 2) - 1) / n;
    const edge = (u, v) => u === 0 || v === 0 || u === 1 || v === 1;
    grid(cols + 2, rows + 2, (u, v) => at(remap(u, cols), remap(v, rows), edge(u, v)),
      (u, v) => edge(u, v) ? dark : dye(remap(u, cols), remap(v, rows)));
  }

  // Corners run along the lower edge, then back along the upper edge.
  function fold([a, b, c, d], dye, lift = .005, roll = .006) {
    const length = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const rows = steps(Math.max(length(a, d), length(b, c)));
    const cols = Math.max(4, steps(Math.max(length(a, b), length(d, c))));
    turned(cols, rows, (u, v, edge) => {
      const along = i => lerp(lerp(a[i], b[i], u), lerp(d[i], c[i], u), v);
      return face(along(0), along(1), edge ? .001 : lift + Math.sin(Math.PI * u) * roll * (.45 + .55 * v));
    }, u => shade(dye, 1 + .14 * Math.cos(u * Math.PI)));
  }

  const stud = (x, y, radius, dye, lift = .008, metalness = .73) => pressStud({ grid, level, simple },
    (dx, dy, h) => face(x + dx / sx, y + dy / sy, lift + h), radius, dye, metalness);

  // Metal teeth between two strips of zip tape. Keep the pull open even
  // on the small pocket zips so it casts a separate shadow on the tape.
  function zip([x, y], [X, Y], metal, pull = metal, small = false, surface = face) {
    const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), size = small ? .68 : 1;
    const at = (across, down, lift) => surface(X + (dy * across - dx * down) * size / length,
      Y - (dx * across + dy * down) * size / length, lift);
    const rows = Math.ceil(length / (fine ? .00225 * size : .007));
    const width = [-.010, -.004, -.0033, -.0028, -.0003, .0003, .0028, .0033, .004, .010];
    const phase = v => Math.round(v * rows) % 2 ? 1 : -1;
    const tooth = (u, v) => u < .2 || u > .8 ? 0 : (u < .5 ? 1 : -1) * phase(v);
    // Alternate the engagement of each bank of teeth. The groove moves
    // from side to side and the free end catches a narrow highlight.
    grid(9, rows, (u, v) => {
      const gap = Math.abs(u - .5), x = width[Math.round(9 * u)];
      const crest = gap < .25 ? .0064 + .0007 * tooth(u, v) : .004;
      return at(x + (gap < .1 ? .00092 * phase(v) : 0), length * (1 - v) / size, crest);
    }, (u, v) => tooth(u, v) ? shade(metal, .83 + .23 * tooth(u, v)) : trim,
    { metalness: u => u > .2 && u < .8 ? .78 : 0 });
    // The slider of a zip that runs on below the waist is somewhere above.
    if (!band) return;
    grid(6, 5, (u, v) => {
      const span = .0105 + .0035 * MathUtils.smoothstep(v, .4, .94);
      return at((u - .5) * span, .015 * (1 - v), .007 + .0038 * Math.sin(Math.PI * u) ** .42);
    }, metal, { metalness: .8 });
    band([[-.003, .005], [0, .007], [.003, .005]].map(([a, d]) => at(a, d, .011)),
      .00145 * size, metal, { metalness: .81 });
    const loop = [[-.003, .006], [-.004, .022], [-.004, .028], [.004, .028], [.004, .022], [.003, .006]];
    band(loop.map(([a, d]) => at(a, d, .012)), .0016 * size, pull, { metalness: metal === pull ? .77 : .24 });
  }

  // The zip that closes the coat. On an open one each front keeps its tape and
  // its bank of teeth, and the slider rests at the foot of one of them.
  // One that is undone part of the way has its slider there.
  function closure([x, y], [X, Y], metal, pull = metal) {
    if (open < 1) zip([x, y], [lerp(X, x, open), lerp(Y, y, open)], metal, pull);
    if (!open) return;
    if (open < 1) [x, y] = [lerp(X, x, open), lerp(Y, y, open)];
    const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), rows = Math.ceil(length / (fine ? .00225 : .007));
    const at = (across, up, lift) => face(x + (dx * up + dy * across) / length, y + (dy * up - dx * across) / length, lift);
    for (const side of [-1, 1]) on(side, () => {
      const inner = side === overlapSide({ figure, options });
      const phase = v => (Math.round(v * rows) % 2 ? 1 : -1) * side;
      const width = [-.0004, .0028, .0033, .0040, .0100];
      grid(4, rows, (u, v) => {
        const k = Math.round(4 * u), tooth = phase(v) > 0;
        return at(side * (k ? width[k] : tooth ? -.0007 : .0011), length * v, k < 2 ? tooth ? .0071 : .0057 : .004);
      }, (u, v) => u < .3 ? shade(metal, phase(v) > 0 ? 1.06 : .6) : trim, { metalness: u => u < .3 ? .78 : 0 });
      // The edge turns in to a facing.
      const back = [[.0006, .0052], [.0004, .001], [.001, -.0030], [.012, -.0036], [.040, -.0030]];
      grid(4, steps(length), (u, v) => at(side * back[Math.round(4 * u)][0], length * v, back[Math.round(4 * u)][1]),
        u => u < .6 ? trim : shade(main, .7), { under: true });
      if (!inner || open < 1) return;
      grid(6, 5, (u, v) => {
        const span = .0105 + .0035 * MathUtils.smoothstep(v, .4, .94);
        return at(side * .001 + (u - .5) * span, .002 + .015 * v, .007 + .0038 * Math.sin(Math.PI * u) ** .42);
      }, metal, { metalness: .8 });
      if (!band) return;
      const loop = [[-.003, .006], [-.004, -.008], [-.004, -.014], [.004, -.014], [.004, -.008], [.003, .006]];
      band(loop.map(([a, d]) => at(side * .001 + a, .006 + d, .0125)), .0016, pull, { metalness: metal === pull ? .77 : .24 });
    });
  }

  // The edges of an undone button front. The overlap turns in to a facing. The
  // other front carries on beneath it as far as its buttons need.
  function undone(edge, reach, [low, top], dye) {
    const hand = overlapSide({ figure, options });
    const run = (outline, dyes) => grid(outline.length - 1, steps((top - low) * sy), (u, v) => {
      const [x, h] = outline[Math.round(u * (outline.length - 1))];
      return face(hand * (x - edge), lerp(low, top, v), h);
    }, u => dyes[Math.round(u * (outline.length - 1))]);
    const inside = shade(dye, .7), rim = shade(dye, .85);
    on(hand, () => run([[0, .0048], [-.0006, .001], [.0006, -.003], [.012, -.0036], [.040, -.003]], [dye, rim, inside, inside, inside]));
    on(-hand, () => run([[-.0015, .0012], [.010, .0024], [reach - .001, .0024], [reach, .0006], [reach - .001, -.0014], [-.0015, -.0016]], [dye, dye, dye, rim, inside, inside]));
  }

  // A pointed patch pocket for denim, or a box pleat and a heavier
  // bellows flap for canvas. Sew down the sides but leave the flap free.
  function pocket(side, x, top, width, height, thread, metal, pleated = false) {
    patchPocket({ grid, face, stud, main, trim, fine }, {
      x: side * x, top, width, height, thread, metal, style: pleated ? 'field' : 'denim',
    });
  }

  return { face, reverse, strip, fold, stud, zip, closure, undone, pocket, main, trim, dark };
}
