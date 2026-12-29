// Popped collars and unbuttoned barrel cuffs. Loaded on demand through
// `enableWardrobeStyling()` so the default bundle stays unchanged.
import { Color, MathUtils, Vector3 } from 'three';
import { made } from '../shared/pose-grid.mjs';
import { shade, pressStud } from './coat-details.mjs';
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

// Popped ribbed polo collar: stands up around the back and sides of the neck,
// flaring softly outward clear of the throat and jaw, with the pale tipping
// stripe near the upper rim and both inner and outer faces.
export function poppedPoloCollar(ctx) {
  const { grid, level, neck, trim } = ctx;
  const at = neckline(ctx), radius = neckRadius(ctx), half = level ? 24 : 40;
  const stations = Array.from({ length: 2 * half + 1 }, (_, i) => {
    const side = i < half ? -1 : 1, t = 1 - abs(i - half) / half;
    const a = side * lerp(.055, PI, t), out = radial(a);
    const base = at(a, .005, .001), seam = at(a, 0, 0);
    const rise = .009 * smoothstep(abs(a), 0, .6);
    const origin = neck.clone().setY(seam.y + rise);
    const room = lerp(.009, level ? .007 : .005, smoothstep(abs(a), .85, 1.32));
    const reach = min(hypot(seam.x, seam.z - neck.z) + .004, radius(origin, out) + room);
    const top = origin.addScaledVector(out, reach);
    return { base, top, out, a, t, side };
  });
  for (let pass = 0; pass < 3; pass++) {
    const prev = stations.map(s => s.top);
    for (let i = 1; i < prev.length - 1; i++) {
      stations[i].top = prev[i].clone().lerp(prev[i - 1].clone().lerp(prev[i + 1], .5), .5);
    }
  }
  const rows = level ? 8 : 12, depth = .0024;
  const edge = shade(trim, .70), inside = shade(trim, .78);
  function point(u, v, h = 0) {
    const { base, top, out, a, t, side } = stations[Math.round(u * 2 * half)];
    if (v <= .15) return base.clone().lerp(top, v / .15).addScaledVector(out, h);
    const w = (v - .15) / .85;
    // Slightly higher at sides/back (~4.6 cm), tapering gently toward the front tips.
    const asym = .0016 * side * (1 - t);
    const tall = lerp(.033, .047, smoothstep(t, 0, .52)) + asym;
    // Gentle outward flare + subtle organic wave so the rim clears the jaw cleanly.
    const flare = (.006 + .013 * (1 - t) ** 1.45) * w ** 1.3 + .0026 * sin(PI * w) + .0014 * sin(3 * a + .6) * w;
    const p = top.clone();
    p.y += tall * w;
    p.addScaledVector(out, flare + h);
    return p;
  }
  const stripe = v => v >= .80 && v <= .90;
  grid(2 * half, rows, (u, v) => point(u, v, 0), (u, v) => stripe(v) ? pearl : !u || u === 1 || v === 1 ? edge : trim);
  grid(2 * half, rows, (u, v) => point(u, v, -depth), (_, v) => stripe(v) ? shade(pearl, .82) : inside, { under: true });
  grid(2 * half, 2, (u, v) => point(u, 1, -depth * v), (_, v) => shade(trim, .95 - .25 * v));
  for (const end of [0, 1]) grid(2, rows, (u, v) => point(end, v, -depth * u), u => shade(trim, .95 - .25 * u));
}

