// Panels, tapes, cords and solid pieces for layers that are fitted to the
// posed clothes. Shapes are laid in the pose and taken back through the
// skinning, so one skinned mesh per material shows them.
import { BufferAttribute, BufferGeometry, Color, Matrix4, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment } from '../garment.mjs';
import { WORKWEAR, wear } from '../shared/worn.mjs';
import { clamp, columns, lerp, smooth, step, tau, vec } from './form.mjs';

const { abs, cos, hypot, max, min, round, sin } = Math;
const spine = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];
const a = vec(), b = vec(), c = vec(), d = vec(), white = new Color(1, 1, 1);

export class Work {
  constructor(form, id, own, socket = '', slot = id) {
    Object.assign(this, { form, id, own, socket, slot, finishes: new Map() });
    const { skeleton, bones } = form.figure;
    this.number = name => skeleton.bones.indexOf(bones[name]);
    this.names = Object.fromEntries([...spine, 'thigh_l', 'thigh_r'].map(name => [name, this.number(name)]));
  }
  // `tile` is the width of one repeat of the material's texture in metres.
  finish(name, material, { tile = .064, kind } = {}) {
    material.name = 'Accessory_' + this.id + '_' + name;
    if (kind) material.userData.finish = kind;
    this.finishes.set(name, { material, tile, pieces: [] });
    return name;
  }
  // A piece has a fixed topology. `lay` functions set its points in each pose.
  piece(finish, count, index, { uv, color = white, joints, main } = {}) {
    const piece = { count, index, main, uv: new Float32Array(2 * count), color, joints, p: new Float32Array(3 * count), n: new Float32Array(3 * count) };
    if (uv) piece.uv.set(uv);
    this.finishes.get(finish).pieces.push(piece);
    return piece;
  }

