// The cloth as it hung, moved by a few steps that depend on the pose alone:
// weights of its own round the armhole, a lift of the side under a raised arm,
// a sleeve that slides back from the wrist, and the elbow fold of long sleeves.
import { BufferAttribute, MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { elbowDrape, elbowFit, sleeveProfile } from '../elbow-fit.mjs';
import { sleeveFabric } from '../sleeve-fabric.mjs';
import { sleeveData } from '../sleeve-pattern.mjs';
import { palette } from './rest.mjs';

const { smoothstep, clamp } = MathUtils;
const { min, max, hypot } = Math;
// How far the turn of the arm spreads over the cloth on either side of the
// armhole seam, in metres: on the body and on the sleeve.
const spread = [.075, .075];

// Joints of the bind pose, and how each point of the cloth lies to the arms.
function place({ skeleton, bones }, { arrays: { position, steps_seam: seam } }) {
  const id = name => skeleton.bones.indexOf(bones[name]), at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[id(name)].clone().invert());
  return Object.fromEntries(['l', 'r'].map(side => {
    const shoulder = at('upperarm_' + side), elbow = at('lowerarm_' + side), hand = at('hand_' + side), sign = side === 'l' ? 1 : -1;
    const upper = elbow.clone().sub(shoulder), lower = hand.clone().sub(elbow), length = upper.length(), ids = [];
    for (let i = 0; i < seam.length; i++) if (position[3 * i] >= 0 === sign > 0) ids.push(i);
    return [side, { side, sign, shoulder, elbow, upper: upper.normalize(), lower: lower.normalize(), length, ids, id: name => id(name + '_' + side) }];
  }));
}

// Skin carries the side of the chest along with a raised arm, cloth doesn't.
// Here the armhole seam divides them, and the helper with half of the turn
// takes most of the cloth along it.
function weigh({ skeleton }, garment, sides) {
  const { arrays: { position, skinIndex, skinWeight, steps_seam: seam } } = garment, count = seam.length, p = new Vector3();
  const names = skeleton.bones.map(b => b.name), ofArm = names.map(n => /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_/.test(n));
  const joints = new Uint16Array(4 * count), weights = new Float32Array(4 * count), chest = names.indexOf('spine_03');
  for (const { ids, elbow, upper, lower, length, id } of Object.values(sides)) {
    const [clavicle, scapula, half, first, last, arm, fore] = ['clavicle', 'scapula', 'upperarm_half', 'upperarm_twist_01', 'upperarm_twist_02', 'upperarm', 'lowerarm'].map(id);
    for (const i of ids) {
      const s = seam[i] * 1e-4, a = smoothstep(s, -spread[0], spread[1]), body = (1 - a) ** 3, limb = a ** 3, share = new Map();
      const add = (b, w) => { if (w > 0) share.set(b, (share.get(b) ?? 0) + w); };
      let trunk = .1;
      for (let j = 4 * i; j < 4 * i + 4; j++) if (!ofArm[skinIndex[j]]) trunk += skinWeight[j];
      for (let j = 4 * i; j < 4 * i + 4; j++) if (!ofArm[skinIndex[j]]) add(skinIndex[j], body * skinWeight[j] / trunk);
      // Neither shoulder has a part in the middle of the back.
      const beside = smoothstep(Math.abs(position[3 * i]), .02, .12);
      add(chest, body * (.1 - .05 * beside) / trunk);
      add(scapula, body * .03 * beside / trunk);
      add(clavicle, body * .02 * beside / trunk);
      add(half, 1 - body - limb);
      // The sleeve takes up the roll of the arm below its cap.
      p.fromArray(position, 3 * i).sub(elbow);
      const along = p.dot(upper), run = 1 + along / length, bent = clamp((along + p.dot(lower)) / 2 / .085, -1, 1);
      const flex = .5 + bent * (.625 - .125 * bent ** 4), early = smoothstep(run, .15, .55), late = smoothstep(run, .4, .85);
      add(first, limb * (1 - flex) * (1 - early));
      add(last, limb * (1 - flex) * (early - late));
      add(arm, limb * (1 - flex) * late);
      add(fore, limb * flex);
      // Four joints a point. What the fifth would have had comes off all of
      // them, so that no share jumps from one point to the next.
      const top = [...share].sort((x, y) => y[1] - x[1]), over = top[4]?.[1] ?? 0, kept = top.slice(0, 4).map(([b, w]) => [b, w - over]), sum = kept.reduce((t, [, w]) => t + w, 0);
      kept.forEach(([b, w], j) => { joints[4 * i + j] = b; weights[4 * i + j] = w / sum; });
    }
  }
  return { joints, weights };
}

