import { shirtExtension, stow } from './coat-release.mjs';
import { coverBeneath, selected } from './patterns.mjs';
import { Color, MathUtils, Ray, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { shade } from './coat-details.mjs';
import { smoothSkin } from './collar-skin.mjs';
import { sewOxford, turndown } from './coat-lapel-oxford.mjs';
import { sewButton } from './coat-lapel-buttons.mjs';
import { sew } from './notions.mjs';
import { sleeveData } from './sleeve-pattern.mjs';
import { textileInSteps, withHardware } from './textiles.mjs';

const { abs, sin, cos, PI, min } = Math;
const { lerp, smoothstep } = MathUtils;
const linings = new WeakMap();

// Both levels of the same coat can share the three fabric maps.
function* line(ctx, insert, weave) {
  const shell = ctx.mesh.material;
  if (!linings.has(shell)) linings.set(shell, yield* textileInSteps('outerwear', ctx.own, ctx.simple, weave));
  insert.material = withHardware(insert.geometry, linings.get(shell));
  // Keep the insert and the storm collar on the same bones as the
  // shoulders roll forward. The stand above the seam follows the neck.
  if (ctx.spec.weave === 'melton' && !ctx.parts) {
    const { joints, weights } = yield* smoothSkin(ctx.geometry, insert.geometry, ctx.neck, ctx.shoulder);
    insert.geometry.attributes.skinIndex.array.set(joints);
    insert.geometry.attributes.skinWeight.array.set(weights);
  }
  fitStand(ctx, insert);
}

// The shirt and ribbing both run under the turned edge of the storm
// collar, which curves away from the straight continuation of the V.
function tuck(cut, p) {
  if (p.y >= cut.belt + cut.sy * cut.gorge) cut.rolls.get(Math.sign(p.x))?.(p, .0015);
  return p;
}

// Above the seam, the nearest part of the coat is often the shoulder.
// Ease the standing collar back onto the neck as it leaves the seam, so
// the sleeve cannot draw its top edge through the neck on an overhead reach.
export function fitStand({ figure, neck }, { geometry }) {
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const bones = figure.skeleton.bones, joint = bones.indexOf(figure.bones.neck_01);
  const free = bones.map(b => b.name.startsWith('upperarm_') ? 1 : /^(clavicle|scapula)_/.test(b.name) ? .54 : 0);
  for (let i = 0; i < position.count; i++) {
    const rise = smoothstep(position.getY(i) - neck.y, -.012, .015);
    if (!rise) continue;
    const n = [0, 1, 2, 3].find(k => skinIndex.getComponent(i, k) === joint);
    if (n == null) continue;
    let weight = skinWeight.getComponent(i, n);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      const share = w * free[skinIndex.getComponent(i, k)] * rise;
      weight += share;
      skinWeight.setComponent(i, k, w - share);
    }
    skinWeight.setComponent(i, n, weight);
  }
}

// Cut just the exposed part of the shirt. The lapel fold and the shirt
// front share a pattern line, with a few millimetres of allowance under it.
function bib(ctx, cut, dye, trim) {
  const { grid, level } = ctx;
  const { face, low, start, opening, hand, throat } = cut;
  const end = low - .003, rows = level ? 22 : 42;
  const width = y => Math.max(0, opening((y - start) / (cut.gorge - start))) + .005;
  const surface = (x, y, h = 0) => {
    const t = (y - start) / (end - start);
    const slack = sin(PI * t) * sin(173 * x + 24 * t + sin(71 * y));
    const ease = .0008 * slack * smoothstep(abs(x), .011, .04);
    return tuck(cut, face(x, y, .0034 + ease + h));
  };
  grid(level ? 10 : 18, rows, (u, v) => {
    const y = lerp(throat - .004, end, v);
    return surface((2 * u - 1) * width(y), y);
  }, u => shade(dye, .70 + .30 * smoothstep(min(u, 1 - u), .01, .16)));

  // The overlap narrows to disappear under the first fastening of the
  // coat. Small puckers between the buttons live on the outer fold only.
  const centres = [end - .080, end - .157, end - .234].filter(y => y > throat + .031);
  const placket = (x, y, h) => {
    const ripple = .00057 * sin(PI * (y - end + .080) / .077);
    return surface(x, y, .00165 + ripple + .00065 * cos(x * PI / .028) + h);
  };
  const profile = [-1, -.94, -.83, -.78, -.68, 0, .68, .78, .83, .94, 1];
  grid(10, rows, (u, v) => {
    const y = lerp(throat - .003, end, v), x = profile[Math.round(10 * u)];
    return placket(hand * x * min(.014, width(y) * .81), y, x === -1 ? -.00155 : x === 1 ? -.00046 : 0);
  }, u => {
    const x = abs(profile[Math.round(10 * u)]);
    if (x === 1) return shade(trim, u ? .94 : .66);
    return x === .78 ? trim : shade(dye, 1.035);
  });
  for (const y of centres) {
    grid(2, 4, (u, v) => placket((u - .5) * .0016, y + (v - .32) * .013, .0005), shade(trim, .6));
    sewButton(ctx, (x, dy, h) => placket(x, y + dy, h + .0005), .0055, 'pearl', y * 23);
  }
}

