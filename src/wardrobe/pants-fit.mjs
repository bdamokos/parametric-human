import { MathUtils, Matrix4, Vector3 } from 'three';
import { lapShapes } from '../shared/seated.mjs';
import { fitCuffs } from './pants-break.mjs';

const { abs, max, min } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// Shade again only the vertices whose faces moved. These panels always have
// tightly packed xyz attributes, and the others keep their standing normals.
export function shader({ attributes: { position, normal }, index }, ids) {
  const p = position.array, n = normal.array, corners = index.array;
  const moving = new Uint8Array(position.count), touched = new Uint8Array(position.count), faces = [], shaded = [];
  for (const i of ids) moving[i] = 1;
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i], b = corners[i + 1], c = corners[i + 2];
    if (moving[a] || moving[b] || moving[c]) touched[a] = touched[b] = touched[c] = 1;
  }
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i], b = corners[i + 1], c = corners[i + 2];
    if (touched[a] || touched[b] || touched[c]) faces.push(3 * a, 3 * b, 3 * c);
  }
  touched.forEach((on, i) => { if (on) shaded.push(3 * i); });
  const list = Uint32Array.from(faces), own = Uint32Array.from(shaded), sums = new Float32Array(p.length);
  return () => {
    sums.fill(0);
    for (let i = 0; i < list.length; i += 3) {
      const a = list[i], b = list[i + 1], c = list[i + 2];
      const ax = p[a] - p[b], ay = p[a + 1] - p[b + 1], az = p[a + 2] - p[b + 2];
      const cx = p[c] - p[b], cy = p[c + 1] - p[b + 1], cz = p[c + 2] - p[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
      sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
      sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
    }
    for (const i of own) {
      const x = sums[i], y = sums[i + 1], z = sums[i + 2], scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      n[i] = x * scale; n[i + 1] = y * scale; n[i + 2] = z * scale;
    }
    normal.needsUpdate = true;
  };
}

// Skin the listed vertices as seen from the pelvis and turn a new posed place
// back into the bind position that lands there. Only the bones they hang from
// are read.
function poser(mesh, ids) {
  const { skeleton, geometry: { attributes: { position, skinIndex, skinWeight } } } = mesh, buffer = position.array;
  const bones = [], joints = new Uint16Array(4 * ids.length), weights = new Float64Array(4 * ids.length), blend = new Matrix4();
  ids.forEach((id, i) => {
    for (let j = 0; j < 4; j++) {
      const w = weights[4 * i + j] = skinWeight.getComponent(id, j), bone = skinIndex.getComponent(id, j);
      if (!w) continue;
      if (!bones.includes(bone)) bones.push(bone);
      joints[4 * i + j] = 12 * bones.indexOf(bone);
    }
  });
  const m = new Float64Array(12 * bones.length), s = new Float64Array(12);
  return {
    // From the live skeleton as the pelvis sees it, or from a blend of every
    // joint in the layout of m.
    pose(toPelvis, blends) {
      if (blends) bones.forEach((bone, k) => m.set(blends.subarray(12 * bone, 12 * bone + 12), 12 * k));
      else bones.forEach((bone, k) => {
        const { elements: e } = blend.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone])
          .premultiply(toPelvis).multiply(mesh.bindMatrix);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[12 * k + 3 * c + r] = e[4 * c + r];
      });
    },
    read(i, p) {
      s.fill(0);
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const w = weights[j], k = joints[j];
        if (w) for (let c = 0; c < 12; c++) s[c] += w * m[k + c];
      }
      const k = 3 * ids[i], x = buffer[k], y = buffer[k + 1], z = buffer[k + 2];
      p.set(s[0] * x + s[3] * y + s[6] * z + s[9], s[1] * x + s[4] * y + s[7] * z + s[10], s[2] * x + s[5] * y + s[8] * z + s[11]);
    },
    // Move the vertex read last by a posed offset.
    write(i, x, y, z, limit) {
      const [a, b, c, d, e, f, g, h, l] = s;
      const A = e * l - f * h, B = f * g - d * l, C = d * h - e * g, det = a * A + b * B + c * C;
      if (Math.abs(det) < .02) return;
      let u = (A * x + B * y + C * z) / det;
      let v = ((h * c - b * l) * x + (a * l - g * c) * y + (g * b - a * h) * z) / det;
      let w = ((b * f - e * c) * x + (d * c - a * f) * y + (a * e - d * b) * z) / det;
      const cut = min(1, limit / (Math.sqrt(u * u + v * v + w * w) || 1));
      const k = 3 * ids[i];
      buffer[k] += cut * u; buffer[k + 1] += cut * v; buffer[k + 2] += cut * w;
    },
  };
}

