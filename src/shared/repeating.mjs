import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';

/** A square picture that repeats, smooth from near and far. */
export const repeating = (name, data, size, more) => Object.assign(new DataTexture(data, size, size), {
  name, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter,
  generateMipmaps: true, anisotropy: 4, needsUpdate: true, ...more,
});
