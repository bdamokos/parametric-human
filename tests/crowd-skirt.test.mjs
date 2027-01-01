// A skirt over bent knees in a crowd: it covers them on the double as well.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { bakePerson, crowdLevels } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { decodeBlocks } from '../src/crowd/atlas.mjs';
import { createRays } from '../src/crowd/rays.mjs';
import { gather } from '../src/crowd/soup.mjs';

const file = join(process.env.HUMAN_BASES ?? '', 'female_base.glb'), step = .01, both = (name, v) => ({ [name + '_l']: v, [name + '_r']: v });
const squat = { surfaceY: 0, joints: { spine: { lean: 32 }, ...both('shoulder', { raise: 95, abduct: 6 }), ...both('elbow', { flex: 15 }), ...both('hip', { raise: 102, abduct: 12 }), ...both('knee', { flex: 128 }), ...both('ankle', { flex: -26 }) } };
// Up, and down in the second half.
const clip = { duration: 2, frames: 2, pose: (human, t) => human.setPose(t < 1 ? { surfaceY: 0 } : squat) };

// The double's points in the last frame of a clip.
function placed({ position: P, joints: J, weights: W }, { data, frames }) {
  const from = data.length / frames * (frames - 1), out = new Float32Array(P.length);
  for (let v = 0; v < P.length / 3; v++) for (let k = 0; k < 4; k++) {
    const w = W[4 * v + k] / 255, m = from + 12 * J[4 * v + k];
    for (let r = 0; r < 3; r++) out[3 * v + r] += w * (data[m + 4 * r] * P[3 * v] + data[m + 4 * r + 1] * P[3 * v + 1] + data[m + 4 * r + 2] * P[3 * v + 2] + data[m + 4 * r + 3]);
  }
  return out;
}

// Fails when the lighter mesh is made from how the skirt hangs alone: its front
// is flat there, and the knees come through it. A double draws what is covered
// up to six centimetres farther away.
test('the knees stay under a narrow skirt on the double of a figure that squats', { skip: !existsSync(file) }, async t => {
  const human = assembleHuman(await loadHuman(file), { wardrobe: ['basic_top', { id: 'pencil_skirt', color: '#1040ff' }, 'penny_loafer'] });
  t.after(() => human.dispose());
  const person = bakePerson(human, { levels: [{ ...crowdLevels[0], texels: 512, samples: 1 }], clips: { squat: clip } }), { index, uv, texels, color: [blocks], surface, ...level } = person.levels[0];
  human.setPose(squat);
  human.root.updateMatrixWorld(true);
  const soup = gather(human, human.lod[0]), full = createRays(soup), skirt = soup.parts.map(({ name }) => /^Garment_bottom/.test(name)), hips = human.bones.pelvis.matrixWorld.elements, position = placed(level, person.clips.squat), double = createRays({ position, index }), image = decodeBlocks(blocks, texels, 3);
  const mixed = ({ triangle, u, v }, of) => (1 - u - v) * of(index[3 * triangle]) + u * of(index[3 * triangle + 1]) + v * of(index[3 * triangle + 2]);
  const blue = hit => { const [x, y] = [0, 1].map(k => Math.min(texels - 1, Math.floor(mixed(hit, v => uv[2 * v + k]) / 65535 * texels))), at = 4 * (y * texels + x); return image[at + 2] > 1.5 * image[at]; };
  let bare = 0, lap = 0;
  for (const turn of [-30, 0, 30]) {
    const s = Math.sin(turn * Math.PI / 180), c = Math.cos(turn * Math.PI / 180), faces = k => { const [a, b, d] = [0, 1, 2].map(i => 3 * index[3 * k + i]), [ux, uy, uz, vx, vy, vz] = [b, d].flatMap(e => [0, 1, 2].map(r => position[e + r] - position[a + r])); return (uy * vz - uz * vy) * s + (ux * vy - uy * vx) * c > 0; };
    const sees = (x, y) => {
      const from = [hips[12] + x * c + 2 * s, y, hips[14] - x * s + 2 * c], hit = full.cast(...from, -s, 0, -c, 3);
      if (!hit || !skirt[soup.part[hit.triangle]]) return null;
      let first = null, least = Infinity;
      for (const past = new Set(); past.size < 8;) {
        const next = double.cast(...from, -s, 0, -c, 3, k => !past.has(k) && faces(k));
        if (!next) break;
        past.add(next.triangle);
        const depth = next.t + .06 * mixed(next, v => surface[4 * v + 3]) / 255;
        if (depth < least) { least = depth; first = { ...next }; }
      }
      return !!first && blue(first);
    };
    const rows = Array.from({ length: 50 }, (_, j) => Array.from({ length: 61 }, (_, i) => sees((i - 30) * step, .2 + j * step)));
    // The hem of a double may run a little differently: only what lies inside counts.
    const near = [-3, 0, 3];
    for (let j = 3; j < 47; j++) for (let i = 3; i < 58; i++) if (near.every(dy => near.every(dx => rows[j + dy][i + dx] !== null))) { lap++; bare += !rows[j][i]; }
  }
  t.diagnostic(`${bare} of ${lap} cm2 bare`);
  assert.ok(lap > 1000, `the skirt is in view: ${lap} cm2`);
  assert.ok(bare <= 3, `${bare} of ${lap} cm2 of the skirt show what is under it`);
});
