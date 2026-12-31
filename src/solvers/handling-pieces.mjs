// A worn thing that leaves its place and bends: meshes that share a socket, cut
// into pieces that turn against each other. While it is worn as it was made, the
// meshes are whole again. Metres in the space of the joint that wears it.
import { BufferGeometry, Mesh } from 'three';
import { carried, pointsOf, straighten } from './habit-carry.mjs';

const part = ({ attributes, boundingSphere }, list) => {
  const out = new BufferGeometry();
  for (const [name, attribute] of Object.entries(attributes)) out.setAttribute(name, attribute);
  out.setIndex(list);
  out.boundingSphere = boundingSphere?.clone() ?? null;
  return out;
};

const made = new WeakMap();
// `sort(points, triangles)` gives the triangles of each piece, by name. What stays with the
// thing itself is `main`. `joint(name, angles)` is how a piece stands to it at some angles.
export function inPieces(human, meshes, frame, sort, jointed) {
  if (made.has(meshes[0])) return made.get(meshes[0]);
  const thing = carried(human, meshes), joint = human.bones[frame];
  thing.wear();
  human.root.updateMatrixWorld(true);
  const socket = joint.matrixWorld.clone().invert().multiply(thing.parent.matrixWorld), cut = new Map(), points = { main: [] }, faces = { main: [] };
  for (const mesh of meshes) {
    const P = pointsOf(human, [mesh], frame), { index } = mesh.geometry, into = joint.matrixWorld.clone().invert().multiply(mesh.matrixWorld), lists = sort(P, index ? index.array : P.map((_, i) => i));
    if (human.lod[0].includes(mesh)) for (const [name, list] of Object.entries(lists)) {
      const own = points[name] ??= [], known = new Map();
      (faces[name] ??= []).push(...Array.from(list, i => { if (!known.has(i)) known.set(i, own.push(P[i]) - 1); return known.get(i); }));
    }
    const names = Object.keys(lists).filter(name => name !== 'main' && lists[name].length);
    if (!names.length) continue;
    const pieces = names.map(name => {
      const piece = new Mesh(part(mesh.geometry, lists[name]), mesh.material);
      Object.assign(piece, { name: mesh.name + '_' + name, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, frustumCulled: false, matrixAutoUpdate: false, visible: false });
      mesh.add(piece);
      return { name, piece, into, back: into.clone().invert() };
    });
    cut.set(mesh, { whole: mesh.geometry, main: part(mesh.geometry, lists.main), pieces });
  }
  let bent = null;
  function bend(angles) {
    bent = angles;
    for (const [mesh, own] of cut) {
      if (angles || mesh.geometry === own.main) mesh.geometry = angles ? own.main : own.whole;
      for (const { name, piece, into, back } of own.pieces) {
        piece.visible = Boolean(angles);
        if (!angles) continue;
        piece.matrix.copy(back).multiply(out.joint(name, angles)).multiply(into);
        piece.matrixWorldNeedsUpdate = true;
      }
    }
  }
  straighten(human, () => { const before = bent, hidden = seen.size > 0; out.hide(false); bend(null); return () => { bend(before); out.hide(hidden); }; });
  const seen = new Map(), out = {
    meshes, points, faces, parent: thing.parent, worn: Object.values(points).flat(),
    // All points with the pieces turned.
    turned: angles => Object.entries(points).flatMap(([name, list]) => { if (name === 'main') return list; const m = out.joint(name, angles); return list.map(p => p.clone().applyMatrix4(m)); }),
    wear() { bend(null); out.hide(false); thing.wear(); },
    hide(hidden) {
      for (const mesh of meshes) {
        if (hidden && !seen.has(mesh)) seen.set(mesh, mesh.visible);
        if (seen.has(mesh)) mesh.visible = !hidden && seen.get(mesh);
      }
      if (!hidden) seen.clear();
    },
    // `matrix` is the joint that it would sit on.
    show(matrix, angles) { out.hide(false); bend(angles && Object.values(angles).some(Boolean) ? angles : null); thing.hold({ matrixWorld: matrix }, socket); },
  };
  out.joint = jointed(out);
  made.set(meshes[0], out);
  return out;
}
