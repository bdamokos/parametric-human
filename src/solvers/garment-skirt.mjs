// The yoke follows the body. Below it the skirt is a tube of cloth, solved
// against the legs in the frame of the pelvis. The swing is added on top.
// Every stitch then turns with the cloth around it, so pleats and turned
// edges keep their depth on a raised knee.
import { MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { coarse, legChain, limb, skirtCloth, surface } from './skirt-cloth.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, sin, cos, sqrt, min, max, PI } = Math;

// Exact underdamped response for a constant load over this frame.
function spring(omega, damping) {
  const decay = damping * omega, rate = sqrt(omega * omega - decay * decay);
  let x = 0, speed = 0;
  return ({ dt, settle }, target) => {
    if (settle) {
      speed = 0;
      return x = target;
    }
    if (!dt) return x;
    const e = Math.exp(-decay * dt), c = e * cos(rate * dt), s = e * sin(rate * dt) / rate;
    const error = x - target;
    x = target + error * (c + decay * s) + speed * s;
    speed = speed * (c - decay * s) - error * omega * omega * s;
    return x;
  };
}

function beltTail({ start, rows, cols, length }, positions, map) {
  const rate = 5.3 / sqrt(length), swing = spring(rate, .43), lift = spring(1.45 * rate, .5);
  const knot = new Vector3(), p = new Vector3();
  const mid = start + Math.floor(cols / 2), root = map.parts(mid);
  const left = new Vector3(), right = new Vector3();
  const sections = Array.from({ length: rows + 1 }, (_, j) => {
    const first = start + j * (cols + 1), t = j / rows;
    return { first, a: map.parts(first), b: map.parts(first + cols), t, free: t ** 1.6 };
  });
  function edge(delta, id, parts, seat, lap, slope, t) {
    const transform = map.matrix(parts);
    if (seat) {
      // Guide both edges out from the knot and onto the rising lap.
      p.fromArray(positions, 3 * id).applyMatrix4(transform);
      const ahead = t * length * (.41 + .31 * t);
      const z = knot.z + ahead;
      let y = knot.y + .088 * t + min(0, slope) * ahead;
      // It rests on the folds of the lap below it.
      for (let k = 0; k < lap.length; k += 3) {
        const u = lap[k] - p.x, w = lap[k + 2] - z, near = u * u + w * w;
        if (near < 6e-4) y = max(y, lap[k + 1] + .022 * min(1, 5 * t) - 12 * near);
      }
      delta.y += seat * (y - p.y);
      delta.z += seat * (z - p.z);
    }
    map.unskin(delta, transform);
  }
  return (frame, lag, slope, lap) => {
    // The end lies on the thigh in front of it once that comes up.
    const seat = smoothstep(slope, -.8, -.12);
    const { turn, gravity, acceleration } = frame;
    const across = swing(frame, clamp(.0026 * (gravity.x - acceleration.x) - .006 * turn + .033 * lag, -.026, .026))
      * (1 - .76 * seat);
    const up = lift(frame, clamp(-.001 * acceleration.y + .017 * abs(lag) + 2.8 * across * across, -.003, .012));
    if (frame.hidden) return;
    const out = abs(across) * .34 + max(0, up);
    if (seat) knot.fromArray(positions, 3 * mid).applyMatrix4(map.matrix(root));
    for (let j = 1; j <= rows; j++) {
      const { first, a, b, t, free } = sections[j];
      left.set(free * across, free * up, free * out);
      right.copy(left);
      edge(left, first, a, seat, lap, slope, t);
      edge(right, first + cols, b, seat, lap, slope, t);
      for (let i = 0; i <= cols; i++) {
        const k = 3 * (first + i), u = i / cols;
        positions[k] += lerp(left.x, right.x, u);
        positions[k + 1] += lerp(left.y, right.y, u);
        positions[k + 2] += lerp(left.z, right.z, u);
      }
    }
  };
}

// The four knots around a point of a lattice, and its share of each.
function cell(u, v, around, rows) {
  const i = Math.floor(u) % around, r = (i + 1) % around, j = min(rows - 1, Math.floor(v)), x = u % 1, y = v - j;
  return { at: [j * around + i, j * around + r, (j + 1) * around + i, (j + 1) * around + r],
    share: [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y] };
}

// Spend more samples across the bridge, where the skin weights switch
// sides. A knot lies in the middle of the stitches around it, so that the
// lattice runs evenly through a pleat.
const top = .09;
function lattice(cloth, rest, { belt, length }, map, moving, close) {
  const around = coarse.around * (close ? 14 : 16);
  const rows = coarse.rows * Math.ceil((length - top) / (close ? .09 : .072));
  const count = (rows + 1) * around, knots = new Float64Array(3 * count), total = new Float64Array(count);
  const facing = new Float64Array(2 * count), roots = Array(around), best = new Float32Array(around), cells = [], links = [];
  // The last row follows a curved hem.
  const column = a => ((.5 + (a + .16 * sin(2 * a)) / (2 * PI)) * around + around) % around;
  const hem = new Float32Array(around);
  for (const { a, d } of cloth) for (const k of [0, 1]) {
    const i = (Math.floor(column(a)) + k) % around;
    hem[i] = max(hem[i], d);
  }
  for (let i = 0; i < around; i++) hem[i] ||= max(hem[(i + 1) % around], hem[(i + around - 1) % around]);
  for (const { a, d, id } of cloth) {
    if (d < top) continue;
    moving[id] = 1;
    const u = column(a), i = Math.floor(u), v = min(1, (d - top) / (lerp(hem[i], hem[(i + 1) % around], u - i) - top));
    const { at, share } = cell(u, rows * v, around, rows);
    for (const [k, n] of at.entries()) {
      const w = share[k] ** 2;
      total[n] += w;
      for (let m = 0; m < 3; m++) knots[3 * n + m] += w * rest[3 * id + m];
      facing[2 * n] += w * sin(a);
      facing[2 * n + 1] += w * cos(a);
      if (n < around && w > best[n]) { best[n] = w; roots[n] = { id, parts: map.parts(id) }; }
    }
    cells.push({ id, at, share });
    links.push({ id, ...cell(surface.around * u, surface.rows * rows * v, surface.around * around, surface.rows * rows),
      parts: map.parts(id), free: smoothstep(d, top, top + .045) });
  }
  for (let n = 0; n < count; n++) for (let m = 0; m < 3; m++) knots[3 * n + m] /= total[n];
  // A knot between the stitches of a plain cut takes the mean of its row.
  for (let n = 0; n < count; n++) {
    if (total[n]) continue;
    const j = n - n % around, near = [-1, 1].map(step => {
      let k = 1;
      while (!total[j + (n + around + step * k) % around]) k++;
      return { k, n: j + (n + around + step * k) % around };
    });
    const t = near[0].k / (near[0].k + near[1].k);
    for (let m = 0; m < 3; m++) knots[3 * n + m] = lerp(knots[3 * near[0].n + m], knots[3 * near[1].n + m], t);
    for (let m = 0; m < 2; m++) facing[2 * n + m] = facing[2 * near[0].n + m] / total[near[0].n] + facing[2 * near[1].n + m] / total[near[1].n];
    roots[n] ??= roots[near[0].n];
  }
  for (let n = 0; n < 2 * count; n += 2) {
    const s = 1 / sqrt(facing[n] ** 2 + facing[n + 1] ** 2);
    facing[n] *= s; facing[n + 1] *= s;
  }
  // Rows keep their cut depth, and columns that share a stitch move apart.
  for (let n = 0; n < count; n++) {
    const i = n % around, r = n - i + (i + 1) % around;
    knots[3 * n + 1] = belt - lerp(top, hem[i], (n - i) / around / rows);
    const gap = Math.hypot(knots[3 * n] - knots[3 * r], knots[3 * n + 2] - knots[3 * r + 2]);
    if (gap > .004) continue;
    knots[3 * n] -= .004 * facing[2 * n + 1]; knots[3 * r] += .004 * facing[2 * r + 1];
    knots[3 * n + 2] += .004 * facing[2 * n]; knots[3 * r + 2] -= .004 * facing[2 * r];
  }
  // The deepest fold inside a knot's reach needs its own clearance.
  const depth = new Float32Array(count).fill(.007);
  for (const { id, at, share } of cells) for (const [k, n] of at.entries()) {
    if (share[k] < .1) continue;
    depth[n] = max(depth[n], .005 + facing[2 * n] * (knots[3 * n] - rest[3 * id])
      + facing[2 * n + 1] * (knots[3 * n + 2] - rest[3 * id + 2]));
  }
  return { around, rows, count, knots, facing, roots, links, depth };
}

// Carry each stitch in the moving frame of the cloth at its four knots.
function weave(net, standing, rest) {
  const { links } = net, around = surface.around * net.around, rows = surface.rows * net.rows, count = around * (rows + 1);
  const maps = new Float64Array(12 * count), flat = new Float64Array(9 * count), f = new Float64Array(9);
  // Columns along the weft, along the warp and out of the cloth.
  function frame(x, i, j) {
    const l = 3 * (j * around + (i + around - 1) % around), r = 3 * (j * around + (i + 1) % around);
    const u = 3 * (max(0, j - 1) * around + i), d = 3 * (min(rows, j + 1) * around + i);
    for (let m = 0; m < 3; m++) { f[m] = x[r + m] - x[l + m]; f[3 + m] = x[d + m] - x[u + m]; }
    const a = f[1] * f[5] - f[2] * f[4], b = f[2] * f[3] - f[0] * f[5], c = f[0] * f[4] - f[1] * f[3];
    const s = 1 / (sqrt(a * a + b * b + c * c) || 1);
    f[6] = a * s; f[7] = b * s; f[8] = c * s;
  }
  const inverse = new Matrix3();
  for (let j = 0; j <= rows; j++) for (let i = 0; i < around; i++) {
    frame(standing, i, j);
    inverse.fromArray(f).invert().toArray(flat, 9 * (j * around + i));
  }
  // How far each stitch stands off the smooth surface through the knots.
  for (const link of links) {
    let sum = 0;
    for (let m = 0; m < 3; m++) {
      let v = rest[3 * link.id + m];
      for (let q = 0; q < 4; q++) v -= link.share[q] * standing[3 * link.at[q] + m];
      sum += v * v;
    }
    link.off = sqrt(sum) + .02;
  }
  const p = new Vector3();
  return (tube, map, positions) => {
    const x = tube.surface(), { near } = tube;
    for (let j = 0; j <= rows; j++) for (let i = 0; i < around; i++) {
      const n = j * around + i, k = 12 * n, g = 9 * n;
      frame(x, i, j);
      for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) {
        maps[k + 3 * c + r] = f[r] * flat[g + 3 * c] + f[3 + r] * flat[g + 3 * c + 1] + f[6 + r] * flat[g + 3 * c + 2];
      }
      const a = standing[3 * n], b = standing[3 * n + 1], c = standing[3 * n + 2];
      for (let r = 0; r < 3; r++) maps[k + 9 + r] = x[3 * n + r] - maps[k + r] * a - maps[k + 3 + r] * b - maps[k + 6 + r] * c;
    }
    for (const { id, at, share, free, parts, off, fit } of links) {
      const k = 3 * id, a = rest[k], b = rest[k + 1], c = rest[k + 2];
      p.set(0, 0, 0);
      for (let q = 0; q < 4; q++) {
        const m = 12 * at[q], w = share[q];
        p.x += w * (maps[m] * a + maps[m + 3] * b + maps[m + 6] * c + maps[m + 9]);
        p.y += w * (maps[m + 1] * a + maps[m + 4] * b + maps[m + 7] * c + maps[m + 10]);
        p.z += w * (maps[m + 2] * a + maps[m + 5] * b + maps[m + 8] * c + maps[m + 11]);
      }
      if (near[at[0]] < off || near[at[3]] < off) tube.press(p, fit);
      map.place(p, parts);
      positions[k] += free * (p.x - positions[k]);
      positions[k + 1] += free * (p.y - positions[k + 1]);
      positions[k + 2] += free * (p.z - positions[k + 2]);
    }
  };
}

