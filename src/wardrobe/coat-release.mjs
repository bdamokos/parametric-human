import { BufferAttribute, MathUtils } from 'three';
import { createHelperDriver } from '../shared/helpers.mjs';
import { motionPanels } from '../shared/cloth.mjs';
import { shade } from './coat-details.mjs';
import { sewButton } from './coat-lapel-buttons.mjs';

const { smoothstep, lerp } = MathUtils;
const { abs, sin, PI } = Math;

// How far a buttonhole gives at `x` from its middle when a button goes through.
const lens = x => Math.sqrt(Math.max(0, 1 - (x / .0112) ** 4));

// How much of the shirt goes down behind the waistband, in metres.
const tucked = .010;

// The cutaway sewn to this coat.
export function tailOf({ figure, level, mesh }) {
  return motionPanels(figure).find(p => p.kind === 'tails' && p.mesh.material.name === mesh.material.name && figure.lod[level].includes(p.mesh));
}

// How far out the edge of an open quarter lies, by the depth under the waist.
function edgeLine(ctx, belt) {
  const { mesh, data: { edges } } = tailOf(ctx), { position } = mesh.geometry.attributes, line = [];
  for (let j = 0; j < edges.length; j += 2) if (edges[j + 1] > 0) line.push([belt - position.getY(edges[j]), position.getX(edges[j]) + edges[j + 1]]);
  return down => {
    const n = line.findIndex(([d], i) => i && (d > down || i === line.length - 1)), [a, x] = line[n - 1], [b, y] = line[n];
    return lerp(x, y, MathUtils.clamp((down - a) / (b - a), 0, 1));
  };
}

// The free edges taper back into the fixed roll above the sternum.
// Express every station in the same paper pattern as the closed chest.
function gap(y) {
  return .056 - .024 * smoothstep(y, .01, .235);
}

export function* releasePattern(ctx, cut) {
  const { hand, sx, sy, belt, face, panels, forepart, start, buttons, opening, gorge } = cut;
  const wool = [], cotton = [], lips = [];
  function move(i, p, x, y, height, grip = 0) {
    // The last stitch above the waist seam is as low as the coat can be measured.
    const target = face(x / sx, Math.max(y, .003), height);
    wool.push(i, x - p.x, target.z - p.z, grip);
  }
  for (const { first, end, side } of panels) {
    for (let i = first; i < end; i++) {
      const p = ctx.vertexAt(i), y = (p.y - belt) / sy;
      if (y >= .31 || p.z <= 0) continue;
      const line = opening((y - start) / (gorge - start));
      const edge = sx * (side !== hand && line < 0 ? .1 * line : line);
      const shift = Math.max(0, gap(y) - edge);
      if (!shift) continue;
      const h = p.z - face(p.x / sx, y, 0).z;
      // At the button the lapel lies on the front below it, so that they share
      // one edge from every side, and rolls off it further up.
      const lift = (side === hand ? lerp(.0056, .007, smoothstep(y, start, start + .04)) : lerp(.0088, .010, smoothstep(y, start, start + .04)))
        * (1 - smoothstep(y, start, .24));
      move(i, p, p.x + side * shift, y, h + lift, side === hand ? 1 - smoothstep(y, start, .17) : 0);
    }
  }
  const { first, rows, cols, waistRows, left, right } = forepart;
  yield;
  for (let j = 0; j <= rows; j++) {
    const row = first + j * (cols + 1), edge = hand * ctx.vertexAt(row).x;
    const span = hand * ctx.vertexAt(row + cols).x - edge;
    for (let k = 0; k <= cols; k++) {
      const i = row + k, p = ctx.vertexAt(i), y = (p.y - belt) / sy;
      const u = (hand * p.x - edge) / span;
      const shift = Math.max(0, gap(y) - edge);
      const x = p.x + hand * shift * (1 - .63 * u);
      const free = 1 - smoothstep(y, .16, .26);
      const h = p.z - face(p.x / sx, y, 0).z;
      const fold = lerp(.0095, .002, smoothstep(u, .02, 1)) + (k === 0 ? -.0015 : 0);
      const load = (1 - smoothstep(abs(y - start), .012, .083)) * (1 - smoothstep(u, .52, .98));
      move(i, p, x, y, lerp(h, fold, free), load);
      if (k >= left && k <= right && (j === waistRows || j === waistRows + 1)) {
        lips.push(i, (j === waistRows ? -1 : 1) * lens(p.x), (j === waistRows ? -1 : 1) * (.0005 + .00195 * (1 - smoothstep(abs(p.x), .006, .018))));
      }
    }
  }
  for (const button of buttons) {
    const { eye, first, end, centre, y } = button;
    const x = -hand * (gap(y) + .019);
    button.pivot = face(centre / sx, y, centre ? .0027 : .0063);
    button.delta = face(x / sx, y, .0095).sub(button.pivot);
    for (let i = eye; i < first; i++) {
      const p = ctx.vertexAt(i), along = hand * p.x;
      const X = hand * (gap(y) + .018 + along * .57);
      move(i, p, X, (p.y - belt) / sy, .0094 + .45 * (p.z - face(p.x / sx, y, .003).z), centre ? 0 : 1);
      if (!centre) {
        const side = Math.sign(p.y - button.pivot.y);
        lips.push(i, side * lens(p.x), side * .0022 * (1 - smoothstep(abs(p.x), .004, .010)));
      }
    }
    button.anchor = first;
    let best = Infinity;
    for (let i = first; i < end; i++) {
      const q = ctx.vertexAt(i).sub(button.pivot);
      const distance = Math.hypot(q.x, q.y, q.z - .002);
      if (distance < best) { best = distance; button.anchor = i; }
    }
  }

  // The return of the button-bearing side sits under the outer wool
  // until the two independent fronts are drawn apart.
  const edgeAt = edgeLine(ctx, belt), facing = ctx.vertexCount(), count = ctx.level ? 22 : 36, below = .029 / sy;
  ctx.grid(8, count, (u, v) => {
    // It laps over the seam, and ends on the first course of the quarter, whose
    // edge it follows there.
    const y = lerp(-below, .223, v), rim = y < 0 ? Math.max(gap(y), edgeAt(-y * sy)) : gap(y);
    const x = -hand * (rim + lerp(.041, .022, smoothstep(-y, 0, below)) * u);
    const p = face(x / sx, Math.max(y, .003), -.015);
    p.y = belt + y * sy;
    const h = lerp(.009, .0014, smoothstep(u, 0, 1)) - (!u ? .0017 : 0);
    move(ctx.vertexCount(), p, x, y, lerp(h, -.003, smoothstep(y, .14, .223)));
    return p;
  }, u => shade(ctx.main, !u ? .62 : 1));
  hang(ctx, cut, wool, edgeAt);
  return { wool: Float32Array.from(wool), cotton, lips, buttons, hand, facing, tucked, createHelperDriver };
}

