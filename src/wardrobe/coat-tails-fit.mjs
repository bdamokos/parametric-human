import { BufferAttribute, MathUtils } from 'three';
import { fittedPositions, skinBlender } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { armTest, has } from './patterns.mjs';

const { abs, sin, cos, min, max } = Math;
const { lerp, clamp, smoothstep, DEG2RAD } = MathUtils;

// Measure across the seat with the splay of the rest legs removed. A
// hanging coat bridges the valley at centre back and both inside legs.
export function block({ figure, recipe, geometry, body, belt, inset, shoulder }, pattern, tailored) {
  const hip = worldPoint(figure.bones.thigh_l), knee = worldPoint(figure.bones.calf_l);
  const rise = belt - hip.y, thigh = hip.distanceTo(knee);
  const length = rise + pattern.drop * thigh;
  const points = fittedPositions(body), arm = armTest(figure, body);
  let breadth = 0, lap = 0, seat = 0;
  for (let i = 0; i < points.length / 3; i++) {
    const d = belt - points[3 * i + 1];
    if (d < .071 || d > .32 || arm(i)) continue;
    const t = max(0, d - rise) / thigh;
    const x = abs(points[3 * i]) - t * (knee.x - hip.x);
    const z = points[3 * i + 2] - lerp(hip.z, knee.z, t);
    breadth = max(breadth, x);
    lap = max(lap, z);
    seat = max(seat, -z);
  }
  const skirt = has(recipe, 'pencil_skirt', 'a_line_skirt', 'maxi_skirt', 'pleated_skirt',
    'wrap_dress', 'shirt_dress', 'shift_dress');
  const pleats = has(recipe, 'pleated_skirt');
  const ease = pattern.ease, spread = skirt ? (pleats ? .025 : .015) : 0;
  const bellows = has(recipe, 'cargo_pants'), palm = shoulder.x + .055;
  const joggers = has(recipe, 'joggers'), wide = has(recipe, 'wide_leg_trousers');
  const width = min(palm, breadth + .026 + ease + spread + (bellows ? .016 : 0));
  const hipRoom = max(0, breadth + .024 - width);
  const front = hip.z + lap + .035 + ease + spread + (has(recipe, 'joggers', 'track_shorts') ? .009 : 0);
  const back = hip.z - seat - .037 - ease - spread;
  const { position } = geometry.attributes, sleeve = armTest(figure, { geometry });
  const rim = [], blend = skinBlender(geometry.attributes);
  let span = 0, high = -Infinity, low = Infinity, chest = -Infinity;
  for (let i = 0; i < position.count; i++) {
    if (abs(position.getY(i) - belt - .092) < .013 && abs(position.getX(i)) < .063) {
      chest = max(chest, position.getZ(i));
    }
    if (inset[i] || abs(position.getY(i) - belt) > .012 || sleeve(i)) continue;
    span = max(span, abs(position.getX(i)));
    high = max(high, position.getZ(i));
    low = min(low, position.getZ(i));
    rim.push({ i, x: position.getX(i), y: position.getY(i), z: position.getZ(i), skin: blend([[i, 1]]) });
  }
  const middle = (high + low) / 2, depth = (high - low) / 2;
  const waist = { width: min(span + .016 + ease + (pattern.waistEase ?? 0), shoulder.x + .031),
    front: max(high + .022 + ease, lerp(chest, front, .32)), back: low - .025 - ease };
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
  const flare = pleats ? .033 : skirt ? .017 : bellows ? .015 : .004;
  return { tailored, hip, rise, length, belt, pelvis, width, front, back, angle, waist, rim, sleeve,
    skirt, flare, palm, hipRoom, joggers, wide, bellows };
}

// A broad, nearly flat front and round corners. Continue this same
// surface up into the jacket so it has no rib or pinch at the old hem.
export function section(fit, d) {
  const { waist } = fit;
  const t = smoothstep(d, -.037, .182);
  const flare = fit.flare * smoothstep(d, fit.bellows ? .165 : .24, fit.bellows ? .27 : .33)
    + (fit.wide ? .009 * smoothstep(d, .14, .23) : 0);
  const hip = fit.hipRoom * smoothstep(d, .016, .112) * (1 - smoothstep(d, .135, .282));
  const width = lerp(waist.width, fit.width, t) + flare + hip;
  const front = lerp(waist.front, fit.front, smoothstep(d, -.074, .184)) + flare * .65;
  const back = lerp(waist.back, fit.back, smoothstep(d, -.018, .103)) - flare * .65;
  return { width, middle: (front + back) / 2, depth: (front - back) / 2 };
}

export const facing = a => cos(a) * (1 + .40 * sin(a) ** 2);

