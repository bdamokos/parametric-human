import { MathUtils } from 'three';
import { isFitted } from './cut.mjs';
import { patchPocket } from './pockets.mjs';
import { stayed } from '../shared/stays.mjs';
import { styling } from './styling-hooks.mjs';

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

// How many columns of a forepart the tape along its edge holds: two centimetres.
export const taping = 7;
// Into how many parts the band of an open cardigan is divided across, below the waist.
export const knitBand = 8;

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
  stayed(grid, 0, () => grid(level || simple ? 12 : 24, profile.length - 1, (u, v) => {
    const [r, h] = row(v), a = u * Math.PI * 2;
    return at(radius * r * Math.cos(a), radius * r * Math.sin(a), radius * h);
  }, (_, v) => shade(dye, row(v)[2]), { metalness }));
}

// Draft in metres on a .36 m shoulder span, .47 m waist-to-neck block.
// Grade the cut with the wearer, keeping the depth of folds and hardware.
export function details({ shoulder, neck, belt, level, simple, front, back, grid, band, main, trim, on, open = 0, figure, options, vertexCount, facings, spec }, pressed = false) {
  const fine = !level && !simple, sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const face = (x, y, z) => front(x * sx, belt + y * sy, z);
  const reverse = (x, y, z) => back(x * sx, belt + y * sy, z);
  const dark = shade(main, .38);
  const steps = length => Math.max(1, Math.ceil(length / (fine ? .011 : .017)));

  // A welt or seam follows the finished shell, including its waist folds.
  // A belt or a tab is stiff, a line of stitches goes along with the cloth.
  const strip = (from, to, width, ...rest) => width < .012 ? sewStrip(from, to, width, ...rest) : stayed(grid, .04, () => sewStrip(from, to, width, ...rest), Boolean(open) && Math.max(Math.abs(from[0]), Math.abs(to[0])) < .03);
  function sewStrip([x, y], [X, Y], width, dye, lift = .003, surface = face, metalness = 0) {
    const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), roll = Math.min(.002, width * .13);
    const flat = pressed && !metalness;
    const cols = width < .005 ? 1 : 2 * Math.ceil(width / (flat ? .018 : .028));
    const rows = flat ? Math.ceil(length / (fine ? .006 : .009)) : steps(length);
    const at = (u, v, h) => {
      const offset = (u - .5) * width / length;
      // The short ends of a back tab are caught into the jacket.
      // Where a yoke continues across the spine, keep the full height.
      if (flat && surface === reverse) {
        const end = Math.min(x ? v : 1, X ? 1 - v : 1);
        h *= lerp(.12, 1, MathUtils.smoothstep(end * length, 0, .012));
      }
      return surface(x + dx * v + dy * offset, y + dy * v - dx * offset, h);
    };
    const edge = pressed ? lift * (metalness ? .56 : .45) : lift;
    grid(cols, rows, (u, v) => at(u, v, edge + (flat ? .4 : 1) * roll * Math.sin(Math.PI * u)), dye, { metalness });
    // Both selvages of an applied band turn under. In profile the
    // thickness of the cloth fills the space down to the jacket.
    if (flat && width >= .005) for (const end of [0, 1]) {
      grid(1, rows, (u, v) => at(end, v, u ? edge : -.0002), shade(dye, .74));
    }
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

  // The posts down the centre shorten with the pressed placket.
  function stud(x, y, radius, dye, lift = .008, metalness = .73) {
    const height = pressed && x === 0 ? lift * .58 : lift;
    pressStud({ grid, level, simple },
      (dx, dy, h) => face(x + dx / sx, y + dy / sy, height + h), radius, dye, metalness);
  }

  // Metal teeth between two strips of zip tape. Keep the pull open even
  // on the small pocket zips so it casts a separate shadow on the tape.
  const zip = (from, to, metal, pull, small, surface) => stayed(grid, small ? .035 : .06, () => sewZip(from, to, metal, pull, small, surface));
  function sewZip([x, y], [X, Y], metal, pull = metal, small = false, surface = face) {
    const dx = X - x, dy = Y - y, length = Math.hypot(dx, dy), size = small ? .68 : 1;
    // Sink the edges of the tape into leather. Keep the teeth, slider
    // and pull together at the same height above the centre of the tape.
    const sewn = pressed && surface === face;
    const at = (across, down, lift) => surface(X + (dy * across - dx * down) * size / length,
      Y - (dx * across + dy * down) * size / length, lift - (sewn ? .0025 : 0));
    const rows = Math.ceil(length / (fine ? .00225 * size : .007));
    const width = [-.010, -.004, -.0033, -.0028, -.0003, .0003, .0028, .0033, .004, .010];
    const phase = v => Math.round(v * rows) % 2 ? 1 : -1;
    const tooth = (u, v) => u < .2 || u > .8 ? 0 : (u < .5 ? 1 : -1) * phase(v);
    // Alternate the engagement of each bank of teeth. The groove moves
    // from side to side and the free end catches a narrow highlight.
    grid(9, rows, (u, v) => {
      const gap = Math.abs(u - .5), x = width[Math.round(9 * u)];
      const crest = gap < .25 ? .0064 + .0007 * tooth(u, v) : sewn && gap > .4 ? .0027 : .004;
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

  const trimContext = { grid, face, band, on, trim, main, steps, open, fine, figure, options, sy };
  function closure([x, y], [X, Y], metal, pull = metal) {
    if (open < 1) zip([x, y], [lerp(X, x, open), lerp(Y, y, open)], metal, pull);
    if (open) stayed(grid, .06, () => styling.openZip(trimContext, [x, y], [X, Y], metal, pull), true);
  }
  const undone = (...args) => stayed(grid, .05, () => styling.openButtons(trimContext, ...args), true);

  // A pointed patch pocket for denim, or a box pleat and a heavier
  // bellows flap for canvas. Sew down the sides but leave the flap free.
  function pocket(side, x, top, width, height, thread, metal, pleated = false) {
    patchPocket({ grid, face, stud, main, trim, fine, pressed, vertexCount, facings }, {
      x: side * x, top, width, height, thread, metal, style: pleated ? 'field' : 'denim',
    });
  }

  return { face, reverse, strip, fold, stud, zip, closure, undone, pocket, main, trim, dark };
}
