// Store described figures in one folder that a renderer can read in any order:
//   figure.json     frames, meshes, materials and where each buffer starts
//   figure.bin      little-endian buffers, each distinct one stored once
//   textures/       PNG for 8-bit images, raw floats for the rest
// Row 0 of a texture lies at v = 0, so a PNG shows it with v pointing up.
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { figureFormat } from '../export.mjs';

const kinds = new Map([[Float32Array, 'f4'], [Uint32Array, 'u4']]);
const digest = data => createHash('sha256').update(data).digest('hex').slice(0, 32);
const bytes = ({ buffer, byteOffset, byteLength }) => new Uint8Array(buffer, byteOffset, byteLength);

function png({ width, height, channels, data }) {
  const image = new PNG({ width, height }), size = channels.length;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((height - 1 - y) * width + x) * size, to = 4 * (y * width + x);
    // Spread one or two channels the way a shader reads them.
    for (let c = 0; c < 4; c++) image.data[to + c] = c < size ? data[from + c] : c === 3 ? 255 : 0;
  }
  return PNG.sync.write(image, { deflateLevel: 4, filterType: 0 });
}

/**
 * Write one description, or several as the frames of an animation. Pass a
 * generator to pose, describe and store one frame at a time:
 *
 *   writeFigure(folder, function* () {
 *     for (const pose of poses) { human.setPose(pose); yield describeFigure(human); }
 *   }());
 *
 * Frames share everything that did not change. Returns the stored JSON.
 */
export function writeFigure(folder, descriptions) {
  const frames = descriptions[Symbol.iterator] ? descriptions : [descriptions];
  mkdirSync(join(folder, 'textures'), { recursive: true });
  const file = openSync(join(folder, 'figure.bin'), 'w');
  const buffers = new Map(), images = new Map();
  const out = { format: figureFormat.name, version: figureFormat.version, unit: 'metre', up: 'y', front: 'z',
    frames: [], meshes: [], materials: [], textures: [] };
  let end = 0;

  // The JSON keeps { type, offset, count }, with `count` numbers from `offset` bytes.
  function store(array) {
    const type = kinds.get(array.constructor);
    if (!type) throw new TypeError('Cannot store a ' + array.constructor.name);
    const id = type + digest(bytes(array));
    if (!buffers.has(id)) {
      writeSync(file, bytes(array));
      buffers.set(id, { type, offset: end, count: array.length });
      end += array.byteLength;
    }
    return buffers.get(id);
  }
  const packed = value => ArrayBuffer.isView(value) ? store(value)
    : Array.isArray(value) ? value.map(packed)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, packed(v)])) : value;
  // Keep one copy of equal entries, whichever object they came from.
  function unique(list, entry) {
    const text = JSON.stringify(entry), index = list.known?.get(text);
    if (index !== undefined) return index;
    if (!list.known) Object.defineProperty(list, 'known', { value: new Map() });
    list.known.set(text, list.length);
    return list.push(entry) - 1;
  }
  function texture({ data, ...rest }) {
    const id = digest(bytes(data)) + '-' + rest.width, flat = data instanceof Float32Array;
    const path = 'textures/' + id + (flat ? '.f32' : '.png');
    if (!images.has(path)) {
      images.set(path, true);
      writeFileSync(join(folder, path), flat ? bytes(data) : png({ ...rest, data }));
    }
    return unique(out.textures, { ...rest, path });
  }

  try {
    for (const { format, version, name, bounds, joints, level, meshes, materials, textures, skipped } of frames) {
      if (format !== figureFormat.name || version !== figureFormat.version) throw new TypeError('Expected a description from describeFigure');
      const image = textures.map(texture);
      const place = value => !value || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value) ? value
        : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'texture' ? image[v] : place(v)]));
      const material = materials.map(m => unique(out.materials, place(m)));
      const frame = { name, level, bounds, joints, skipped, meshes: [] };
      // What moves goes to the frame, what stays is stored with the mesh.
      for (const { position, normal, color, strands, ...rest } of meshes) {
        const mesh = unique(out.meshes, packed(place({ ...rest, material: material[rest.material] })));
        frame.meshes.push(packed({ mesh, position, normal, color, strands }));
      }
      out.frames.push(frame);
    }
  } finally {
    closeSync(file);
  }
  writeFileSync(join(folder, 'figure.json'), JSON.stringify(out));
  return out;
}
