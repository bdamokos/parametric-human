// Sheets, cords and solid parts that are laid on a posed figure. One skinned
// mesh per material shows them. Points are set in the pose and taken back
// through the skinning, so between two fittings the parts follow the joints.
import { BufferAttribute, BufferGeometry, Color, Matrix4, MeshStandardMaterial, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { lerp, vec } from './field.mjs';

const { hypot, max, min, cos, sin, PI } = Math;
const a = vec(), b = vec(), c = vec(), d = vec(), white = new Color(1, 1, 1);

// Normals of a mesh of triangles, weighted by area, with doubled points joined.
function normals(p, n, index, twins) {
  n.fill(0);
  for (let k = 0; k < index.length; k += 3) {
    const i = 3 * index[k], j = 3 * index[k + 1], l = 3 * index[k + 2];
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2], vx = p[l] - p[i], vy = p[l + 1] - p[i + 1], vz = p[l + 2] - p[i + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const at of [i, j, l]) { n[at] += x; n[at + 1] += y; n[at + 2] += z; }
  }
  for (const [i, j] of twins) for (let x = 0; x < 3; x++) n[3 * i + x] = n[3 * j + x] += n[3 * i + x];
  for (let k = 0; k < n.length; k += 3) {
    const l = hypot(n[k], n[k + 1], n[k + 2]) || 1;
    n[k] /= l; n[k + 1] /= l; n[k + 2] /= l;
  }
}

export class Work {
  /** `scale` is the size of the wearer against an average adult. */
  constructor(figure, id, { own, addMesh, socket }) {
    Object.assign(this, { figure, id, own, addMesh, socket, finishes: new Map() });
  }

  /** A material by name. `kind` tells exporters what it is, `tile` is the size of its texture in metres. */
  finish(name, { kind, tile = .02, ...settings }) {
    const material = this.own(new MeshStandardMaterial({ name: 'Accessory_' + this.id + '_' + name, metalness: 0, vertexColors: true, ...settings }));
    for (const texture of new Set(Object.values(settings))) if (texture?.isTexture) this.own(texture);
    if (kind) material.userData.finish = kind;
    this.finishes.set(name, { material, tile, pieces: [] });
    return name;
  }

  /** Points and triangles with a fixed order. `twins` lists pairs of points in one place. */
  piece(finish, count, index, { uv, twins = [], color = white } = {}) {
    const piece = { count, index, twins, uv: uv ? Float32Array.from(uv) : new Float32Array(2 * count), color, shown: null,
      p: new Float32Array(3 * count), n: new Float32Array(3 * count), joints: new Uint16Array(4 * count), weights: new Float32Array(4 * count) };
    this.finishes.get(finish).pieces.push(piece);
    return piece;
  }

