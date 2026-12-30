// Popped collars and unbuttoned barrel cuffs. Loaded on demand through
// `enableWardrobeStyling()` so the default bundle stays unchanged.
import { Color, MathUtils, Vector3 } from 'three';
import { skinBlender } from '../garment.mjs';
import { made } from '../shared/pose-grid.mjs';
import { overlapSide, pressStud, shade } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { buttonhole, sewButton } from './coat-lapel-buttons.mjs';
import { neckRadius } from './coat-lapel-shirt.mjs';
import { neckline } from './shirt-collars.mjs';
import { sleeveData } from './sleeve-pattern.mjs';

const { abs, atan2, cos, hypot, max, min, PI, sin } = Math;
const { lerp, smoothstep } = MathUtils;
const pearl = new Color('#f4ebd6');
const radial = a => new Vector3(sin(a), 0, cos(a));

export function readCollar(options) {
  if (options.collar === undefined) return 'down';
  if (options.collar !== 'up' && options.collar !== 'down') {
    throw new RangeError('Expected collar as up or down');
  }
  return options.collar;
}

export function readCuff(options) {
  if (options.cuff === undefined) return 'buttoned';
  if (options.cuff !== 'buttoned' && options.cuff !== 'unbuttoned') {
    throw new RangeError('Expected cuff as buttoned or unbuttoned');
  }
  return options.cuff;
}

// Smooth neck/chest skin weights for vertices of a popped collar above the neck
// seam, avoiding jaw or shoulder weight jumps when the head turns or arms lift.
export function fitPoppedCollar(mesh, { figure, neck }) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const bones = figure.skeleton.bones;
  const chest = bones.indexOf(figure.bones.spine_03);
  const throat = bones.indexOf(figure.bones.neck_01);
  if (chest < 0 || throat < 0) return;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i) - neck.z;
    if (y < neck.y - .04 || hypot(x, z) > .14) continue;
    const rise = y - neck.y + .14 * z;
    const share = .08 + .66 * smoothstep(rise, -.026, .058);
    skinIndex.setXYZW(i, chest, throat, 0, 0);
    skinWeight.setXYZW(i, 1 - share, share, 0, 0);
  }
}

// Natural radial profile for a turned-up collar: follows the neck cylinder
// closely at back and sides with a gentle convex roll and slight inward turn
// at the rim, opening softly outward only near the front collar points.
function collarFlare(v, front, a, baseFlare = .0025, frontFlare = .0075) {
  const backRoll = baseFlare * sin(PI * v) + .0016 * v * (1 - .55 * v * v);
  const tipOpen = frontFlare * front * v ** 1.15;
  const wave = .0008 * sin(3 * a + .5) * sin(PI * v);
  return backRoll + tipOpen + wave;
}