// The cutaway is sewn to the forepart column by column. Its stitches at the
// waist go where the forepart goes, and further down it hangs freely.
function hang(ctx, { forepart: { first, cols }, belt }, wool, edgeAt) {
  const { mesh, data: { forepart, quarters, length, start } } = tailOf(ctx), { position } = mesh.geometry.attributes;
  const above = new Map(), own = new Map(), width = cols + 1;
  for (let j = 0; j < wool.length; j += 4) if (wool[j] >= first && wool[j] <= first + cols) above.set(wool[j] - first, wool.slice(j + 1, j + 4));
  for (let j = 0; j < quarters.length; j += 4) if (quarters[j] >= forepart.first && quarters[j] <= forepart.first + cols) own.set(quarters[j] - forepart.first, quarters[j + 1]);
  for (let j = 0; j < quarters.length; j += 4) {
    const i = quarters[j] - forepart.first, k = i % width, down = belt - position.getY(quarters[j]);
    if (i < 0 || i >= width * (forepart.rows + 1)) {
      // The quarters stand out as far as the fronts above them, so that each
      // front has one edge from the lapel to the hem.
      const x = position.getX(quarters[j]) + quarters[j + 1], within = Math.abs(x) - edgeAt(down);
      quarters[j + 2] += .006 * (1 - smoothstep(within, .004, .026)) * (1 - smoothstep(down, start * length, length));
      continue;
    }
    quarters[j + 1] += (above.get(k)[0] - own.get(k)) * (1 - smoothstep(down, 0, .07));
    quarters[j + 2] += above.get(k)[1] * (1 - .6 * smoothstep(down, .02, .16));
    quarters[j + 3] += above.get(k)[2] * (1 - smoothstep(down, 0, .06));
  }
}

// Continue the Oxford down to the waistband. The placket and its pearls
// are tucked inside the closed jacket and eased out as the rolls part.
export function shirtExtension(ctx, cut, dye, trim) {
  const { face, sx, sy, belt, throat, closure, opening, start, gorge } = cut;
  const { cotton } = closure;
  const end = throat + .073;
  const surface = (x, y, h = 0) => {
    const fold = .0011 * sin(143 * x + 23 * y) * smoothstep(abs(x), .012, .04);
    return face(x / sx, y, .0031 + fold + h);
  };
  const top = ctx.vertexCount();
  const folds = new Map();
  ctx.grid(20, 8, (u, v) => {
    folds.set(ctx.vertexCount(), 1 - v);
    const p = surface((2 * u - 1) * .057, .0005);
    p.y -= tucked * (1 - v);
    return p;
  }, u => shade(dye, .8 + .20 * smoothstep(Math.min(u, 1 - u), 0, .1)));
  ctx.grid(22, ctx.level ? 23 : 38, (u, v) => {
    const y = lerp(.0005, end, v);
    return surface((2 * u - 1) * (gap(y) + .001), y);
  }, u => shade(dye, .8 + .20 * smoothstep(Math.min(u, 1 - u), 0, .1)));
  ctx.grid(8, 24, (u, v) => surface(.027 * (u - .5), lerp(.0005, end, v),
    .0012 + .0004 * sin(PI * u)), u => !u || u === 1 ? trim : dye);
  for (let y = .366 - .077; y > .018; y -= .077) {
    if (y >= throat + .027) continue;
    sewButton(ctx, (x, dy, h) => surface(x, y + dy, .0019 + h), .0052, 'pearl', y * 23);
  }
  for (let i = top; i < ctx.vertexCount(); i++) {
    const p = ctx.vertexAt(i), y = (p.y - belt) / sy;
    const tuck = smoothstep(y, throat, end) * (1 - smoothstep(abs(p.x) - sx * opening((y - start) / (gorge - start)), 0, .006));
    cotton.push(i, .026 - .009 * tuck, folds.get(i) ?? 0, gap(y));
    ctx.lower(i, .026);
  }
  closure.cotton = Float32Array.from(cotton);
  closure.inside = [top, ctx.vertexCount()];
}

// The extension is drawn from the moment the fronts part. Under a closed jacket
// nobody sees it, and where the trunk bends over the lap the coat folds in
// deeper than it lies.
export function stow({ geometry }, { inside: [first, end] }) {
  const { index } = geometry, { array } = index, corner = k => array[k - k % 3];
  geometry.userData.sewnIndex = index;
  geometry.setIndex(new BufferAttribute(array.filter((_, k) => corner(k) < first || corner(k) >= end), 1));
}
