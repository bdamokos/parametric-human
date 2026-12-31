// The joints `hand_half_l` and `hand_half_r` of finished bases, with the skin that they carry.
// build_base.py calls it for each base. A base that has them stays as it is.
//
//   node blender/limbs/wrist.mjs build/female_base.glb build/male_base.glb
//
// Forearm and hand alone fold the skin of a bent wrist to an edge. A joint half-way
// (src/shared/helpers.mjs) keeps it on a round curve.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Bone, BufferAttribute, BufferGeometry, MathUtils, Matrix4, MeshBasicMaterial, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { WRIST_BEND } from '../../src/shared/helpers.mjs';

/** The parts of a file, and ways to read its numbers and to append some. */
export function opened(bytes) {
  const length = bytes.readUInt32LE(12), json = JSON.parse(bytes.subarray(20, 20 + length)), bin = Buffer.from(bytes.subarray(28 + length)), added = [];
  let end = json.buffers[0].byteLength;
  const pad = n => { if (n % 4) { added.push(Buffer.alloc(4 - n % 4)); end += 4 - n % 4; } };
  const append = data => { const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength); json.bufferViews.push({ buffer: 0, byteOffset: end, byteLength: raw.length }); added.push(raw); end += raw.length; pad(raw.length); return json.bufferViews.length - 1; };
  pad(end);
  // Numbers of an accessor in place.
  const read = (id, Type, size) => { const a = json.accessors[id], view = json.bufferViews[a.bufferView]; if (view.byteStride && view.byteStride !== size * Type.BYTES_PER_ELEMENT) throw new Error('Expected numbers side by side'); return new Type(bin.buffer, bin.byteOffset + (view.byteOffset ?? 0) + (a.byteOffset ?? 0), size * a.count); };
  const meta = Object.values(json.scenes[json.scene ?? 0].extras).find(extra => extra?.dataHash);
  return { json, read, append, meta, closed };
  function closed() {
    const data = Buffer.concat([bin.subarray(0, json.buffers[0].byteLength), ...added]), binary = Buffer.alloc(8);
    binary.writeUInt32LE(data.length, 0);
    binary.write('BIN\0', 4);
    meta.dataHash = createHash('sha256').update(binary).update(data).digest('hex');
    json.buffers[0].byteLength = end;
    let text = Buffer.from(JSON.stringify(json));
    text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, ' ')]);
    const head = Buffer.alloc(20);
    head.write('glTF', 0);
    [2, 28 + text.length + data.length, text.length].forEach((v, k) => head.writeUInt32LE(v, 4 + 4 * k));
    head.write('JSON', 16);
    return Buffer.concat([head, text, binary, data]);
  }
}

// Shares of the forearm over the wrist, from 1 where it begins to 0 past the middle. They
// change without a kink, or the inside of a bend would show a dent on both sides of the joint.
const ROUND = .25;
const near = u => u < .5 - ROUND ? 1 - 2 * u : u > .5 + ROUND ? 0 : (.5 + ROUND - u) ** 2 / (2 * ROUND);