  /**
   * A sheet with thickness and rounded edges, `nu` cells across and `nv` down.
   * lay(place, skin) takes place(s, t, p), for shares across and down, which sets
   * the point of the outer side and may return a thickness, and skin(s, t), which
   * gives [joint, joint, share of the second]. The way out is where columns run
   * against the clock and rows run down.
   */
  sheet(finish, nu, nv, { thick = .002, round = false, size = [.1, .1], color, rim, turned = false } = {}) {
    const w = nu + 1, h = nv + 1, body = w * h, index = [], twins = [], uv = [], id = (i, j) => j * w + i, { tile } = this.finishes.get(finish);
    const face = (p, q, r) => (turned ? index.push(p, r, q) : index.push(p, q, r));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const [p, q, r, s] = [id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)];
      face(p, r, q); face(q, r, s);
      face(body + p, body + q, body + r); face(body + q, body + s, body + r);
    }
    for (let side = 0; side < 2; side++) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) uv.push(i / nu * size[0] / tile, -j / nv * size[1] / tile);
    const line = (n, at) => Array.from({ length: n }, (_, i) => at(i));
    const edges = [line(w, i => id(i, 0)), line(w, i => id(nu - i, nv))];
    if (!round) edges.push(line(h, j => id(nu, j)), line(h, j => id(0, nv - j)));
    else for (let j = 0; j < h; j++) twins.push([id(0, j), id(nu, j)], [body + id(0, j), body + id(nu, j)]);
    const rims = [];
    let count = 2 * body;
    for (const edge of edges) edge.forEach((at, i) => {
      rims.push({ at, before: edge[max(0, i - 1)], after: edge[min(edge.length - 1, i + 1)], k: count });
      uv.push(uv[2 * at], uv[2 * at + 1]);
      if (i) {
        const last = edge[i - 1];
        face(last, at, count - 1); face(at, count, count - 1);
        face(count - 1, count, body + last); face(count, body + at, body + last);
      }
      count++;
    });
    const shade = rim ? k => (k < 2 * body ? (typeof color === 'function' ? color(k) : color ?? white) : rim) : color;
    const piece = this.piece(finish, count, Uint32Array.from(index), { uv, twins, color: shade }), { p, n, joints, weights } = piece, depth = new Float32Array(body);
    const outer = index.length && Uint32Array.from({ length: 6 * nu * nv }, (_, k) => index[12 * floorDiv(k, 6) + k % 6]);
    piece.lay = (place, skin) => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const k = id(i, j), s = i / nu, t = j / nv;
        depth[k] = place(s, t, a) ?? thick;
        a.toArray(p, 3 * k);
        const [first, second, share] = skin(s, t);
        for (const at of [k, body + k]) { joints.set([first, second], 4 * at); weights.set([1 - share, share], 4 * at); }
      }
      normals(p, n, outer, twins.filter(([i]) => i < body));
      for (let k = 0; k < body; k++) for (let x = 0; x < 3; x++) p[3 * (body + k) + x] = p[3 * k + x] - depth[k] * n[3 * k + x];
      for (const { at, before, after, k } of rims) {
        a.fromArray(p, 3 * at).add(b.fromArray(p, 3 * (body + at))).multiplyScalar(.5);
        c.fromArray(p, 3 * after).sub(d.fromArray(p, 3 * before)).normalize();
        d.crossVectors(b.fromArray(n, 3 * at), c).normalize().multiplyScalar((turned ? -1 : 1) * .42 * depth[at]);
        a.add(d).toArray(p, 3 * k);
        joints.copyWithin(4 * k, 4 * at, 4 * at + 2);
        weights.copyWithin(4 * k, 4 * at, 4 * at + 2);
      }
      normals(p, n, piece.index, twins);
      return piece;
    };
    // Leave out the cells for which hide(i, j) is true.
    piece.hide = hide => {
      const keep = [];
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) if (!hide(i / nu, j / nv, (i + 1) / nu, (j + 1) / nv)) for (let k = 0; k < 12; k++) keep.push(index[12 * (j * nu + i) + k]);
      let k = 12 * nu * nv;
      for (const edge of edges) for (let i = 1; i < edge.length; i++, k += 12) {
        const [p, q] = [edge[i - 1], edge[i]].map(at => [at % w / nu, Math.floor(at / w) / nv]);
        if (!hide(min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1]))) for (let m = 0; m < 12; m++) keep.push(index[k + m]);
      }
      piece.shown = keep;
    };
    return piece;
  }

  /**
   * A cord along `count` points, round or flattened. lay(points, skin, out) takes
   * the way out of the cord at each point for a flat one.
   */
  cord(finish, count, { radius = .001, flat = 1, sides = 10, color, length = .3 } = {}) {
    const index = [], uv = [], twins = [], w = sides + 1, { tile } = this.finishes.get(finish);
    for (let j = 0; j < count; j++) for (let i = 0; i < w; i++) {
      uv.push(i / sides * 2 * PI * (typeof radius === 'function' ? radius(0) : radius) / tile, j / (count - 1) * length / tile);
      if (i === sides) twins.push([j * w, j * w + i]);
      if (j && i) { const p = (j - 1) * w + i - 1, q = j * w + i - 1; index.push(p, p + 1, q, p + 1, q + 1, q); }
    }
    const ends = [count * w, count * w + 1];
    uv.push(0, 0, 0, 0);
    for (let i = 0; i < sides; i++) index.push(ends[0], i + 1, i, ends[1], (count - 1) * w + i, (count - 1) * w + i + 1);
    const piece = this.piece(finish, count * w + 2, Uint32Array.from(index), { uv, twins, color }), { p, n, joints, weights } = piece, way = vec(), up = vec(), side = vec();
    piece.lay = (points, skin, out) => {
      for (let j = 0; j < count; j++) {
        way.subVectors(points[min(count - 1, j + 1)], points[max(0, j - 1)]).normalize();
        if (out) up.copy(out(j));
        else if (!j) up.set(Math.abs(way.y) < .9 ? 0 : 1, Math.abs(way.y) < .9 ? 1 : 0, 0);
        up.addScaledVector(way, -up.dot(way)).normalize();
        side.crossVectors(way, up);
        const [first, second, share] = skin(j / (count - 1)), r = typeof radius === 'function' ? radius(j / (count - 1)) : radius;
        const bind = at => { joints.set([first, second], 4 * at); weights.set([1 - share, share], 4 * at); };
        for (let i = 0; i < w; i++) {
          const angle = 2 * PI * i / sides, at = j * w + i;
          a.copy(points[j]).addScaledVector(side, r * cos(angle)).addScaledVector(up, flat * r * sin(angle)).toArray(p, 3 * at);
          bind(at);
        }
        if (!j || j === count - 1) { const at = ends[+!!j]; points[j].toArray(p, 3 * at); bind(at); }
      }
      normals(p, n, piece.index, twins);
      return piece;
    };
    return piece;
  }

  /** A solid part from a geometry in metres. lay(matrix, skin) stands it in the world. */
  solid(finish, geometry, { color } = {}) {
    const { position, normal, uv } = geometry.attributes, index = geometry.index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    const piece = this.piece(finish, position.count, Uint32Array.from(index), { uv: uv ? Array.from(uv.array) : undefined, color }), { p, n, joints, weights } = piece;
    piece.lay = (matrix, [first, second, share]) => {
      for (let i = 0; i < position.count; i++) {
        a.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(p, 3 * i);
        a.fromBufferAttribute(normal, i).transformDirection(matrix).toArray(n, 3 * i);
        joints.set([first, second], 4 * i);
        weights.set([1 - share, share], 4 * i);
      }
      return piece;
    };
    return piece;
  }

  // Take the laid points back to the rest pose. The first call makes the meshes.
  finishUp() {
    const { skeleton } = this.figure, bones = skeleton.bones.map((bone, i) => new Matrix4().multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]));
    const blend = new Matrix4();
    for (const finish of this.finishes.values()) {
      const { pieces, material } = finish, count = pieces.reduce((sum, piece) => sum + piece.count, 0);
      if (!count) continue;
      if (!finish.mesh) {
        const g = this.own(new BufferGeometry()), uv = new Float32Array(2 * count), color = new Float32Array(3 * count);
        let base = 0;
        for (const piece of pieces) {
          uv.set(piece.uv, 2 * base);
          for (let k = 0; k < piece.count; k++) (typeof piece.color === 'function' ? piece.color(k) : piece.color ?? white).toArray(color, 3 * (base + k));
          base += piece.count;
        }
        g.setAttribute('position', new BufferAttribute(new Float32Array(3 * count), 3));
        g.setAttribute('normal', new BufferAttribute(new Float32Array(3 * count), 3));
        g.setAttribute('uv', new BufferAttribute(uv, 2));
        g.setAttribute('color', new BufferAttribute(color, 3));
        g.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(4 * count), 4));
        g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * count), 4));
        g.setIndex(new BufferAttribute(new Uint32Array(pieces.reduce((sum, { index }) => sum + index.length, 0)), 1));
        const mesh = finish.mesh = new SkinnedMesh(g, material);
        mesh.name = material.name + '_' + this.socket;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.addMesh(mesh);
      }
      const { attributes, index } = finish.mesh.geometry, { position, normal, skinIndex, skinWeight } = attributes;
      let base = 0, used = 0;
      for (const { count, p, n, joints, weights, index: faces, shown } of pieces) {
        skinIndex.array.set(joints, 4 * base);
        skinWeight.array.set(weights, 4 * base);
        let first = -1, second = -1, share = -1;
        for (let k = 0; k < count; k++) {
          const w = weights[4 * k + 1];
          if (joints[4 * k] !== first || joints[4 * k + 1] !== second || w !== share) {
            [first, second, share] = [joints[4 * k], joints[4 * k + 1], w];
            const { elements: e } = blend, { elements: x } = bones[first], { elements: y } = bones[second];
            for (let m = 0; m < 16; m++) e[m] = lerp(x[m], y[m], share);
            blend.invert();
          }
          a.fromArray(p, 3 * k).applyMatrix4(blend).toArray(position.array, 3 * (base + k));
          a.fromArray(n, 3 * k).transformDirection(blend).toArray(normal.array, 3 * (base + k));
        }
        for (const i of shown ?? faces) index.array[used++] = base + i;
        base += count;
      }
      finish.mesh.geometry.setDrawRange(0, used);
      for (const attribute of [position, normal, skinIndex, skinWeight, index]) attribute.needsUpdate = true;
      finish.mesh.geometry.boundingSphere = null;
      finish.mesh.visible = used > 0;
    }
  }
}
const floorDiv = (k, n) => Math.floor(k / n);
