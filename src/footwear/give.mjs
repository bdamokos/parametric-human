// What a shoe does while the foot rolls. The vamp breaks into creases across
// the ball as the toes bend back, and a foam sole swells by a few millimetres
// where it comes off the ground and bulges under concentrated load, or when one
// leg carries the whole body. The shoe as it was cut stands under half of it, so
// somebody who stands on both feet costs nothing. The pose alone decides both.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { loadsOf } from '../shared/foot-load.mjs';
import { shader } from '../shared/shade-again.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { reachOf, shoeFlex, turned } from './flex.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, exp, floor, max, min, sin, PI } = Math;

// Degrees that the toes bend back: the upper begins to break, and reaches full flex.
const onset = 6, full = 54;
// Metres along the sole between two places where its height is read.
const step = .01;
const SINK = .00025, defaultRidge = .0016;
// Share of the room under a raised sole that the foam may take up.
const room = .4;

// A furrow with the material heaped up on either side of it.
const furrow = q => (1.85 * q * q - 1) * exp(-q * q);

// The upper bends in front of the ball the higher it stands over the sole, and
// over a longer stretch. `h` goes from 0 at the sole to 1 on top of the vamp.
// The anatomical metatarsal flex line slants back towards the little toe (`x > 0`).
const middle = h => .005 + .007 * h, reach = h => .022 + .011 * h;
const flexLine = (x, h) => middle(h) - .009 * x - .004 * x * x;

// Four creases start where the upper meets the sole beside the ball and fan
// out over the vamp along the oblique metatarsal break line. `s` is metres in
// front of the ball and `x` runs from the big toe (-1) to the outside (1).
const breaks = [
  { at: -.017, lean: .004, depth: .58, width: .0076, from: -1.4, to: .75 },
  { at: .001, lean: -.003, depth: 1, width: .0080, from: -1.6, to: 1.6 },
  { at: .017, lean: .003, depth: .66, width: .0070, from: -1.0, to: 1.6 },
  { at: .026, lean: -.002, depth: .20, width: .0076, from: -1.3, to: .55 },
];
export function vampBreak(s, x, h, sign = 1, { depth = 1, width = 1 } = {}) {
  const line = flexLine(x, h) + .0014 * sin(5.1 * x + 1.7 * sign), fan = lerp(.52, 1, h);
  let sum = 0;
  for (const [i, { at, lean, depth: deep, width: wide, from, to }] of breaks.entries()) {
    const own = (sign > 0 ? at : at * .94 + .0015 * (i - 1)) * fan + line + sign * lean * x;
    const across = smoothstep(x, from - .3, from + .25) * (1 - smoothstep(x, to - .25, to + .3));
    if (across) sum += deep * across * (i % 3 ? 1 : smoothstep(h, .15, .8)) * furrow((s - own) / (wide * width * lerp(.78, 1, h)));
  }
  // Beside the sole the creases run together and die away cleanly.
  return depth * lerp(.30, 1, smoothstep(h, 0, .7)) * sum;
}

