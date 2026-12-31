import { releasePattern, tailOf } from './coat-release.mjs';
import { crown, facedPanel } from './notions.mjs';
import { selected } from './patterns.mjs';
import { Color, MathUtils, Vector3 } from 'three';
import { forepart, overlapSide, shade, taping } from './coat-details.mjs';
import { isFitted } from './cut.mjs';
import { buttonhole, cuff, sewButton, sleeveVent } from './coat-lapel-buttons.mjs';
import { stayed } from '../shared/stays.mjs';
import { linen, oxford, oxfordStand, ribInsert } from './coat-lapel-shirt.mjs';
import { neckline, opening as neckOpening } from './shirt-collars.mjs';

const { sin, cos, PI, min, max } = Math;
const { lerp, smoothstep } = MathUtils;
const sides = [-1, 1];

// A pressed collar bridges the hollow above the clavicle. Fit a periodic
// quadratic spline through samples from the actual neck seam. The sparse
// side sections then turn smoothly even on the coarse pattern.
export function collarEdge(ctx) {
  const at = neckline(ctx), count = 40, step = 2 * PI / count;
  const sample = (i, d, h) => {
    const a = (i + count) % count * step - PI;
    const p = at(a, d, h), seam = at(a, 0, h);
    // At the shoulder a given depth in the pattern can run almost twice
    // as far across the cloth. Limit the actual width of the turned leaf.
    const reach = Math.hypot(p.x - seam.x, p.z - seam.z);
    return reach > .74 * d ? seam.lerp(p, .74 * d / reach) : p;
  };
  return (a, d, h) => {
    const t = (a + PI) / step, i = Math.round(t), f = t - i;
    const l = .5 * (.5 - f) ** 2, r = .5 * (.5 + f) ** 2;
    return sample(i, d, h).multiplyScalar(1 - l - r)
      .addScaledVector(sample(i - 1, d, h), l).addScaledVector(sample(i + 1, d, h), r);
  };
}

// Where the edge of a double-breasted front lies, out from the middle of the coat,
// at a height above the waist: past the other row of buttons as far as the lapel,
// then along the fold of that. In the units of the pattern.
// One that hangs open is cut with a narrower lap, or it would stand out in front.
const breast = { start: .203, gorge: .369 }, lap = { closed: [.068, .079], open: [.020, .024] };
const breastRoll = parted => t => .049 * t + .0024 * sin(PI * t) - lap[parted ? 'open' : 'closed'][1] * max(0, 1 - t) ** 3;
export function breastEdge(y, parted) {
  const { start, gorge } = breast;
  return y < start ? -lerp(...lap[parted ? 'open' : 'closed'], max(0, y / start)) : breastRoll(parted)(min(1, (y - start) / (gorge - start)));
}

function draft(ctx, face, peak) {
  const { shoulder, neck, belt } = ctx;
  const sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const low = (neckOpening(ctx) - belt) / sy;
  // The straight extension continues into the roll. The two break lines
  // cross well above the fastening, where the shirt first shows through.
  const single = !peak && isFitted(ctx);
  const start = peak ? breast.start : single ? .100 : .097, gorge = peak ? breast.gorge : .398;
  const opening = peak ? breastRoll(ctx.open === 1) : t => .062 * t + .0024 * sin(PI * t)
    - .032 / sx * max(0, 1 - t) ** 2.45;
  let cross = 0;
  while (opening(cross) < 0) cross += .005;
  const at = collarEdge(ctx), stand = peak ? null : oxfordStand(ctx, at, low);
  return { face, sx, sy, belt, low, at, stand, peak, single, start, gorge, opening, rolls: new Map(),
    closed: !ctx.open && !ctx.parts,
    hand: overlapSide(ctx), cross, throat: lerp(start, gorge, cross) };
}