// Popped ribbed polo collar: stands up cleanly around the back and sides of the
// neck, keeping the pale tipping stripe near the upper rim with both inner and
// outer faces.
export function poppedPoloCollar(ctx) {
  const { grid, level, neck, trim } = ctx;
  const at = neckline(ctx, true), radius = neckRadius(ctx), half = level ? 24 : 40;
  const stations = Array.from({ length: 2 * half + 1 }, (_, i) => {
    const side = i < half ? -1 : 1, t = 1 - abs(i - half) / half;
    const a = side * lerp(.055, PI, t), out = radial(a);
    const seam = at(a, 0, 0);
    // The band lies on the shirt over the seam, and covers the cut edge there.
    const seat = [[.0055, .0004], [.0042, .0030], [.0005, .0044]].map(([d, h]) => at(a, d, h));
    const rise = .008 * smoothstep(abs(a), 0, .6);
    const origin = neck.clone().setY(seam.y + rise);
    const room = lerp(.008, level ? .0065 : .0045, smoothstep(abs(a), .85, 1.32));
    const reach = min(hypot(seam.x, seam.z - neck.z) + .003, radius(origin, out) + room);
    // The seam runs wide of the neck over the shoulder. The band leans in from there as it rises.
    const lean = max(0, hypot(seam.x, seam.z - neck.z) - reach);
    const top = origin.addScaledVector(out, reach);
    return { seat, top, out, a, t, side, lean };
  });
  for (let pass = 0; pass < 3; pass++) for (const row of [stations.map(s => s.top), ...[0, 1, 2].map(j => stations.map(s => s.seat[j]))]) {
    const prev = row.map(p => p.clone());
    for (let i = 1; i < row.length - 1; i++) row[i].lerp(prev[i - 1].lerp(prev[i + 1], .5), .5);
  }
  const rows = level ? 10 : 15, depth = .0022;
  const height = v => (Math.round(v * rows) - 3) / (rows - 3);
  const edge = shade(trim, .70), inside = shade(trim, .78);
  function point(u, v, h = 0) {
    const { seat, top, out, a, t, side, lean } = stations[Math.round(u * 2 * half)];
    const j = Math.round(v * rows);
    if (j < 3) return seat[j].clone().addScaledVector(out, h);
    const w = height(v);
    const front = 1 - smoothstep(abs(a), .12, .95);
    const asym = .0010 * side * front;
    const tall = lerp(.026, .038, smoothstep(t, 0, .48)) + asym;
    const flare = collarFlare(w, front, a, .0024, .0065);
    const p = top.clone();
    p.y += tall * w;
    p.addScaledVector(out, flare + lean * (1 - w) ** 2 + h);
    return p;
  }
  const stripe = v => height(v) >= .80 && height(v) <= .90;
  grid(2 * half, rows, (u, v) => point(u, v, 0), (u, v) => stripe(v) ? pearl : !u || u === 1 || v === 1 ? edge : trim);
  grid(2 * half, rows, (u, v) => point(u, v, -depth), (_, v) => stripe(v) ? shade(pearl, .82) : inside, { under: true });
  grid(2 * half, 2, (u, v) => point(u, 1, -depth * v), (_, v) => shade(trim, .95 - .25 * v));
  for (const end of [0, 1]) grid(2, rows, (u, v) => point(end, v, -depth * u), u => shade(trim, .95 - .25 * u));
}

// Popped Oxford shirt collar leaf: continues upward from the neckband stand
// cleanly around the neck with soft outward turn at the front points.
export function poppedOxfordLeaf(ctx, cut, pattern, dye, trim) {
  const { grid, level, simple } = ctx;
  const { s, start, join, closed } = pattern;
  const fine = !level && !simple, cols = fine ? 48 : 24, rows = fine ? 14 : 8;
  const depth = .0015;
  function leaf(u, v, h = 0) {
    const t = u * (.52 + .48 * u), a = lerp(start, PI, t), angle = s * a;
    const dir = radial(angle), root = join(a);
    const front = 1 - smoothstep(a, start, 1.05);
    const asym = s > 0 ? .0010 : -.0008;
    const tall = lerp(.025, .029, smoothstep(a, start, 1.25)) + asym * front;
    const flare = collarFlare(v, front, angle, .0020, closed ? .0045 : .0078);
    const p = root.clone();
    p.y += tall * v;
    p.addScaledVector(dir, flare + h);
    if (!closed) p.x += s * .0020 * front * v;
    return p;
  }
  grid(cols, rows, (u, v) => leaf(u, v), (u, v) =>
    fine && (v >= .92 || (u === 2 / cols && v > .1)) ? shade(dye, .92) : dye);
  grid(cols, rows, (u, v) => leaf(u, v, -depth), shade(dye, .84), { under: true });
  grid(cols, 2, (u, v) => leaf(u, 1, -depth * v), (_, v) => shade(dye, .96 - .28 * v));
  grid(2, rows, (u, v) => leaf(0, v, -depth * u), u => shade(dye, .96 - .28 * u));
}