// The bends of the hips, the knees and the trunk, read from the bones as they
// stand, so a pose and a solver that moves the skeleton fold the cloth alike.
function jointBends({ bones, boneInverses }, legs) {
  const id = name => bones.findIndex(b => b.name === name), pelvis = id('pelvis'), chest = id('spine_03');
  const limbs = legs.map(({ side }) => ['thigh_', 'calf_', 'foot_'].map(name => bones[id(name + side)]));
  const toPelvis = new Matrix4(), turned = new Matrix4(), hip = new Vector3(), knee = new Vector3(), ankle = new Vector3(), down = new Vector3();
  const at = (bone, p) => p.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toPelvis);
  return () => {
    toPelvis.multiplyMatrices(bones[pelvis].matrixWorld, boneInverses[pelvis]).invert();
    const angles = [], flex = [], ahead = [], aside = [], thighs = [];
    for (const [upper, lower, foot] of limbs) {
      at(foot, ankle).sub(at(lower, knee)).normalize();
      knee.sub(at(upper, hip)).normalize();
      const across = Math.sqrt(knee.x ** 2 + knee.y ** 2);
      angles.push(Math.atan2(knee.z, knee.y < 0 ? across : -across));
      flex.push(Math.acos(clamp(knee.dot(ankle), -1, 1)) * MathUtils.RAD2DEG);
      aside.push(abs(knee.x));
      thighs.push(knee.clone());
      // The folds below are cut for thighs and shanks that point ahead. Crossed
      // over the other one, a leg keeps the cloth as its joints blend it.
      ahead.push(1 - max(smoothstep(abs(knee.x), .42, .58), smoothstep(abs(ankle.x), .75, .9)));
    }
    const { elements: e } = turned.multiplyMatrices(bones[chest].matrixWorld, boneInverses[chest]).premultiply(toPelvis);
    down.set(0, -1, 0).transformDirection(toPelvis);
    return { toPelvis, angles, flex, ahead, aside, thighs, down, lean: Math.atan2(e[6], e[5]) * MathUtils.RAD2DEG };
  };
}

// Pack the five bend regions once. Most points on the cloth never
// need a posed correction and the weights depend only on the draft.
function bendRegions(fit, waist, rim, stitches) {
  const { legs, cap, rise, fork, shorts, under } = fit, hip = legs[0].hip;
  const regions = [];
  for (const { id, x, d, z, relief, overlap } of stitches) {
    const s = d - cap, side = x < 0 ? 1 : 0;
    const lap = smoothstep(z, .008, .076) * smoothstep(d, .029, .085) * (1 - smoothstep(d, .259, .445));
    const inner = shorts ? 0 : smoothstep(-z, .008, .091) * (1 - smoothstep(abs(s), .076, .218)) * min(.094, -.82 * z);
    const hike = fit.hike * smoothstep(-z, -.004, .064) * smoothstep(d - rise, .135, .245);
    const separate = shorts ? 0 : smoothstep(d, .244, .367) * (1 - smoothstep(s, 0, .130))
      * (1 - smoothstep(abs(x), .022, .095)) * clamp(x / .004, -1, 1) * .013;
    // Loose cloth under the thigh, down to where the seat ends.
    const slack = smoothstep(d, fork - .03, fork + .05) * (1 - smoothstep(s, -.17, -.05));
    const press = slack && .88 * slack * max(0, under(side, d) - .006 - z);
    if (!(lap || inner || separate || hike || press)) continue;
    const drop = d - waist, turn = smoothstep(drop, 0, shorts ? .169 : .238);
    const start = rim.front + .014 - .026 * (x / hip.x) ** 2, u = drop / (.445 - waist);
    // Let the inside of the saddle turn down before the thigh. Holding
    // it at full reach would fold adjacent rows back through each other.
    const inset = (1 - smoothstep(abs(x), .008, .076)) * smoothstep(d, .138, .249)
      * (1 - smoothstep(d, .249, .393));
    const forward = lerp(start, hip.z + .318, .48 * u + .52 * u * u) + relief * (1 - turn)
      - (shorts ? .016 * Math.sin(Math.PI * u) : .016 * inset);
    regions.push({ id, side, across: smoothstep(x, -.078, .078), z, d, turn, forward, overlap,
      lap, inner, hike, separate, press });
  }
  return regions;
}