// The cloth keeps its place on the standing figure under the new weights.
function rebind({ arrays: { position, normal, skinIndex, skinWeight, steps_stand: stand } }, { joints, weights }) {
  const count = position.length / 3, rest = new Float32Array(3 * count), light = new Float32Array(3 * count), m = [new Matrix4(), new Matrix4()], turn = new Matrix3(), p = new Vector3();
  for (let i = 0; i < count; i++) {
    for (const [k, [J, W]] of [[skinIndex, skinWeight], [joints, weights]].entries()) {
      const e = m[k].elements.fill(0);
      e[15] = 1;
      for (let j = 4 * i; j < 4 * i + 4; j++) for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) e[4 * c + r] += W[j] * stand[12 * J[j] + 4 * r + c];
    }
    m[0].premultiply(m[1].invert());
    p.fromArray(position, 3 * i).applyMatrix4(m[0]).toArray(rest, 3 * i);
    p.fromArray(normal, 3 * i).applyNormalMatrix(turn.getNormalMatrix(m[0])).toArray(light, 3 * i);
  }
  return { rest, light };
}

// The trunk of the hanging cloth as a tube: its radius by turn and height. Cloth
// that rides up takes the shape of what it slides over.
function outline(rest, seam, cloth) {
  const cols = 48, pitch = .02, low = .6, rows = 60, radius = new Float32Array(cols * rows), count = new Float32Array(cols * rows), depth = [0, 0];
  for (let i = 0; i < cloth; i++) if (seam[i] < -400) { depth[0] += rest[3 * i + 2]; depth[1]++; }
  const axis = depth[0] / depth[1], turn = (x, z) => (Math.atan2(x, z) / (2 * Math.PI) + 1) % 1 * cols;
  for (let i = 0; i < cloth; i++) {
    if (seam[i] > -100) continue;
    const x = rest[3 * i], z = rest[3 * i + 2] - axis, k = clamp(Math.round((rest[3 * i + 1] - low) / pitch), 0, rows - 1) * cols + Math.round(turn(x, z)) % cols;
    radius[k] += hypot(x, z);
    count[k]++;
  }
  for (let k = 0; k < radius.length; k++) if (count[k]) radius[k] /= count[k];
  // Carry it on into empty places, then even it out.
  for (let pass = 0; pass < 60; pass++) {
    const old = radius.slice();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = r * cols + c, near = [r * cols + (c + 1) % cols, r * cols + (c + cols - 1) % cols, max(0, r - 1) * cols + c, min(rows - 1, r + 1) * cols + c].map(n => old[n]).filter(Boolean);
      if (!near.length || count[k] && pass < 52) continue;
      const mean = near.reduce((a, b) => a + b, 0) / near.length;
      radius[k] = old[k] ? .5 * old[k] + .5 * mean : mean;
    }
  }
  return { axis, turn, at(turn, y) {
    const f = clamp((y - low) / pitch, 0, rows - 1.001), r = Math.floor(f), u = f - r, c = Math.floor(turn) % cols, d = (c + 1) % cols, v = turn - Math.floor(turn), k = r * cols;
    return (1 - u) * ((1 - v) * radius[k + c] + v * radius[k + d]) + u * ((1 - v) * radius[k + cols + c] + v * radius[k + cols + d]);
  } };
}

// How far cloth rides up under a raised arm, in metres, and how far the sleeve
// slides back from the wrist. A knit clings to the arm less than a cuff.
const gusset = .024;
const ride = { true: { lift: .105, slide: .042, from: .08, to: .30 }, false: { lift: .085, slide: .045, from: .02, to: .16 } };

