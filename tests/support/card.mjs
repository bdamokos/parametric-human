import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';

// What a graphics card holds of the points of some meshes. Three.js chooses the ranges, and only its
// writes to the buffers are played here. `draw()` returns how many numbers are not the present ones.
export function createCard(meshes) {
  let bound;
  const attributes = WebGLAttributes({
    createBuffer: () => ({}),
    bindBuffer: (_, buffer) => { bound = buffer; },
    bufferData: (_, source) => { bound.values = source.slice(); },
    bufferSubData: (_, offset, source, start = 0, count = source.length) => {
      bound.values.set(source.subarray(start, start + count), offset / source.BYTES_PER_ELEMENT);
    },
  });
  return { draw() {
    let stale = 0;
    for (const mesh of meshes) for (const name of ['position', 'normal']) {
      const attribute = mesh.geometry.attributes[name];
      attributes.update(attribute, 0x8892);
      const { buffer: { values } } = attributes.get(attribute);
      for (let i = 0; i < values.length; i++) if (values[i] !== attribute.array[i]) stale++;
    }
    return stale;
  } };
}
