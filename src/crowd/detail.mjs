// Draws a figure with no more triangles than its size on screen can show.
// Nothing about the figure changes: each mesh borrows a shorter list of
// triangles over the same vertices for as long as it is being drawn.
import { BufferAttribute, MathUtils } from 'three';
import { thin } from './thin.mjs';

// How far a surface may move, in metres, and how much of a pixel that may be.
const errors = [.0004, .0008, .0013, .002, .0032], blur = .5;
// Shadows are never sharper than this one.
const shade = 4;
// Lists by the one they shorten, because figures may share a mesh.
const known = new WeakMap();

// It takes about a second for a figure, so a worker does it. Where a page can't
// start one, figures keep all their triangles.
const asked = new Map();
let worker = null, broken = false, id = 0;
function shorten(mesh) {
  if (typeof Worker === 'undefined') return Promise.resolve(thin(mesh, errors));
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
function shorter({ geometry: { index, attributes: { position, normal, uv, color, skinIndex, skinWeight }, groups } }) {
  if (!index || groups.length > 1 || ![position, normal, uv].every(a => !a || plain(a)) || color?.isInterleavedBufferAttribute) return Promise.resolve(null);
  return shorten({
    position: position.array, normal: normal?.array, uv: uv?.array, joints: skinIndex?.array, weights: skinWeight?.array, index: index.array,
    color: color && (color.normalized ? Float32Array.from(color.array, v => MathUtils.denormalize(v, color.array)) : color.array),
  }).then(lists => lists?.map(list => new BufferAttribute(list, 1)) ?? null);
}

export function createDetail(roots) {
  const meshes = new Set(), undo = [], waits = [];
  let level = -1;
  // Eyes keep theirs: light bends at the exact shape of the cornea.
  for (const root of roots) root.traverse(object => { if (object.isMesh && object.geometry.index && object.material.name !== 'Human_eyes') meshes.add(object); });
  for (const mesh of meshes) {
    const { geometry } = mesh, { index } = geometry;
    if (!known.has(index)) known.set(index, shorter(mesh));
    let lists = null;
    waits.push(known.get(index).then(got => { lists = got; }));
    const hook = (name, act) => {
      const had = Object.hasOwn(mesh, name), own = mesh[name];
      mesh[name] = function (...given) { own.apply(this, given); act(); };
      undo.push(() => { had ? mesh[name] = own : delete mesh[name]; });
    };
    // Whoever gave the mesh another list since has a reason to.
    const borrow = at => { if (geometry.index === index) geometry.index = lists?.[at] ?? index; }, give = () => { if (lists?.includes(geometry.index)) geometry.index = index; };
    hook('onBeforeRender', () => borrow(level));
    hook('onBeforeShadow', () => borrow(Math.max(level, shade)));
    hook('onAfterRender', give);
    hook('onAfterShadow', give);
  }
  return {
    // Settles once every list is there. Until then all triangles are drawn.
    ready: Promise.all(waits),
    // For a figure of which a pixel shows so many metres.
    fit(metres) { level = errors.findLastIndex(error => error <= blur * metres); },
    dispose() { for (const each of undo.reverse()) each(); },
  };
}
