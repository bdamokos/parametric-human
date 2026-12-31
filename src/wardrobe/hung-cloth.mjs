// The mesh of cloth that hangs loose. A net gives its shape in every pose, and a fine
// and a simple cloth are laid on that one net.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment } from '../garment.mjs';
import { posedPatch } from './posed-patch.mjs';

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

/**
 * `drafts` are the cloths for the two levels. `laid` in them lists `{ start, lay }`,
 * with `lay(out)` from `onSheet`, and `turned` the stitches `{ id, by, lift }` that lie
 * `lift` metres off the net, behind the stitch `by`. `settle(gravity, level)` lays the nets
 * for that level, for the pattern itself when there is no gravity.
 * `signs(level)` are numbers that change with whatever else it lies on.
 */
export function* hungCloth({ figure, own, material, drafts, settle, signs = () => [] }) {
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
    const patch = posedPatch(mesh);
    cloths.push({ ...draft, mesh, patch, whole: patch.around(Uint32Array.from({ length: count }, (_, i) => i)), out: new Float64Array(3 * count) });
    yield;
  }
  function show({ patch, laid, turned, whole, out, mesh }) {
    const { position, normal } = mesh.geometry.attributes, n = [0, 0, 0];
    for (const { start, lay } of laid) lay(out.subarray(3 * start));
    for (let i = 0; i < position.count; i++) patch.write(i, out[3 * i], out[3 * i + 1], out[3 * i + 2]);
    patch.shade(whole);
    for (const { id, lift, by } of turned) {
      patch.rotate(by, normal.getX(by), normal.getY(by), normal.getZ(by), n, 0);
      const s = lift / (Math.hypot(...n) || 1), k = 3 * id;
      patch.write(id, out[k] - s * n[0], out[k + 1] - s * n[1], out[k + 2] - s * n[2]);
    }
    if (turned.length) patch.shade(whole);
    position.needsUpdate = true;
  }
  const inverse = new Matrix4(), plumb = new Vector3();
  function weight({ mesh }) {
    inverse.copy(mesh.matrixWorld).invert();
    return plumb.set(0, -1, 0).transformDirection(inverse).clone();
  }
  // As it is cut: the shape beside a body that stands.
  settle();
  for (const m of cloths) {
    show(m);
    const { position, normal } = m.mesh.geometry.attributes;
    m.base = { p: position.array.slice(), n: normal.array.slice() };
  }
  const on = [false, false];
  let known = null;
  return {
    meshes: cloths.map(m => m.mesh),
    hang(level) {
      const m = cloths[level], g = weight(m), now = [...skeleton.bones.flatMap(b => b.matrixWorld.elements), g.x, g.y, g.z, level, ...signs(level)];
      if (!known || known.some((x, i) => Math.abs(x - now[i]) > 1e-7)) {
        settle(g, level);
        known = now;
      }
      m.patch.refresh();
      show(m);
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