  // A cut panel with an outside, an inside and a turned edge. lay(place) takes
  // place(s, t, p, n), which sets a point and its normal for shares across and
  // down. `depth(s, t)` is the thickness.
  panel(finish, nu, nv, { thick = .0014, size = [.3, .5], edges = [1, 1, 1, 1], ...options } = {}) {
    const { color } = options, w = nu + 1, h = nv + 1, body = w * h, index = [], uv = [], id = (i, j) => j * w + i;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const [p, q, r, s] = [id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)];
      index.push(p, r, q, q, r, s);
      index.push(body + p, body + q, body + r, body + q, body + s, body + r);
    }
    for (let k = 0; k < 2; k++) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) uv.push(i / nu * size[0], -j / nv * size[1]);
    const main = index.length;
    // The edge: top, right, bottom, left, each a row of three points across the thickness.
    const rims = [], sides = [Array.from({ length: w }, (_, i) => id(i, 0)), Array.from({ length: h }, (_, j) => id(nu, j)), Array.from({ length: w }, (_, i) => id(nu - i, nv)), Array.from({ length: h }, (_, j) => id(0, nv - j))];
    let count = 2 * body;
    sides.forEach((line, k) => {
      if (!edges[k]) return;
      line.forEach((at, i) => {
        rims.push({ at, before: line[max(0, i - 1)], after: line[min(line.length - 1, i + 1)], start: count });
        for (let m = 0; m < 3; m++) uv.push(uv[2 * at], uv[2 * at + 1]);
        if (i) for (let m = 0; m < 2; m++) index.push(count + m - 3, count + m, count + m - 2, count + m - 2, count + m, count + m + 1);
        count += 3;
      });
    });
    const shade = options.rim && color ? { color: i => (i < 2 * body ? color : options.rim) } : {};
    const piece = this.piece(finish, count, index, { uv, main, ...options, ...shade }), { p, n } = piece;
    piece.lay = place => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const k = 3 * id(i, j), m = k + 3 * body;
        const deep = place(i / nu, j / nv, a, b) ?? thick;
        a.toArray(p, k);
        b.toArray(n, k);
        a.addScaledVector(b, -deep).toArray(p, m);
        b.negate().toArray(n, m);
      }
      for (const { at, before, after, start } of rims) {
        a.fromArray(p, 3 * at);
        b.fromArray(n, 3 * at);
        c.fromArray(p, 3 * after).sub(d.fromArray(p, 3 * before)).normalize();
        d.crossVectors(b, c).normalize();
        const inner = c.fromArray(p, 3 * (at + body)), half = a.distanceTo(inner) / 2;
        for (let m = 0; m < 3; m++) {
          const k = 3 * (start + m), t = m / 2, bulge = m === 1 ? half * .7 : 0;
          for (let x = 0; x < 3; x++) {
            p[k + x] = lerp(a.getComponent(x), inner.getComponent(x), t) + bulge * d.getComponent(x);
            n[k + x] = d.getComponent(x) + (1 - m) * .9 * b.getComponent(x);
          }
          const l = hypot(n[k], n[k + 1], n[k + 2]) || 1;
          n[k] /= l; n[k + 1] /= l; n[k + 2] /= l;
        }
      }
      return piece;
    };
    return piece;
  }

  // A closed sleeve of rings. lay(point) takes point(i, j, p) for the column i in
  // the ring j. The normals come from the shape itself.
  sleeve(finish, nu, nv, { size = [.4, .6], ...options } = {}) {
    const index = [], uv = [], w = nu + 1;
    for (let j = 0; j <= nv; j++) for (let i = 0; i < w; i++) uv.push(i / nu * size[0], -j / nv * size[1]);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const p = j * w + i; index.push(p, p + w, p + 1, p + 1, p + w, p + w + 1); }
    const piece = this.piece(finish, w * (nv + 1), index, { uv, ...options }), { p, n } = piece;
    piece.lay = (point, centre) => {
      for (let j = 0; j <= nv; j++) for (let i = 0; i < w; i++) { point(i % nu, j, a); a.toArray(p, 3 * (j * w + i)); }
      let sign = 0;
      for (let j = 0; j <= nv; j++) {
        centre(j, d);
        for (let i = 0; i < w; i++) {
          const at = (x, y) => 3 * (clamp(y, 0, nv) * w + (x + nu) % nu);
          a.fromArray(p, at(i + 1, j)).sub(b.fromArray(p, at(i - 1, j)));
          c.fromArray(p, at(i, j + 1)).sub(b.fromArray(p, at(i, j - 1)));
          b.crossVectors(a, c).normalize();
          sign += Math.sign(b.dot(a.fromArray(p, 3 * (j * w + i)).sub(d)));
          b.toArray(n, 3 * (j * w + i));
        }
      }
      if (sign < 0) for (let k = 0; k < 3 * w * (nv + 1); k++) n[k] = -n[k];
      return piece;
    };
    return piece;
  }

  // A tape with rounded edges. lay(frames) takes { p, across, out, half } or a
  // `cross(x)` in each frame that gives [point, normal] at a share across, so
  // that a wide tape bends with the cloth.
  tape(finish, count, { thick = .001, spans = 4, length = 1, under = false, ...options } = {}) {
    const profile = Array.from({ length: spans + 1 }, (_, i) => [-1 + 2 * i / spans]);
    // A tape on a cloth needs no underside. A strap that leaves it has one.
    const across = [[-1, under ? 0 : -1, -1], ...profile.map(([x]) => [x, 1, 0]), [1, under ? 0 : -1, 1], ...under ? profile.map(([x]) => [-x, 0, 0]) : []];
    const w = across.length, wide = under ? w : w - 1, rows = count, index = [], uv = [];
    for (let j = 0; j < rows; j++) for (const [x, z] of across) uv.push(.5 * x * (z < 0 ? .9 : 1), j / (rows - 1) * length);
    for (let j = 1; j < rows; j++) for (let i = 0; i < wide; i++) {
      const p = (j - 1) * w + i, q = (j - 1) * w + (i + 1) % w;
      index.push(p, p + w, q, q, p + w, q + w);
    }
    const main = index.length;
    for (const j of [0, rows - 1]) for (let i = 1; i < w - 1; i++) index.push(j * w, ...(j ? [j * w + i + 1, j * w + i] : [j * w + i, j * w + i + 1]));
    const piece = this.piece(finish, rows * w, index, { uv, main, ...options }), { p, n } = piece;
    piece.lay = frames => {
      frames.forEach((f, j) => across.forEach(([x, z, side], i) => {
        const k = 3 * (j * w + i), deep = f.thick ?? thick, inset = z > 0 && abs(x) === 1 ? .35 * deep : 0;
        if (f.cross) f.cross(x * (1 - inset / f.half), a, b);
        else { a.copy(f.p).addScaledVector(f.across, x * (f.half - inset)); b.copy(f.out); }
        a.addScaledVector(b, z > 0 ? deep : z * deep);
        if (f.across) c.copy(f.across); else c.set(0, 0, 0);
        if (side) b.multiplyScalar(.4).addScaledVector(c, side).normalize();
        else if (z > 0 && abs(x) === 1) b.addScaledVector(c, .35 * x).normalize();
        else if (!z) b.negate();
        a.toArray(p, k);
        b.toArray(n, k);
      }));
      return piece;
    };
    return piece;
  }

  // A round cord through points given in each pose.
  cord(finish, count, { sides = 7, closed = false, ...options } = {}) {
    const index = [], uv = [], rows = closed ? count + 1 : count;
    for (let j = 0; j < rows; j++) for (let i = 0; i < sides; i++) uv.push(i / sides * .01, j * .004);
    for (let j = 1; j < rows; j++) for (let i = 0; i < sides; i++) {
      const p = (j - 1) * sides + i, q = (j - 1) * sides + (i + 1) % sides;
      index.push(p, q, p + sides, q, q + sides, p + sides);
    }
    const main = index.length;
    if (!closed) for (const j of [0, rows - 1]) for (let i = 1; i < sides - 1; i++) index.push(j * sides, ...(j ? [j * sides + i, j * sides + i + 1] : [j * sides + i + 1, j * sides + i]));
    const piece = this.piece(finish, rows * sides, index, { uv, main, ...options }), { p, n } = piece;
    piece.lay = (points, radius) => {
      const normal = vec(), side = vec(), along = vec();
      for (let j = 0; j < rows; j++) {
        const at = j % count, r = typeof radius === 'function' ? radius(j / (rows - 1)) : radius;
        along.copy(points[closed ? (at + 1) % count : min(count - 1, at + 1)]).sub(points[closed ? (at + count - 1) % count : max(0, at - 1)]).normalize();
        if (!j) normal.set(abs(along.y) > .8 ? 1 : 0, abs(along.y) > .8 ? 0 : 1, 0);
        normal.addScaledVector(along, -normal.dot(along)).normalize();
        side.crossVectors(along, normal);
        for (let i = 0; i < sides; i++) {
          const k = 3 * (j * sides + i), t = tau * i / sides;
          b.copy(normal).multiplyScalar(cos(t)).addScaledVector(side, sin(t));
          a.copy(points[at]).addScaledVector(b, r).toArray(p, k);
          b.toArray(n, k);
        }
      }
      return piece;
    };
    return piece;
  }

  // Finished shapes in millimetres that move as one with a joint. Set the
  // matrix that places them, in metres, with lay().
  solid(finish, shapes, joint, options = {}) {
    const index = [], uv = [], still = { p: [], n: [] };
    for (const { attributes, index: faces } of [shapes].flat()) {
      const base = still.p.length / 3;
      for (const i of faces.array) index.push(base + i);
      for (const x of attributes.position.array) still.p.push(x * .001);
      still.n.push(...attributes.normal.array);
      if (attributes.uv) for (const x of attributes.uv.array) uv.push(x * (options.scale ?? .064));
      else for (let i = 0; i < attributes.position.count; i++) uv.push(0, 0);
    }
    const count = still.p.length / 3, piece = this.piece(finish, count, index, { uv, joints: joint ? () => [[this.number(joint)], [1]] : undefined, ...options });
    piece.rigid = true;
    piece.lay = matrix => {
      for (let i = 0; i < 3 * count; i += 3) {
        a.fromArray(still.p, i).applyMatrix4(matrix).toArray(piece.p, i);
        a.fromArray(still.n, i).transformDirection(matrix).toArray(piece.n, i);
      }
      return piece;
    };
    return piece;
  }

  // The joints that carry a point of the trunk or the skirt between poses.
  weigh(p) {
    const { form, names } = this, { body, at } = form, out = [0, 0, 0];
    body.locate(p.x, p.y, p.z, false, out);
    const heights = spine.map(name => a.copy(at[name]).sub(body.origin).dot(form.up)), y = -(out[1] - body.top) * step;
    if (out[1] < body.top) return [[names.spine_03], [1]];
    const low = smooth(-y, form.hip - .02, form.hip + .2) * .85;
    if (low > 0) {
      const left = smooth(p.clone().sub(body.origin).dot(body.left), -.08, .08);
      return [[names.pelvis, names.thigh_l, names.thigh_r], [1 - low, low * left, low * (1 - left)]];
    }
    const k = clamp(heights.findIndex(h => h > y), 0, 3);
    if (y >= heights[3]) return [[names.spine_03], [1]];
    if (!k) return [[names.pelvis], [1]];
    const t = clamp((y - heights[k - 1]) / (heights[k] - heights[k - 1]), 0, 1);
    return [[names[spine[k - 1]], names[spine[k]]], [1 - t, t]];
  }

  // Make the meshes. Every piece must have been laid once.
  build(figure) {
    this.matrices = new Map();
    this.meshes = [];
    for (const { material, tile, pieces } of this.finishes.values()) {
      if (!pieces.length) continue;
      const total = pieces.reduce((n, piece) => n + piece.count, 0), index = [];
      const geometry = this.own(new BufferGeometry()), uv = new Float32Array(2 * total), color = new Float32Array(3 * total), skin = new Uint16Array(4 * total), weight = new Float32Array(4 * total);
      const keys = new Array(total);
      let start = 0;
      for (const piece of pieces) {
        piece.start = start;
        const { p, n } = piece;
        // Wind the faces to suit the normals.
        const facing = k => {
          const i = piece.index[k], j = piece.index[k + 1], l = piece.index[k + 2];
          a.fromArray(p, 3 * j).sub(b.fromArray(p, 3 * i));
          c.fromArray(p, 3 * l).sub(b);
          a.cross(c);
          return a.x * (n[3 * i] + n[3 * j] + n[3 * l]) + a.y * (n[3 * i + 1] + n[3 * j + 1] + n[3 * l + 1]) + a.z * (n[3 * i + 2] + n[3 * j + 2] + n[3 * l + 2]);
        };
        // The first faces turn together. Those of edges and ends turn one by one.
        const together = piece.main ?? piece.index.length;
        let sum = 0;
        for (let k = 0; k < together; k += 3) sum += facing(k);
        for (let k = 0; k < piece.index.length; k += 3) {
          const [i, j, l] = piece.index.slice(k, k + 3), same = (k < together ? sum : facing(k)) >= 0;
          index.push(start + i, start + (same ? j : l), start + (same ? l : j));
        }
        const rigid = piece.rigid && (piece.joints?.() ?? this.weigh(d.fromArray(p, 0).clone()));
        for (let i = 0; i < piece.count; i++) {
          const k = start + i, [joints, weights] = rigid || (piece.joints ?? (q => this.weigh(q)))(vec().fromArray(p, 3 * i), i);
          // Few distinct mixtures keep the way back cheap.
          let left = 32;
          const shares = weights.map((w, m) => { const s = m === weights.length - 1 ? left : min(left, round(w * 32)); left -= s; return s; });
          keys[k] = joints.map((joint, m) => joint * 64 + shares[m]).join();
          joints.forEach((joint, m) => { skin[4 * k + m] = shares[m] ? joint : 0; weight[4 * k + m] = shares[m] / 32; });
          if (!this.matrices.has(keys[k])) this.matrices.set(keys[k], { joints, shares: shares.map(s => s / 32), matrix: new Matrix4() });
          uv[2 * k] = piece.uv[2 * i] / tile;
          uv[2 * k + 1] = piece.uv[2 * i + 1] / tile;
          const tint = piece.color.isColor ? piece.color : piece.color(i);
          tint.toArray(color, 3 * k);
        }
        start += piece.count;
      }
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(3 * total), 3));
      geometry.setAttribute('normal', new BufferAttribute(new Float32Array(3 * total), 3));
      geometry.setAttribute('uv', new BufferAttribute(uv, 2));
      geometry.setAttribute('color', new BufferAttribute(color, 3));
      geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skin, 4));
      geometry.setAttribute('skinWeight', new BufferAttribute(weight, 4));
      geometry.setIndex(index);
      material.vertexColors = true;
      const mesh = bindGarment(figure, geometry, this.own(material));
      mesh.name = material.name + (this.socket && '_' + this.socket);
      mesh.userData.contact = false;
      wear(mesh, { layer: WORKWEAR, slot: this.slot, closes: this.closes ? this.id : null });
      mesh.frustumCulled = false;
      this.meshes.push({ mesh, geometry, pieces, keys });
    }
    this.write();
  }
  // Take the laid shapes back through the skinning of the present pose.
  write() {
    const { palette } = this.form;
    for (const { joints, shares, matrix } of this.matrices.values()) {
      const e = matrix.elements.fill(0);
      joints.forEach((joint, m) => { if (shares[m]) for (let k = 0; k < 16; k++) e[k] += shares[m] * palette[joint].elements[k]; });
      matrix.invert();
    }
    for (const { geometry, pieces, keys } of this.meshes) {
      const { position, normal } = geometry.attributes, P = position.array, N = normal.array;
      for (const { start, count, p, n } of pieces) for (let i = 0; i < count; i++) {
        const e = this.matrices.get(keys[start + i]).matrix.elements, k = 3 * i, o = 3 * (start + i);
        const x = p[k], y = p[k + 1], z = p[k + 2], u = n[k], v = n[k + 1], w = n[k + 2];
        P[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        const nx = e[0] * u + e[4] * v + e[8] * w, ny = e[1] * u + e[5] * v + e[9] * w, nz = e[2] * u + e[6] * v + e[10] * w, l = hypot(nx, ny, nz) || 1;
        N[o] = nx / l;
        N[o + 1] = ny / l;
        N[o + 2] = nz / l;
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  }
}

// ---- Places on a cloth ------------------------------------------------------

// Set a point `lift` above a place on the cloth, and its normal.
export const place = (cloth, u, v, lift, p, n) => {
  cloth.normal(u, v, n);
  return cloth.point(u, v, p).addScaledVector(n, lift);
};
// Frames for a tape that runs along places [column, row] and bends with the
// cloth from side to side.
export function along(cloth, places, half, lift = 0) {
  const points = places.map(([u, v]) => cloth.point(u, v));
  return places.map(([u, v], i) => {
    const s = i / (places.length - 1), h = typeof half === 'function' ? half(s) : half, high = typeof lift === 'function' ? lift(s) : lift, n = cloth.normal(u, v);
    const t = points[min(points.length - 1, i + 1)].clone().sub(points[max(0, i - 1)]).normalize(), side = t.clone().cross(n).normalize();
    // How far a step across the tape goes in columns and rows.
    const du = cloth.point(u + 1, v).sub(cloth.point(u - 1, v)).multiplyScalar(.5), dv = cloth.point(u, min(cloth.rows - 1, v + 1)).sub(cloth.point(u, max(0, v - 1))).multiplyScalar(.5);
    const uu = du.lengthSq(), vv = dv.lengthSq(), uv = du.dot(dv), su = side.dot(du), sv = side.dot(dv), det = max(1e-12, uu * vv - uv * uv);
    const most = 3 / step, gu = clamp((su * vv - sv * uv) / det, -most, most), gv = clamp((sv * uu - su * uv) / det, -most, most);
    return { half: h, across: side, out: n, p: points[i], along: t, cross: (x, p, q) => place(cloth, u + gu * x * h, v + gv * x * h, high, p, q) };
  });
}
// Pull a strap straight between the places where the cloth holds it out.
export function taut(frames, passes = 60) {
  const last = frames.length - 1, line = frames.map(({ p }) => p.clone()), outs = frames.map(({ out }) => out.clone()), middle = vec();
  for (let pass = 0; pass < passes; pass++) for (let i = 1; i < last; i++) {
    const { p, out } = frames[i], q = line[i].lerp(middle.copy(line[i - 1]).add(line[i + 1]).multiplyScalar(.5), .6);
    q.addScaledVector(out, max(0, middle.copy(p).sub(q).dot(out)));
    outs[i].multiplyScalar(2).add(outs[i - 1]).add(outs[i + 1]).normalize();
  }
  return frames.map(({ half }, i) => {
    const run = line[min(last, i + 1)].clone().sub(line[max(0, i - 1)]).normalize(), across = run.clone().cross(outs[i]).normalize();
    return { p: line[i], half, across, along: run, out: across.clone().cross(run) };
  });
}
// The matrix that stands a solid on the cloth: x along the row, y up, z out.
export function stand(cloth, u, v, lift = 0, roll = 0) {
  const n = cloth.normal(u, v), p = cloth.point(u, v).addScaledVector(n, lift);
  const x = cloth.point(u + 1, v).sub(cloth.point(u - 1, v)), y = n.clone().cross(x).normalize();
  x.crossVectors(y, n);
  const m = new Matrix4().makeBasis(x, y, n);
  if (roll) m.multiply(new Matrix4().makeRotationZ(roll));
  return m.setPosition(p);
}
// Points on a smooth line through knots, for any arrays of numbers.
export function curve(knots, count) {
  const n = knots.length - 1;
  return Array.from({ length: count }, (_, k) => {
    const x = k / (count - 1) * n, i = min(n - 1, Math.floor(x)), t = x - i;
    const [p, q, r, s] = [knots[max(0, i - 1)], knots[i], knots[i + 1], knots[min(n, i + 2)]];
    return q.map((_, m) => .5 * (2 * q[m] + (r[m] - p[m]) * t + (2 * p[m] - 5 * q[m] + 4 * r[m] - s[m]) * t * t + (3 * q[m] - p[m] - 3 * r[m] + s[m]) * t ** 3));
  });
}