// Popped Oxford shirt collar leaf: continues upward from the neckband stand
// with gentle outward flare and subtle left/right lived-in asymmetry.
export function poppedOxfordLeaf(ctx, cut, pattern, dye, trim) {
  const { grid, level, simple } = ctx;
  const { s, start, join } = pattern;
  const fine = !level && !simple, cols = fine ? 48 : 24, rows = fine ? 14 : 8;
  const depth = .0016;
  function leaf(u, v, h = 0) {
    const t = u * (.52 + .48 * u), a = lerp(start, PI, t), angle = s * a;
    const dir = radial(angle), root = join(a);
    const front = 1 - smoothstep(a, start, 1.15);
    const asym = s > 0 ? .0014 : -.0010;
    const tall = lerp(.036, .039, smoothstep(a, start, 1.35)) + asym * front;
    const flare = (.006 + .015 * front) * v ** 1.3 + .0024 * sin(PI * v) + .0013 * sin(3 * angle + .45 * s) * v;
    const p = root.clone();
    p.y += tall * v;
    p.addScaledVector(dir, flare + h);
    // Ease the leading point slightly forward along the open throat.
    p.x += s * .0025 * front * v;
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
  const rows = level ? 6 : 10, cols = level ? 16 : 28, depth = .0020;
  const edge = shade(dye, .69), inside = shade(dye, .80);
  for (const side of [-1, 1]) {
    const leaf = (t, v, h = 0) => {
      const u = t * (.48 + .52 * t), angle = side * lerp(start, PI, u);
      const root = at(angle, .003, .003), dir = radial(angle);
      const front = 1 - smoothstep(u, 0, .42);
      const tall = lerp(.039, .050, smoothstep(u, 0, .42)) + (side > 0 ? .0014 : -.0010) * front;
      const flare = (.007 + .016 * front) * v ** 1.25 + .0025 * sin(PI * v) + .0014 * sin(3 * angle + .5) * v;
      const p = root.clone();
      p.y += tall * v;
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
  const at = collarEdge(ctx), depth = .0032;
  function stand(a, v) {
    const p = at(a, .018 * (1 - v), .0038);
    p.y += .007 * v;
    return p.addScaledVector(radial(a), .002 * v);
  }
  grid(2 * cols, 5, (u, v) => stand(PI * (2 * u - 1), v), (_, v) => shade(cloth, !v ? .68 : .91));
  for (const s of [-1, 1]) {
    const leaf = (u, v, h = 0) => {
      const t = u * (.50 + .50 * u), a = s * lerp(start, PI, t), dir = radial(a);
      const front = 1 - smoothstep(abs(a), .55, 1.35);
      const tall = lerp(.042, .053, smoothstep(t, 0, .42)) + (s > 0 ? .0016 : -.0012) * front;
      const flare = (.009 + .018 * front) * v ** 1.25 + .0028 * sin(PI * v) + .0016 * sin(3 * a + .4) * v;
      const p = stand(a, 1);
      p.y += tall * v;
      p.addScaledVector(dir, flare + h);
      return p;
    };
    grid(cols, rows, (u, v) => leaf(u, v, 0), (u, v) =>
      shade(cloth, !u || v === 1 ? .84 : 1 + .08 * sin(PI * v)));
    grid(cols, rows, (u, v) => leaf(u, v, -depth), shade(cloth, .76), { under: true });
    grid(cols, 2, (u, v) => leaf(u, 1, -depth * v), (_, v) => shade(cloth, .94 - .36 * v));
    grid(2, rows, (u, v) => leaf(0, v, -depth * u), u => shade(cloth, .94 - .36 * u));
    if (fine && thread) {
      grid(cols, 1, (u, v) => leaf(.02 + .98 * u, .92 + .018 * v, .0007), thread);
      grid(1, rows, (u, v) => leaf(.018 + .005 * u, .93 * v, .0007), thread);
    }
  }
}

// Unbuttoned barrel cuffs on long-sleeve woven shirts and jackets:
// relaxes and widens the wrist opening asymmetrically (widest at the ulnar
// vent) and sews an open parted cuff band with button and buttonhole.
export function unbuttonedCuff(spec, options) {
  const state = readCuff(options);
  if (state !== 'unbuttoned' || options.sleeves !== undefined) return spec;
  const { shape, decorate } = spec;
  const width = .052, denim = spec.weave === 'denim', canvas = spec.weave === 'canvas';
  const studColor = denim ? new Color(0xb77b49) : canvas ? new Color(0x544e3e) : null;

  function armFrame(arm) {
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    arm.frame(1, along, across, front);
    return { ...arm, along, across, front };
  }

  return {
    ...spec,
    unbuttonedCuff: true,
    shape(ctx) {
      shape?.(ctx);
      const { position } = ctx.geometry.attributes;
      const arms = sleeveData(ctx.figure, spec).map(armFrame);
      const p = new Vector3(), rel = new Vector3();
      for (const arm of arms) {
        const { sign, elbow, axis, across, front, cuff } = arm;
        const ventAngle = sign > 0 ? -1.15 : 1.15;
        const asym = sign > 0 ? 1.06 : .94;
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          if (p.x * sign <= 0) continue;
          rel.subVectors(p, elbow);
          const t = rel.dot(axis);
          const d = cuff - t;
          if (d < -.015 || d > .095) continue;
          const x = rel.dot(across), z = rel.dot(front), r = hypot(x, z);
          if (r < .01 || r > .11) continue;
          const q = atan2(z, x);
          const end = 1 - smoothstep(d, .005, .090);
          // Flare widest near the outer/ulnar placket slit where the cuff unfastens.
          const vent = .5 + .5 * cos(q - ventAngle);
          const flare = (.006 + .0085 * vent ** 1.4) * asym * end;
          const droop = .0038 * asym * (.5 - .5 * sin(q)) * end;
          const scale = (r + flare) / r;
          p.copy(elbow)
            .addScaledVector(axis, t + droop)
            .addScaledVector(across, x * scale)
            .addScaledVector(front, z * scale);
          position.setXYZ(i, p.x, p.y, p.z);
        }
      }
    },
    * decorate(ctx) {
      yield* made(decorate?.(ctx));
      const { grid, level, simple, main, trim } = ctx;
      const fine = !level && !simple, cols = fine ? 36 : 20, rows = fine ? 6 : 4;
      const arms = sleeveData(ctx.figure, spec).map(armFrame);
      const { position } = ctx.geometry.attributes;
      const p = new Vector3(), rel = new Vector3();

      for (const arm of arms) {
        const { sign, elbow, axis, across, front, cuff } = arm;
        const ventAngle = sign > 0 ? -1.15 : 1.15;
        const asym = sign > 0 ? 1.05 : .95;
        // Measure the relaxed sleeve radius around the cuff zone.
        const bins = 24, rad = new Float64Array(bins).fill(.038);
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          if (p.x * sign <= 0) continue;
          rel.subVectors(p, elbow);
          const t = rel.dot(axis), d = cuff - t;
          if (d < -.01 || d > width + .015) continue;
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

        // Open barrel cuff wrapping from one side of the parted vent around to the
        // other, with the upper tab flaring gently outward at the open corner.
        const gap = .16; // angular parting at the vent
        const span = 2 * PI - gap;
        const cuffPoint = (u, v, h = 0) => {
          const q = ventAngle + gap * .5 + u * span;
          // Both open ends flare gently away from the wrist, upper end slightly more.
          const openStart = 1 - smoothstep(u, 0, .14);
          const openEnd = smoothstep(u, .84, 1);
          const lift = .0024 + (.0065 * openEnd + .0032 * openStart) * asym * (.35 + .65 * v) + h;
          const t = cuff - width * (1 - v) + .003 * asym * openEnd * v;
          const r = radiusAt(q) + lift;
          return elbow.clone()
            .addScaledVector(axis, t)
            .addScaledVector(across, r * cos(q))
            .addScaledVector(front, r * sin(q));
        };
        const cuffDye = main.clone().lerp(trim, .08), inside = shade(cuffDye, .74), rim = shade(cuffDye, .82);
        grid(cols, rows, (u, v) => cuffPoint(u, v, 0), (u, v) =>
          v === 0 || v === 1 || u === 0 || u === 1 ? rim : cuffDye);
        grid(cols, rows, (u, v) => cuffPoint(u, v, -.0020), inside, { under: true });
        grid(cols, 2, (u, v) => cuffPoint(u, 1, -.0020 * v), (_, v) => shade(cuffDye, .92 - .25 * v));

        // Button on the inner open tab, buttonhole on the outer flared tab.
        const atTab = (u0, v0) => (dx, dy, h = 0) => {
          const o = cuffPoint(u0, v0, 0);
          const du = cuffPoint(min(1, u0 + .02), v0, 0).sub(cuffPoint(max(0, u0 - .02), v0, 0)).normalize();
          const dv = cuffPoint(u0, min(1, v0 + .08), 0).sub(cuffPoint(u0, max(0, v0 - .08), 0)).normalize();
          const n = du.clone().cross(dv).normalize();
          if (n.dot(cuffPoint(u0, v0, .003).sub(o)) < 0) n.negate();
          return o.addScaledVector(du, dx).addScaledVector(dv, dy).addScaledVector(n, h);
        };
        if (studColor) {
          pressStud(ctx, atTab(.06, .52), .0058, studColor);
        } else {
          sewButton(ctx, atTab(.06, .52), .0048, 'pearl', sign * .4);
        }
        buttonhole(ctx, atTab(.94, .52), cuffDye, .012, .0018);
        yield;
      }
    },
  };
}