// Pick stitching catches only the face of the cloth. Follow its contour
// directly, even where an edge leaves the supporting body panel.
function pick(ctx, count, line, dye) {
  if (ctx.level || ctx.simple) return;
  for (let i = 0; i < count; i++) {
    ctx.grid(1, 1, (u, v) => line((i + .16 + .53 * v) / count, u - .5), dye);
  }
}

// One piece from the break at the waist to the gorge. The fold is a
// return, a rounded roll, a shallow hollow and a turned free edge. As it
// reaches the top button the roll loses both its height and its width.
function lapel(ctx, cut, s) {
  const { grid, main, trim, level, simple } = ctx;
  const { face, peak, start, opening, hand, cross } = cut, parted = ctx.open === 1;
  const fine = !level && !simple, rows = fine ? 38 : 20, cols = fine ? 18 : 10;
  const cloth = main.clone().lerp(trim, .14);
  const top = cut.gorge;
  const tip = peak ? .407 : .359;
  // Measure across the roll, giving the notch a long, straight gorge.
  // Keep the outside corner within the armscye on narrow shoulders.
  const width = peak ? .091 : MathUtils.clamp((cut.single ? .069 : .076) / cut.sx, .071, .079);
  // Carry a little fullness through the belly of the lapel, with a
  // straight run into the button line and a crisp corner at the notch.
  const spread = v => .0016 + width * v + (peak ? .006 : .0095 * smoothstep(v, 0, .34)) * sin(PI * v);
  function leaf(u, v, lift = 0) {
    // Only the buttonhole side needs the full extension below the V.
    // The short return on the other side stays behind the fastening.
    const line = opening(v);
    const x = (s !== hand && line < 0 && !parted ? .1 * line : line) + spread(v) * u;
    const y = lerp(start, lerp(top, tip, u), v);
    const turn = smoothstep(v, 0, .34);
    const roll = .0105 * sin(PI * u ** .54) * (1 - .63 * u);
    // The underlap stays pressed until it emerges from under the roll.
    // Ease the outside corner into the chest over a longer run. Keep
    // the original turn inside the wide double-breasted fastening.
    const tucked = peak ? smoothstep(v, cross - .055, cross) : smoothstep(v, cross - .04, cross + .10);
    const free = s === hand || parted ? 1 : !cut.closed ? tucked
      : lerp(tucked, smoothstep(v, cross - .07, cross + .16), peak ? smoothstep(u, .3, .9) : 1);
    const profile = peak ? .0032 + (.0042 + roll) * (1 - u)
      + .0019 * sin(PI * u) - .0019 * smoothstep(u, .93, 1)
      : .0017 + (.0084 + 1.41 * roll) * max(0, 1 - u) ** 1.88 + .0013 * sin(PI * u)
        - .0011 * smoothstep(u, .94, 1);
    const thickness = s === hand ? .0012 * (1 - smoothstep(v, cross, cross + .08)) : 0;
    const z = .00035 + free * (.00285 + turn * profile + thickness);
    return face(s * x, y, z + lift);
  }
  // Continue the fastening beneath the middle of the roll. Keeping
  // horizontal courses, even on the chest, avoids shearing the darts.
  if (s === hand) {
    const fold = peak ? .69 : .5;
    cut.join = v => ({
      x: opening(v) + fold * (spread(v) - spread(0)),
      y: lerp(start, lerp(top, tip, fold), v),
    });
  }
  const first = ctx.vertexCount();
  grid(cols, rows, (u, v) => leaf(u, v), u =>
    shade(cloth, 1.035 + .115 * sin(PI * u ** .64) - .10 * smoothstep(u, .94, 1)));
  if (!peak || parted) {
    // The full facing follows the face around the break line. The
    // pressed double layer is visible beneath the lifted free edge.
    grid(cols, rows, (u, v) => leaf(u, v, -.0028), u => shade(cloth, .67 + .13 * u), { under: true });
  }
  grid(peak ? 4 : 7, rows, (u, v) => {
    const p = leaf(0, v);
    p.x += s * (.0025 * u - (peak ? .0017 : .0048) * sin(PI * u)) * smoothstep(v, 0, .34);
    p.z = lerp(p.z, face(p.x / cut.sx, (p.y - cut.belt) / cut.sy, .0003).z, u ** 1.35);
    return p;
  }, u => shade(cloth, 1 - .64 * u), { under: true });
  grid(3, rows, (u, v) => leaf(peak ? 1 - .025 * u * u : 1 + .010 * sin(PI * u),
    v, -(peak ? .0035 : .0028) * u),
    u => shade(cloth, 1 - .61 * u));
  grid(cols, 2, (u, v) => leaf(u, 1, -.0032 * v), (_, v) => shade(cloth, .98 - .5 * v));
  pick(ctx, peak ? 32 : 46, (v, d) => {
    const t = lerp(s === hand ? .16 : cross + .07, .975, v);
    return leaf(1 - (.0035 + .00055 * d) / (peak ? .002 + .067 * t : spread(t)), t, .00036);
  }, shade(main, .79));
  if (s > 0) {
    // Work a slanting boutonnière through the rolled panel itself.
    const slit = (x, y, h) => leaf(.67 + x / (peak ? .083 : spread(.881)),
      .881 + (y + (peak ? -.48 : .19) * x) / (top - start), h + .00036);
    buttonhole(ctx, slit, shade(main, .81), .022, peak ? .0037 : .0026);
  }
  cut.panels.push({ first, rows, cols, side: s });
  return leaf;
}