// Ridges that a raised arm draws out of the armpit, over the chest and over the
// back: direction from level to straight down in radians, height and width.
const ridges = [
  [[.42, .8, 1], [.80, .8, 1.3], [1.18, .4, 1.6]],
  [[.55, 1, 1.1], [.98, .9, 1], [1.32, .6, .9]],
];
const bell = d => Math.exp(-d * d), crease = d => bell(d) - .5 * bell(d + 1.6) - .3 * bell(d - 1.7);
const pull = { true: .0110, false: .0120 };
function drawn(x, y, z, armpit, sign) {
  // Along the cloth from the side seam, taking the trunk as round.
  const wide = hypot(x, z), level = wide * Math.acos(clamp(x * sign / (wide || 1), -1, 1)), down = armpit - y, r = hypot(level, down);
  const fade = smoothstep(r, .05, .17) * (1 - smoothstep(r, .18, .56));
  if (!fade || down < -.05) return 0;
  const angle = Math.atan2(down, level);
  let sum = 0;
  for (const [towards, high, broad] of ridges[+(z * sign > 0)]) sum += high * crease((angle - towards - .25 * (r - .2)) * r / (broad * (.010 + .062 * r)));
  return sum * fade * smoothstep(down, -.05, .02);
}

// Each point's part in the ride of either arm. Beneath the raised arm all of it
// moves up, across the chest less, and the most where nothing holds it.
function riding(garment, sides, axis) {
  const { rest, long, header, arrays: { steps_seam: seam, index } } = garment, onto = new Uint8Array(seam.length), { from, to } = ride[long];
  // What is sewn on top keeps clear of the ridges between its own points.
  for (const { name, start, count } of header.parts) if (/patch|flap|stitch|button/.test(name)) for (let k = start; k < start + count; k++) onto[index[k]] = 1;
  return Object.values(sides).map(({ side, sign, shoulder, elbow, upper, lower, length }) => {
    const ids = [], lift = [], fold = [], sleeve = [], slide = [], away = [], pit = [], apart = [];
    for (let i = 0; i < seam.length; i++) {
      const s = seam[i] * 1e-4, own = rest[3 * i] * sign, y = rest[3 * i + 1], below = shoulder.y - y;
      // Front and back part in the armpit, or they would pass through each other.
      const open = own > 0 ? smoothstep(below, -.02, .06) * bell(s / .10) : 0;
      if (open > .01) { pit.push(i); apart.push(open * Math.tanh((rest[3 * i + 2] - shoulder.z) / .025)); }
      if (s < 0) {
        const across = 1 - smoothstep(own, -.16, .15), hold = .25 + .67 * smoothstep(y, shoulder.y - .40, shoulder.y - .20);
        const part = smoothstep(below, -.09, .28) * (1 - across * hold) * (1 - smoothstep(s, -.32, .02));
        if (part > .002) { ids.push(i); lift.push(part); fold.push(drawn(rest[3 * i], y, rest[3 * i + 2] - axis, shoulder.y - .08, sign) * (1 - smoothstep(s, -.05, 0)) + .14 * onto[i] * part); }
      } else if (own > 0) {
        const part = smoothstep(s, from, to);
        if (part <= 0) continue;
        const x = rest[3 * i] - elbow.x, z = rest[3 * i + 2] - elbow.z, h = y - elbow.y, bent = smoothstep((x * upper.x + h * upper.y + z * upper.z + x * lower.x + h * lower.y + z * lower.z) / 2, -.06, .06);
        sleeve.push(i);
        slide.push(part);
        away.push(...[0, 1, 2].map(c => -upper.getComponent(c) * (1 - bent) - lower.getComponent(c) * bent));
      }
    }
    return { side, upper, length, ids: Uint32Array.from(ids), lift: Float32Array.from(lift), fold: Float32Array.from(fold), sleeve: Uint32Array.from(sleeve), slide: Float32Array.from(slide), away: Float32Array.from(away), pit: Uint32Array.from(pit), apart: Float32Array.from(apart) };
  });
}