export function waistSeam({ geometry, inset, main, belt }, fit, tension) {
  const { position, uv, color, skinIndex, skinWeight } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i), h = y - belt;
    if (h > (fit.tailored ? .185 : .10) || fit.sleeve(i)) continue;
    const x = position.getX(i), z = position.getZ(i);
    const a = fit.angle(x, z), d = inset[i], t = 1 - smoothstep(d, .009, .098);
    const { width, middle, depth } = section(fit, -d);
    const relief = tension(a, -d);
    const X = lerp(x, (width + relief) * sin(a), t), Y = lerp(y, belt + d, t);
    // The canvas spans the two darts. At the blend into the chest,
    // take depth at the finished width, otherwise a coarse diagonal
    // running from the hip to the ribs cuts a crease into the front.
    const canvas = fit.tailored ? smoothstep(cos(a), .33, .77) * (1 - smoothstep(d, .056, .182)) : 0;
    const angle = canvas ? lerp(a, Math.asin(clamp(X / (width + relief), -1, 1)), canvas) : a;
    const Z = lerp(z, middle + (depth + relief) * facing(angle), max(t, canvas));
    position.setXYZ(i, X, Y, Z);
    uv.setXY(i, (X + .68 * Z) / .064, (Y - .37 * Z) / .064);
    color.setXYZ(i, main.r, main.g, main.b);
    // The hem can no longer be pulled to the left or right by individual
    // helper joints. Blend into the common pelvic frame at the join.
    const joints = new Map([[fit.pelvis, t]]);
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j);
      joints.set(bone, (joints.get(bone) ?? 0) + (1 - t) * skinWeight.getComponent(i, j));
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

const gatherWeight = face => smoothstep(face, -.43, .76);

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

// A lifted triangle also changes the shading at its stationary corners.
// Include the stationary faces sharing those corners when averaging, but
// leave authored normals elsewhere (e.g. at split seams) alone.
function gatherNormals({ index, attributes: { position, normal } }, moved) {
  const faces = index.array, touched = new Uint8Array(position.count), offsets = [];
  for (let k = 0; k < faces.length; k += 3) {
    const a = faces[k], b = faces[k + 1], c = faces[k + 2];
    if (moved[a] || moved[b] || moved[c]) touched[a] = touched[b] = touched[c] = 1;
  }
  for (let k = 0; k < faces.length; k += 3) {
    if (touched[faces[k]] || touched[faces[k + 1]] || touched[faces[k + 2]]) offsets.push(k);
  }
  const corners = [];
  for (let i = 0; i < touched.length; i++) if (touched[i]) corners.push(i);
  const triangles = Uint32Array.from(offsets), vertices = Uint32Array.from(corners);
  const p = position.array, sums = new Float32Array(normal.array.length);
  const rest = new BufferAttribute(new Float32Array(3 * vertices.length), 3);
  return reset => {
    if (!reset) {
      touched.fill(0);
      sums.fill(0);
      for (let j = 0; j < triangles.length; j++) {
        const k = triangles[j], u = faces[k], v = faces[k + 1], w = faces[k + 2];
        if (moved[u] || moved[v] || moved[w]) touched[u] = touched[v] = touched[w] = 1;
        const a = 3 * u, b = 3 * v, c = 3 * w;
        const ax = p[a] - p[b], ay = p[a + 1] - p[b + 1], az = p[a + 2] - p[b + 2];
        const cx = p[c] - p[b], cy = p[c + 1] - p[b + 1], cz = p[c + 2] - p[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
        sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
        sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
      }
    }
    for (let j = 0; j < vertices.length; j++) {
      const i = vertices[j];
      if (!touched[i]) continue;
      if (reset) {
        normal.copyAt(i, rest, j);
        continue;
      }
      rest.copyAt(j, normal, i);
      const x = sums[3 * i], y = sums[3 * i + 1], z = sums[3 * i + 2];
      const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      normal.setXYZ(i, x * scale, y * scale, z * scale);
    }
    normal.needsUpdate = true;
  };
}

// A seated lap rises above the standing waist. Compress the lower jacket
// and its sewn-on trims together, fading out well below the shoulders.
function gather(figure, mesh, fit) {
  const { position } = mesh.geometry.attributes;
  const sleeve = armTest(figure, mesh), patch = [];
  const { middle, depth } = section(fit, 0);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i), h = y - fit.belt;
    if (h >= .246 || sleeve(i)) continue;
    const face = (position.getZ(i) - middle) / depth;
    const w = gatherWeight(face) * (1 - max(0, h) / .246) ** 1.24;
    const share = smoothstep(position.getX(i), -fit.hip.x * 1.5, fit.hip.x * 1.5);
    if (w) patch.push({ i, y, w, share });
  }
  if (!patch.length) return () => {};
  const moved = new Uint8Array(position.count);
  for (const { i } of patch) moved[i] = 1;
  const shade = gatherNormals(mesh.geometry, moved);
  return (left, right) => {
    const reset = !left && !right;
    if (reset) for (const { i, y } of patch) position.setY(i, y);
    else for (const { i, y, w, share } of patch) {
      position.setY(i, y + lerp(right, left, share) * w);
      moved[i] = position.getY(i) !== y;
    }
    position.needsUpdate = true;
    shade(reset);
  };
}

