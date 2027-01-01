// What clothes look like in short: a digest of every point and normal to the last bit.
import { createHash } from 'node:crypto';
import { assembleHuman } from '../../src/index.mjs';
import { syntheticHuman } from './synthetic.mjs';

export function digest(human) {
  const sum = createHash('sha256');
  for (const { geometry: { attributes: { position, normal } } } of new Set(human.lod.flat())) for (const { array } of [position, normal].filter(Boolean)) sum.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return sum.digest('hex');
}

// A test figure in a skirt and a shirt that raises an arm and a knee.
export function clothDigest() {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pleated_skirt', 'oxford_shirt'], hair: null });
  human.setPose({ joints: { shoulder_l: { raise: 100, abduct: 20 }, elbow_l: { flex: 40 }, hip_r: { raise: 80 }, knee_r: { flex: 80 } } });
  const sum = digest(human);
  human.dispose();
  return sum;
}