// Skin only the proxy stitches. Keep the same linear map for taking
// their corrections back into the vertex buffer before GPU skinning.
function skin(mesh) {
  const { skeleton, geometry } = mesh;
  const { skinIndex, skinWeight } = geometry.attributes;
  let ids, all, points, turned;
  const palette = [], joints = [], blend = new Matrix4(), inverse = new Matrix3();
  return {
    parts(id) {
      const parts = [];
      for (let j = 0; j < 4; j++) {
        const i = skinIndex.getComponent(id, j), w = skinWeight.getComponent(id, j);
        if (!w) break;
        if (!palette[i]) {
          palette[i] = new Matrix4();
          joints.push({ bone: skeleton.bones[i], inverse: skeleton.boneInverses[i], m: palette[i] });
        }
        parts.push({ w, matrix: palette[i] });
      }
      return parts;
    },
    update(toPattern) {
      for (let i = 0; i < joints.length; i++) {
        const { m, bone, inverse } = joints[i];
        m.multiplyMatrices(toPattern, bone.matrixWorld).multiply(inverse);
      }
    },
    matrix(parts) {
      if (parts.length === 1) return parts[0].matrix;
      const data = blend.elements;
      for (let j = 0; j < 16; j++) data[j] = parts[0].w * parts[0].matrix.elements[j];
      for (let i = 1; i < parts.length; i++) {
        const { w, matrix } = parts[i];
        for (let j = 0; j < 16; j++) data[j] += w * matrix.elements[j];
      }
      return blend;
    },
    // Undo the skinning at one vertex.
    place(p, parts) {
      const e = this.matrix(parts).elements;
      const x = p.x - e[12], y = p.y - e[13], z = p.z - e[14];
      const a = e[5] * e[10] - e[6] * e[9], b = e[2] * e[9] - e[1] * e[10], c = e[1] * e[6] - e[2] * e[5];
      const s = 1 / (e[0] * a + e[4] * b + e[8] * c);
      p.set(s * (a * x + (e[6] * e[8] - e[4] * e[10]) * y + (e[4] * e[9] - e[5] * e[8]) * z),
        s * (b * x + (e[0] * e[10] - e[2] * e[8]) * y + (e[1] * e[8] - e[0] * e[9]) * z),
        s * (c * x + (e[2] * e[4] - e[0] * e[6]) * y + (e[0] * e[5] - e[1] * e[4]) * z));
    },
    // The skinned points of these faces. A normal is turned back so that
    // the skinning turns it onto the posed cloth.
    pose(positions, faces) {
      if (!ids) {
        ids = [...new Set(faces)];
        all = ids.map(k => this.parts(k / 3));
        points = new Float32Array(positions.length);
        turned = new Float32Array(3 * positions.length);
      }
      for (let n = 0; n < ids.length; n++) {
        const k = ids[n], e = this.matrix(all[n]).elements, x = positions[k], y = positions[k + 1], z = positions[k + 2];
        // The cofactors give the inverse up to a scale.
        const t = 3 * k, s = Math.sign(e[0] * (e[5] * e[10] - e[6] * e[9]) + e[4] * (e[2] * e[9] - e[1] * e[10]) + e[8] * (e[1] * e[6] - e[2] * e[5])) || 1;
        turned[t] = s * (e[5] * e[10] - e[6] * e[9]); turned[t + 1] = s * (e[6] * e[8] - e[4] * e[10]); turned[t + 2] = s * (e[4] * e[9] - e[5] * e[8]);
        turned[t + 3] = s * (e[2] * e[9] - e[1] * e[10]); turned[t + 4] = s * (e[0] * e[10] - e[2] * e[8]); turned[t + 5] = s * (e[1] * e[8] - e[0] * e[9]);
        turned[t + 6] = s * (e[1] * e[6] - e[2] * e[5]); turned[t + 7] = s * (e[2] * e[4] - e[0] * e[6]); turned[t + 8] = s * (e[0] * e[5] - e[1] * e[4]);
        points[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
        points[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        points[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      return points;
    },
    unturn(n, k) {
      const t = 3 * k, a = n[k], b = n[k + 1], c = n[k + 2];
      const x = turned[t] * a + turned[t + 1] * b + turned[t + 2] * c, y = turned[t + 3] * a + turned[t + 4] * b + turned[t + 5] * c;
      const z = turned[t + 6] * a + turned[t + 7] * b + turned[t + 8] * c, s = 1 / (sqrt(x * x + y * y + z * z) || 1);
      n[k] = s * x; n[k + 1] = s * y; n[k + 2] = s * z;
    },
    unskin(delta, transform, limit = .32) {
      inverse.setFromMatrix4(transform);
      if (abs(inverse.determinant()) < .03) delta.setScalar(0);
      else delta.applyMatrix3(inverse.invert()).clampLength(0, limit);
    },
  };
}

// Measure the thigh, the calf and the foot with whatever is worn on them.
function measureLeg(figure, side) {
  const { bones, skeleton } = figure, sign = side === 'l' ? 1 : -1;
  const joint = name => skeleton.bones.indexOf(bones[name + '_' + side]);
  const origin = i => new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  const [thigh, calf, half, foot, ball] = ['thigh', 'calf', 'calf_half', 'foot', 'ball'].map(joint);
  const trunk = [bones.pelvis, bones.spine_01, bones.spine_02].map(bone => skeleton.bones.indexOf(bone)), sets = [[thigh, half], [calf, half], [foot, ball], trunk];
  const points = sets.map(() => []);
  for (const mesh of figure.lod[0]) {
    if (mesh.material.name !== contract.asset.materials.skin && mesh.material.name !== 'Garment_feet') continue;
    const at = fittedPositions(mesh), { index, attributes: { skinIndex, skinWeight } } = mesh.geometry;
    const member = sets.map((set, k) => Uint8Array.from({ length: at.length / 3 }, (_, i) => {
      if (sign * at[3 * i] < -1e-4) return 0;
      let w = 0;
      for (let j = 0; j < 4; j++) if (set.includes(skinIndex.getComponent(i, j))) w += skinWeight.getComponent(i, j);
      return w > (k === 3 ? .2 : .45);
    }));
    for (const [k, inside] of member.entries()) {
      for (let i = 0; i < inside.length; i++) if (inside[i]) points[k].push(at[3 * i], at[3 * i + 1], at[3 * i + 2]);
      // The faces of a plain mesh are wide. Take the middle of an edge too.
      for (let t = 0; t < index.count; t++) {
        const i = index.getX(t), j = index.getX(t % 3 === 2 ? t - 2 : t + 1);
        if ((inside[i] || inside[j]) && sign * (at[3 * i] + at[3 * j]) > -1e-4)
          for (let m = 0; m < 3; m++) points[k].push((at[3 * i + m] + at[3 * j + m]) / 2);
      }
    }
  }
  const [hip, knee, ankle, toe] = [thigh, calf, foot, ball].map(origin);
  toe.addScaledVector(toe.clone().sub(ankle), .5);
  return legChain(figure, side, [limb(points[0], hip, knee, .15), limb(points[1], knee, ankle, .11),
    points[2].length ? limb(points[2], ankle, toe, .1) : null,
    // Half of the belly and the seat, which stay with the pelvis.
    limb(points[3], hip.clone().setY(hip.y + .18), hip.clone().setY(hip.y - .07), .2)]);
}

// A swinging panel gives way to a hand hanging beside it. The hand is a flat
// paddle from the wrist to the bent fingers, with its palm at the fabric. The
// thumb stands off it, ahead of the palm.
function paddle(figure, side) {
  const wrist = new Vector3(), gap = new Vector3(), hand = figure.bones['hand_' + side];
  const parts = [['middle_03_', 1, .035], ['thumb_03_', 1.3, .016]].map(([name, reach, half]) => ({ tip: figure.bones[name + side], reach, half, axis: new Vector3() }));
  return {
    update(toPattern) {
      wrist.setFromMatrixPosition(hand.matrixWorld).applyMatrix4(toPattern);
      for (const { tip, reach, axis } of parts) axis.setFromMatrixPosition(tip.matrixWorld).applyMatrix4(toPattern).sub(wrist).multiplyScalar(reach);
    },
    collide(p, delta, side, front, margin) {
      for (const { axis, half } of parts) {
        gap.copy(p).add(delta).sub(wrist);
        gap.addScaledVector(axis, -clamp(gap.dot(axis) / axis.lengthSq(), 0, 1));
        const out = gap.x * side + gap.z * front, depth = out + half + margin;
        if (depth <= 0 || depth > .14) continue;
        const beside = sqrt(max(0, gap.lengthSq() - out * out));
        // Release the fabric before the hand could reach through to its back.
        const push = depth * (1 - smoothstep(beside, .08, .14)) * (1 - smoothstep(depth, .08, .14));
        delta.x -= push * side;
        delta.z -= push * front;
      }
    },
  };
}

// Areal density kg/m², bending rigidity N m, compliance of the weft and
// the diagonal m/N, friction against skin and hose.
const fabrics = {
  canvas: { density: .30, bend: 1.6e-4, weft: 4e-5, bias: 1.5e-3, grip: .12 },
  linen: { density: .19, bend: 5e-5, weft: 5e-5, bias: 2.5e-3, grip: .12 },
  twill: { density: .22, bend: 5e-5, weft: 3e-3, bias: 3e-3, grip: .12 },
  wool: { density: .26, bend: 1.2e-4, weft: 4e-5, bias: 1.5e-3, grip: .12 },
  crepe: { density: .17, bend: 2e-5, weft: 8e-5, bias: 4e-3, grip: .12 },
  denim: { density: .28, bend: 1.8e-4, weft: 4e-5, bias: 1.2e-3, grip: .12 },
  pique: { density: .24, bend: 9e-5, weft: 1e-4, bias: 2e-3, grip: .12 },
};

export function skirtMotion(figure, mesh, { fit, cloth, tails, flare, fabric }, moving) {
  const { length, thigh } = fit, close = flare < .05;
  const positions = mesh.geometry.attributes.position.array;
  // The draft in the frame of the pelvis, around legs hanging straight down.
  const rest = new Float32Array(positions.length);
  for (const { id, x, d, z } of cloth) rest.set([x, fit.belt - d, fit.hip.z + z], 3 * id);
  // The ends of a sash swing by themselves.
  const loose = id => tails.some(({ start, rows, cols }) => id >= start && id < start + (rows + 1) * (cols + 1));
  const map = skin(mesh), net = lattice(cloth.filter(({ id }) => !loose(id)), rest, fit, map, moving, close);
  const { around, count, knots, facing, roots, depth } = net;
  const ties = tails.map(tail => beltTail(tail, positions, map));
  const hands = [paddle(figure, 'l'), paddle(figure, 'r')];
  for (const { start, rows, cols } of tails) moving.fill(1, start, start + (rows + 1) * (cols + 1));
  const freedom = .32 + .68 * sqrt(flare / .152);
  const frequency = 12 - 5 * freedom;
  const lateral = spring(frequency, .48), forward = spring(frequency * 1.09, .54);
  const twist = spring(frequency * 1.25, .48), stride = spring(frequency * 1.3, .61);
  const lift = spring(15, .55), spread = spring(10, .63);
  const drop = Float64Array.from({ length: count }, (_, i) =>
    freedom * clamp((fit.belt - knots[3 * i + 1] - top) / (length - top), 0, 1));
  const pinned = new Float64Array(3 * around), drape = new Float64Array(3 * count), goal = drape.slice();
  const p = new Vector3(), delta = new Vector3();
  let legs, tube, place, under, key;
  function build() {
    legs = ['l', 'r'].map(side => measureLeg(figure, side));
    for (const leg of legs) leg.bend(0);
    const [{ joints: [hip, knee] }] = legs;
    p.copy(hip).lerp(knee, .4);
    under = .312 - legs[0].clearance(p.x, p.y, p.z - .3);
    const margin = depth.map((gap, i) => min(gap, ...legs.map(leg => leg.clearance(...knots.subarray(3 * i, 3 * i + 3)))));
    // A close skirt is woven with elastane, and needs it for a high step.
    const cut = close ? { stretch: .2, passes: 16 } : { stretch: .03, passes: 8 };
    // A short skirt ends on the seat. A long one hangs around it.
    const brim = length > fit.rise + thigh + .6 * fit.shin ? -Infinity : .05;
    tube = skirtCloth({ ...fabrics[fabric], ...cut, rest: knots, around, rows: net.rows, margin, brim }, legs);
    for (const link of net.links) {
      p.fromArray(rest, 3 * link.id);
      link.fit = max(0, .01 - min(...legs.map(leg => leg.clearance(p.x, p.y, p.z))));
    }
    place = weave(net, tube.standing, rest);
  }
  // A fold can tip over from one frame to the next. The knots take up such a
  // jump with some inertia, and follow a steady motion without a delay.
  const speed = new Float64Array(3 * count);
  function follow(x, { dt, settle }) {
    if (settle || !dt) {
      if (settle) { drape.set(x); speed.fill(0); }
      return;
    }
    const e = Math.exp(-24 * dt), near = 1 - e * e, pull = (1 - e) ** 2 / dt;
    for (let k = 0; k < x.length; k++) {
      const p = drape[k] + speed[k] * dt, r = x[k] - p;
      drape[k] = p + near * r;
      speed[k] += pull * r;
    }
  }
  return Object.assign(frame => {
    const { gravity, acceleration, turn } = frame;
    const lag = stride(frame, frame.stride) - frame.stride;
    const dx = lateral(frame, clamp((gravity.x - acceleration.x) * .014, -.079, .079));
    const dz = forward(frame, clamp((gravity.z - acceleration.z) * .013, -.071, .071));
    const dy = lift(frame, clamp(-acceleration.y * .0016, -.009, .019));
    const angle = twist(frame, clamp(-turn * .067, -.26, .26));
    const out = spread(frame, min(.034, .0036 * turn * turn));
    const sway = abs(lag) + abs(dx) + abs(dy) + abs(dz) + abs(angle) + abs(out);
    if (!frame.hidden) {
      if (!legs) build();
      map.update(frame.toPattern);
      for (const leg of legs) leg.read(frame.toPattern);
    }
    let lap = 0;
    if (legs) {
      // Both thighs forward make a lap. Once they are level there is a
      // seat under them.
      const reach = legs.map(({ goal }) => p.set(0, -1, 0).applyQuaternion(goal[0]).z);
      lap = smoothstep(min(...reach), .45, .94);
    }
    if (frame.hidden) {
      // Keep easing towards the last drape while the other LOD is shown.
      if (legs) follow(goal, frame);
      for (const tie of ties) tie(frame, lag, -1);
      return;
    }
    for (const [i, { id, parts }] of roots.entries()) {
      const matrix = map.matrix(parts), k = 3 * i;
      p.fromArray(positions, 3 * id).applyMatrix4(matrix);
      for (let m = 0; m < 3; m++) pinned[k + m] = p.getComponent(m) + knots[k + m] - rest[3 * id + m];
    }
    const next = [...pinned, ...gravity, ...legs.flatMap(({ goal }) => goal.flatMap(q => [...q]))].map(n => n.toFixed(6)).join();
    if (next !== key) {
      for (const leg of legs) leg.bend(1);
      tube.solve(pinned, gravity.toArray(), under, smoothstep(lap, .6, 1));
      goal.set(tube.x);
      key = next;
    }
    follow(goal, frame);
    const { x } = tube;
    x.set(drape);
    if (sway > 1e-7) {
      for (let i = around; i < count; i++) {
        const k = 3 * i, side = facing[2 * i], front = facing[2 * i + 1];
        const sx = dx + angle * (knots[k + 2] - fit.hip.z) + out * side;
        const sz = dz - angle * knots[k] + out * front + clamp(lag, -.4, .4) * .16 * side;
        const free = drop[i] * (1 - .8 * lap);
        x[k] += sx * free;
        x[k + 1] += (dy + (sx * sx + sz * sz) / (2 * (length - top))) * free;
        x[k + 2] += sz * free;
      }
    }
    if (!lap) {
      for (const hand of hands) hand.update(frame.toPattern);
      for (let i = around; i < count; i++) {
        p.fromArray(x, 3 * i);
        delta.set(0, 0, 0);
        for (const hand of hands) hand.collide(p, delta, facing[2 * i], facing[2 * i + 1], depth[i]);
        p.add(delta).toArray(x, 3 * i);
      }
    }
    for (const leg of legs) leg.bend(1);
    place(tube, map, positions);
    for (const [i, tie] of ties.entries()) {
      const { joints: [hip, knee] } = legs[rest[3 * tails[i].start] < 0 ? 1 : 0];
      tie(frame, lag, (knee.y - hip.y) / thigh, tube.lap);
    }
  }, { skin: map });
}
