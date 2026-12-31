// The mesh of cloth that hangs loose. A net gives its shape in every pose, and a fine
// and a simple cloth are laid on that one net.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment } from '../garment.mjs';

/** What one of the two cloths is made of, filled in stitch by stitch. */
export function clothDraft() {
  const draft = { colors: [], uv: [], joints: [], weights: [], index: [], turned: [], laid: [], count: 0 };
  // `skin` is up to four [joint, weight] pairs.
  draft.vertex = (color, u, v, skin) => {
    draft.colors.push(color.r, color.g, color.b);
    draft.uv.push(u, v);
    for (let j = 0; j < 4; j++) { draft.joints.push(skin[j]?.[0] ?? 0); draft.weights.push(skin[j]?.[1] ?? 0); }
    return draft.count++;
  };
  return draft;
}

// Stores posed points and the way they face in the pattern of a mesh. Most stitches of
// loose cloth share their joints and weights with many others, so there are few ways back.
function patternOf(mesh) {
  const { geometry: { attributes: { position, normal, skinIndex, skinWeight } }, skeleton } = mesh, kinds = new Map(), kind = new Uint32Array(position.count), skins = [];
  for (let i = 0; i < position.count; i++) {
    const skin = [0, 1, 2, 3].flatMap(j => skinWeight.getComponent(i, j) ? [[skinIndex.getComponent(i, j), skinWeight.getComponent(i, j)]] : []), name = skin.join(' ');
    if (!kinds.has(name)) { kinds.set(name, skins.length); skins.push(skin); }
    kind[i] = kinds.get(name);
  }
  const back = new Float64Array(12 * skins.length), one = new Matrix4(), blend = new Matrix4();
  return {
    refresh() {
      skins.forEach((skin, n) => {
        blend.elements.fill(0);
        for (const [b, w] of skin) {
          one.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]);
          for (let k = 0; k < 16; k++) blend.elements[k] += w * one.elements[k];
        }
        const { elements } = blend.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix).invert();
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) back[12 * n + 3 * c + r] = elements[4 * c + r];
      });
    },
    store(P, N) {
      const p = position.array, q = normal.array;
      for (let i = 0; i < kind.length; i++) {
        const o = 12 * kind[i], k = 3 * i, x = P[k], y = P[k + 1], z = P[k + 2], u = N[k], v = N[k + 1], w = N[k + 2];
        p[k] = back[o] * x + back[o + 3] * y + back[o + 6] * z + back[o + 9];
        p[k + 1] = back[o + 1] * x + back[o + 4] * y + back[o + 7] * z + back[o + 10];
        p[k + 2] = back[o + 2] * x + back[o + 5] * y + back[o + 8] * z + back[o + 11];
        const a = back[o] * u + back[o + 3] * v + back[o + 6] * w, b = back[o + 1] * u + back[o + 4] * v + back[o + 7] * w, c = back[o + 2] * u + back[o + 5] * v + back[o + 8] * w, l = 1 / (Math.sqrt(a * a + b * b + c * c) || 1);
        q[k] = l * a; q[k + 1] = l * b; q[k + 2] = l * c;
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}

// The way each stitch faces, as long as the faces round it are large.
function facing(P, index, N) {
  N.fill(0);
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2], bx = P[b], by = P[b + 1], bz = P[b + 2];
    const ax = P[a] - bx, ay = P[a + 1] - by, az = P[a + 2] - bz, cx = P[c] - bx, cy = P[c + 1] - by, cz = P[c + 2] - bz;
    const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
    N[a] += x; N[a + 1] += y; N[a + 2] += z;
    N[b] += x; N[b + 1] += y; N[b + 2] += z;
    N[c] += x; N[c + 1] += y; N[c + 2] += z;
  }
}

// What faces another way once some stitches are turned in: they and the ones next to them.
function besideTurned({ index, turned, count }) {
  const own = new Uint8Array(count), near = new Uint8Array(count), faces = [], ids = [];
  for (const { id } of turned) own[id] = near[id] = 1;
  const any = (list, k) => list[index[k]] || list[index[k + 1]] || list[index[k + 2]];
  for (let k = 0; k < index.length; k += 3) if (any(own, k)) near[index[k]] = near[index[k + 1]] = near[index[k + 2]] = 1;
  for (let k = 0; k < index.length; k += 3) if (any(near, k)) faces.push(index[k], index[k + 1], index[k + 2]);
  near.forEach((v, i) => { if (v) ids.push(3 * i, 3 * i + 1, 3 * i + 2); });
  return { index: Uint32Array.from(faces), ids: Uint32Array.from(ids), N: new Float64Array(3 * count) };
}