// Follow the roll line over the shoulders, then turn the upper collar
// down over its stand. The front shares the gorge seam with the lapel up
// to the notch. Beyond that point each leaf has its own free corner.
function collar(ctx, cut, s, leaf) {
  const { main, trim, grid, level, simple } = ctx;
  const { at, stand, face, low, sx, sy, belt, peak } = cut;
  const fine = !level && !simple, rows = fine ? 40 : 22, cols = fine ? (peak ? 16 : 20) : 10;
  const cloth = main.clone().lerp(trim, .32);
  const angle = (u, t) => s * lerp(peak ? 1.13 + .15 * u : .95 + .33 * u, PI, t);
  const radial = a => new Vector3(sin(a), 0, cos(a));
  function back(u, t, lift = 0) {
    const a = angle(u, t);
    const p = at(a, .003 + (peak ? .052 : .041) * u ** 1.18, .0035 + lift);
    if (stand) {
      // Nest the wool roll against the measured shirt band, leaving the
      // linen fold proud all the way around the nape. Ease out to the
      // shoulder over the width of the turned leaf. The chords of the
      // coarse cut need a little more room round the corner of the neck.
      const roll = stand(a, .56, (level ? .0108 : .0092) + lift);
      return p.lerp(roll, (1 - u) ** 2).addScaledVector(radial(a), .003 * sin(PI * u));
    }
    const height = lerp(.006, .016, smoothstep(t, 0, .34));
    p.y += height * (1 - u) ** 1.7;
    p.z += .002 * (1 - u);
    return p.addScaledVector(radial(a), .008 * (1 - u) + .0035 * sin(PI * u));
  }
  // Sew the stand to the neck seam itself. The fall rolls over it and
  // covers the seam, so the stand stays under the cloth all the way round.
  grid(rows, 5, (t, v) => at(angle(0, t), .004, .0008).lerp(back(0, t), v),
    (_, v) => shade(trim, .66 + .3 * v), { under: true });
  // The free edge spans the shoulder between coarse stations. Rest it on the
  // cloth it actually crosses rather than on the pattern line beneath.
  const top = crown(ctx.geometry);
  function supported(u, v, h) {
    const p = laid(u, v, h), over = smoothstep(v, .22, .36) * (1 - smoothstep(v, .72, .9)) * smoothstep(u, .15, .5);
    const y = over && top(p.x, p.z);
    if (y) p.y += over * MathUtils.clamp(y + .0042 - p.y, 0, .008);
    return p;
  }
  // Ease the change of pitch where the front joins the back. Carry
  // the edge past individual high spots on the shoulder seam.
  function upper(u, v, h = 0) {
    const p = supported(u, v, h);
    if (!cut.closed || Math.abs(v - .5) >= .2) return p;
    const t = smoothstep(u, .15, .65) * (1 - smoothstep(Math.abs(v - .5), .1, .2));
    if (!t) return p;
    const chord = supported(u, v - .05, h).lerp(supported(u, v + .05, h), .5);
    return p.lerp(chord, .5 * t);
  }
  function laid(u, v, h) {
    if (v >= .5) return back(u, 2 * v - 1, h);
    const t = 2 * v, notch = peak ? .34 : .40;
    const seam = leaf(min(u, notch), 1, peak ? .0009 : .00048);
    if (u > notch) {
      const tip = peak ? face(s * .111, .406, .006) : face(s * .121, .402, .0036);
      seam.lerp(tip, (u - notch) / (1 - notch));
    }
    const turn = back(u, 0);
    const arch = face(s * lerp(peak ? .066 : .061, .099, u), peak ? min(.429, low - .014) : .432,
      .0035 + (peak ? .010 : .016) * (1 - u) + .003 * sin(PI * u));
    const p = seam.lerp(arch, t).lerp(arch.lerp(turn, t), t);
    const y = (p.y - belt) / sy;
    const limit = peak ? low : .45;
    if (y < limit - .004) {
      const floor = face(p.x / sx, y, .0038 + .009 * (1 - u) + .004 * sin(PI * u)).z;
      p.z += max(0, floor - p.z) * smoothstep(t, 0, .3) * smoothstep(limit - y, .004, .022);
    }
    return p.addScaledVector(radial(angle(u, 0) * t), h);
  }
  const facing = (!peak || cut.closed) && facedPanel(cut, s, cols, rows / 2, (u, t) => upper(u, t / 2));
  grid(cols, rows, (u, v) => facing && v <= .5 ? facing(u, v * 2) : upper(u, v), (u, v) =>
    shade(cloth, !v ? .77 : 1 + .095 * sin(PI * u) - .08 * smoothstep(u, .94, 1)));
  if (facing) {
    // Continue the turned inner edge of the lapel to the shoulder.
    // The shirt below follows this same line, including on coarse cuts.
    const rim = Array.from({ length: rows / 2 + 1 }, (_, i) => upper(0, i / rows));
    grid(6, rows / 2, (u, v) => {
      const p = rim[Math.round(v * rows / 2)].clone();
      p.x += s * (.0025 * u - (peak ? .0017 : .0048) * sin(PI * u)) * (1 - v);
      p.z -= .013 * u ** 1.35 * (1 - v * v);
      return p;
    }, u => shade(cloth, 1 - .64 * u), { under: true });
  }
  grid(2, rows, (u, v) => upper(1, v, -.0032 * u), u => shade(cloth, 1 - .58 * u));
  grid(cols, 2, (u, v) => upper(u, 0, -.0028 * v), (_, v) => shade(cloth, .84 - .47 * v));
  pick(ctx, 40, (v, d) => upper(.933 + d * .013, .025 + v * .975, .00054), shade(main, .75));
}

