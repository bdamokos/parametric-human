// MIT code · CC0 1.0 procedural clothing.
import { Color, MathUtils } from 'three';
import { details, overlapSide, shade } from './coat-details.mjs';
import { strap, throat, turnDown } from './coat-lapel-casual.mjs';
import { tails } from './coat-tails.mjs';
import { easingCollar } from './collar-skin.mjs';
import { band } from './knit-hem.mjs';
import { fitHood, hoodie } from './knit-hood.mjs';
import { includePatterns } from './patterns.mjs';
import { pouchPocket } from './pockets.mjs';
import { upper } from './upper.mjs';

const horn = new Color('#49382b');
const brass = new Color('#cead74'), sides = [-1, 1];

// Ease the transition from the shoulder to the sleeve. The cloth spans
// the hollow of the arm instead of tracing the edge of the deltoid.
function softYoke({ geometry, shoulder }) {
  const { position } = geometry.attributes, faces = geometry.index.array;
  const weight = new Float32Array(position.count), smooth = MathUtils.smoothstep;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), side = Math.abs(x) - shoulder.x, down = shoulder.y - position.getY(i);
    const zone = smooth(side, -.092, -.018) * (1 - smooth(side, .111, .183)) * (1 - smooth(down, .11, .22));
    weight[i] = .68 * zone;
    const take = .16 * zone * smooth(side, -.028, .055) * (1 - smooth(down, .035, .12));
    position.setXYZ(i, x - Math.sign(x) * take * .055, position.getY(i) - take * .033,
      position.getZ(i) * (1 - take) + shoulder.z * take);
  }
  const sums = new Float32Array(position.count * 4);
  for (let pass = 0; pass < 9; pass++) {
    sums.fill(0);
    for (let k = 0; k < faces.length; k++) {
      const i = faces[k];
      if (!weight[i]) continue;
      const j = faces[k % 3 === 2 ? k - 2 : k + 1];
      for (let c = 0; c < 3; c++) sums[4 * i + c] += position.getComponent(j, c);
      sums[4 * i + 3]++;
    }
    for (let i = 0; i < position.count; i++) {
      const n = sums[4 * i + 3];
      if (!n) continue;
      for (let c = 0; c < 3; c++) {
        position.setComponent(i, c, MathUtils.lerp(position.getComponent(i, c), sums[4 * i + c] / n, weight[i]));
      }
    }
  }
}

// Continue the tape and teeth over the two pocket fronts to the bottom rib.
function lowerZip(ctx) {
  const { grid, front, belt, length, trim } = ctx;
  pouchPocket(ctx, band);
  const rows = ctx.simple ? 16 : Math.ceil(length / .0023);
  grid(10, rows, (u, v) => {
    const tooth = Math.abs(u - .5) <= .11;
    return front((u - .5) * .020, belt - (length - .003) * v, tooth ? .0066 : .0046);
  }, (u, v) => Math.abs(u - .5) <= .11 ? shade(brass, Math.round(v * rows) % 2 ? .75 : 1) : trim);
}

const zipHoodie = upper({
  adult: true,
  color: '#853d4e', tone: .56, weave: 'cashmere', long: true, ribbed: true, sleeve: .93, neck: -.022,
  raglan: true, shape: softYoke, ease: .013, snug: true, extend: tails('hoodie', { trim: lowerZip }),
  decorate(ctx) {
    // The hood fitter measures the first grid along its casing.
    hoodie(ctx);
    pouchPocket(ctx, band);
    const { zip, strip, main } = details(ctx), top = throat(ctx);
    zip([0, .002], [0, top], brass);
    for (const s of sides) strip([s * .012, .002], [s * .012, top], .0014, shade(main, 1.34), .0045);
  },
  finishDetails: fitHood,
});

// Find each side seam at the height of each course. Turn the belt around
// the two edges of the shell, so both widths follow the waist of the wearer.
function waistBelt(ctx, { face, strip, main, trim }) {
  const { grid, front, back, belt, neck, shoulder } = ctx;
  const rows = 8, cloth = main.clone().lerp(trim, .32);
  const courses = Array.from({ length: rows + 1 }, (_, i) => {
    const y = belt + (.106 + .043 * i / rows) * (neck.y - belt) / .47;
    const edge = sides.map(s => {
      let lo = 0, hi = shoulder.x * 1.15;
      for (let k = 0; k < 13; k++) {
        const x = (lo + hi) / 2;
        if (front(s * x, y, 0, true)) lo = x;
        else hi = x;
      }
      return lo;
    });
    return { y, edge };
  });
  const point = (u, v) => {
    const { y, edge } = courses[Math.round(v * rows)];
    const angle = 2 * Math.PI * u, s = Math.sin(angle), c = Math.cos(angle);
    const x = s * edge[+(s >= 0)], p = (c > 0 ? front : back)(x, y, 0);
    const lift = .005 + .005 * (1 - MathUtils.smoothstep(Math.abs(x), .022, .067)) * Math.max(c, 0);
    p.x += lift * s;
    p.z += lift * c;
    return p;
  };
  grid(ctx.simple ? 64 : 128, rows, point, (_, v) => shade(cloth, !v || v === 1 ? .65 : 1));
  // Stitched keepers, a rectangular buckle and the tongue.
  for (const s of sides) {
    strip([s * .098, .100], [s * .098, .155], .016, main, .011);
    strip([s * .029, .102], [s * .029, .153], .006, horn, .016, face, .78);
    const y = s < 0 ? .103 : .152;
    strip([-.03, y], [.03, y], .006, horn, .016, face, .78);
  }
  strip([-.029, .127], [.006, .127], .004, horn, .017, face, .8);
}

const beltedCoat = upper({
  adult: true,
  slot: 'outerwear', long: true, sleeve: .97, raglan: true, shape: softYoke,
  color: '#bb955f', trim: '#755238', weave: 'canvas', ease: .016, neck: -.012,
  extend: tails('camp'),
  finishDetails: (mesh, ctx) => easingCollar(ctx, mesh),
  decorate(ctx) {
    const detail = details(ctx);
    const { strip, face, reverse, stud, main, trim, dark } = detail;
    const top = throat(ctx), side = overlapSide(ctx);
    turnDown(ctx, face, { start: .24, tip: [.102, .348], cloth: shade(main, 1.04), thread: trim });
    strip([0, .002], [0, top], .030, dark);
    strip([side * .002, .002], [side * .002, top], .026, shade(main, 1.06), .006);
    for (const y of [.014, .075, .202, .306, top - .015]) stud(0, y, .007, horn, .010);
    for (const s of sides) {
      strap(ctx, s, horn, trim);
      strip([s * .085, .180], [s * .125, .269], .019, trim);
      strip([s * .085, .181], [s * .125, .270], .016, shade(main, 1.07), .005);
      strip([s * .027, .3], [s * .134, .33], .006, trim);
      strip([0, .275], [s * .139, .306], .008, trim, .003, reverse);
      strip([0, .282], [s * .139, .313], .012, shade(main, 1.1), .005, reverse);
    }
    waistBelt(ctx, detail);
  },
});

export const wardrobeVariety = includePatterns({ zip_hoodie: zipHoodie, belted_coat: beltedCoat });