// The end of a short sleeve in the crook of a bent arm: the forearm pushes it
// up the arm, to just above the plane that halves the bend. The cloth further
// up the sleeve makes room for it.
const crook = { room: .012, soft: .012, most: .065, from: .03, to: .20 };
function pushed({ skeleton }, garment, { elbow, upper, lower, ids, id }) {
  const { rest, arrays: { steps_seam: seam, inset } } = garment, near = [], place = [], v = new Vector3(), across = new Vector3(), turn = new Matrix4(), back = new Matrix4();
  for (const i of ids) {
    const share = seam[i] > 0 ? 1 - smoothstep(inset[3 * i + 1], crook.from, crook.to) : 0;
    if (!share) continue;
    // The height of the end of the sleeve below this point.
    const height = -v.fromArray(rest, 3 * i).sub(elbow).dot(upper);
    near.push(i);
    place.push(height - inset[3 * i + 1], share, ...v.addScaledVector(upper, height));
  }
  const matrix = (out, bone) => out.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]), arm = id('upperarm'), fore = id('lowerarm');
  return { ids: near, push(p) {
    across.copy(lower).transformDirection(turn.multiplyMatrices(matrix(back, arm).invert(), matrix(turn, fore)));
    const cos = across.dot(upper), bent = Math.acos(clamp(cos, -1, 1)), share = smoothstep(bent, .5, 1.1);
    if (!share) return false;
    across.addScaledVector(upper, -cos).normalize();
    const slope = Math.tan(min(bent, 2.4) / 2);
    for (let k = 0; k < near.length; k++) {
      const o = 5 * k, out = place[o + 2] * across.x + place[o + 3] * across.y + place[o + 4] * across.z, short = max(0, out) * slope + crook.room - place[o];
      const by = share * place[o + 1] * min(crook.most, crook.soft * Math.log1p(Math.exp(min(short, .2) / crook.soft))), q = 3 * near[k];
      p[q] -= by * upper.x; p[q + 1] -= by * upper.y; p[q + 2] -= by * upper.z;
    }
    return true;
  } };
}

// Normals of the cloth where it changed shape, as a change of those it hung with.
function shading({ geometry }, garment, moved) {
  const { rest } = garment, index = geometry.index.array, count = rest.length / 3, first = new Uint32Array(count), places = new Map();
  for (let i = 0; i < count; i++) {
    const key = rest[3 * i] + '_' + rest[3 * i + 1] + '_' + rest[3 * i + 2];
    if (!places.has(key)) places.set(key, i);
    first[i] = places.get(key);
  }
  const faces = [], ids = [], sums = new Float32Array(3 * count), still = new Float32Array(3 * count);
  for (let k = 0; k < index.length; k += 3) if (moved[index[k]] || moved[index[k + 1]] || moved[index[k + 2]]) faces.push(3 * index[k], 3 * index[k + 1], 3 * index[k + 2]);
  // Sewn-on parts have edges of their own, so only points in the same place and facing alike share a normal.
  for (let i = 0; i < count; i++) if (first[i] !== i) {
    let d = 0;
    for (let c = 0; c < 3; c++) d += garment.restNormal[3 * i + c] * garment.restNormal[3 * first[i] + c];
    if (d < .7) first[i] = i;
  }
  const f = Uint32Array.from(faces), to = Uint32Array.from(faces, k => 3 * first[k / 3]);
  for (let i = 0; i < count; i++) if (moved[i]) ids.push(i);
  function measure(p) {
    sums.fill(0);
    for (let k = 0; k < f.length; k += 3) {
      const a = f[k], b = f[k + 1], c = f[k + 2], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let j = k; j < k + 3; j++) { const q = to[j]; sums[q] += x; sums[q + 1] += y; sums[q + 2] += z; }
    }
  }
  measure(rest);
  for (const i of ids) {
    const q = 3 * first[i], l = hypot(sums[q], sums[q + 1], sums[q + 2]) || 1;
    for (let c = 0; c < 3; c++) still[3 * i + c] = garment.restNormal[3 * i + c] - sums[q + c] / l;
  }
  const shade = () => {
    const n = geometry.attributes.normal.array;
    measure(geometry.attributes.position.array);
    for (const i of ids) {
      const k = 3 * i, q = 3 * first[i], l = 1 / (Math.sqrt(sums[q] ** 2 + sums[q + 1] ** 2 + sums[q + 2] ** 2) || 1);
      n[k] = still[k] + sums[q] * l; n[k + 1] = still[k + 1] + sums[q + 1] * l; n[k + 2] = still[k + 2] + sums[q + 2] * l;
    }
  };
  return { shade, first };
}

