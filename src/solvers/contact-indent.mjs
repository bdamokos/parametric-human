import { readField, project, deform } from './contact-indent-field.mjs';
import { cheekMobility } from './contact-indent-face.mjs';
import { limitLayers } from './contact-indent-layers.mjs';
import { paint, sample } from './contact-indent-mesh.mjs';
import { acceptsFigureObject, knownFigure, mountGeometry, releaseShared, unmountGeometry } from '../shared/own-geometry.mjs';
import { isAdult } from '../shared/pose-names.mjs';

function readContact(figure, contact) {
  const { mesh, under = [], clearance = .00025 } = contact;
  if (!Array.isArray(under)) throw new TypeError('Contact under must be a list of meshes, outermost first');
  const meshes = [mesh, ...under];
  if (new Set(meshes).size !== meshes.length) throw new RangeError('A contact stack cannot contain the same mesh twice');
  for (const layer of meshes) {
    const attrs = layer?.geometry?.attributes;
    if (!layer?.isMesh || !attrs?.position || !attrs.normal || attrs.position.count !== attrs.normal.count) {
      throw new TypeError('Contact needs triangle meshes with positions and normals');
    }
    if (!acceptsFigureObject(figure, layer) || layer.isSkinnedMesh && layer.skeleton !== figure.skeleton) {
      throw new RangeError('Contact needs this figure’s own meshes or loose props with no figure owner');
    }
  }
  if (!Number.isFinite(clearance) || clearance < 0) throw new RangeError('Invalid contact clearance');
  const field = readField(contact);
  const shadow = contact.shadow ?? (field.kind === 'fabric' ? .20 : 0);
  if (!Number.isFinite(shadow) || shadow < 0 || shadow > 1) throw new RangeError('Invalid contact shadow');
  if (under.length && field.kind === 'face') throw new RangeError('Facial shear needs a single skin surface');
  return { meshes, field, clearance, shadow };
}

function indent({ meshes, field, clearance, shadow }, state, refinement, figure) {
  const mobility = field.kind === 'face' ? cheekMobility(figure, field) : null;
  const center = mobility?.(0, 0, 0) ?? 1;
  if (!field.depth || !center) return { depth: 0, scale: field.depth ? 0 : 1, initialOverlap: false };
  const layered = meshes.length > 1;
  const layers = meshes.map(mesh => {
    const surface = state.get(mesh) ?? sample(mesh, refinement.get(mesh));
    state.set(mesh, surface);
    const before = project(surface.points, field);
    return { surface, before, index: surface.index, ...deform(before, surface.index, { ...field, mobility }, layered) };
  });
  const { scale, initialOverlap } = layered ? limitLayers(layers, field, clearance) : { scale: 1, initialOverlap: false };
  const { across, along, out } = field;
  for (const [layer, { before, moved, changed, surface }] of layers.entries()) {
    const { points } = surface;
    for (let k = 0, i = 0; k < changed.length; k++, i += 3) {
      if (!changed[k]) continue;
      const x = scale * (moved[i] - before[i]), y = scale * (moved[i + 1] - before[i + 1]), z = scale * (moved[i + 2] - before[i + 2]);
      points[i] += x * across.x + y * along.x + z * out.x;
      points[i + 1] += x * across.y + y * along.y + z * out.y;
      points[i + 2] += x * across.z + y * along.z + z * out.z;
      if (!layer && z < 0) surface.shadow[k] = Math.max(surface.shadow[k], shadow * Math.min(1, -z / field.depth));
    }
  }
  const applied = center * scale * layers[0].scale;
  return { depth: applied * field.depth, scale: applied, initialOverlap };
}

// Draw after posing and remove the owned geometry before updating the pose again.
export function createContactIndent(figure) {
  if (!isAdult(figure) || !knownFigure(figure) || figure.disposed) {
    throw new RangeError('Contact indentation needs an adult figure');
  }
  const cache = new Map(), active = [];
  let disposed = false;

  function clear() {
    for (const { mesh, geometry, box, sphere, culling } of active.splice(0)) {
      unmountGeometry(geometry);
      mesh.frustumCulled = culling;
      if (mesh.isSkinnedMesh) {
        mesh.boundingBox = box;
        mesh.boundingSphere = sphere;
      }
    }
  }

  return {
    apply(contacts) {
      if (disposed || figure.disposed) throw new Error('Contact indentation has been disposed');
      const plan = contacts.map(contact => readContact(figure, contact));
      clear();
      const state = new Map(), refinement = new Map(), ready = [];
      for (const { meshes: [mesh], field } of plan) {
        if (field.kind !== 'fabric' || !field.depth) continue;
        if (!refinement.has(mesh)) refinement.set(mesh, []);
        refinement.get(mesh).push(field);
      }
      const result = plan.map(contact => indent(contact, state, refinement, figure));
      for (const [mesh, surface] of state) {
        const previous = cache.get(mesh);
        if (previous && previous.source !== mesh.geometry) {
          releaseShared(previous.geometry, previous.source);
          cache.delete(mesh);
        }
        const posing = paint(surface, cache.get(mesh));
        if (posing) {
          cache.set(mesh, posing);
          ready.push(posing);
        }
      }
      for (const posing of ready) {
        const { mesh, geometry, source, refresh } = posing;
        active.push({ ...posing, box: mesh.boundingBox, sphere: mesh.boundingSphere, culling: mesh.frustumCulled });
        mountGeometry(mesh, geometry, source, refresh);
        mesh.frustumCulled = false;
        if (mesh.isSkinnedMesh) mesh.boundingBox = mesh.boundingSphere = null;
      }
      return result;
    },
    clear,
    dispose() {
      clear();
      for (const { source, geometry } of cache.values()) releaseShared(geometry, source);
      cache.clear();
      disposed = true;
    },
  };
}