// A pressed TV fold. One corner of the second turn sits just above
// the first, with a round, doubled selvage along each horizontal edge.
function pocketSquare(grid, at) {
  const linen = new Color('#fffaf0');
  for (const back of [true, false]) {
    function fold(u, v, h = 0) {
      const x = back ? .384 + .502 * u : .342 + .569 * u;
      const top = 1.65 - .058 * u - .034 * sin(PI * u) + (back ? .135 - .226 * u : 0);
      const d = (back ? .0011 : .0027) + .00048 * sin(PI * u) - .00031 * u ** 7;
      return at(x + .006 * v, lerp(.90, top, v), lerp(.00065, d, smoothstep(v, 0, .35)) + h);
    }
    const dye = shade(linen, back ? .88 : 1);
    grid(20, 6, (u, v) => fold(u, v), (u, v) => shade(dye, .85 + .15 * v - .11 * u ** 10));
    grid(20, 5, (u, v) => {
      const p = fold(u, 1, -.00074 * (1 - cos(PI * v)));
      p.y += .00074 * sin(PI * v);
      return p;
    }, (_, v) => shade(dye, 1.03 - .25 * v));
    for (const edge of [0, 1]) {
      grid(2, 6, (u, v) => fold(edge, v, -.0015 * u), u => shade(dye, .90 - .21 * u));
    }
  }
}