// Popped shirt collar for western_shirt (replaces turn-down collar in shirt-collars.mjs).
export function poppedShirtCollar(ctx, at, { dye, start }) {
  const { grid, level } = ctx;
  const rows = level ? 7 : 11, cols = level ? 16 : 28, depth = .0020;
  const edge = shade(dye, .69), inside = shade(dye, .80);
  for (const side of [-1, 1]) {
    const leaf = (t, v, h = 0) => {
      const u = t * (.48 + .52 * t), a = lerp(start, PI, u), angle = side * a;
      const base = at(angle, .012, .0004), seam = at(angle, .003, .0024), dir = radial(angle);
      if (v <= .14) return base.lerp(seam, v / .14).addScaledVector(dir, h);
      const w = (v - .14) / .86;
      const front = 1 - smoothstep(a, start, 1.0);
      const tall = lerp(.029, .038, smoothstep(u, 0, .45)) + (side > 0 ? .0010 : -.0008) * front;
      const flare = collarFlare(w, front, angle, .0024, .0075);
      const p = seam.clone();
      p.y += tall * w;
      p.addScaledVector(dir, flare + h);
      return p;
    };
    grid(cols, rows, (u, v) => leaf(u, v, 0), (u, v) => v === 1 || u === 0 ? edge : dye);
    grid(cols, rows, (u, v) => leaf(u, v, -depth), inside, { under: true });
    grid(cols, 2, (u, v) => leaf(u, 1, -depth * v), (_, v) => shade(dye, .94 - .28 * v));
    grid(2, rows, (u, v) => leaf(0, v, -depth * u), u => shade(dye, .94 - .28 * u));
  }
}

// Popped casual jacket collar for denim_jacket and field_jacket.
export function poppedCasualCollar(ctx, { start, cloth, thread }) {
  const { grid, level, simple } = ctx;
  const fine = !level && !simple, cols = fine ? 32 : 18, rows = fine ? 12 : 7;
  const at = collarEdge(ctx), depth = .0030, parted = Boolean(ctx.open);
  function stand(a, v, inside = 0) {
    const p = at(a, .018 * (1 - v), .0038);
    p.y += .007 * v;
    return p.addScaledVector(radial(a), .002 * v - inside);
  }
  // Undone, the band runs on to the edge of each front. That lies to one side of
  // the middle, as the fronts lap.
  const lap = parted ? ctx.spec.fastening.line(.4, overlapSide(ctx)) * ctx.shoulder.x / .18 : 0;
  const edge = parted ? atan2(lap, at(0, 0, 0).z - ctx.neck.z) : 0;
  const emit = (side, fn) => parted && ctx.on ? ctx.on(side, fn) : fn();
  if (!parted) {
    grid(2 * cols, 5, (u, v) => stand(PI * (2 * u - 1), v), (_, v) => shade(cloth, !v ? .68 : .91));
  }
  for (const s of [-1, 1]) emit(s, () => {
    if (parted) {
      const from = edge + s * .03;
      grid(cols, 5, (u, v) => stand(lerp(from, s * PI, u), v), (_, v) => shade(cloth, !v ? .68 : .91));
      grid(cols, 2, (u, v) => stand(lerp(from, s * PI, u), 1, depth * v), (_, v) => shade(cloth, .91 - .3 * v));
      grid(2, 5, (u, v) => stand(from, v, depth * u), u => shade(cloth, .91 - .3 * u));
    }
    const leaf = (u, v, h = 0) => {
      const t = u * (.50 + .50 * u), a = lerp(start, PI, t), angle = s * a, dir = radial(angle);
      const front = 1 - smoothstep(a, start, 1.05);
      const tall = lerp(.032, .041, smoothstep(t, 0, .45)) + (s > 0 ? .0012 : -.0009) * front;
      const flare = collarFlare(v, front, angle, .0032, .0090);
      const p = stand(angle, 1);
      p.y += tall * v;
      p.addScaledVector(dir, flare + h);
      return p;
    };
    grid(cols, rows, (u, v) => leaf(u, v, 0), (u, v) =>
      shade(cloth, !u || v === 1 ? .84 : 1 + .075 * sin(PI * v)));
    grid(cols, rows, (u, v) => leaf(u, v, -depth), shade(cloth, .76), { under: true });
    grid(cols, 2, (u, v) => leaf(u, 1, -depth * v), (_, v) => shade(cloth, .94 - .36 * v));
    grid(2, rows, (u, v) => leaf(0, v, -depth * u), u => shade(cloth, .94 - .36 * u));
    if (fine && thread) {
      grid(cols, 1, (u, v) => leaf(.02 + .98 * u, .92 + .018 * v, .0007), thread);
      grid(1, rows, (u, v) => leaf(.018 + .005 * u, .93 * v, .0007), thread);
    }
  });
}