// Where the armhole lies half on the arm, the blend of the joints turns normals
// the wrong way round. There they come from the cloth as it is posed, taken
// back through the blend that will pose them.
function armhole({ geometry }, garment, { ids: own }, first) {
  const seam = garment.arrays.steps_seam, index = geometry.index.array, part = new Float32Array(seam.length), ids = [], faces = [], slot = new Int32Array(seam.length).fill(-1), corners = [];
  for (const i of own) if ((part[i] = 1 - smoothstep(Math.abs(seam[i]) * 1e-4, .09, .16)) > 0) ids.push(i);
  const take = i => { if (slot[i] < 0) slot[i] = corners.push(i) - 1; return slot[i]; };
  for (let k = 0; k < index.length; k += 3) if (part[index[k]] || part[index[k + 1]] || part[index[k + 2]]) for (let j = k; j < k + 3; j++) faces.push(take(index[j]));
  for (const i of ids) take(i);
  const f = Uint32Array.from(faces, k => 3 * k), to = Uint32Array.from(faces, k => 3 * Math.max(slot[first[corners[k]]], 0)), posed = new Float32Array(3 * corners.length), sums = new Float32Array(3 * corners.length), m = new Float64Array(9 * corners.length);
  for (let j = 0; j < to.length; j++) if (slot[first[corners[faces[j]]]] < 0) to[j] = f[j];
  return (bones, share) => {
    const { position: { array: p }, normal: { array: n }, skinIndex: { array: joints }, skinWeight: { array: weights } } = geometry.attributes;
    for (let c = 0; c < corners.length; c++) {
      const i = corners[c], x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], o = 9 * c;
      let u = 0, v = 0, w = 0;
      m.fill(0, o, o + 9);
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const q = weights[j], b = 12 * joints[j];
        if (!q) continue;
        for (let k = 0; k < 9; k++) m[o + k] += q * bones[b + k];
        u += q * bones[b + 9]; v += q * bones[b + 10]; w += q * bones[b + 11];
      }
      posed[3 * c] = m[o] * x + m[o + 3] * y + m[o + 6] * z + u; posed[3 * c + 1] = m[o + 1] * x + m[o + 4] * y + m[o + 7] * z + v; posed[3 * c + 2] = m[o + 2] * x + m[o + 5] * y + m[o + 8] * z + w;
    }
    sums.fill(0);
    for (let k = 0; k < f.length; k += 3) {
      const a = f[k], b = f[k + 1], c = f[k + 2], ux = posed[b] - posed[a], uy = posed[b + 1] - posed[a + 1], uz = posed[b + 2] - posed[a + 2], vx = posed[c] - posed[a], vy = posed[c + 1] - posed[a + 1], vz = posed[c + 2] - posed[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (let j = k; j < k + 3; j++) { const q = to[j]; sums[q] += x; sums[q + 1] += y; sums[q + 2] += z; }
    }
    for (const i of ids) {
      const c = slot[i], g = max(slot[first[i]], -1), q = 3 * (g < 0 ? c : g), o = 9 * c, k = 3 * i, w = share * part[i], l = 1 / (hypot(sums[q], sums[q + 1], sums[q + 2]) || 1), x = sums[q] * l, y = sums[q + 1] * l, z = sums[q + 2] * l;
      const a = m[o + 4] * m[o + 8] - m[o + 7] * m[o + 5], b = m[o + 7] * m[o + 2] - m[o + 1] * m[o + 8], d = m[o + 1] * m[o + 5] - m[o + 4] * m[o + 2], det = m[o] * a + m[o + 3] * b + m[o + 6] * d, e = det / (det * det + 1e-4);
      // Mixed as posed, so that a normal on its way round never vanishes.
      const nx = n[k], ny = n[k + 1], nz = n[k + 2];
      const X = (1 - w) * (m[o] * nx + m[o + 3] * ny + m[o + 6] * nz) + w * x, Y = (1 - w) * (m[o + 1] * nx + m[o + 4] * ny + m[o + 7] * nz) + w * y, Z = (1 - w) * (m[o + 2] * nx + m[o + 5] * ny + m[o + 8] * nz) + w * z;
      n[k] = e * (a * X + (m[o + 6] * m[o + 5] - m[o + 3] * m[o + 8]) * Y + (m[o + 3] * m[o + 7] - m[o + 6] * m[o + 4]) * Z);
      n[k + 1] = e * (b * X + (m[o] * m[o + 8] - m[o + 6] * m[o + 2]) * Y + (m[o + 6] * m[o + 1] - m[o] * m[o + 7]) * Z);
      n[k + 2] = e * (d * X + (m[o + 3] * m[o + 2] - m[o] * m[o + 5]) * Y + (m[o] * m[o + 4] - m[o + 3] * m[o + 1]) * Z);
    }
  };
}

