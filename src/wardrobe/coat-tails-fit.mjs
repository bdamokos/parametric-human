import { MathUtils, Matrix4, Vector3 } from 'three';
import { clothedPositions, skinBlender } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { wearsSkirt } from '../shared/lap-cloth.mjs';
import { lapOnset } from '../shared/seated.mjs';
import { shader } from '../shared/shade-again.mjs';
import { shaping } from './cut.mjs';
import { armTest, has } from './patterns.mjs';

const { abs, sin, cos, min, max } = Math;
const { lerp, clamp, smoothstep, DEG2RAD } = MathUtils;

// Measure across the seat with the splay of the rest legs removed. A
// hanging coat bridges the valley at centre back and both inside legs.
export function block({ figure, recipe, options, geometry, body, belt, inset, shoulder }, pattern, tailored) {
  const cut = tailored ? 0 : shaping({ options });
  const hip = worldPoint(figure.bones.thigh_l), knee = worldPoint(figure.bones.calf_l);
  const rise = belt - hip.y, thigh = hip.distanceTo(knee);
  const length = rise + pattern.drop * thigh;
  const points = clothedPositions(body), arm = armTest(figure, body);
  // A short hem ends above the fullest part of the seat.
  const reach = pattern.short ? length + .025 : .32;
  let breadth = 0, lap = 0, seat = 0;
  for (let i = 0; i < points.length / 3; i++) {
    const d = belt - points[3 * i + 1];
    if (d < .071 || d > reach || arm(i)) continue;
    const t = max(0, d - rise) / thigh;
    const x = abs(points[3 * i]) - t * (knee.x - hip.x);
    const z = points[3 * i + 2] - lerp(hip.z, knee.z, t);
    breadth = max(breadth, x);
    lap = max(lap, z);
    seat = max(seat, -z);
  }
  const skirt = wearsSkirt(recipe);
  const pleats = has(recipe, 'pleated_skirt');
  const ease = pattern.ease, spread = skirt ? (pleats ? .025 : .015) : 0;
  const bellows = has(recipe, 'cargo_pants'), palm = shoulder.x + .055;
  const joggers = has(recipe, 'joggers'), wide = has(recipe, 'wide_leg_trousers');
  const width = min(palm, breadth + .026 + ease + spread + (bellows ? .016 : 0));
  const hipRoom = max(0, breadth + .02 - width);
  const front = hip.z + lap + .035 + ease + spread + (has(recipe, 'joggers', 'track_shorts') ? .009 : 0);
  const back = hip.z - seat - .037 - ease - spread;
  const { position } = geometry.attributes, sleeve = armTest(figure, { geometry });
  const rim = [], blend = skinBlender(geometry.attributes);
  let span = 0, high = -Infinity, low = Infinity, chest = -Infinity, flank = 0, rear = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (abs(position.getY(i) - belt - .092) < .013 && abs(position.getX(i)) < .063) {
      chest = max(chest, position.getZ(i));
    }
    if (cut < 0 && abs(position.getY(i) - belt - .092) < .013 && !sleeve(i)) {
      flank = max(flank, abs(position.getX(i)));
      rear = min(rear, position.getZ(i));
    }
    if (inset[i] || abs(position.getY(i) - belt) > .012 || sleeve(i)) continue;
    span = max(span, abs(position.getX(i)));
    high = max(high, position.getZ(i));
    low = min(low, position.getZ(i));
    rim.push({ i, x: position.getX(i), y: position.getY(i), z: position.getZ(i), skin: blend([[i, 1]]) });
  }
  const middle = (high + low) / 2, depth = (high - low) / 2;
  const waist = { width: min(span + .016 + ease + (pattern.waistEase ?? 0), shoulder.x + .031), middle,
    front: max(high + .022 + ease, lerp(chest, front, .32)), back: low - .025 - ease };
  // Pockets with bellows need the room of the usual block over a lap.
  if (cut > 0 && !bellows) {
    waist.width -= .008;
    waist.front -= .006;
    waist.back += .008;
  } else if (cut < 0) {
    // From the ribs straight down to the hip, without a turn at the belt.
    waist.width = max(waist.width, min(lerp(flank, width, .5), shoulder.x + .031));
    waist.front = max(waist.front, lerp(chest, front, .4));
    waist.back = min(waist.back, lerp(rear, back, .4));
  }
  if (tailored) waist.front = max(waist.front, chest - .001);
  const angle = (x, z) => Math.atan2(x / span, (z - middle) / depth);
  for (const v of rim) {
    v.a = angle(v.x, v.z);
    // Components of a multipart torso may overlap inside the silhouette.
    // Only the outside cut belongs to the waistband.
    v.outside = cos(v.a) > -.50 && Math.hypot(v.x / span, (v.z - middle) / depth) > .78;
  }
  rim.sort((a, b) => a.a - b.a);
  const pelvis = figure.skeleton.bones.indexOf(figure.bones.pelvis);
  const flare = { size: pleats ? .033 : skirt ? .017 : bellows ? .015 : .004, from: bellows ? .165 : .24, to: bellows ? .27 : .33 };
  return { tailored, hip, rise, length, belt, pelvis, width, front, back, angle, waist, rim, sleeve,
    skirt, flare, palm, hipRoom, joggers, wide, bellows };
}