const radial = a => new Vector3(sin(a), 0, cos(a));

// Measure the neck at the actual height of the top of a collar band.
export function neckRadius({ body, neck }) {
  const pos = fittedPositions(body), geom = body.geometry;
  const index = (geom.userData.fullIndex ?? geom.index).array;
  const ring = [], ray = new Ray(), hit = new Vector3();
  const point = i => new Vector3().fromArray(pos, i * 3);
  for (let k = 0; k < index.length; k += 3) {
    const off = index[k] * 3, y = pos[off + 1] - neck.y;
    if (y < -.048 || y > .095 || abs(pos[off]) > .14) continue;
    ring.push([point(index[k]), point(index[k + 1]), point(index[k + 2])]);
  }
  return (origin, direction, outside = false) => {
    ray.origin.copy(origin);
    ray.direction.copy(direction);
    let skin = outside ? -Infinity : Infinity;
    for (const [a, b, c] of ring) {
      if (ray.intersectTriangle(a, b, c, false, hit)) {
        const depth = hit.distanceTo(ray.origin);
        skin = outside ? Math.max(skin, depth) : min(skin, depth);
      }
    }
    return skin;
  };
}

// A shirt neck is smaller than the wool coat opening, especially beside
// the nape. Leave space for the fold and smooth across the tendons.
export function standPattern({ body, neck }, at, frontHeight) {
  const radius = neckRadius({ body, neck }), count = 32;
  // At the front a dress shirt spans the open V. Take two independent
  // neck sections, one at the band seam and one just below the jaw.
  // The neckline of the coat is only the attachment around the back.
  const rim = Array.from({ length: count }, (_, i) => {
    const a = PI * (2 * i / count - 1);
    const side = smoothstep(abs(a), .57, 1.43) * (1 - smoothstep(abs(a), 1.82, 2.48));
    const rise = .017 - .005 * side;
    const top = at(a, .001, .0015).addScaledVector(radial(a), .002);
    top.x -= .0085 * sin(a) * side;
    top.y += rise;
    top.z += .21 * rise + .002 * side;
    const origin = new Vector3(neck.x, top.y, neck.z);
    const direction = top.clone().sub(origin), r = direction.length();
    const excess = MathUtils.clamp(r - radius(origin, direction.normalize()) - .008, 0, .009);
    top.addScaledVector(direction, -excess);
    const bottom = at(a, .014, .0035);
    const front = frontHeight ? 1 - smoothstep(abs(a), .58, 1.21) : 0;
    if (front) for (const [j, p] of [bottom, top].entries()) {
      origin.y = frontHeight + .012 * a * a + j * .029;
      const axis = radial(a), depth = radius(origin, axis, true);
      // The inner face needs room for the curve of the throat between
      // stations, including when both clavicles rotate upwards.
      if (Number.isFinite(depth)) p.lerp(origin.clone().addScaledVector(axis, depth + (j ? .012 : .013)), front);
    }
    return { top, bottom };
  });
  return (a, v, h = 0) => {
    const t = (1 + a / PI) * count / 2, i = Math.round(t), f = t - i;
    const l = .5 * (.5 - f) ** 2, r = .5 * (.5 + f) ** 2;
    const edge = key => rim[i % count][key].clone().multiplyScalar(1 - l - r)
      .addScaledVector(rim[(i + count - 1) % count][key], l).addScaledVector(rim[(i + 1) % count][key], r);
    const base = frontHeight ? edge('bottom') : at(a, .014, .0035);
    return base.lerp(edge('top'), v).addScaledVector(radial(a), h + .0013 * sin(PI * v));
  };
}

