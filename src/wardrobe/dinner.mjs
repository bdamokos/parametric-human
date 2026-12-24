import { MathUtils, Vector3 } from 'three';
import { motionPanel } from '../shared/cloth.mjs';
import { made } from '../shared/pose-grid.mjs';
import { shade } from './coat-details.mjs';
import { dart } from './coat-lapel.mjs';
import { buttonhole, cuff } from './coat-lapel-buttons.mjs';
import { fitStand } from './coat-lapel-shirt.mjs';
import { tails } from './coat-tails.mjs';
import { coat } from './coats.mjs';
import { black, draft, forepart, shawl } from './dinner-lapel.mjs';
import { breastPocket, collar, shirt } from './dinner-shirt.mjs';
import { bow, shank } from './dinner-silk.mjs';
import { sew } from './notions.mjs';
import { sleeveData } from './sleeve-pattern.mjs';
import { textileInSteps, withHardware } from './textiles.mjs';

const { sin, PI } = Math;
const { lerp, smoothstep } = MathUtils;
const fabrics = new WeakMap();
const bell = x => Math.exp(-x * x);

// Two narrow jets, with a sliver of shadow down the middle. Both are
// sewn to the moving skirt, including the ends that wrap round the hip.
function jets({ grid, front, sign, sx, sy, belt, main }) {
  const section = [[-.005, .0005, .52], [-.0044, .0014, 1], [-.0016, .0026, 1.18],
    [-.0008, .0023, .97], [-.0006, .001, .24], [.0006, .001, .24],
    [.0008, .0023, .92], [.0016, .0026, 1.18], [.0044, .0014, 1], [.005, .0005, .52]];
  const silk = main.clone().lerp(black, .76);
  grid(24, section.length - 1, (u, v) => {
    const [dy, h] = section[Math.round(9 * v)];
    const y = .018 + .005 * u ** 2 + .0007 * sin(PI * u);
    return front(sign * sx * (.052 + .114 * u), belt - sy * y + dy,
      h * (.34 + .66 * smoothstep(u * (1 - u), 0, .068)));
  }, (_, v) => shade(silk, section[Math.round(9 * v)][2]));
}

// The sheen follows the cloth around the nape and back through each
// loop of the tie. Measure across each row from its centre, advancing
// the grain by the average distance along the panel between rows.
function grain({ position, uv }, pieces, satin) {
  const p = new Vector3(), q = new Vector3();
  const distance = (i, j) => p.fromBufferAttribute(position, i).distanceTo(q.fromBufferAttribute(position, j));
  let start = 0;
  for (const [cols, rows, pattern] of pieces) {
    if (pattern) {
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const [x, y] = pattern(i / (cols - 1), j / (rows - 1));
        uv.setXY(start++, x / .064, y / .064);
      }
      continue;
    }
    let length = 0;
    for (let j = 0; j < rows; j++, start += cols) {
      let width = 0;
      for (let i = start; i < start + cols; i++) {
        if (j) length += distance(i, i - cols) / cols;
        if (i !== start) width += distance(i, i - 1);
        uv.setX(i, width);
      }
      for (let i = start; i < start + cols; i++) {
        // Cut the facings and the knot along the warp, with the wings
        // of the bow turned a quarter turn on the same piece of silk.
        const x = (uv.getX(i) - .5 * width) / .064, y = length / .064;
        if (satin && rows > cols) uv.setXY(i, y, -x);
        else uv.setXY(i, x, y);
      }
    }
  }
}

// One set of maps per coat. The white cuffs and covered sleeve buttons
// both follow the working sleeve vent when the wearer bends an elbow.
function* insert(ctx, weave, make) {
  const shell = ctx.mesh.material;
  if (!fabrics.has(shell)) fabrics.set(shell, {});
  const swatch = fabrics.get(shell);
  const material = swatch[weave] ??= yield* textileInSteps('outerwear', ctx.own, ctx.simple, weave);
  if (weave === 'satin' && !ctx.simple) {
    material.anisotropy = .76;
    material.specularIntensity = .48;
    material.sheenRoughness = .36;
    material.sheenColor.set('#c5c7ce');
  }
  const pieces = [];
  const panel = yield* sew({ ...ctx, dinnerInsert: true }, function* (piece) {
    const grid = piece.grid;
    yield* made(make({ ...piece, grid(cols, rows, at, dye, options) {
      pieces.push([cols + 1, rows + 1, options?.grain]);
      grid(cols, rows, at, dye, options);
    } }));
  });
  if (!ctx.simple) grain(panel.geometry.attributes, pieces, weave === 'satin');
  panel.material = withHardware(panel.geometry, material);
  fitStand(ctx, panel);
  motionPanel(ctx.figure, panel, 'sleeve', sleeveData(ctx.figure, ctx.spec));
  return panel;
}

function* decorate({ face, reverse, strip, main }, ctx) {
  const cut = draft(ctx, face);
  const { hand, sx } = cut, button = cut.start - .017;
  forepart(ctx, cut);
  buttonhole(ctx, (x, y, h) => face(hand * (.009 - x) / sx, button + y, .0029 + .55 * h),
    shade(main, .83), .024, .0024);
  const square = breastPocket(ctx, face);
  strip([0, .0005], [0, .439], .0022, shade(main, .62), .002, reverse);
  const cuffs = [];
  for (const s of [-1, 1]) {
    dart(ctx, face, s, false);
    dart(ctx, reverse, s, true);
    const wrist = cuff(ctx, s, ctx.spec.sleeve);
    cuffs.push(wrist);
    ctx.grid(4, 12, (u, v) => wrist(.44 + u * .15, lerp(.003, .095, v), .0006 + .0008 * sin(PI * u)),
      u => shade(main, !u ? .39 : u < .5 ? 1.12 : .95));
    if (!ctx.level && !ctx.simple) for (let i = 0; i < 4; i++) {
      buttonhole(ctx, (x, y, h) => wrist(.74 + x / .05, .021 + .0142 * i + y, .0005 + h), main, .015, .0018);
    }
  }
  yield* insert(ctx, 'poplin', cotton => {
    shirt(cotton, cut, cuffs);
    square(cotton);
  });
  yield* insert(ctx, 'satin', function* (silk) {
    for (const s of [-1, 1]) {
      yield;
      shawl(silk, cut, s);
    }
    yield;
    shank(silk, (x, y, h) => face(x, button + y, .0036 + h), .0104);
    for (const wrist of cuffs) for (let i = 0; i < 4; i++) {
      shank(silk, (x, y, h) => wrist(.73 + x / .05, .021 + .0142 * i + y, .0013 + h), .0068);
    }
    bow(silk, cut);
  });
  yield* collar(ctx, cut, make => insert(ctx, 'poplin', make));
}

export const dinnerJacket = coat({
  color: '#0e192c', weave: 'hopsack', ease: .009, sleeve: .92, neck: -.017,
  extend: tails('blazer'), dinner: jets, decorate,
  cut: (x, y) => .0036 * bell((x - .167) / .064) * smoothstep(y, .335, .423)
    + .0028 * bell((y - .26) / .086) * bell(x / .145),
});