// Skin under a shoe bends in a narrow crook at the joint. An upper over it is
// stiffer: share the bend between the foot and the toes over a longer stretch
// along the anatomical oblique metatarsal flex line. The sole bends behind the
// joint only. Anything in front that went with the foot would press into the floor.
export function stiffen({ position, skinIndex, skinWeight }, { bones, boneInverses }) {
  for (const [side, sign] of [['l', 1], ['r', -1]]) {
    const ankle = bones.findIndex(bone => bone.name === 'foot_' + side), toe = bones.findIndex(bone => bone.name === 'ball_' + side);
    if (ankle < 0 || toe < 0) continue;
    const ball = new Vector3().setFromMatrixPosition(new Matrix4().copy(boneInverses[toe]).invert());
    let ground = Infinity, minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const px = position.getX(i);
      if (px * sign <= 0) continue;
      ground = min(ground, position.getY(i));
      if (abs(position.getZ(i) - ball.z) < .03) { minX = min(minX, px); maxX = max(maxX, px); }
    }
    const centre = minX < maxX ? (minX + maxX) / 2 : ball.x;
    const half = max(.025, minX < maxX ? (maxX - minX) / 2 : .045);
    for (let i = 0; i < position.count; i++) {
      const px = position.getX(i), s = position.getZ(i) - ball.z, over = position.getY(i) - ground;
      if (px * sign <= 0 || abs(s) > .09) continue;
      const change = smoothstep(over, .010, .028), h = smoothstep(over, .010, .060);
      const x = clamp(sign * (px - centre) / half, -1.2, 1.2);
      const center = flexLine(x, h);
      const slots = [0, 1, 2, 3], own = bone => slots.find(j => skinIndex.getComponent(i, j) === bone && skinWeight.getComponent(i, j) > 0);
      let a = own(ankle), b = own(toe);
      const both = (a === undefined ? 0 : skinWeight.getComponent(i, a)) + (b === undefined ? 0 : skinWeight.getComponent(i, b));
      if (!both) continue;
      const free = () => slots.toSorted((j, k) => skinWeight.getComponent(i, j) - skinWeight.getComponent(i, k)).find(j => j !== a && j !== b);
      const share = lerp(smoothstep(s, -.036, .002), smoothstep(s, center - reach(h), center + reach(h)), change);
      if (a === undefined && share < 1) skinIndex.setComponent(i, a = free(), ankle);
      if (b === undefined && share > 0) skinIndex.setComponent(i, b = free(), toe);
      if (a !== undefined) skinWeight.setComponent(i, a, both * (1 - share));
      if (b !== undefined) skinWeight.setComponent(i, b, both * share);
    }
  }
}