function collar(ctx, cut, dye, trim) {
  const { at, face, low, sx, sy, belt, hand } = cut;
  const { grid, level, simple } = ctx;
  const fine = !level && !simple, cols = fine ? 44 : 24, rows = fine ? 20 : 10;
  const stand = standPattern(ctx, at);
  grid(2 * cols, 9, (u, v) => stand(PI * (2 * u - 1), v), (_, v) => !v || v === 1 ? trim : dye);
  grid(2 * cols, 2, (u, v) => {
    const p = stand(PI * (2 * u - 1), 1, -.0015 * v);
    p.y += .0009 * sin(PI * v);
    return p;
  }, (_, v) => v === 1 ? trim : dye);
  grid(10, 8, (u, v) => stand(hand * lerp(-.205 + .046 * v ** 4, .195, u), .045 + .925 * v,
    .0008 + .0007 * sin(PI * u)), (u, v) => u === 0 || !v ? trim : dye);
  sewButton(ctx, (x, y, h) => stand(x / .073, .50 + y / .033, .002 + h), .0053, 'pearl', .31);

  for (const s of [-1, 1]) {
    // The fold wraps around to centre back. Near the throat the lower
    // edge sweeps down to a point pinned to the shirt with a small button.
    function leaf(u, v, h = 0) {
      const t = u * (.54 + .46 * u), a = lerp(.157, PI, t);
      const front = 1 - smoothstep(a, .54, 1.23);
      const spread = .23 * front;
      // Fold up and over the top of the stand before sweeping down to
      // the pinned tip. The loose edge bows out between the two anchors.
      const turn = min(1, v / .2), w = Math.max(0, (v - .2) / .8);
      const top = stand(s * a, .86 + .155 * sin(PI * turn), .0007 + .0054 * smoothstep(turn, 0, 1));
      // The folded edge ducks under the heavier coat collar over the
      // shoulder. Leave the rounded roll free only beside the opening.
      const bend = at(s * (a + spread * .42), .008, lerp(.004, .012, front));
      bend.y -= .012 * front;
      bend.z += .014 * front;
      const foot = at(s * (a + spread), lerp(.013, .021, front), lerp(.001, .003, front));
      if (front) {
        const x = .045 + .028 * (1 - (1 - t) ** 9);
        const y = .382 + .046 * (1 - (1 - t) ** 11);
        foot.lerp(face(s * x, y, .0054), front);
      }
      const p = top.lerp(bend, w).lerp(bend.lerp(foot, w), w);
      p.x -= s * .0028 * sin(PI * w) * front;
      const y = (p.y - belt) / sy;
      if (front && y < low - .005) {
        // The chest slopes away very differently between builds. Keep
        // the collar roll outside the bib even over the steepest section.
        const floor = face(p.x / sx, y, .0054 + .007 * sin(PI * w)).z;
        p.z += Math.max(0, floor - p.z) * front * smoothstep(low - y, .005, .020);
      }
      p.addScaledVector(radial(s * (a + spread * w)), h + lerp(.001, .0036, front) * sin(PI * w));
      return front ? tuck(cut, p) : p;
    }
    grid(cols, rows, (u, v) => leaf(u, v), (u, v) =>
      shade(dye, !u || v === 1 ? .86 : 1 + .051 * sin(PI * v)));
    grid(cols, 2, (u, v) => leaf(u, 1, -.0026 * v), (_, v) => v ? trim : dye);
    grid(2, rows, (u, v) => leaf(0, v, -.0026 * u), u => u ? trim : dye);
    if (fine) {
      grid(1, rows, (u, v) => leaf(.014 + .003 * u, v * .973, .0005), trim);
      grid(cols, 1, (u, v) => leaf(.014 + .986 * u, .967 + .009 * v, .0005), trim);
    }
    const pin = (x, y, h) => leaf(.036 + x / .19, .918 - y / .146, .0006 + h);
    sewButton(ctx, pin, .0042, 'pearl', s * .38);
  }
}

export function oxfordStand(ctx, at, low) {
  const end = Math.max(.444, low + .015);
  return standPattern(ctx, at, ctx.belt + end * (ctx.neck.y - ctx.belt) / .47);
}

// What the front in the opening is made of. A coat worn open shows the same top
// further down between its fronts.
export function linen({ recipe, spec, parts }, peak) {
  if (parts) return coverBeneath(recipe, spec).color;
  const shirt = selected(recipe, 'oxford_shirt');
  return peak && !shirt ? '#bdb5a1' : shirt?.color ?? (peak ? '#a7c7df' : '#f6f1e5');
}