// A thigh that crosses over the other one takes its buttock along in the blend,
// and leaves it hanging in the air. A sitter's weight stays on both. Draw the
// cloth below that hip down to where the other one rests.
function seatOf(mesh, legs) {
  const { position } = mesh.geometry.attributes, { hip } = legs[0], ids = [];
  for (let i = 0; i < position.count; i++) if (Math.hypot(abs(position.getX(i)) - abs(hip.x), position.getY(i) - hip.y, position.getZ(i) - hip.z) < .38) ids.push(i);
  const skin = poser(mesh, ids), shade = shader(mesh.geometry, ids), places = new Float64Array(3 * ids.length), hips = legs.map(leg => leg.hip), p = new Vector3();
  // The deepest cloth under a hip. Let the search fall away smoothly at the
  // edge so that a stitch crossing it cannot move the whole seat in a step.
  function depth(hip, down, reach) {
    let most = 0;
    for (let i = 0; i < places.length; i += 3) {
      p.fromArray(places, i).sub(hip);
      const h = p.dot(down);
      if (h > most) {
        const beyond = max(0, p.addScaledVector(down, -h).length() - reach);
        most = max(most, h - 15 * beyond * beyond);
      }
    }
    return most;
  }
  return {
    shade,
    settle({ toPelvis, angles, aside, thighs, down }) {
      const upper = +(aside[1] > aside[0]), sits = smoothstep(aside[upper], .25, .4) * smoothstep(min(...angles), .4, .8) * smoothstep(-down.y, .6, .8);
      if (!sits) return false;
      skin.pose(toPelvis);
      ids.forEach((_, i) => { skin.read(i, p); p.toArray(places, 3 * i); });
      // The load can be further along the planted thigh. On the raised
      // side measure only the hollow directly under the joint.
      const hip = hips[upper], other = hips[1 - upper], has = depth(hip, down, .073);
      const wants = depth(other, down, .12) + other.dot(down) - hip.dot(down);
      const load = sits * smoothstep(wants - has, .008, .035);
      if (!(has > .01 && load)) return false;
      const along = thighs[upper].projectOnPlane(down).normalize();
      ids.forEach((_, i) => {
        p.fromArray(places, 3 * i).sub(hip);
        const h = p.dot(down);
        if (h <= 0) return;
        // Press a patch to one plane, leaving a little relief between layers.
        // Release it along the thigh, sooner across it. A deeper seat must
        // not draw the opposite buttock or the middle of the thigh down too.
        const forward = max(0, p.dot(along));
        const radius = p.addScaledVector(down, -h).addScaledVector(along, -.36 * forward).length();
        const share = .96 * load * (wants - h) * smoothstep(h / has, 0, .66) * (1 - smoothstep(radius, .033, .144));
        if (!share) return;
        skin.read(i, p);
        skin.write(i, share * down.x, share * down.y, share * down.z, .26);
      });
      return true;
    },
  };
}