// `parts` says what a vertex belongs to: 2 for the sole, 1 for the upper itself
// and 0 for what is sewn on to it. `leather` is the depth in metres, width and
// ridge cap of the creases, `foam` how far a free sole swells and
// `pliable` the share of the creases that each vertex keeps. `loose` marks the free
// ends of laces, which hang and swing by themselves.
export function shoeGive(figure, mesh, parts, { leather = { depth: .0034, width: .92, ridge: .0018 }, foam = 0, pliable, loose } = {}) {
  const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes;
  const rest = position.array.slice(), normals = normal.array.slice(), posed = position.array.slice(), p = new Vector3();
  const crest = leather.ridge ?? defaultRidge;
  const feet = [['l', 1], ['r', -1]].map(([side, sign]) => {
    const ankle = figure.bones['foot_' + side], toe = figure.bones['ball_' + side];
    if (!ankle || !toe) return null;
    const ankleIdx = skeleton.bones.indexOf(ankle), toeIdx = skeleton.bones.indexOf(toe);
    const ball = worldPoint(toe), ids = [], bins = [];
    for (let i = 0; i < position.count; i++) if (rest[3 * i] * sign > 0) ids.push(i);
    // The underside, one centimetre at a time from the heel.
    const back = ids.reduce((least, i) => min(least, rest[3 * i + 2]), Infinity);
    const across = [Infinity, -Infinity];
    for (const i of ids) {
      const [x, y, z] = rest.subarray(3 * i, 3 * i + 3);
      if (parts[i] !== 2) continue;
      const bin = bins[floor((z - back) / step)] ??= { low: Infinity, high: -Infinity, id: i };
      if (y < bin.low) Object.assign(bin, { low: y, id: i });
      bin.high = max(bin.high, y);
      if (abs(z - ball.z) < .02) { across[0] = min(across[0], x); across[1] = max(across[1], x); }
    }
    for (let k = 0; k < bins.length; k++) bins[k] ??= bins[k - 1];
    const restFloor = bins.reduce((least, b) => min(least, b.low), Infinity);
    const restGap = bins.map(b => b.low - restFloor);
    const at = z => {
      const u = clamp((z - back) / step - .5, 0, bins.length - 1), k = min(floor(u), bins.length - 2);
      return [k, u - k];
    };
    const centre = (across[0] + across[1]) / 2, half = max(.025, (across[1] - across[0]) / 2);
    const folds = [], walls = [];
    for (const i of ids) {
      p.fromArray(rest, 3 * i);
      const [k, t] = at(p.z);
      if (parts[i] === 2) {
        const low = lerp(bins[k].low, bins[k + 1].low, t), high = lerp(bins[k].high, bins[k + 1].high, t);
        const h = clamp((p.y - low) / max(.004, high - low), 0, 1);
        if (foam && h < .98) {
          const arch = sin(PI * h);
          const ox = arch * clamp((p.x - centre) / half, -1, 1);
          // Around the rounded heel, elastic compression also bulges slightly rearward.
          const oz = arch * (p.z < back + .065 ? -.65 * smoothstep(back + .065 - p.z, 0, .045) : 0);
          walls.push({ i, k, t, down: 1 - h, ox, oz, squash: arch });
        }
        continue;
      }
      const s = p.z - ball.z;
      if (abs(s) > .075) continue;
      const over = p.y - lerp(bins[k].high, bins[k + 1].high, t), x = sign * (p.x - centre) / half;
      const h = smoothstep(over, 0, .045), edge = smoothstep(over, -.001, .010), s0 = s - flexLine(x, h);
      const give = pliable?.[i] ?? 1;
      // Smooth 3D outward direction including the forward vamp slope so every sewn
      // layer moves in lockstep without shearing across the curved vamp.
      const dz = max(0, .55 * (p.z - (ball.z - .030)));
      const dir = new Vector3(p.x - centre, .65 * max(.004, over) + .012, dz).normalize();
      // Slight inward bias on the base shell under pliable zones keeps coarse overlays clear.
      const under = parts[i] ? SINK * give * (1 - smoothstep(abs(s0), .024, .042)) : 0;
      let fold = edge * (give * vampBreak(s, x, h, sign, leather) - under);
      // Keep ridges bounded so trouser hems clear the leather cleanly.
      if (fold > 0) fold = crest * smoothstep(s, -.01, .02) * Math.tanh(fold / crest);
      // Leather that is not pressed together stays smooth.
      const [behind, before] = reachOf(clamp(x, -1.2, 1.2), p.y - ball.y);
      fold *= smoothstep(s, -behind, .014 - behind) * (1 - smoothstep(s, before - .012, before + .002));
      if (abs(fold) < 2e-5) continue;
      folds.push(3 * i, dir.x * fold, dir.y * fold, dir.z * fold);
    }
    return {
      ankle, toe, bins, restGap,
      folds: Float32Array.from(folds),
      walls,
      flex: shoeFlex({ rest, skinIndex, skinWeight, ids, ankle: ankleIdx, toe: toeIdx, ball, loose, across: i => clamp(sign * (rest[3 * i] - centre) / half, -1.2, 1.2) }),
      bind: toe.quaternion.clone().invert(),
      hinge: new Vector3(1, 0, 0).applyQuaternion(worldRotation(toe).invert()),
    };
  }).filter(Boolean);
  const movedSet = new Set();
  for (const { folds, walls, flex } of feet) {
    for (let k = 0; k < folds.length; k += 4) movedSet.add(folds[k] / 3);
    for (const i of flex.list) movedSet.add(i);
    for (const { i } of walls) movedSet.add(i);
  }
  const ids = [...movedSet];
  const paint = shader(geometry, ids, posed);
  for (const { flex } of feet) flex.shade(paint);
  const q = new Quaternion();
  // Degrees that the toes are bent back against the foot.
  function bent({ toe, bind, hinge }) {
    q.copy(bind).multiply(toe.quaternion);
    return -2 * Math.atan2((hinge.x * q.x + hinge.y * q.y + hinge.z * q.z) * (q.w < 0 ? -1 : 1), abs(q.w)) * MathUtils.RAD2DEG;
  }
  // World height of a vertex of the underside as the bones stand.
  function height(i) {
    return mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y;
  }
  let active = false;
  function update() {
    if (!active) return;
    // Others move the bow. Leave it where it is.
    for (const i of ids) for (let k = 3 * i; k < 3 * i + 3; k++) position.array[k] = rest[k];
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
  }
  function lay() {
    update();
    const buffer = position.array;
    // Measure sole heights for both feet first so airborne swing feet do not bulge.
    const soleHeights = feet.map(foot => foot.walls.length ? foot.bins.map(({ id }) => height(id)) : null);
    const lows = soleHeights.map(hs => hs ? min(...hs) : Infinity);
    const sy = figure.state?.pose?.surfaceY ?? 0;
    const lowestFoot = min(...lows);
    const onSurface = Number.isFinite(lowestFoot) && lowestFoot < sy + .018 && lowestFoot > sy - .025;

    const contacts = lows.map(low => 1 - smoothstep(onSurface ? max(0, low - sy) : 0, .006, .024));
    const loads = foam && onSurface && feet.length > 1 ? Object.values(loadsOf(skeleton, { l: contacts[0], r: contacts[1] }, figure.entry?.seat)) : [0, 0];
    const angles = feet.map(foot => max(0, bent(foot)));
    for (let f = 0; f < feet.length; f++) {
      const foot = feet[f], { folds, walls } = foot;
      const angle = angles[f];
      const u = smoothstep(angle, onset, full), broken = u * (1.35 - .35 * u);
      if (broken) {
        active = true;
        for (let k = 0; k < folds.length; k += 4) {
          const o = folds[k];
          buffer[o] += broken * folds[k + 1];
          buffer[o + 1] += broken * folds[k + 2];
          buffer[o + 2] += broken * folds[k + 3];
        }
      }
      if (angle > .05) active = true;
      const heights = soleHeights[f];
      if (!heights) continue;
      const low = lows[f], clearance = onSurface ? max(0, low - sy) : 0, grounded = contacts[f];
      const liftAboveRest = heights.map((y, k) => max(0, (y - low) - foot.restGap[k]));
      const free = heights.map((y, k) => (y - low) + clearance);
      // A sole that lies flat on the floor bears weight evenly and keeps its cut,
      // unless it is all that the body stands on.
      const raised = max(...liftAboveRest) + clearance, heavy = grounded * smoothstep(loads[f], .55, .95);
      if (raised < .010 && !heavy) continue;
      active = true;
      const swell = free.map((gap, k) => {
        const excess = liftAboveRest[k] + clearance;
        return min(room * gap, foam * smoothstep(excess, .001, .028));
      });
      // Concentrated load at heel-strike or push-off compresses and bulges the grounded wall.
      const tilt = max(...liftAboveRest);
      const pressed = max(grounded * smoothstep(tilt, .012, .055), .75 * heavy);
      const bulge = free.map(gap => .45 * foam * pressed * (1 - smoothstep(gap, .001, .014)));
      for (const { i, k, t, down, ox, oz, squash } of walls) {
        const sw = lerp(swell[k], swell[k + 1], t), bg = lerp(bulge[k], bulge[k + 1], t);
        buffer[3 * i] += ox * bg;
        buffer[3 * i + 1] -= down * sw + .22 * squash * bg;
        buffer[3 * i + 2] += oz * bg;
      }
    }
    if (!active) return;
    // Folds and foam belong to the shoe as it was cut, and bend with it.
    posed.set(buffer);
    const turns = angles.map(angle => angle > .05 ? turned(angle) : null);
    feet.forEach(({ flex }, f) => turns[f] && flex.bend(buffer, posed, turns[f]));
    paint();
    feet.forEach(({ flex }, f) => turns[f] && flex.unturn(normal.array, turns[f]));
    position.needsUpdate = true;
  }
  return { update, drape: lay };
}