export function steps(figure, garment) {
  if (!garment.arrays.steps_seam) throw new Error('The motion steps needs a garment file with steps_seam and steps_stand');
  const { mesh, cloth, long } = garment, { geometry } = mesh, sides = place(figure, garment), bound = weigh(figure, garment, sides), { rest, light } = rebind(garment, bound);
  geometry.setAttribute('skinIndex', new BufferAttribute(bound.joints, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(bound.weights, 4));
  geometry.attributes.position.array.set(garment.rest = rest);
  geometry.attributes.normal.array.set(garment.restNormal = light);
  const { skeleton, bones } = figure, seam = garment.arrays.steps_seam, tube = outline(rest, seam, cloth), arms = riding(garment, sides, tube.axis), elbows = long ? fold(figure, garment, sides) : [], ends = long ? [] : arms.map(({ side }) => pushed(figure, garment, sides[side]));
  const total = new Float32Array(rest.length / 3), moved = new Uint8Array(total.length), turns = new Float32Array(total.length), own = new Float32Array(total.length), free = Float32Array.from(seam, s => 1 - smoothstep(s, -2200, -600)), height = new Float32Array(total.length);
  for (const { ids, sleeve, pit } of arms) for (const i of [...ids, ...sleeve, ...pit]) moved[i] = 1;
  for (const { ids } of ends) for (const i of ids) moved[i] = 1;
  for (let i = 0; i < total.length; i++) if (seam[i] < 0) {
    turns[i] = tube.turn(rest[3 * i], rest[3 * i + 2] - tube.axis);
    own[i] = tube.at(turns[i], rest[3 * i + 1]);
  }
  const body = Uint32Array.from(moved.keys()).filter(i => moved[i] && seam[i] < 0), { shade, first } = shading(mesh, garment, moved), holes = arms.map(({ side }) => armhole(mesh, garment, sides[side], first)), matrices = new Float64Array(12 * skeleton.bones.length);
  const chest = new Matrix4(), limb = new Matrix4(), d = new Vector3(), at = name => skeleton.bones.indexOf(bones[name]), breast = at('spine_03'), joints = arms.map(({ side }) => at('upperarm_' + side));
  // From 0 on a hanging arm to 1 on one held straight up.
  function raised({ upper }, j) {
    limb.multiplyMatrices(skeleton.bones[joints[j]].matrixWorld, skeleton.boneInverses[joints[j]]).premultiply(chest);
    d.copy(upper).transformDirection(limb);
    return smoothstep(d.y, -.9, -.3) * ((d.y + 1) / 2) ** 2;
  }
  return {
    pose() {
      const p = geometry.attributes.position.array, { lift, slide } = ride[long];
      chest.multiplyMatrices(skeleton.bones[breast].matrixWorld, skeleton.boneInverses[breast]).invert();
      const up = arms.map(raised), folded = ends.map(end => end.push(p)).includes(true);
      if (folded || max(...up) > 1e-4) {
        total.fill(0);
        height.fill(0);
        for (const [j, { ids, lift: part, fold: ridge, sleeve, slide: share, away, pit, apart }] of arms.entries()) {
          if (up[j] <= 1e-4) continue;
          const tight = pull[long] * (1 - (1 - up[j]) ** 3);
          for (let k = 0; k < ids.length; k++) { const i = ids[k], more = part[k] * up[j]; total[i] += more - total[i] * more; height[i] += tight * ridge[k]; }
          const wider = gusset * up[j];
          for (let k = 0; k < pit.length; k++) p[3 * pit[k] + 2] += wider * apart[k];
          const back = slide * (1 - (1 - up[j]) ** 2);
          for (let k = 0; k < sleeve.length; k++) { const q = 3 * sleeve[k], by = back * share[k]; p[q] += by * away[3 * k]; p[q + 1] += by * away[3 * k + 1]; p[q + 2] += by * away[3 * k + 2]; }
        }
        for (const i of body) {
          const by = lift * total[i], q = 3 * i;
          if (!by) continue;
          const wide = free[i] * (tube.at(turns[i], rest[q + 1] + by) - own[i]), grow = 1 + ((wide > 0 ? wide : .4 * wide) + height[i]) / own[i];
          p[q] *= grow; p[q + 1] += by; p[q + 2] = tube.axis + (p[q + 2] - tube.axis) * grow;
        }
        shade();
        palette(figure, matrices);
        for (const [j, hole] of holes.entries()) if (up[j] > .002) hole(matrices, smoothstep(up[j], .002, .08));
      }
      for (const elbow of elbows) elbow();
    },
  };
}

// The package's own elbow on a long sleeve. It averages the folds of the
// hanging sleeve away for its tube, and flattens them where it folds the cloth.
// A sleeve this wide has no need of a tip at the elbow.
function fold(figure, garment, sides) {
  const { mesh, rest, arrays: { steps_seam: seam }, cloth } = garment, v = new Vector3(), arms = sleeveData(figure, { long: true, weave: 'oxford' });
  const drapes = {}, data = arms.map(arm => {
    const { ids } = sides[arm.side];
    let cuff = 0;
    for (const i of ids) if (i < cloth && seam[i] > 3000) cuff = max(cuff, v.fromArray(rest, 3 * i).sub(arm.elbow).dot(arm.axis));
    return { ...arm, cuff };
  });
  for (const arm of data) {
    const profile = sleeveProfile(mesh, rest, arm);
    if (profile) drapes[arm.side] = elbowDrape(figure, arm, profile, { ...sleeveFabric({ weave: 'oxford' }), point: .06, taut: .3 });
  }
  const fits = elbowFit({ mesh, data }, drapes, 0);
  // All bends at once, so that no pose has to wait for its folds.
  const worn = fits.filter(fit => drapes[fit.side]), { position: { array: p }, normal: { array: n } } = mesh.geometry.attributes;
  for (const fit of worn) for (const _ of fit.ahead());
  return worn.map(fit => {
    const ids = fit.contact, kept = new Float32Array(6 * ids.length);
    // A hardly bent arm leaves the sleeve as it hung.
    return () => {
      const share = smoothstep(drapes[fit.side].bend(), 14, 58);
      if (!share) return;
      for (let k = 0; k < ids.length; k++) for (let c = 0, q = 3 * ids[k]; c < 3; c++) { kept[6 * k + c] = p[q + c]; kept[6 * k + 3 + c] = n[q + c]; }
      fit.hang(0);
      if (share < 1) for (let k = 0; k < ids.length; k++) for (let c = 0, q = 3 * ids[k]; c < 3; c++) {
        p[q + c] = kept[6 * k + c] + share * (p[q + c] - kept[6 * k + c]);
        n[q + c] = kept[6 * k + 3 + c] + share * (n[q + c] - kept[6 * k + 3 + c]);
      }
    };
  });
}