// Press the inside end of the welt down where it slips beneath the lapel.
export function breastPocket(ctx, face, length = .075) {
  const { grid, main } = ctx;
  const at = (u, v, z) => face(.062 + length * u + .0013 * v,
    .234 + .012 * u + .014 * v - .0015 * sin(PI * u), z);
  const turn = u => smoothstep(u, .33, .58) * smoothstep(1 - u, 0, .12);
  grid(20, 2, (u, v) => at(u, .93 + .16 * v, .0008), shade(main, .44));
  const lip = (u, v) => .0017 + turn(u) * (.00045 + .00075 * sin(PI * v) + .0017 * v);
  grid(20, 6, (u, v) => at(u, v, lip(u, v)), (u, v) => shade(main, !v ? .54 : v === 1 ? .93 : 1.08));
  grid(20, 2, (u, v) => at(u, 1, lerp(lip(u, 1), .0006, v)), (_, v) => shade(main, .85 - .44 * v));
  // The handkerchief uses the finer cotton weave of the shirt.
  return cotton => pocketSquare(cotton.grid, at);
}

// The cutaway is already sewn. Take the matching row of the facing
// directly from it, including its pitch, instead of projecting onto the
// coarser coat beneath. Even a small step here casts a transverse shadow.
export function waistTurn(ctx) {
  const { belt } = ctx, tail = tailOf(ctx);
  const row = new Map();
  if (!tail) return row;
  const { position, normal } = tail.mesh.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) !== Math.fround(belt) || position.getZ(i) <= 0) continue;
    const x = position.getX(i), z = position.getZ(i);
    if (row.has(x) && row.get(x).z >= z) continue;
    const nz = normal.getZ(i);
    const slope = Math.abs(nz) > .08 ? MathUtils.clamp(-normal.getY(i) / nz, -.38, .38) : 0;
    row.set(x, { z, slope });
  }
  return row;
}

