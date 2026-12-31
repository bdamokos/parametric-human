// The front of a simulated shirt on somebody seated: between a trunk that leans and the
// lap, and its buttons over a gap between the thighs.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { parseGLB } from 'parametric-human/node';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { release } from './support/release.mjs';
import { insideOut, placed } from './support/showing.mjs';

enableSeatedFolds();
enableWardrobeStyling();
const families = ['female', 'male'], file = family => join(process.env.HUMAN_BASES ?? '', family + '_base.glb');
const options = { skip: !(process.env.HUMAN_BASES && families.every(family => existsSync(file(family)))) && 'needs the human bases' };
const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });

const dress = async family => {
  const human = assembleHuman(await parseGLB(await readFile(file(family))), { family, level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'derby'] });
  release(human);
  return human;
};
// The buttons of the shirt: pieces of its mesh with some seventy stitches.
function buttons({ index, attributes: { position } }) {
  const up = Int32Array.from({ length: position.count }, (_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, ids = index.array;
  for (let k = 0; k < ids.length; k += 3) { up[root(ids[k + 1])] = root(ids[k]); up[root(ids[k + 2])] = root(ids[k]); }
  const far = (a, b) => Math.hypot(...[0, 1, 2].map(k => position.array[3 * a + k] - position.array[3 * b + k]));
  return [...Map.groupBy(new Set(ids), root).values()].filter(piece => piece.length > 20 && piece.every(i => far(i, piece[0]) < .016));
}

// Between spread thighs the cloth is drawn wide, and the buttons used to be with it.
test('the buttons of the shirt keep their shape', options, async t => {
  const wide = { seat: true, surfaceY: .45, joints: { hip_l: { raise: 80, abduct: 10 }, knee_l: { flex: 85 }, hip_r: { raise: 85, abduct: 25, twist: 60 }, knee_r: { flex: 95 }, ...both('elbow', { flex: 45 }) } };
  for (const family of families) {
    const human = await dress(family), cloth = human.lod[0].find(mesh => mesh.userData.sewn), pieces = buttons(cloth.geometry), spans = [], size = points => pieces.map(([first, ...others]) => others.map(i => Math.hypot(...[0, 1, 2].map(a => points[3 * i + a] - points[3 * first + a]))));
    assert.ok(pieces.length > 6, `${pieces.length} buttons`);
    const cut = size(cloth.geometry.attributes.position.array.slice());
    for (const pose of [wide, { ...wide, joints: { ...wide.joints, spine: { lean: 25 } } }, { joints: { ...both('shoulder', { raise: 30 }), ...both('elbow', { flex: 120 }) } }]) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      spans.push(Math.max(...size(placed(cloth)).flatMap((list, n) => list.map((d, k) => Math.abs(d - cut[n][k])))));
    }
    t.diagnostic(`${family}: ${spans.map(v => (1000 * v).toFixed(2) + ' mm').join(', ')}`);
    assert.ok(Math.max(...spans) < .0005, `${family}: a button is stretched by ${(1000 * Math.max(...spans)).toFixed(1)} mm`);
  }
});

// The trunk used to push the front down through the thighs, and it came out again in the
// wrong order: 16 to 158 cm2 of it. The inside of the hem over a gap between the thighs may show.
test('the front of the shirt does not turn its inside out as the trunk comes down on the lap', options, async t => {
  const lean = (raise, by) => ({ seat: true, surfaceY: .45, joints: { ...both('hip', { raise, abduct: 7 }), ...both('knee', { flex: raise + 2 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }), spine: { lean: by } } });
  for (const family of families) {
    const human = await dress(family), cloth = human.lod[0].find(mesh => mesh.userData.sewn), rest = cloth.geometry.attributes.position.array.slice(), hips = human.bones.pelvis.getWorldPosition(new Vector3()).y, areas = {};
    for (const [name, pose] of Object.entries({ upright: lean(88, 0), leaning: lean(88, 30), 'knees up': lean(105, 0), 'knees up, leaning': lean(105, 20) })) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      areas[name] = insideOut(cloth, human.lod[0].filter(mesh => mesh.visible), 25, i => rest[3 * i + 2] > 0 && Math.abs(rest[3 * i]) < .2 && Math.abs(rest[3 * i + 1] - hips) < .3);
      t.diagnostic(`${family} ${name}: ${areas[name].toFixed(1)} cm2`);
    }
    for (const [name, area] of Object.entries(areas)) assert.ok(area < 5, `${family} ${name}: ${area.toFixed(1)} cm2 of the inside shows`);
  }
});