// Linear blends pull the fly through the waistband when sitting and
// shorten the inside of a bent knee. Keep the standing draft immutable
// and reshape just those turns, including their topstitching.
export function bendFit(mesh, fit, waist, rim, stitches, hem) {
  const { legs, rise } = fit, hip = legs[0].hip;
  const regions = bendRegions(fit, waist, rim, stitches);
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  const rest = position.array.slice(), normals = normal.array.slice();
  const cuffs = fit.stack && fitCuffs(position, fit, hem);
  const cuffIds = cuffs ? cuffs.flatMap(cuff => cuff.vertices) : [], bends = regions.map(({ id }) => id);
  const shadeCuffs = cuffs ? shader(geometry, cuffIds) : null, shadeAll = shader(geometry, [...cuffIds, ...bends]);
  const skin = poser(mesh, bends), bendsOf = jointBends(mesh.skeleton, legs), p = new Vector3(), start = new Vector3();
  const seat = seatOf(mesh, legs);
  let active = false, settled = false;
  function update() {
    if (!active) return;
    position.array.set(rest);
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
  }
  function bendAll() {
    const bends = bendsOf(), { toPelvis, angles, flex, ahead, lean } = bends;
    const lift = angles.map((a, i) => ahead[i] * smoothstep(a, 35 * MathUtils.DEG2RAD, 83 * MathUtils.DEG2RAD));
    const bend = flex.map((a, i) => ahead[i] * smoothstep(a, 46, 103));
    const folds = max(...lift, ...bend) > 0;
    if (folds) {
      active = position.needsUpdate = true;
      skin.pose(toPelvis);
      fold(angles, flex, lift, bend, smoothstep(lean, 10, 34));
    }
    settled = seat.settle(bends);
    if (settled) active = position.needsUpdate = true;
    return folds;
  }
  function afterPose() {
    update();
    if (cuffs) {
      for (const cuff of cuffs) cuff.apply(0);
      active = position.needsUpdate = true;
    }
    if (bendAll()) shadeAll();
    else shadeCuffs?.();
    if (settled) seat.shade();
  }
  // For a look at what lies on the seat, without the breaks at the feet and the
  // shading.
  function sit() {
    update();
    bendAll();
  }
  // The cut of these trousers for both legs raised and bent alike, with the
  // blend of every joint. The live cloth stays as it is.
  lapShapes.set(mesh, (raise, knee, blends) => {
    const live = position.array.slice(), a = raise * MathUtils.DEG2RAD;
    position.array.set(rest);
    skin.pose(null, blends);
    fold([a, a], [knee, knee], Array(2).fill(smoothstep(raise, 35, 83)), Array(2).fill(smoothstep(knee, 46, 103)), 0);
    const shape = position.array.slice();
    position.array.set(live);
    return shape;
  });
  function fold(angles, flex, lift, bend, lean) {
    const bisect = angles.map((angle, i) => angle - .5 * flex[i] * MathUtils.DEG2RAD);
    const seated = lift[0] * lift[1];
    for (let i = 0; i < regions.length; i++) {
      const point = regions[i], { side, across } = point, raise = lerp(lift[1], lift[0], across);
      const lap = raise * point.lap, separate = raise * point.separate;
      const inner = bend[side] * point.inner, hike = bend[side] * point.hike;
      const press = seated * point.press;
      if (!(lap || inner || separate || hike || press)) continue;
      skin.read(i, p);
      start.copy(p);
      if (lap) {
        // Let the lap turn forward immediately below the belt. The
        // shortened front rises in a shallow arc to the top of the thigh.
        const { d, z, overlap, forward, turn } = point;
        p.x -= lap * overlap;
        p.z = lerp(p.z, forward, lap);
        const angle = lerp(angles[1], angles[0], across);
        const height = z * Math.sin(angle) - (d - rise) * Math.cos(angle) - .019 * lean;
        p.y = lerp(p.y, hip.y + lerp(rise - waist - .009, height, turn), lap);
      }
      if (inner) {
        // Keep the hollow open as the two panels fold together. Move
        // off the knee along the bisector of the thigh and shin normals.
        p.y -= inner * Math.sin(bisect[side]);
        p.z -= inner * Math.cos(bisect[side]);
      }
      if (hike) {
        // As the calf closes against the hamstring it pushes the back
        // of a short leg up along the thigh. The front hangs free.
        p.y += hike * Math.cos(angles[side]);
        p.z -= hike * Math.sin(angles[side]);
      }
      if (press) {
        // The weight of a sitter flattens it between the thigh and the seat.
        p.y += press * Math.sin(angles[side]);
        p.z += press * Math.cos(angles[side]);
      }
      p.x += separate;
      skin.write(i, p.x - start.x, p.y - start.y, p.z - start.z, .26);
    }
  }
  return { update, afterPose, sit, rest, cuffs };
}
