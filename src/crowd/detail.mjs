// Draws a figure with no more triangles than its size on screen can show.
// Nothing about the figure changes: each mesh borrows a shorter list of
// triangles over the same vertices for as long as it is being drawn.
import { BufferAttribute, DoubleSide, FrontSide, MathUtils, Matrix4, Vector3 } from 'three';
import { comb, hourOf, prepare } from './thin.mjs';

// How far a surface may move, in metres, and how much of a pixel that may be.
const errors = [.0004, .0008, .0013, .002, .0032], blur = .5;
// Shadows are never sharper than this one.
const shade = 4;
// Lists by the one they shorten, because figures may share a mesh.
const known = new WeakMap();
// Nothing of these shows while the lips are shut.
const inside = /^Human_(teeth|gums|tongue|throat)$/;

// It takes about a second for a figure, so a worker does it. Where a page can't
// start one, figures keep all their triangles.
const asked = new Map();
let worker = null, broken = false, id = 0;
function shorten(mesh) {
  if (typeof Worker === 'undefined') return Promise.resolve(prepare(mesh, errors));
  if (broken) return Promise.resolve(null);
  if (!worker) {
    const answer = (id, lists) => {
      asked.get(id)(lists);
      asked.delete(id);
      if (asked.size) return;
      worker.terminate();
      worker = null;
    };
    try { worker = new Worker(new URL('./thinner.mjs', import.meta.url), { type: 'module' }); } catch { broken = true; return Promise.resolve(null); }
    worker.onmessage = ({ data }) => answer(data.id, data.lists);
    worker.onerror = () => { broken = true; for (const id of [...asked.keys()]) answer(id, null); };
  }
  return new Promise(resolve => {
    asked.set(++id, resolve);
    worker.postMessage({ id, mesh, errors });
  });
}

const plain = a => !a.isInterleavedBufferAttribute && !a.normalized;
const wrap = ({ list, ...clock }) => ({ index: new BufferAttribute(list, 1), ...clock });
function shorter({ material, geometry: { index, drawRange: { start, count }, attributes: { position, normal, uv, color, skinIndex, skinWeight }, groups, userData: { strands } } }) {
  if (strands) return Promise.resolve(comb({ position: position.array, ...strands }, errors).map(list => wrap({ list })));
  if (!index || groups.length > 1 || ![position, normal, uv].every(a => !a || plain(a)) || color?.isInterleavedBufferAttribute) return Promise.resolve(null);
  return shorten({
    position: position.array, normal: normal?.array, uv: uv?.array, joints: skinIndex?.array, weights: skinWeight?.array, index: count < Infinity ? index.array.slice(start, start + count) : index.array, both: !!normal && material.side === DoubleSide,
    color: color && (color.normalized ? Float32Array.from(color.array, v => MathUtils.denormalize(v, color.array)) : color.array),
  }).then(lists => lists?.map(wrap) ?? null);
}

// The hour at which the camera stands on the clock of a mesh, whichever way the
// figure has turned since it was made.
const way = new Matrix4(), eye = new Vector3();
function watch(mesh) {
  const { skeleton, material } = mesh, name = material.name?.startsWith('Hair_') ? 'head' : 'pelvis', i = skeleton ? skeleton.bones.findIndex(bone => bone.name === name) : -1;
  return camera => {
    if (i < 0) way.copy(mesh.matrixWorld); else way.multiplyMatrices(skeleton.bones[i].matrixWorld, skeleton.boneInverses[i]);
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(way.invert());
    return hourOf(eye.x, eye.z);
  };
}

// `mouth` tells how far the lips of a figure stand apart, in millimetres.
export function createDetail(roots, mouth) {
  const meshes = new Set(), hidden = [], undo = [], waits = [];
  let level = -1, seen = 0;
  // Eyes keep theirs: light bends at the exact shape of the cornea.
  for (const root of roots) root.traverse(object => { if (object.isMesh && object.geometry.index && object.material.name !== 'Human_eyes') meshes.add(object); });
  // Skin is drawn from both sides for close views of a neckline. From here only
  // the outside shows.
  const turn = (material, side) => Object.assign(material, { side, needsUpdate: true });
  for (const { material } of meshes) if (material.name === 'Human_skin' && material.side === DoubleSide) {
    turn(material, FrontSide);
    undo.push(() => turn(material, DoubleSide));
  }
  // three.js draws the two sides of such a sheet one after the other and sets its
  // material up anew each time. Brows lie on the skin, so one go will do.
  for (const { material } of meshes) if (material.name === 'Human_brows' && !material.forceSinglePass) {
    material.forceSinglePass = true;
    undo.push(() => { material.forceSinglePass = false; });
  }
  for (const { layers, material } of meshes) if (inside.test(material.name)) {
    const { mask } = layers;
    hidden.push(shut => { layers.mask = shut ? 0 : mask; });
    undo.push(() => { layers.mask = mask; });
  }
  for (const mesh of meshes) {
    const { geometry } = mesh, { index } = geometry, hour = watch(mesh);
    // Faces that a sleeve covers are in the list but not drawn.
    const { start, count } = geometry.drawRange, part = count < Infinity;
    if (!known.has(index)) known.set(index, shorter(mesh));
    let lists = null;
    waits.push(known.get(index).then(got => { lists = got; }));
    const hook = (name, act) => {
      const had = Object.hasOwn(mesh, name), own = mesh[name];
      mesh[name] = function (...given) { own.apply(this, given); act(...given); };
      undo.push(() => { had ? mesh[name] = own : delete mesh[name]; });
    };
    // Whoever gave the mesh another list since has a reason to.
    const borrow = (at, camera) => {
      if (geometry.index !== index || part && geometry.drawRange.count !== count) return;
      const list = lists?.[at];
      if (!list) return;
      geometry.index = list.index;
      if (part || list.from) geometry.setDrawRange(camera && list.from ? list.from[hour(camera)] : 0, list.count ?? Infinity);
    };
    const give = () => {
      if (!lists?.some(list => list.index === geometry.index)) return;
      geometry.index = index;
      geometry.setDrawRange(part ? start : 0, count);
    };
    hook('onBeforeRender', (renderer, scene, camera) => borrow(level, camera));
    hook('onBeforeShadow', () => borrow(Math.max(level, shade)));
    hook('onAfterRender', give);
    hook('onAfterShadow', give);
  }
  return {
    // Settles once every list is there. Until then all triangles are drawn.
    ready: Promise.all(waits),
    // For a figure of which a pixel shows so many metres.
    fit(metres) {
      seen = blur * metres;
      level = errors.findLastIndex(error => error <= seen);
      for (const hide of hidden) hide(mouth?.opening <= 1000 * seen);
    },
    dispose() { for (const each of undo.reverse()) each(); },
  };
}