// A broad, nearly flat front and round corners. Continue this same
// surface up into the jacket so it has no rib or pinch at the old hem.
export function section(fit, d) {
  const { waist } = fit;
  const t = smoothstep(d, -.037, .182);
  const flare = fit.flare.size * smoothstep(d, fit.flare.from, fit.flare.to)
    + (fit.wide ? .009 * smoothstep(d, .14, .23) : 0);
  const hip = fit.hipRoom * smoothstep(d, .016, .112) * (1 - smoothstep(d, .135, .282));
  const width = lerp(waist.width, fit.width, t) + flare + hip;
  const front = lerp(waist.front, fit.front, smoothstep(d, -.074, .184)) + flare * .65;
  const back = lerp(waist.back, fit.back, smoothstep(d, -.018, .103)) - flare * .65;
  return { width, middle: (front + back) / 2, depth: (front - back) / 2 };
}

export const facing = a => cos(a) * (1 + .40 * sin(a) ** 2);

export function waistSeam({ geometry, inset, main, belt, belly }, fit, tension) {
  const { position, uv, color, skinIndex, skinWeight } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i), h = y - belt;
    if (h > (fit.tailored ? .185 : .10) || fit.sleeve(i)) continue;
    const x = position.getX(i), z = position.getZ(i);
    const a = fit.angle(x, z), d = inset[i];
    const near = 1 - smoothstep(d, .009, .098), t = fit.half ? near * fit.half.loose(a, d) : near;
    const { width, middle, depth } = section(fit, -d);
    const relief = tension(a, -d);
    const X = lerp(x, (width + relief) * sin(a), t), Y = lerp(y, belt + d, t);
    // The canvas spans the two darts. At the blend into the chest,
    // take depth at the finished width, otherwise a coarse diagonal
    // running from the hip to the ribs cuts a crease into the front.
    const canvas = fit.tailored ? smoothstep(cos(a), .33, .77) * (1 - smoothstep(d, .056, .182)) : 0;
    const angle = canvas ? lerp(a, Math.asin(clamp(X / (width + relief), -1, 1)), canvas) : a;
    const Z = lerp(z, middle + (depth + relief) * facing(angle), max(t, canvas));
    if (belly) {
      const p = belly.clear({ x: X, y: Y, z: Z }, relief);
      position.setXYZ(i, p.x, Y, p.z);
    } else position.setXYZ(i, X, Y, Z);
    uv.setXY(i, (X + .68 * Z) / .064, (Y - .37 * Z) / .064);
    color.setXYZ(i, main.r, main.g, main.b);
    // The hem can no longer be pulled to the left or right by individual
    // helper joints. Blend into the common pelvic frame at the join, also where
    // the waistband holds the cloth.
    const joints = new Map([[fit.pelvis, near]]);
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j);
      joints.set(bone, (joints.get(bone) ?? 0) + (1 - near) * skinWeight.getComponent(i, j));
    }
    const skin = [...joints].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = skin.reduce((sum, [, w]) => sum + w, 0);
    for (let j = 0; j < 4; j++) {
      skinIndex.setComponent(i, j, skin[j]?.[0] ?? 0);
      skinWeight.setComponent(i, j, (skin[j]?.[1] ?? 0) / total);
    }
  }
  geometry.computeVertexNormals();
}