function fastening(ctx, cut) {
  const { grid, main } = ctx;
  const { face, hand, peak, sx, start } = cut;
  const parted = ctx.open === 1;
  // A full forepart, with just the last 1.5 mm turned in. The leading
  // edge meets the facing below the waist at the same physical station.
  const edge = y => peak ? sx * breastEdge(min(y, start - 1e-6), parted) : -.032;
  const turn = forepart(peak, sx, parted), cols = turn.length - 1, seam = waistTurn(ctx), lower = .021;
  // The second horn stays on the underlap, wholly beneath the outer cloth,
  // which a little ease lifts over it. Its eye is empty, just past centre.
  const loose = -.0195 * hand;
  const ease = (x, y) => peak || cut.single ? 0
    : .0029 * (1 - smoothstep(Math.hypot(x - loose, y - lower), .010, .039));
  // Keep the 5 mm stitch spacing over the waist folds on both LODs.
  const rows = peak ? 64 : 49;
  const width = turn.at(-1)[0], far = edge(0) + width;
  const waistRows = peak ? 40 : 20;
  // The upper horn passes through a worked horizontal slit. The two
  // lips have independent stitches, joined again outside the keyhole.
  const left = turn.findLastIndex(([x]) => x <= .020);
  const right = turn.findIndex(([x]) => x >= .043);
  cut.forepart = { first: ctx.vertexCount(), cols, rows, waistRows, left, right };
  const forward = (hand, under = 0) => grid(cols, rows, (u, v) => {
    const [x, h] = turn[Math.round(u * cols)];
    const course = Math.round(v * rows);
    const row = !peak && course > waistRows ? course - 1 : course;
    const y = start * row / waistRows;
    const line = row <= waistRows ? { x: edge(y) / sx, y }
      : cut.join((peak ? .63 : .62) * (row - waistRows) / (rows - waistRows));
    const offset = lerp(line.x, far / sx, x / width);
    const p = face(hand * offset, line.y, under ? min(h, .0012) - under : h);
    if (!peak && row === waistRows) {
      const room = .0003 + .00195 * (1 - smoothstep(Math.abs(p.x), .006, .018));
      p.y += course === waistRows ? -room : room;
    }
    const stitch = seam.get(Math.fround(p.x)), d = p.y - ctx.belt;
    if (stitch && d < .023) p.z = lerp(stitch.z + d * stitch.slope, p.z, smoothstep(d, .004, .023));
    p.z += ease(p.x, line.y);
    return p;
  }, u => shade(main, under ? .7 : !u ? .61 : u * cols < 2 ? .87 : 1),
  { under: under > 0, skip: peak ? undefined : (i, j) => j === waistRows + 1 && i > left && i <= right });
  // Each front of an open coat shows its lap, and the inside of that.
  // Its edge is taped, on under the roll of the lapel, so that no fold of the waist notches it.
  const taped = k => k % (cols + 1) < taping;
  if (parted) for (const s of sides) ctx.on(s, () => stayed(grid, .08, () => { forward(s); forward(s, .003); }, false, taped));
  else forward(hand);
  if (peak) return;
  cut.buttons = [];
  for (const y of cut.single ? [start] : [lower, start]) {
    const eye = ctx.vertexCount();
    // The eye sits on the centre line under the shank. The worked slit
    // extends into the forepart, a few millimetres past the button rim.
    buttonhole(ctx, (x, dy, h) => {
      const offset = hand * ((y === start ? 0 : .0085) - x);
      return face(offset / sx, y + dy, .0029 + ease(offset, y + dy) + h * .55);
    }, shade(main, .91), .023, .0023, y === start);
    // The unfastened underlap has sprung out towards the cutaway.
    const lift = y === lower ? .0001 : .0037;
    const centre = y === lower ? loose : 0;
    const first = ctx.vertexCount();
    const disc = sewButton(ctx, (x, dy, h) => face((x + centre) / sx, y + dy, lift + h), .0098, 'horn', .14 + y * 4);
    cut.buttons.push({ eye, first, disc, end: ctx.vertexCount(), centre, y });
  }
}

// A dart gradually takes in the fullness at the waist. Fade the needle
// marks as the seam runs out below the breast and above the hip pocket.
export function dart({ grid, main, level }, surface, s, back) {
  const length = back ? .30 : .157;
  const fold = v => smoothstep(v, 0, .23) * (1 - smoothstep(v, .61, 1));
  grid(4, level ? 16 : 30, (u, v) => {
    const x = back ? .086 + .010 * v : .071 + .014 * v;
    const dip = .00015 * sin(2 * PI * u) * fold(v);
    return surface(s * (x - .0025 * sin(PI * v) + .0025 * (u - .5)), .007 + length * v, .00034 + dip);
  }, (u, v) => shade(main, 1 + (u === .5 ? -.14 : u === .25 ? .045 : 0) * fold(v)));
}

