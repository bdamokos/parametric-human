// Step hair physics on dressed figures through head turns, tilts, a nod and a
// twist of the shoulders, and freeze every frame for style-render.py.
//   node scripts/studio/hair-motion-demo.mjs <out> [pattern] [looks] [rate] [family]
// Frames are named motion-<look>-<nnn> at `rate` frames a second (default 24).
// `looks` lists look ids separated by commas. The motion is deterministic, so a
// pattern can render the clip in batches.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MathUtils, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createHairPhysics } from 'parametric-human/solvers';
import { freeze } from './freeze.mjs';

const [, , out, pattern = '.', list = 'long,hoodie,backpack', fps = '24', family = 'female'] = process.argv;
if (!out) throw new Error('Usage: hair-motion-demo.mjs <out> [pattern] [looks] [rate] [family]');
mkdirSync(out, { recursive: true });
const select = new RegExp(pattern), rate = Number(fps);
if (!['female', 'male'].includes(family)) throw new Error('Expected female or male');
const base = await loadHuman(join(process.env.HUMAN_BASES ?? 'build', family + '_base.glb'));

// Keys are [seconds, head yaw, head tilt, head pitch, spine twist] in degrees,
// eased from one to the next: a turn each way, a tilt to each shoulder, a nod
// and a twist, then time to settle.
const keys = [
  [0, 0, 0, 0, 0], [.2, 0, 0, 0, 0], [.7, 50, 0, 4, 0], [1.1, 50, 0, 4, 0], [1.6, -45, 0, 0, 0], [2, -45, 0, 0, 0], [2.4, 0, 16, 0, 0],
  [2.8, 0, -16, 0, 0], [3.2, 0, 0, 20, 0], [3.6, 0, 0, 0, 0], [4, 0, 0, 0, 24], [4.4, 0, 0, 0, -18], [4.8, 0, 0, 0, 0], [5.8, 0, 0, 0, 0],
];
function pose(t) {
  const k = Math.max(1, keys.findIndex(key => key[0] >= t)), [start, ...a] = keys[k - 1], [end, ...b] = keys.at(k < 0 ? -1 : k);
  const [yaw, tilt, pitch, twist] = a.map((value, i) => MathUtils.lerp(value, b[i], MathUtils.smootherstep(t, start, end)));
  const arm = { abduct: 12 }, elbow = { flex: 7 };
  return { surfaceY: 0, joints: { shoulder_l: arm, shoulder_r: arm, elbow_l: elbow, elbow_r: elbow, head: { yaw, tilt, pitch }, spine: { twist } } };
}

// Hairstyle, outfit and the side the camera stands on, in degrees from the front.
const tee = [{ id: 'basic_top', color: '#e4dfd3' }, 'jeans'];
const looks = {
  long: { hair: { id: 'long', color: '#4a3023' }, az: 146, wardrobe: tee },
  ponytail: { hair: { id: 'ponytail', color: '#33261f' }, az: 118, wardrobe: tee },
  braid: { hair: { id: 'braid', color: '#8b6a45' }, az: 152, wardrobe: tee },
  afro: { hair: { id: 'afro', color: '#2a1f1a' }, az: 40, wardrobe: tee },
  blazer: { hair: { id: 'ponytail', color: '#33261f' }, az: 150,
    wardrobe: [{ id: 'oxford_shirt', color: '#f1ebdd' }, { id: 'blazer', color: '#3e5367', trim: '#2c4052' }, 'pleated_trousers'] },
  hoodie: { hair: { id: 'long', color: '#6b4a30' }, az: 160, wardrobe: [{ id: 'hoodie', color: '#7d8c6a' }, 'jeans'] },
  backpack: { hair: { id: 'long_straight', color: '#2a211d' }, az: 125, wardrobe: tee, accessories: ['backpack'] },
  field: { hair: { id: 'ponytail', color: '#663f2c' }, az: 150,
    wardrobe: ['field_jacket', 'cargo_pants', 'hiking_boot'] },
  scarf: { hair: { id: 'shoulder_layers', color: '#34241c' }, az: 40,
    wardrobe: ['basic_top', 'jeans'], accessories: ['knit_scarf'] },
  crossbody: { hair: { id: 'shoulder_layers', color: '#694632' }, az: 24,
    wardrobe: ['basic_top', 'jeans'], accessories: [{ id: 'crossbody_bag', side: 'r' }] },
  headphones: { hair: { id: 'shoulder_layers', color: '#785737' }, az: 65,
    wardrobe: ['basic_top', 'jeans'], accessories: ['headphones_everyday'] },
  implant: { hair: { id: 'lob', color: '#79502e' }, az: 96,
    wardrobe: ['basic_top', 'jeans'], accessories: [{ id: 'cochlear_implant', socket: 'ear_l' }] },
};
for (const id of list.split(',')) {
  const { az, ...recipe } = looks[id];
  const frames = Math.round(keys.at(-1)[0] * rate);
  const names = Array.from({ length: frames }, (_, i) => 'motion-' + id + '-' + String(i).padStart(3, '0'));
  const last = names.findLastIndex(name => select.test(name));
  if (last < 0) continue;
  const h = assembleHuman(base, { quality: 'standard', irisHex: '#70958a', skinHex: '#c28e72', pose: pose(0), ...recipe });
  const physics = createHairPhysics(h);
  physics.settle();
  const eyes = h.bones.eye_l.getWorldPosition(new Vector3()).lerp(h.bones.eye_r.getWorldPosition(new Vector3()), .5);
  const centre = eyes.add(new Vector3(0, -.2, -.05)).toArray();
  // Several physics steps a frame, so a low frame rate shows the same motion.
  const per = Math.max(1, Math.round(60 / rate));
  for (const [i, name] of names.slice(0, last + 1).entries()) {
    for (let k = 1; i > 0 && k <= per; k++) {
      h.setPose(pose((i - 1 + k / per) / rate));
      physics.step(1 / (rate * per));
    }
    if (select.test(name)) freeze(out, name, h, { el: 8, height: .75, width: 640, pixels: 720, centre, az });
  }
  physics.dispose();
  h.dispose();
}