// Grain is laid separately on each finished pattern. Match the top
// exactly at the join and ease the correction over the next few rows
// so the first course of the skirt does not take the entire shear.
function matchGrain(upper, lower, rim, stitches) {
  const top = upper.geometry.attributes.uv, uv = lower.geometry.attributes.uv;
  const offsets = rim.map(({ id, i, a }) => {
    const du = top.getX(i) - uv.getX(id), dv = top.getY(i) - uv.getY(id);
    uv.copyAt(id, top, i);
    return { x: sin(a), z: cos(a), du, dv };
  });
  for (const { i, d, side, face } of stitches) {
    if (d >= .070) continue;
    const z = face / (1 + .40 * side * side);
    let u = 0, v = 0, total = 0;
    for (const point of offsets) {
      const w = point.x * side + point.z * z - .983;
      if (w <= 0) continue;
      u += w * point.du;
      v += w * point.dv;
      total += w;
    }
    if (!total) continue;
    const t = (1 - smoothstep(d, 0, .070)) / total;
    uv.setXY(i, uv.getX(i) + t * u, uv.getY(i) + t * v);
  }
  uv.needsUpdate = true;
}

// How far each thigh swings forward and out from the pelvis, in degrees, as
// the bones stand. Rounded, so that a standing figure keeps its cut.
function hipSwings({ bones, boneInverses }) {
  const id = name => bones.findIndex(b => b.name === name), pelvis = id('pelvis');
  const limbs = ['l', 'r'].map(side => [bones[id('thigh_' + side)], bones[id('calf_' + side)]]);
  const toPelvis = new Matrix4(), hip = new Vector3(), knee = new Vector3(), degrees = v => Math.round(v / DEG2RAD * 1e4) / 1e4;
  return () => {
    toPelvis.multiplyMatrices(bones[pelvis].matrixWorld, boneInverses[pelvis]).invert();
    return limbs.map(([upper, lower], i) => {
      hip.setFromMatrixPosition(upper.matrixWorld).applyMatrix4(toPelvis);
      const { x, y, z } = knee.setFromMatrixPosition(lower.matrixWorld).applyMatrix4(toPelvis).sub(hip).normalize();
      return { raise: degrees(Math.atan2(z, -y)), abduct: degrees(Math.asin(clamp(i ? -x : x, -1, 1))) };
    });
  };
}