export function followLegs({ figure, mesh: upper, level }, mesh, fit, stitches) {
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  // Both pieces are cut from the same cloth. Preserve a continuous
  // shading normal even when the lap turns away from the bodice.
  function matchSeam() {
    const top = upper.geometry.attributes.normal;
    for (const { id, i } of fit.rim) normal.copyAt(id, top, i);
  }
  matchSeam();
  const base = position.array.slice(), normals = normal.array.slice();
  let active = false, bodice, raised = false, grainMatched = false;
  const { rise, skirt, belt } = fit;
  // The thumb rests lower on the longer-armed block. Grade the vent
  // release from that point so the fold clears both hand and pocket.
  const thumb = figure.meta.family === 'male' ? .272 : .235;
  return {
    update() {
      // The bodice grain is assigned after the extension is installed.
      if (!grainMatched) {
        matchGrain(upper, mesh, fit.rim, stitches);
        grainMatched = true;
      }
      if (raised) for (const move of bodice) move(0, 0);
      if (active) {
        position.array.set(base);
        normal.array.set(normals);
        position.needsUpdate = normal.needsUpdate = true;
      }
      active = raised = false;
    },
    afterPose({ pose }) {
      const { hip_l: l = {}, hip_r: r = {} } = pose.joints ?? {};
      const left = l.raise ?? 0, right = r.raise ?? 0;
      const outL = l.abduct ?? 0, outR = r.abduct ?? 0;
      if (!(left || right || outL || outR || fit.ventEase)) return;
      active = true;
      const bend = max(left, right);
      const height = skirt ? .137 : .098;
      const liftL = height * smoothstep(left, 42, 105), liftR = height * smoothstep(right, 42, 105);
      if (liftL || liftR) {
        raised = true;
        bodice ??= figure.lod[level].filter(m => m !== mesh && (m.material === upper.material || m.userData.coatInsert === upper.uuid))
          .map(m => gather(figure, m, fit));
        for (const move of bodice) move(liftL, liftR);
        for (const { id, i, lining, fold, tuck, a } of fit.rim) {
          const y = upper.geometry.attributes.position.getY(i);
          position.setY(id, y);
          if (lining != null) {
            const up = max(0, y - belt);
            const x = .18 * sin(a) * up, z = .40 * cos(a) * up;
            position.setY(lining, base[3 * lining + 1] + up);
            position.setXYZ(tuck, base[3 * tuck] - x, base[3 * tuck + 1], base[3 * tuck + 2] - z);
            position.setXYZ(fold, base[3 * fold] - x, base[3 * fold + 1] + .52 * up, base[3 * fold + 2] - z);
          }
        }
      }
      // The forward quarter folds onto the lap. The back hangs behind
      // the seat, rolling under the wearer instead of following the knee.
      for (const { i, d, side, face, share, bridge, travel, drop, roll, loft } of stitches) {
        const k = 3 * i, x = base[k], z = base[k + 2];
        const leg = lerp(right, left, share);
        const angle = lerp(leg, face > 0 ? bend : min(left, right), bridge * .58);
        const a = DEG2RAD * clamp(angle, -65, 107), c = cos(a), s = sin(a);
        const seat = smoothstep(angle, 28, 91);
        const open = max(0, lerp(outR, outL, share)) * DEG2RAD;
        const h = max(0, d - rise);
        const front = gatherWeight(face);
        const lap = smoothstep(face, -.82, .78);
        const follow = angle > 0 ? lap : 1 - lap;
        const clearance = sin(abs(a)) * .092 * smoothstep(d, .015, .18);
        const walk = s * (h + clearance) * follow;
        const dz = lerp(walk, (s * travel - (1 - c) * loft) * lap, seat);
        const climb = abs(s) * follow * .112 * smoothstep(d, .024, .226);
        const dy = lerp((1 - c) * h + climb, (d - c * travel - drop + s * loft) * lap, seat);
        const wrap = seat * (1 - lap);
        const y = belt - d + dy + lerp(liftR, liftL, share) * front;
        const hem = max(0, belt - .199 - y);
        const spread = sin(open) * max(0, d - .048) * (1 - .85 * seat);
        // A swinging thigh lifts the bellows pocket under the side
        // vent. Let it open on a stride and fall flat by a resting hand.
        const swing = smoothstep(abs(a) + open, 0, .085);
        const vent = fit.ventEase * swing * (1 - seat);
        const ease = (vent * smoothstep(d, .083, .161)
          + fit.ventEase * (1 - swing) * smoothstep(d, thumb + .005, thumb + .033)) * side ** 6;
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
          * (1 - smoothstep(low, thumb, thumb + .020)) * side ** 6;
        // Release the front of a full hip over the lap. Keep the
        // narrow section beside the hand behind that fold.
        const lapEase = .9 * fit.hipRoom * seat * smoothstep(low, .022, .081)
          * smoothstep(Z - fit.hip.z, .005, .045);
        const move = x + side * (spread + ease - press + lapEase);
        const limit = palm + lapEase;
        const X = lerp(move, clamp(move, -limit, limit), smoothstep(abs(a) + abs(open), 0, .20));
        position.setXYZ(i, X, y + wrap * hem * .91, Z);
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
      matchSeam();
    },
  };
}