/** Skin near the wrist goes with the forearm, a joint half-way and the hand in turn. */
function bendWrists({ json, read, append, meta }) {
  const [skin] = json.skins, names = skin.joints.map(id => json.nodes[id].name), inverse = Float32Array.from(read(skin.inverseBindMatrices, Float32Array, 16)), rows = [...inverse];
  const place = name => new Vector3().setFromMatrixPosition(new Matrix4().fromArray(inverse, 16 * names.indexOf(name)).invert());
  const sides = ['l', 'r'].map(side => {
    const hand = json.nodes[skin.joints[names.indexOf('hand_' + side)]], lower = json.nodes[skin.joints[names.indexOf('lowerarm_' + side)]];
    lower.children.push(json.nodes.push({ name: 'hand_half_' + side, rotation: hand.rotation, scale: hand.scale, translation: hand.translation }) - 1);
    const half = skin.joints.push(json.nodes.length - 1) - 1, from = 16 * names.indexOf('hand_' + side);
    rows.push(...inverse.slice(from, from + 16));
    const start = place('lowerarm_' + side), way = place('hand_' + side).sub(start), length = way.length();
    return { half, hand: names.indexOf('hand_' + side), last: names.indexOf('lowerarm_twist_02_' + side), arm: names.map(name => /^lowerarm_/.test(name) && name.endsWith('_' + side)), start, way: way.divideScalar(length), length };
  });
  skin.inverseBindMatrices = json.accessors.push({ bufferView: append(Float32Array.from(rows)), componentType: 5126, count: rows.length / 16, type: 'MAT4' }) - 1;
  // Shapes of the body that move the hand move the joint with it.
  for (const moved of Object.values(meta.jointOffsets ?? {})) for (const side of 'lr') if (moved['hand_' + side]) moved['hand_half_' + side] = moved['hand_' + side];
  const p = new Vector3(), counts = {};
  for (const mesh of json.meshes.filter(m => /^LOD[01]_body$/.test(m.name))) {
    const { POSITION, JOINTS_0, WEIGHTS_0 } = mesh.primitives[0].attributes, P = read(POSITION, Float32Array, 3), J = read(JOINTS_0, Uint8Array, 4), W = read(WEIGHTS_0, Float32Array, 4);
    let changed = 0, lost = 0;
    for (let i = 0; 4 * i < W.length; i++) for (const { half, hand, last, arm, start, way, length } of sides) {
      const own = [0, 1, 2, 3].map(k => [J[4 * i + k], W[4 * i + k]]).filter(([, w]) => w), of = pick => own.reduce((sum, [j, w]) => sum + (pick(j) ? w : 0), 0);
      const fore = of(j => arm[j]), all = fore + of(j => j === hand);
      if (all < .01) continue;
      const u = MathUtils.clamp((p.fromArray(P, 3 * i).sub(start).dot(way) / length - 1) / (2 * WRIST_BEND) + .5, 0, 1);
      if (u === 0 && fore === all || u === 1 && !fore) continue;
      const next = new Map(own.filter(([j]) => !arm[j] && j !== hand)), give = (j, w) => { if (w > 0) next.set(j, (next.get(j) ?? 0) + w); };
      for (const [j, w] of fore ? own.filter(([j]) => arm[j]) : [[last, 1]]) give(j, all * near(u) * w / (fore || 1));
      give(half, all * (1 - near(u) - near(1 - u)));
      give(hand, all * near(1 - u));
      const kept = [...next].sort((a, b) => b[1] - a[1]), few = kept.slice(0, 4), sum = few.reduce((s, [, w]) => s + w, 0);
      lost = Math.max(lost, 1 - sum);
      for (let k = 0; k < 4; k++) [J[4 * i + k], W[4 * i + k]] = few[k] ? [few[k][0], few[k][1] / sum] : [0, 0];
      changed++;
    }
    counts[mesh.name] = changed + ' points, at most ' + lost.toFixed(3) + ' of a weight left out';
  }
  return counts;
}

/** A body as it lies in the file, on its joints. */
export function bodyOf({ json, read }, name = 'LOD0_body') {
  const { attributes, indices } = json.meshes.find(m => m.name === name).primitives[0], [skin] = json.skins, geometry = new BufferGeometry();
  for (const [name, id, Type, size] of [['position', 'POSITION', Float32Array, 3], ['normal', 'NORMAL', Float32Array, 3], ['skinIndex', 'JOINTS_0', Uint8Array, 4], ['skinWeight', 'WEIGHTS_0', Float32Array, 4]])
    geometry.setAttribute(name, new BufferAttribute(read(attributes[id], Type, size), size));
  geometry.setIndex(new BufferAttribute(read(indices, json.accessors[indices].componentType === 5125 ? Uint32Array : Uint16Array, 1), 1));
  const inverse = read(skin.inverseBindMatrices, Float32Array, 16), mesh = new SkinnedMesh(geometry, new MeshBasicMaterial({ name: 'Human_skin' }));
  mesh.skeleton = new Skeleton(skin.joints.map(id => Object.assign(new Bone(), { name: json.nodes[id].name })), skin.joints.map((_, k) => new Matrix4().fromArray(inverse, 16 * k)));
  return mesh;
}

/** The bytes of a base with a joint in each wrist. */
export function withWristJoints(bytes, log = () => {}) {
  const base = opened(bytes);
  if (base.json.nodes.some(({ name }) => name === 'hand_half_l')) return bytes;
  log(bendWrists(base));
  return base.closed();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file), out = withWristJoints(bytes, counts => console.log(basename(file), counts));
  if (out !== bytes) writeFileSync(file, out);
  console.log(basename(file), out === bytes ? 'has these joints already' : 'grows by ' + (out.length - bytes.length) + ' bytes');
}
