// Skin and soft cloth give way under a hand. A dent is found once per contact,
// as offsets of a few hundred points. Drawing it only adds them.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { releaseShared, shareGeometry } from '../geometry.mjs';
import { found, nearest } from '../shared/worn-surface.mjs';
import { meet } from './touch-settle.mjs';

const soft = part => part.kind === 'skin' || part.kind === 'cloth';

// How far each point near a settled hand has to go. `at` is the hand in the
// space of the parts, `most(part)` the deepest a hand may press there. A dent names its
// mesh by the place in the list, so it fits every figure of the same recipe.
export function dentOf(meshes, skin, parts, at, most) {
  const wanted = new Map(), a = new Vector3(), b = new Vector3(), c = new Vector3();
  meet(skin, parts, at, 0, (part, gap, _n, _p, _hand, vertex) => {
    const depth = -gap;
    if (!soft(part) || depth < 1e-4 || depth > most(part) + .002) return;
    if (!wanted.has(part)) wanted.set(part, new Map());
    const own = wanted.get(part), ids = vertex >= 0 ? [vertex] : [0, 1, 2].map(k => part.faces[3 * found.face + k]);
    for (const i of ids) own.set(i, Math.max(own.get(i) ?? 0, depth));
  });
  const out = [];
  // The layers under the one that is touched give way as far as it reaches them.
  for (const [outer, own] of wanted) for (const part of parts) {
    if (!soft(part) || part !== outer && wanted.has(part)) continue;
    const deepest = Math.max(...own.values()), wide = .008 + 1.5 * deepest, reach = 2.2 * wide;
    const { points: P, faces } = part, share = new Map(), marks = [...own].map(([i, depth]) => [outer.points[3 * i], outer.points[3 * i + 1], outer.points[3 * i + 2], depth]);
    for (const i of part.vertices) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
      let value = part === outer ? own.get(i) ?? 0 : 0;
      for (const [u, v, w, depth] of marks) {
        const d = (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2;
        if (d < reach * reach && depth > value) value = Math.max(value, depth * Math.exp(-d / (wide * wide)));
      }
      if (value < 1e-4) continue;
      if (part !== outer) {
        if (!nearest(outer, x, y, z, value + .001)) continue;
        value -= Math.max(0, Math.abs(found.gap) - .0008);
        if (value < 1e-4) continue;
      }
      share.set(i, value);
    }
    if (!share.size) continue;
    // Inwards, against the normal of the surface at each point.
    const way = new Map([...share.keys()].map(i => [i, new Vector3()]));
    for (let f = 0; f < faces.length; f += 3) {
      const ids = [faces[f], faces[f + 1], faces[f + 2]];
      if (!ids.some(i => way.has(i))) continue;
      a.fromArray(P, 3 * ids[0]);
      b.fromArray(P, 3 * ids[1]).sub(a).cross(c.fromArray(P, 3 * ids[2]).sub(a));
      for (const i of ids) way.get(i)?.add(b);
    }
    const ids = [...share.keys()];
    out.push({ mesh: meshes.indexOf(part.mesh), ids, offsets: ids.flatMap(i => way.get(i).normalize().multiplyScalar(-share.get(i)).toArray().map(x => Math.round(x * 1e6) / 1e6)) });
  }
  return out;
}