// Unbuttoned barrel cuffs on long-sleeve woven shirts and jackets:
// shortens the sleeve shell to the cuff seam and sews a single clean, parted
// barrel cuff band with inner lining, button, and buttonhole (zero double ring).
export function unbuttonedCuff(spec, options) {
  const state = readCuff(options);
  if (state !== 'unbuttoned' || options.sleeves !== undefined) return spec;
  const { shape, decorate, finishDetails } = spec, buttons = [];
  const fullSleeve = spec.sleeve ?? .95;
  const shortSleeve = max(.68, fullSleeve - .145);
  const denim = spec.weave === 'denim', canvas = spec.weave === 'canvas';
  const studColor = denim ? new Color(0xb77b49) : canvas ? new Color(0x544e3e) : null;

  function armFrame(arm) {
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    arm.frame(1, along, across, front);
    return { ...arm, along, across, front };
  }

  return {
    ...spec,
    sleeve: shortSleeve,
    cuffBand: .16,
    shape(ctx) {
      shape?.(ctx);
      const { position } = ctx.geometry.attributes;
      const arms = sleeveData(ctx.figure, { ...spec, sleeve: shortSleeve }).map(armFrame);
      const p = new Vector3(), rel = new Vector3();
      for (const arm of arms) {
        const { sign, elbow, axis, across, front, cuff: seamAt } = arm;
        const ventAngle = sign > 0 ? -1.15 : 1.15;
        const asym = sign > 0 ? 1.05 : .95;
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          if (p.x * sign <= 0) continue;
          rel.subVectors(p, elbow);
          const t = rel.dot(axis);
          const d = seamAt - t;
          if (d < -.012 || d > .075) continue;
          const x = rel.dot(across), z = rel.dot(front), r = hypot(x, z);
          if (r < .01 || r > .11) continue;
          const q = atan2(z, x);
          const nearSeam = 1 - smoothstep(d, .002, .070);
          // Relax the lower forearm slightly just above the cuff seam so cloth
          // transitions smoothly into the parted cuff without pinching.
          const vent = .5 + .5 * cos(q - ventAngle);
          const ease = (.0025 + .0040 * vent) * asym * nearSeam;
          // Tuck the very rim cleanly inside the top seam of the barrel cuff.
          const tuckIn = -.0018 * (1 - smoothstep(d, 0, .012));
          const scale = (r + ease + tuckIn) / r;
          p.copy(elbow)
            .addScaledVector(axis, t)
            .addScaledVector(across, x * scale)
            .addScaledVector(front, z * scale);
          position.setXYZ(i, p.x, p.y, p.z);
        }
      }
    },
    * decorate(ctx) {
      yield* made(decorate?.(ctx));
      const { grid, level, simple, main, trim } = ctx;
      const fine = !level && !simple, cols = fine ? 40 : 22, rows = fine ? 8 : 5;
      const shortArms = sleeveData(ctx.figure, { ...spec, sleeve: shortSleeve }).map(armFrame);
      const fullArms = sleeveData(ctx.figure, { ...spec, sleeve: fullSleeve });
      const { position } = ctx.geometry.attributes;
      const p = new Vector3(), rel = new Vector3();

      for (let aIdx = 0; aIdx < shortArms.length; aIdx++) {
        const arm = shortArms[aIdx], targetCuff = fullArms[aIdx].cuff;
        const { sign, elbow, axis, across, front, cuff: seamAt } = arm;
        const ventAngle = sign > 0 ? -1.15 : 1.15;
        const asym = sign > 0 ? 1.05 : .95;

        // Measure the sleeve perimeter right at the cuff seam so the barrel cuff
        // joins seamlessly onto the sleeve with zero step or gap.
        const bins = 24, rad = new Float64Array(bins).fill(.036);
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          if (p.x * sign <= 0) continue;
          rel.subVectors(p, elbow);
          const t = rel.dot(axis), d = seamAt - t;
          if (d < -.008 || d > .028) continue;
          const x = rel.dot(across), z = rel.dot(front), r = hypot(x, z);
          if (r > .11) continue;
          const b = ((Math.round((atan2(z, x) / (2 * PI) + 1) * bins)) % bins + bins) % bins;
          rad[b] = max(rad[b], r);
        }
        const smooth = rad.map((v, b) => .5 * v + .25 * (rad[(b + 1) % bins] + rad[(b + bins - 1) % bins]));
        const radiusAt = q => {
          const f = ((q / (2 * PI)) % 1 + 1) % 1 * bins, i = Math.floor(f), w = f - i;
          return lerp(smooth[i % bins], smooth[(i + 1) % bins], w);
        };

        // Single clean barrel cuff from just above seamAt down to targetCuff,
        // parting naturally at the ulnar vent with flared outer corner.
        const startT = seamAt - .009;
        const endT = targetCuff + .004;
        const gap = .20;
        const span = 2 * PI - gap;
        const depth = .0022;
        const cuffPoint = (u, v, h = 0) => {
          const q = ventAngle + gap * .5 + u * span;
          const openStart = 1 - smoothstep(u, 0, .16);
          const openEnd = smoothstep(u, .82, 1);
          // Snug at the top seam (v=0), opening and flaring gently toward the wrist rim (v=1).
          const flare = (.0020 + (.0075 + .0085 * openEnd + .0038 * openStart) * v ** 1.15) * asym;
          const droop = .0032 * asym * (.5 - .5 * sin(q)) * v + .0022 * asym * openEnd * v;
          const t = lerp(startT, endT, v) + droop;
          const r = radiusAt(q) + flare + h;
          return elbow.clone()
            .addScaledVector(axis, t)
            .addScaledVector(across, r * cos(q))
            .addScaledVector(front, r * sin(q));
        };

        const cuffDye = main.clone().lerp(trim, .06), inside = shade(cuffDye, .74), rim = shade(cuffDye, .84);
        grid(cols, rows, (u, v) => cuffPoint(u, v, 0), (u, v) =>
          v === 0 || v === 1 || u === 0 || u === 1 ? rim : cuffDye);
        grid(cols, rows, (u, v) => cuffPoint(u, v, -depth), inside, { under: true });
        // Close the wrist rim and both open-vent end edges so the cuff has real cloth thickness.
        grid(cols, 2, (u, v) => cuffPoint(u, 1, -depth * v), (_, v) => shade(cuffDye, .92 - .24 * v));
        for (const endU of [0, 1]) {
          grid(2, rows, (u, v) => cuffPoint(endU, v, -depth * u), u => shade(cuffDye, .90 - .22 * u));
        }

        // Button on the inner open tab, buttonhole on the outer flared tab.
        const atTab = (u0, v0) => (dx, dy, h = 0) => {
          const o = cuffPoint(u0, v0, 0);
          const du = cuffPoint(min(1, u0 + .02), v0, 0).sub(cuffPoint(max(0, u0 - .02), v0, 0)).normalize();
          const dv = cuffPoint(u0, min(1, v0 + .08), 0).sub(cuffPoint(u0, max(0, v0 - .08), 0)).normalize();
          const n = du.clone().cross(dv).normalize();
          if (n.dot(cuffPoint(u0, v0, .003).sub(o)) < 0) n.negate();
          return o.addScaledVector(du, dx).addScaledVector(dv, dy).addScaledVector(n, h);
        };
        // Flat on a round cuff: lifted, or the cloth would come through its rim.
        const from = ctx.vertexCount(), tab = atTab(.06, .56), raised = (dx, dy, h = 0) => tab(dx, dy, h + .0014);
        if (studColor) pressStud(ctx, raised, .0056, studColor);
        else sewButton(ctx, raised, .0046, 'pearl', sign * .4);
        buttons.push({ level, from, to: ctx.vertexCount() });
        buttonhole(ctx, atTab(.94, .56), cuffDye, .012, .0018);
        yield;
      }
    },
    // A button is stiff. It turns with the cloth in its middle.
    * finishDetails(mesh, ctx) {
      yield* made(finishDetails?.(mesh, ctx));
      const { skinIndex, skinWeight } = mesh.geometry.attributes, blend = skinBlender(mesh.geometry.attributes);
      for (const { level, from, to } of buttons) if (level === ctx.level) {
        const share = 1 / (to - from), held = blend(Array.from({ length: to - from }, (_, i) => [from + i, share]));
        for (let i = from; i < to; i++) for (let j = 0; j < 4; j++) {
          skinIndex.setComponent(i, j, held[j]?.[0] ?? 0);
          skinWeight.setComponent(i, j, held[j]?.[1] ?? 0);
        }
      }
    },
  };
}
