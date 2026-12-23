// The plain numbers behind textures and attributes, for exporters.
import { ClampToEdgeWrapping, DataUtils, HalfFloatType, MirroredRepeatWrapping, SRGBColorSpace } from 'three';

const wraps = { [ClampToEdgeWrapping]: 'clamp', [MirroredRepeatWrapping]: 'mirror' };
const layouts = { 1: 'r', 2: 'rg', 4: 'rgba' };

// Row 0 of the result is at v = 0, whichever way the source was stored.
export function readTexture(map) {
  const { image, name } = map;
  let { data, width, height } = image ?? {};
  if (!data) {
    if (!image) throw new TypeError(`Texture ${name || map.uuid} has no image yet`);
    // A browser holds decoded images rather than arrays. A canvas reads them.
    width ??= image?.naturalWidth;
    height ??= image?.naturalHeight;
    const canvas = width && globalThis.OffscreenCanvas && new OffscreenCanvas(width, height);
    if (!canvas) throw new TypeError('Cannot read the pixels of texture ' + (name || map.uuid));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    ({ data } = context.getImageData(0, 0, width, height));
  }
  const size = data.length / (width * height), row = width * size;
  if (!layouts[size]) throw new TypeError('Unsupported layout of texture ' + (name || map.uuid));
  let pixels = map.type === HalfFloatType ? Float32Array.from(data, DataUtils.fromHalfFloat)
    : data instanceof Float32Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length);
  if (map.flipY) {
    const source = pixels;
    pixels = new source.constructor(source.length);
    for (let y = 0; y < height; y++) pixels.set(source.subarray(row * y, row * (y + 1)), row * (height - 1 - y));
  }
  return { name, width, height, channels: layouts[size], color_space: map.colorSpace === SRGBColorSpace ? 'srgb' : 'linear',
    wrap: [map.wrapS, map.wrapT].map(mode => wraps[mode] ?? 'repeat'), data: pixels };
}

// Attribute values as the shader reads them: normalised integers and
// interleaved buffers come out as plain floats.
export function floats(attribute) {
  const { array, count, itemSize } = attribute;
  if (array instanceof Float32Array && !attribute.isInterleavedBufferAttribute) return array.slice(0, count * itemSize);
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) for (let j = 0; j < itemSize; j++) out[i * itemSize + j] = attribute.getComponent(i, j);
  return out;
}