// Past the ends of the shirt front and down inside its collar the coat itself
// shows, so there it takes the colour of the shirt. A face that reaches out from
// under the collar of the coat keeps its own.
function* lined(ctx, { at, belt, sx, sy, start, gorge, opening, peak, closed }) {
  const { geometry: { index, attributes: { position, color } }, neck } = ctx;
  const dye = shade(new Color(linen(ctx, peak)), .82), p = new Vector3(), beneath = new Uint8Array(position.count);
  // The storm collar turns away from the sloping peacoat shoulder.
  // Stop the lining colour inside that turn.
  const covers = peak ? .015 : .03, beyond = new Float32Array(position.count);
  const measure = i => {
    p.fromBufferAttribute(position, i);
    const t = ((p.y - belt) / sy - start) / (gorge - start), x = p.x - neck.x, z = p.z - neck.z;
    if (t < 0) return Infinity;
    const seam = at(Math.atan2(x, z), 0, 0), out = Math.hypot(x, z) - Math.hypot(seam.x - neck.x, seam.z - neck.z);
    // At the shoulder the wool rolls away from the seam. The upper
    // sleeve showing in the gap must keep the coat colour.
    const shoulder = closed ? smoothstep(Math.abs(p.x) / sx, .053, .081) : 0;
    const down = Math.hypot(max(0, out), max(0, seam.y - p.y)) + shoulder * (covers - .006);
    // Continue the lining up the open throat of the storm collar.
    // When the wearer bends forward the rib compresses against this
    // part of the shell, well above the end of the lapel.
    const storm = peak && closed ? smoothstep(t, .84, 1) : 0;
    const inside = lerp(sx * opening(min(1, t)) - .010, sx * opening(min(1.52, t)), storm);
    if (z > 0 && Math.abs(p.x) < inside) beneath[i] = 2;
    else if (down < covers) beneath[i] = 1;
    return down;
  };
  for (let i = 0; i < position.count; i++) {
    if (!(i % 4096)) yield;
    beyond[i] = measure(i);
  }
  yield;
  for (let k = 0; k < index.count; k += 3) {
    const face = [0, 1, 2].map(c => index.getX(k + c));
    if (face.some(i => beneath[i] < 2 && beyond[i] >= covers)) for (const i of face) if (beneath[i] === 1) beneath[i] = 0;
  }
  beneath.forEach((on, i) => { if (on) color.setXYZ(i, dye.r, dye.g, dye.b); });
}

export function* tailoredFront(details, ctx, peak = false) {
  const { strip, face, reverse, main } = details;
  const cut = draft(ctx, face, peak);
  const cuffs = [];
  cut.panels = [];
  // The sleeve vent is cut from the same cloth right through to the
  // wrist. Only the turned underside takes the darker facing dye.
  const { position, color } = ctx.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i)) < 1.65 * ctx.shoulder.x || ctx.inset[i] > .033 || ctx.inset[i] < .002) continue;
    color.setXYZ(i, main.r, main.g, main.b);
  }
  const parted = ctx.open === 1;
  if (!parted) yield* lined(ctx, cut);
  for (const s of sides) {
    yield;
    let leaf;
    ctx.on(parted && s, () => { leaf = lapel(ctx, cut, s); });
    yield;
    collar(ctx, cut, s, leaf);
    cut.panels.at(-1).end = ctx.vertexCount();
    if (!peak) {
      const wrist = cuff(ctx, s, ctx.spec.sleeve);
      cuffs.push(wrist);
      yield;
      sleeveVent(ctx, wrist);
      yield;
      // The outer forepart already ends at the dart.
      if (s !== cut.hand) dart(ctx, face, s, false);
      dart(ctx, reverse, s, true);
    }
  }
  yield;
  fastening(ctx, cut);
  yield;
  // Worn open over a belly, there is nothing left to unbutton.
  if (!peak && !ctx.parts) cut.closure = yield* releasePattern(ctx, cut);
  if (!peak) cut.square = breastPocket(ctx, face, cut.single ? .067 : .075);
  const seam = () => strip([0, .0005], [0, .439], .0022, shade(main, .62), .002, reverse);
  if (parted) return seam();
  const layers = !peak || selected(ctx.recipe, 'oxford_shirt') ? yield* oxford(ctx, cut, cuffs) : yield* ribInsert(ctx, cut);
  ctx.panel('lapels', { layers, panels: cut.panels, forepart: cut.forepart, hand: cut.hand, closure: cut.closure, belt: cut.belt, sy: cut.sy,
    throat: cut.throat, gorge: cut.gorge, start: cut.start, peak });
  seam();
}
