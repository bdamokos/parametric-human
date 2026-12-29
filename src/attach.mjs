import { DataTexture, Float32BufferAttribute, LinearFilter, Matrix4 } from 'three';
import { rememberFigureMember } from './shared/own-geometry.mjs';

// Add a mesh to a figure, either rigidly to a joint or skinned to the figure's
// skeleton. A rigid mesh in template space was authored against the base without
// an identity, so it first moves by the same offset as its joint. In fitted
// space it already matches the morphed body. With a socket, the mesh's own
// transform is relative to that socket.
export function attachMesh(figure, mesh, { lod = [0, 1], bone, socket, space = 'template' } = {}, jointShift = null) {
  const levels = [lod].flat();
  if (!mesh?.isMesh) throw new TypeError('Expected a mesh');
  if (!levels.length || levels.some(level => !figure.lod[level])) throw new RangeError('Unknown LOD');
  if (bone && socket) throw new TypeError('Expected a joint or a socket, not both');
  if (socket) {
    figure.socket(socket).add(mesh);
    mesh.userData.contact = false;
  } else if (bone) {
    if (!figure.bones[bone]) throw new RangeError('Unknown joint ' + bone);
    if (!['template', 'fitted'].includes(space)) throw new RangeError('Expected space template or fitted');
    if (space === 'template' && jointShift) {
      mesh.position.add(jointShift(bone));
      mesh.updateMatrix();
    }
    figure.bones[bone].attach(mesh);
    mesh.userData.contact = false;
  } else {
    if (!mesh.isSkinnedMesh) throw new TypeError('A mesh without a joint or socket must be a SkinnedMesh');
    figure.root.add(mesh);
    mesh.bind(figure.skeleton, new Matrix4());
  }
  for (const level of levels) figure.lod[level].push(mesh);
  rememberFigureMember(figure, mesh);
  return mesh;
}

const variants = new WeakMap();
function releaseVariant({ target }) {
  variants.delete(target);
  target.removeEventListener('dispose', releaseVariant);
}

// A strip with two texels turns an interpolated per-vertex metal fraction
// into the stock metalness (blue) and polished clearcoat (red) maps.
// Keep the original material for the other panels sharing its swatch.
function hardware(material, own) {
  const strip = own(new DataTexture(new Uint8Array([0, 0, 0, 255, 255, 0, 255, 255]), 2, 1));
  strip.name = 'Hardware';
  strip.channel = 2;
  strip.minFilter = strip.magFilter = LinearFilter;
  strip.needsUpdate = true;
  const metal = own(material.clone());
  metal.onBeforeCompile = material.onBeforeCompile;
  metal.metalness = 1;
  metal.metalnessMap = strip;
  metal.clearcoat = .81;
  metal.clearcoatMap = strip;
  metal.clearcoatRoughness = .24;
  return metal;
}

// Let a cloth material have a metal twin, made when a piece first needs it.
export function takesHardware(material, own) {
  let metal;
  material.addEventListener('dispose', releaseVariant);
  variants.set(material, () => metal ??= hardware(material, own));
}

// The material for a piece that may carry metal, such as a zip, in its `metalness`.
export function withHardware(geometry, material) {
  const amount = geometry.attributes.metalness, variant = variants.get(material);
  if (!amount || !variant) return material;
  const uv = new Float32Array(2 * amount.count);
  let any = false;
  for (let i = 0; i < amount.count; i++) {
    const metal = amount.getX(i);
    if (metal > 0) any = true;
    uv[2 * i] = .25 + .5 * metal;
    uv[2 * i + 1] = .5;
  }
  if (!any) return material;
  geometry.setAttribute('uv2', new Float32BufferAttribute(uv, 2));
  return variant();
}

/**
 * The same material under another name, for a piece that belongs to a mesh but must not be
 * taken for it. Whatever is set on the first one, now or later, holds for this one too:
 * its values, its shader and when it has to be compiled again.
 */
export const namesake = (material, name) => Object.create(material, {
  name: { value: name, writable: true, enumerable: true },
  // Each lets go of what the renderer keeps for it.
  _listeners: { value: undefined, writable: true },
});

export const isNamesake = material => !Object.hasOwn(material, 'uuid');