export function followLegs({ figure, mesh: upper }, mesh, fit, stitches) {
  const { geometry } = mesh;
  let { position, normal } = geometry.attributes;
  // Both pieces are cut from the same cloth. Preserve a continuous
  // shading normal even when the lap turns away from the bodice.
  function matchSeam() {
    const top = upper.geometry.attributes.normal;
    for (const { id, i } of fit.rim) normal.copyAt(id, top, i);
  }
  matchSeam();
  let base = position.array.slice(), normals = normal.array.slice(), lips = [];
  let active = false, grainMatched = false;
  const { rise, skirt, belt } = fit;
  // The thumb rests lower on the longer-armed block. Grade the vent
  // release from that point so the fold clears both hand and pocket.
  const thumb = figure.meta.family === 'male' ? .272 : .235;
  // What the cut alone decides about each stitch.
  const cloth = stitches.map(({ i, d, side, face, share, bridge, roll }) => ({ i, d, side, face, share, roll,
    pull: bridge * .58, lap: smoothstep(face, -.82, .78), h: max(0, d - rise), reach: .092 * smoothstep(d, .015, .18),
    climb: .112 * smoothstep(d, .024, .226), flare: max(0, d - .048), corner: side ** 6,
    open: smoothstep(d, .083, .161), below: smoothstep(d, thumb + .005, thumb + .033) }));
  const moving = stitches.map(({ i }) => i), swings = hipSwings(mesh.skeleton);
  let shade = shader(geometry, moving);
  // Fold the cut for two thighs that swing by these angles, in degrees.
  function hang(p, [{ raise: left, abduct: outL }, { raise: right, abduct: outR }]) {
    const bend = max(left, right), least = min(left, right);
    const onLap = [smoothstep(right, ...lapOnset), smoothstep(left, ...lapOnset)];
    // The forward quarter folds onto the lap. The back hangs behind
    // the seat, rolling under the wearer instead of following the knee.
    for (const { i, d, side, face, share, roll, pull, lap, h, reach, climb: rising, flare, corner, open: opening, below } of cloth) {
      const k = 3 * i, x = base[k], z = base[k + 2];
      // Over a lap the cloth lies as it was solved. Hand over to that.
      const given = lerp(onLap[0], onLap[1], share);
      if (given === 1) {
        p[k] = x; p[k + 1] = base[k + 1]; p[k + 2] = z;
        continue;
      }
      const angle = lerp(lerp(right, left, share), face > 0 ? bend : least, pull);
      const a = DEG2RAD * clamp(angle, -65, 107), c = cos(a), s = sin(a);
      const seat = smoothstep(angle, 28, 91);
      const open = max(0, lerp(outR, outL, share)) * DEG2RAD;
      const follow = angle > 0 ? lap : 1 - lap;
      const clearance = sin(abs(a)) * reach;
      const walk = s * (h + clearance) * follow;
      const dz = walk * (1 - seat);
      const climb = abs(s) * follow * rising;
      const dy = ((1 - c) * h + climb) * (1 - seat);
      const wrap = seat * (1 - lap);
      // A closed coat hangs by its cut, to the last digit. What is stored is rounded, and on the
      // floor the folds of a skirt under it would fall another way for that.
      const cut = belt - d, y = (abs(base[k + 1] - cut) < 1e-5 ? cut : base[k + 1]) + dy;
      const hem = max(0, belt - .199 - y);
      const spread = sin(open) * flare * (1 - .85 * seat);
      // A swinging thigh lifts the bellows pocket under the side
      // vent. Let it open on a stride and fall flat by a resting hand.
      const swing = smoothstep(abs(a) + open, 0, .085);
      const vent = fit.ventEase * swing * (1 - seat);
      const ease = (vent * opening + fit.ventEase * (1 - swing) * below) * corner;
      const Z = z + face * ease + dz + wrap * (hem * .67 + roll);
      // Press the side fold where it slides past a hanging hand. The
      // flare opens again below the thumb and over the advancing leg.
      const low = belt - y;
      const wrist = lerp(fit.palm, min(fit.palm, .128 * figure.nativeHeight), seat)
        + vent * smoothstep(low, .11, .19);
      const palm = wrist - .022 * (1 - smoothstep(low, -.02, .04))
        + .028 * smoothstep(low, .04, .11) * (1 - smoothstep(low, .15, .22))
        + .05 * smoothstep(abs(Z - .022), .035, .126) + .05 * smoothstep(low, .244, .304);
      const press = fit.ventEase * .55 * (1 - swing) * smoothstep(low, .166, .213)
        * (1 - smoothstep(low, thumb, thumb + .020)) * corner;
      // Release the front of a full hip over the lap. Keep the
      // narrow section beside the hand behind that fold.
      const lapEase = .9 * fit.hipRoom * seat * smoothstep(low, .022, .081)
        * smoothstep(Z - fit.hip.z, .005, .045);
      const move = x + side * (spread + ease - press + lapEase);
      const limit = palm + lapEase;
      const X = lerp(move, clamp(move, -limit, limit), smoothstep(abs(a) + abs(open), 0, .20));
      p[k] = lerp(X, x, given);
      p[k + 1] = lerp(y + wrap * hem * .91, base[k + 1], given);
      p[k + 2] = lerp(Z, z, given);
    }
    // Along the cut edges of an open front.
    for (const [i, a, b, t] of lips) for (let j = 0; j < 3; j++) {
      p[i + j] = base[i + j] + lerp(p[a + j] - base[a + j], p[b + j] - base[b + j], t);
    }
  }
  return {
    mesh,
    hang,
    // Start from the cloth as it hangs with its front cut open, with new
    // stitches at the end of the list, each between two old ones.
    parted(cuts) {
      ({ position, normal } = geometry.attributes);
      const count = position.count - cuts.length;
      lips = cuts.map(([a, b, t], n) => [3 * (count + n), 3 * a, 3 * b, t]);
      matchSeam();
      base = position.array.slice();
      normals = normal.array.slice();
      shade = shader(geometry, [...moving, ...cuts.map((_, n) => count + n)]);
    },
    // The pattern itself has changed.
    refit() {
      matchSeam();
      base.set(position.array);
      normals.set(normal.array);
    },
    update() {
      // The bodice grain is assigned after the extension is installed.
      if (!grainMatched) {
        matchGrain(upper, mesh, fit.rim, stitches);
        // An open outer layer may have pressed this panel after it was cut.
        if (!active) {
          base.set(position.array);
          normals.set(normal.array);
        }
        grainMatched = true;
      }
      if (active) {
        position.array.set(base);
        normal.array.set(normals);
        position.needsUpdate = normal.needsUpdate = true;
      }
      active = false;
    },
    // In a few steps.
    * afterPose() {
      const legs = swings();
      if (!(fit.ventEase || legs.some(({ raise, abduct }) => raise || abduct))) return;
      active = true;
      hang(position.array, legs);
      position.needsUpdate = true;
      yield;
      if (legs.every(({ raise }) => raise >= lapOnset[1])) normal.array.set(normals);
      else shade();
      yield;
      matchSeam();
    },
  };
}