export function* oxford(ctx, cut, cuffs) {
  const shirt = selected(ctx.recipe, 'oxford_shirt');
  const dye = new Color(linen(ctx, cut.peak));
  const trim = shirt?.trim == null ? shade(dye, cut.peak ? .79 : .86) : new Color(shirt.trim);
  const insert = yield* sew(ctx, function* (inset) {
    if (cut.peak) {
      bib(inset, cut, dye, trim);
      collar(inset, cut, dye, trim);
    } else {
      yield* sewOxford(inset, cut, dye, trim, shirt?.buttoned ?? false);
      yield;
      if (cut.closure) shirtExtension(inset, cut, dye, trim);
      cut.square(inset);
    }
    yield;
    const hem = [[.006, -.003], [-.006, -.002], [-.007, -.0023], [-.008, -.002],
      [-.010, -.002], [-.011, -.0026], [-.011, -.0037], [-.009, -.0044]];
    for (const wrist of cuffs) inset.grid(ctx.level ? 28 : 48, hem.length - 1, (u, v) => {
      const [d, h] = hem[Math.round(v * (hem.length - 1))];
      return wrist(2 * PI * u, d, h);
    }, (_, v) => v === 2 / 7 || v > .75 ? trim : dye);
  });
  if (cut.closure) stow(insert, cut.closure);
  yield* line(ctx, insert, 'oxford');
  const layers = [insert];
  if (!cut.peak) yield* turndown(ctx, cut, dye, trim, shirt?.buttoned ?? false, function* (make) {
    const part = yield* sew(ctx, make);
    yield* line(ctx, part, 'oxford');
    layers.push(part);
    return part;
  });
  if (cuffs.length) motionPanel(ctx.figure, insert, 'sleeve', sleeveData(ctx.figure, ctx.spec));
  return layers;
}

// A narrow fisherman's rib fills the opening under the storm collar.
// Keep the wales parallel on the chest and turn them around the neck.
export function* ribInsert(ctx, cut) {
  const { at, face, low, start, opening, gorge, throat } = cut;
  const dye = new Color(linen(ctx, true)), ribs = ctx.level || ctx.simple ? 36 : 58;
  const stand = cut.closed && standPattern(ctx, at);
  const insert = yield* sew(ctx, ({ grid }) => {
    const wale = x => cos(2 * PI * x / .0065);
    grid(ctx.level ? 26 : 54, ctx.level ? 13 : 26, (u, v) => {
      const y = lerp(throat - .004, low - .003, v);
      const x = (2 * u - 1) * (Math.max(0, opening((y - start) / (gorge - start))) + .005);
      const rise = stand ? .003 * smoothstep(y, gorge, low - .018) : 0;
      return tuck(cut, face(x, y, .004 + rise + .00048 * wale(x)));
    }, u => shade(dye, .79 + .18 * sin(PI * u)));
    const curve = [[.022, .004, 0], [.019, .008, 0], [.006, .009, .004], [.002, .008, .016],
      [.001, .007, .019], [.001, .004, .019], [.001, .003, .015], [.001, .002, .003]];
    // Carry the inside of the folded rib down to the neckline. The
    // back of the band is visible when the wearer looks up from a lean.
    if (stand) curve.push([.004, .001, -.006], [.008, 0, -.018], [.014, 0, -.033]);
    grid(2 * ribs, curve.length - 1, (u, v) => {
      const a = PI * (2 * u - 1), [d, lift, h] = curve[Math.round(v * (curve.length - 1))];
      const ridge = .00066 * cos(2 * PI * ribs * u);
      const p = at(a, d, lift + ridge);
      p.y += h;
      p.z += .22 * h;
      // The seam follows the coat opening. The turn at the top
      // sits against the neck, inside the heavier wool collar.
      if (stand) {
        const top = stand(a, 1, lift + ridge - .005);
        const nape = smoothstep(abs(a), .68, 1.32);
        const turn = smoothstep(h, 0, .018);
        p.lerp(top, turn);
        // The lower courses spread across the shoulder to meet the
        // inside of the coat. Keep the top course snug against the neck.
        const outer = v < .5;
        if (outer && h < .016 && nape) {
          const seam = at(a, .33 * d, lift + ridge - .002);
          seam.y += h;
          p.lerp(seam, nape * (1 - smoothstep(h, 0, .009)));
        }
        if (h < 0) {
          p.x = lerp(top.x, p.x, .14);
          p.z = lerp(top.z, p.z, .14);
          p.addScaledVector(radial(a), -.014 * smoothstep(-h, 0, .028));
        }
        p.addScaledVector(radial(a), -.005 * nape * (outer ? turn : 1));
      }
      return abs(a) < PI / 2 ? tuck(cut, p) : p;
    }, (u, v) => shade(dye, (v === 0 || v === 1 ? .69 : .98) + .088 * cos(2 * PI * ribs * u)));
  });
  yield* line(ctx, insert, 'rib');
  return [insert];
}
