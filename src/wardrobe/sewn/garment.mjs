// Clothes sewn from flat patterns and simulated once on the body, at build
// time. The file holds the cloth as it hangs on a standing figure, in the bind
// pose. A few steps then move it with the joints.
import { BufferAttribute, BufferGeometry, Color } from 'three';
import { contract } from '../../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../../garment.mjs';
import { motionStates } from '../../shared/cloth.mjs';
import { waist } from '../patterns.mjs';
import { textile } from '../textiles.mjs';
import { refit } from './refit.mjs';
import { comeToRest } from './rest.mjs';
import { steps } from './steps.mjs';

const views = { f32: Float32Array, u32: Uint32Array, u16: Uint16Array, i16: Int16Array, u8: Uint8Array, i8: Int8Array };

// A length, a header in JSON, then the arrays it lists.
export function readSewn(buffer) {
  const size = new DataView(buffer).getUint32(0, true), header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))), arrays = {};
  for (const [name, { type, size: width, count, at }] of Object.entries(header.arrays)) arrays[name] = new views[type](buffer, 4 + size + at, width * count);
  return { header, arrays };
}

// Files by kind and base, for example shirt-female.
const files = new Map();
export function provideSewn(buffer) {
  const file = readSewn(buffer);
  files.set(file.header.kind + '-' + file.header.family, file);
  return file;
}

// The file lists its joints by name. Here they get the numbers of this figure,
// which may have more joints in another order.
function join({ header, arrays }, { bones }) {
  const numbers = new Map(bones.map((bone, i) => [bone.name, i])), to = header.joints.map(name => {
    if (!numbers.has(name)) throw new Error('The sewn ' + header.kind + ' follows the joint ' + name + ', which this figure does not have');
    return numbers.get(name);
  });
  const stand = new Float32Array(12 * bones.length);
  to.forEach((joint, i) => stand.set(arrays.steps_stand.subarray(12 * i, 12 * i + 12), 12 * joint));
  return { ...arrays, skinIndex: arrays.skinIndex.map(i => to[i]), steps_stand: stand };
}

// For each point of the body, how far it lies inside the garment, measured
// along the cloth above it from the nearest opening. A sleeve is looked into
// from its end, so there the skin goes on for longer.
function covered(points, normals, { position, inset }, cloth, sleeve) {
  const size = .02, cells = new Map(), key = (x, y, z) => (x + 512) + 1024 * (y + 512) + 1048576 * (z + 512), at = v => Math.floor(v / size);
  for (let i = 0; i < cloth; i++) {
    const k = key(at(position[3 * i]), at(position[3 * i + 1]), at(position[3 * i + 2]));
    if (cells.has(k)) cells.get(k).push(i);
    else cells.set(k, [i]);
  }
  return Float32Array.from({ length: points.length / 3 }, (_, i) => {
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
    let best = -1, distance = .055 ** 2;
    for (let ring = 0; ring < 4 && (best < 0 || (ring - 1) * size < Math.sqrt(distance)); ring++) for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) for (let c = -ring; c <= ring; c++) {
      if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== ring) continue;
      for (const j of cells.get(key(at(x) + a, at(y) + b, at(z) + c)) ?? []) {
        const dx = position[3 * j] - x, dy = position[3 * j + 1] - y, dz = position[3 * j + 2] - z, d = dx * dx + dy * dy + dz * dz;
        // Only cloth on the outer side of the skin covers it.
        if (d < distance && dx * normals[3 * i] + dy * normals[3 * i + 1] + dz * normals[3 * i + 2] > -.1 * Math.sqrt(d)) [best, distance] = [j, d];
      }
    }
    return best < 0 ? 0 : Math.min(inset[3 * best], inset[3 * best + 1] - sleeve, inset[3 * best + 2]);
  });
}

export function sewn({ kind, weave, color, long = false }) {
  return {
    slots: ['top'],
    install({ figure, options, own }) {
      const file = files.get(kind + '-' + figure.meta.family);
      if (!file) throw new Error('No sewn ' + kind + ' for ' + figure.meta.family + '. Load its file with provideSewn first');
      const { header } = file, arrays = refit(figure, { header, arrays: join(file, figure.skeleton) }), dye = new Color(options.color ?? color), edge = dye.clone().multiplyScalar(.7);
      const geometry = own(new BufferGeometry()), count = arrays.position.length / 3, colors = new Float32Array(3 * count);
      for (let i = 0; i < count; i++) dye.toArray(colors, 3 * i);
      for (const part of header.parts) {
        const tint = part.dye ? new Color(...part.dye) : part.name === 'stitch' ? edge : null;
        if (tint) for (let k = part.start; k < part.start + part.count; k++) tint.toArray(colors, 3 * arrays.index[k]);
      }
      geometry.setIndex(new BufferAttribute(arrays.index, 1));
      for (const [name, array, size] of [['position', arrays.position.slice(), 3], ['normal', arrays.normal.slice(), 3], ['uv', arrays.uv, 2], ['color', colors, 3], ['skinIndex', arrays.skinIndex, 4], ['skinWeight', arrays.skinWeight, 4]]) {
        geometry.setAttribute(name, new BufferAttribute(array, size));
      }
      const mesh = bindGarment(figure, geometry, textile('top', own, !figure.atLeast('cloth', 'woven'), weave), { lod: [0, 1] });
      const cloth = header.parts[0], drawn = 1 + arrays.index.subarray(cloth.start, cloth.start + cloth.count).reduce((a, b) => Math.max(a, b), 0), restore = [];
      for (const level of [0, 1]) {
        const body = figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);
        const depth = covered(fittedPositions(body), body.geometry.attributes.normal.array, arrays, drawn, long ? .045 : .075);
        restore.push(hideCovered(body, i => depth[i] > .03, { tuck: i => Math.min(.012, .3 * depth[i]) }));
      }
      const garment = { mesh, header, arrays, rest: arrays.position, restNormal: arrays.normal, long, cloth: drawn };
      const motion = steps(figure, garment);
      mesh.userData.sewn = true;
      const { position, normal } = geometry.attributes, state = motionStates.get(figure);
      let settle, posed;
      function comeDown() {
        (settle ??= comeToRest(figure, garment, waist(figure)))();
        position.needsUpdate = normal.needsUpdate = true;
      }
      // Runs when the arms are in place. In motion the trousers still move
      // after that, and the cloth comes to rest on them at the end of the step.
      function hang() {
        position.array.set(garment.rest);
        normal.array.set(garment.restNormal);
        motion.pose();
        posed ??= [position, normal].map(({ array }) => new Float32Array(array.length));
        posed[0].set(position.array);
        posed[1].set(normal.array);
        if (!state.owner) comeDown();
      }
      state.swing = () => {
        position.array.set(posed[0]);
        normal.array.set(posed[1]);
        comeDown();
      };
      figure.sewn = { garment };
      return {
        drape() {},
        sleeves: { hang, release() {} },
        dispose() {
          for (const undo of restore.reverse()) undo();
        },
      };
    },
  };
}
