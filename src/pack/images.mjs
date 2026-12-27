// Images of a base: smaller, and in another format.
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { PackError, wrong } from './config.mjs';

const missing = (name, why) => () => { throw new PackError(why + ' needs the package ' + name + '. Install it with: npm install --save-dev ' + name, 2); };
export const loadSharp = async () => (await import('sharp').catch(missing('sharp', 'Writing WebP images'))).default;
export const loadMeshopt = async () => {
  const { MeshoptEncoder: encoder, MeshoptDecoder: decoder } = await import('meshoptimizer').catch(missing('meshoptimizer', '"compress": "meshopt"'));
  await Promise.all([encoder.ready, decoder.ready]);
  return { encoder, decoder };
};
export async function loadEncoder(path) {
  const module = await import(pathToFileURL(path).href).catch(error => { throw wrong('Cannot load the encoder ' + path + ': ' + error.message); });
  if (typeof module.default !== 'function') throw wrong('Expected a function as the default export of ' + path);
  return module.default;
}

/** What an image is for: the first texture slot that shows it says so. */
export const useOf = key => /^(baseColor|emissive|specularColor|sheenColor)Texture$/.test(key) ? 'color' : /normalTexture$/i.test(key) ? 'normal' : 'data';

const linear = Float64Array.from({ length: 256 }, (_, i) => i / 255 <= .04045 ? i / 255 / 12.92 : ((i / 255 + .055) / 1.055) ** 2.4);
const coded = v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055));

// Half the size. Colour is averaged as light and by its opacity, so that hair
// keeps no dark rim. Normals are averaged as directions of length one.
function half({ width, height, data }, use) {
  const w = width / 2, h = height / 2, out = new Uint8Array(4 * w * h), sum = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = 4 * (2 * y * width + 2 * x), four = [at, at + 4, at + 4 * width, at + 4 * width + 4], to = 4 * (y * w + x);
    const alpha = data[four[0] + 3] + data[four[1] + 3] + data[four[2] + 3] + data[four[3] + 3];
    sum.fill(0);
    for (const i of four) {
      const share = use === 'color' && alpha ? data[i + 3] / alpha : .25;
      for (let k = 0; k < 3; k++) sum[k] += share * (use === 'color' ? linear[data[i + k]] : use === 'normal' ? data[i + k] / 127.5 - 1 : data[i + k]);
    }
    const length = use === 'normal' && (Math.hypot(...sum) || 1);
    for (let k = 0; k < 3; k++) out[to + k] = use === 'color' ? coded(sum[k]) : use === 'normal' ? Math.round(127.5 * (sum[k] / length + 1)) : Math.round(sum[k]);
    out[to + 3] = Math.round(alpha / 4);
  }
  return { width: w, height: h, data: out };
}
/** Halve an image until no side is longer than `size`. */
export function shrink(image, use, size = Infinity) {
  while (Math.max(image.width, image.height) > size && image.width % 2 === 0 && image.height % 2 === 0) image = half(image, use);
  return image;
}
export const readPNG = bytes => {
  const { width, height, data } = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return { width, height, data };
};

function writePNG({ width, height, data }) {
  let solid = true;
  for (let i = 3; i < data.length && solid; i += 4) solid = data[i] === 255;
  const image = new PNG({ width, height });
  image.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return PNG.sync.write(image, { colorType: solid ? 2 : 6, inputHasAlpha: true, deflateLevel: 9 });
}

const ktx2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
/** Width and height from the head of a KTX2 file, or nothing if it is none. */
export function sizeOfKTX2(bytes) {
  if (!ktx2.every((v, i) => bytes[i] === v)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(20, true), height: view.getUint32(24, true) };
}

/**
 * One image as its target wants it. `original` is `{ name, mimeType, bytes }`.
 * An image that is right already keeps its bytes.
 */
export async function convert(original, use, { size, format, quality }, { sharp, encoder }) {
  if (original.mimeType !== 'image/png') throw new PackError('Expected PNG images in a base, but ' + original.name + ' is ' + original.mimeType);
  const full = readPNG(original.bytes), image = shrink(full, use, size), done = (mimeType, bytes) => ({ mimeType, bytes, image });
  if (!format || format === 'png') return done('image/png', image === full ? original.bytes : writePNG(image));
  const { width, height, data } = image;
  if (format === 'webp') {
    const options = quality === 'lossless' ? { lossless: true, exact: true, effort: 5 } : { quality, alphaQuality: 100, smartSubsample: true, exact: true, effort: 5 };
    return done('image/webp', await sharp(data, { raw: { width, height, channels: 4 } }).webp(options).toBuffer());
  }
  const { mimeType, bytes } = await encoder({ name: original.name, width, height, channels: 'rgba', data, use }) ?? {}, made = mimeType === 'image/ktx2' && bytes?.length > 48 && sizeOfKTX2(bytes);
  if (made?.width !== width || made.height !== height) throw new PackError('The encoder gave no KTX2 image of ' + width + ' × ' + height + ' pixels for ' + original.name);
  return done(mimeType, new Uint8Array(bytes));
}