// Draws dents on the meshes of a posed figure and takes them back.
export function createDents(figure) {
  const meshes = figure.lod[0], states = new Map(), owned = [];
  const m = new Matrix4(), n = new Matrix4(), turn = new Matrix3(), frame = new Matrix3(), d = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3();

  // The skin shares its buffers with other figures until something is written.
  function stateOf(mesh) {
    let state = states.get(mesh);
    if (state?.geometry === mesh.geometry) return state;
    if (mesh.material.name === 'Human_skin') {
      const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
      for (const name of ['position', 'normal']) geometry.setAttribute(name, source.attributes[name].clone());
      owned.push(() => {
        if (mesh.geometry === geometry) mesh.geometry = source;
        releaseShared(geometry, source);
      });
    }
    const { geometry } = mesh, index = geometry.index.array, around = new Map();
    for (let f = 0; f < index.length; f += 3) for (let k = 0; k < 3; k++) {
      const list = around.get(index[f + k]);
      if (list) list.push(f);
      else around.set(index[f + k], [f]);
    }
    states.set(mesh, state = { mesh, geometry, index, around, skin: mesh.material.name === 'Human_skin', moved: new Map(), turned: new Map() });
    return state;
  }

  // Offsets in the space of a joint, for skin that is bent by its own joints.
  function push(bone, { mesh: place, ids, offsets }, w, sums) {
    const mesh = meshes[place];
    if (!mesh) return;
    const state = stateOf(mesh), { skinIndex, skinWeight } = state.geometry.attributes, { skeleton } = mesh;
    if (!sums.has(state)) sums.set(state, new Map());
    const own = sums.get(state), count = state.geometry.attributes.position.count;
    frame.setFromMatrix4(figure.bones[bone].matrixWorld);
    ids.forEach((i, k) => {
      if (i >= count) return;
      turn.set(0, 0, 0, 0, 0, 0, 0, 0, 0);
      if (mesh.isSkinnedMesh) for (let j = 0; j < 4; j++) {
        const share = skinWeight.getComponent(i, j);
        if (!share) continue;
        const e = state.rows[skinIndex.getComponent(i, j)] ??= new Matrix3().setFromMatrix4(m.multiplyMatrices(skeleton.bones[skinIndex.getComponent(i, j)].matrixWorld, n.multiplyMatrices(skeleton.boneInverses[skinIndex.getComponent(i, j)], mesh.bindMatrix))).elements;
        for (let x = 0; x < 9; x++) turn.elements[x] += share * e[x];
      } else turn.setFromMatrix4(mesh.matrixWorld);
      d.fromArray(offsets, 3 * k).multiplyScalar(w).applyMatrix3(frame).applyMatrix3(turn.invert());
      const sum = own.get(i);
      if (sum) sum.add(d);
      else own.set(i, d.clone());
    });
  }

  function face(array, index, f) {
    a.fromArray(array, 3 * index[f]);
    return b.fromArray(array, 3 * index[f + 1]).sub(a).cross(c.fromArray(array, 3 * index[f + 2]).sub(a));
  }

  function draw(hands = {}) {
    const sums = new Map();
    for (const state of states.values()) state.rows = [];
    for (const { frame: bone, dent } of Object.values(hands)) for (const { parts, share } of dent ?? []) for (const part of parts) {
      const mesh = meshes[part.mesh];
      if (mesh) stateOf(mesh).rows ??= [];
      push(bone, part, share, sums);
    }
    for (const [state, own] of sums) {
      const { position, normal } = state.geometry.attributes, { index, around } = state, turned = new Map(), seen = new Set();
      // Turn the normals with the faces: add what the faces gain.
      const gather = sign => {
        for (const f of seen) {
          face(position.array, index, f);
          for (let k = 0; k < 3; k++) turned.get(index[f + k])?.addScaledVector(b, sign);
        }
      };
      for (const i of own.keys()) {
        turned.set(i, new Vector3());
        for (const f of around.get(i) ?? []) seen.add(f);
      }
      const before = new Map([...own.keys()].map(i => [i, new Vector3()]));
      gather(1);
      for (const [i, sum] of turned) { before.get(i).copy(sum); sum.set(0, 0, 0); }
      for (const [i, offset] of own) {
        state.moved.set(i, [position.getX(i), position.getY(i), position.getZ(i)]);
        position.setXYZ(i, position.getX(i) + offset.x, position.getY(i) + offset.y, position.getZ(i) + offset.z);
      }
      gather(1);
      for (const [i, after] of turned) {
        const size = before.get(i).length();
        if (!size) continue;
        a.fromBufferAttribute(normal, i);
        state.turned.set(i, a.toArray());
        a.addScaledVector(after.sub(before.get(i)), 1 / size).normalize();
        normal.setXYZ(i, a.x, a.y, a.z);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  }

  function clear(skin) {
    for (const state of states.values()) {
      if (state.skin !== skin || !state.moved.size) continue;
      const { position, normal } = state.geometry.attributes;
      if (state.geometry === state.mesh.geometry) {
        for (const [i, p] of state.moved) position.setXYZ(i, ...p);
        for (const [i, p] of state.turned) normal.setXYZ(i, ...p);
        position.needsUpdate = normal.needsUpdate = true;
      }
      state.moved.clear();
      state.turned.clear();
    }
  }

  // Clothes settle from their own shape, so their dents go first. A paused
  // still corrects the skin on top of a dent and takes that back itself.
  const { updateControls, setPose, dispose } = figure;
  let quiet = false;
  figure.updateControls = (...args) => {
    clear(false);
    const state = updateControls(...args);
    clear(true);
    return state;
  };
  figure.setPose = entry => {
    const state = setPose(entry);
    if (!quiet) draw(entry.hands);
    return state;
  };
  figure.dispose = () => {
    for (const free of owned.splice(0)) free();
    dispose();
  };
  // Measure and plan on the surfaces as they are before a hand presses in.
  return { without(run) { quiet = true; try { return run(); } finally { quiet = false; } } };
}