/**
 * `drafts` are the cloths for the two levels. `laid` in them lists `{ start, lay }`,
 * with `lay(out)` from `onSheet`, and `turned` the stitches `{ id, by, lift }` that lie
 * `lift` metres off the net, behind the stitch `by`. `settle(gravity, level)` lays the nets
 * for that level, for the pattern itself when there is no gravity.
 * `touch(P, level)` may still move the stitches off what the net is too coarse to go round.
 * `signs(level)` are numbers that change with whatever else it lies on.
 */
export function* hungCloth({ figure, own, material, drafts, settle, touch, signs = () => [] }) {
  const { skeleton } = figure, cloths = [];
  for (const [level, draft] of drafts.entries()) {
    const geometry = own(new BufferGeometry()), { count } = draft, set = (name, list, size) => geometry.setAttribute(name, new Float32BufferAttribute(list, size));
    set('position', new Float32Array(3 * count), 3);
    set('normal', new Float32Array(3 * count), 3);
    set('color', draft.colors, 3);
    set('uv', draft.uv, 2);
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(draft.joints, 4));
    set('skinWeight', draft.weights, 4);
    geometry.setIndex(draft.index);
    const mesh = bindGarment(figure, geometry, material, { lod: level });
    mesh.userData.sewn = true;
    cloths.push({ ...draft, mesh, index: Uint32Array.from(draft.index), beside: besideTurned(draft), pattern: patternOf(mesh), P: new Float64Array(3 * count), N: new Float64Array(3 * count) });
    yield;
  }
  function show({ pattern, index, laid, turned, beside, P, N }, level) {
    pattern.refresh();
    for (const { start, lay } of laid) lay(P.subarray(3 * start));
    touch?.(P, level);
    facing(P, index, N);
    if (turned.length) {
      for (const { id, lift, by } of turned) {
        const k = 3 * id, b = 3 * by, x = N[b], y = N[b + 1], z = N[b + 2], s = lift / (Math.sqrt(x * x + y * y + z * z) || 1);
        P[k] = P[k] - s * x; P[k + 1] = P[k + 1] - s * y; P[k + 2] = P[k + 2] - s * z;
      }
      facing(P, beside.index, beside.N);
      for (const k of beside.ids) N[k] = beside.N[k];
    }
    pattern.store(P, N);
  }
  const inverse = new Matrix4(), plumb = new Vector3();
  function weight({ mesh }) {
    inverse.copy(mesh.matrixWorld).invert();
    return plumb.set(0, -1, 0).transformDirection(inverse).clone();
  }
  // As it is cut: the shape beside a body that stands.
  settle();
  for (const [level, m] of cloths.entries()) {
    show(m, level);
    const { position, normal } = m.mesh.geometry.attributes;
    m.base = { p: position.array.slice(), n: normal.array.slice() };
  }
  const on = [false, false];
  // What it was laid for, and whether any of that is new.
  let known = new Float64Array(0);
  function moved(rest) {
    const { bones } = skeleton, size = 12 * bones.length + rest.length;
    let changed = known.length !== size;
    if (changed) known = new Float64Array(size);
    const tell = (k, x) => { if (!(Math.abs(known[k] - x) <= 1e-7)) changed = true; };
    let k = 0;
    for (const { matrixWorld: { elements } } of bones) for (let c = 0; c < 16; c++) if (c % 4 < 3) tell(k++, elements[c]);
    for (const x of rest) tell(k++, x);
    if (!changed) return false;
    k = 0;
    for (const { matrixWorld: { elements } } of bones) for (let c = 0; c < 16; c++) if (c % 4 < 3) known[k++] = elements[c];
    for (const x of rest) known[k++] = x;
    return true;
  }
  return {
    meshes: cloths.map(m => m.mesh),
    hang(level) {
      const m = cloths[level], g = weight(m), more = signs(level);
      if (moved([g.x, g.y, g.z, level, ...more])) settle(g, level);
      show(m, level);
      on[level] = true;
    },
    release(level) {
      if (!on[level]) return;
      const { position, normal } = cloths[level].mesh.geometry.attributes;
      position.array.set(cloths[level].base.p);
      normal.array.set(cloths[level].base.n);
      position.needsUpdate = normal.needsUpdate = true;
      on[level] = false;
    },
  };
}
