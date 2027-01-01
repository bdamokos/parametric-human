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
    const human = await dress(family), cloth = human.lod[0].find(mesh => mesh.userData.sewn), pieces = buttons(cloth.geometry), spans = [], lifts = [], size = points => pieces.map(([first, ...others]) => others.map(i => Math.hypot(...[0, 1, 2].map(a => points[3 * i + a] - points[3 * first + a]))));
    assert.ok(pieces.length > 6, `${pieces.length} buttons`);
    const rest = cloth.geometry.attributes.position.array.slice(), cut = size(rest);
    // How far the middle of each button is from the stitch it lies over.
    const own = new Set(pieces.flat()), middle = (points, piece) => [0, 1, 2].map(a => piece.reduce((sum, i) => sum + points[3 * i + a], 0) / piece.length), off = (points, piece, i) => Math.hypot(...middle(points, piece).map((v, a) => v - points[3 * i + a]));
    const under = pieces.map(piece => { let best = 0, near = Infinity; for (let i = 0; i < rest.length / 3; i++) if (!own.has(i)) { const far = off(rest, piece, i); if (far < near) [near, best] = [far, i]; } return best; });
    for (const pose of [wide, { ...wide, joints: { ...wide.joints, spine: { lean: 25 } } }, { joints: { ...both('shoulder', { raise: 30 }), ...both('elbow', { flex: 120 }) } }]) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      const now = placed(cloth);
      lifts.push(Math.max(...pieces.map((piece, n) => Math.abs(off(now, piece, under[n]) - off(rest, piece, under[n])))));
      spans.push(Math.max(...size(now).flatMap((list, n) => list.map((d, k) => Math.abs(d - cut[n][k])))));
    }
    t.diagnostic(`${family}: stretched ${spans.map(v => (1000 * v).toFixed(2) + ' mm').join(', ')}, off the cloth ${lifts.map(v => (1000 * v).toFixed(2) + ' mm').join(', ')}`);
    assert.ok(Math.max(...lifts) < .003, `${family}: a button leaves its place on the cloth by ${(1000 * Math.max(...lifts)).toFixed(1)} mm`);
    assert.ok(Math.max(...spans) < .0005, `${family}: a button is stretched by ${(1000 * Math.max(...spans)).toFixed(1)} mm`);
  }
});

// The trunk used to push the front down through the thighs, and it came out again in the
// wrong order: 16 to 158 cm2 of it. The inside of the hem over a gap between the thighs may show.
// Folded up as for tying a shoe, the trunk reaches out past the hem. The sides then used to drop
// out of the crease and hang over the thighs as two flaps, 104 cm2. The waist lies in the fold there, and the cloth that
// climbs from it over the thighs shows 13 to 22 cm2 of its inside.
test('the front of the shirt does not turn its inside out as the trunk comes down on the lap', options, async t => {
  const deep = 'folded up, the trunk past the hem', lean = (raise, by, pelvis = 0) => ({ seat: true, surfaceY: .45, joints: { ...both('hip', { raise, abduct: 7 }), ...both('knee', { flex: raise + 2 }), ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }), spine: { lean: by }, pelvis: { lean: pelvis } } });
  for (const family of families) {
    const human = await dress(family), cloth = human.lod[0].find(mesh => mesh.userData.sewn), rest = cloth.geometry.attributes.position.array.slice(), hips = human.bones.pelvis.getWorldPosition(new Vector3()).y, areas = {};
    for (const [name, pose] of Object.entries({ upright: lean(88, 0), leaning: lean(88, 30), 'knees up': lean(105, 0), 'knees up, leaning': lean(105, 20), [deep]: lean(120, 24, 25) })) {
      human.setPose(pose);
      human.root.updateMatrixWorld(true);
      areas[name] = insideOut(cloth, human.lod[0].filter(mesh => mesh.visible), 25, i => rest[3 * i + 2] > 0 && Math.abs(rest[3 * i]) < .2 && Math.abs(rest[3 * i + 1] - hips) < .3);
      t.diagnostic(`${family} ${name}: ${areas[name].toFixed(1)} cm2`);
    }
    for (const [name, area] of Object.entries(areas)) assert.ok(area < (name === deep ? 40 : 5), `${family} ${name}: ${area.toFixed(1)} cm2 of the inside shows`);
  }
});

// Which places of a strip the lap holds changes from one pose to the next. When that went by
// a single measure, a stitch jumped by 29 mm between two poses less than a degree apart,
// and by 26 mm with one knee drawn up when a fold passed one of five measures. Folded up, the
// cloth on the lap goes along with the trunk; a row left behind jumped by 35 to 50 mm.
test('the front goes down on the lap without a jump', options, async t => {
  const ways = {
    'leaning forward': s => ({ hip: 86, lean: 32 * s }),
    // 20.2 mm on the woman with the bodies of 0.4.
    'drawing the knees up': s => ({ hip: 80 + 30 * s, lean: 12, most: 22 }),
    'drawing up one knee': s => ({ hip: 85, other: 85 + 30 * s, lean: 25 }),
    'folding up': s => ({ hip: 120, lean: 48 * s, pelvis: 25, most: 32 }),
  }, steps = 50;
  for (const family of families) {
    const human = await dress(family), cloth = human.lod[0].find(mesh => mesh.userData.sewn), jumps = [];
    for (const [name, way] of Object.entries(ways)) {
      let [before, last] = [], worst = 0, when = 0;
      for (let k = 0; k <= steps; k++) {
        const { hip, other = hip, lean, pelvis = 0 } = way(k / steps);
        human.setPose({ joints: { hip_l: { raise: hip, abduct: 7 }, hip_r: { raise: other, abduct: 7 }, knee_l: { flex: hip }, knee_r: { flex: other }, ...both('shoulder', { abduct: 14, raise: 18 }), ...both('elbow', { flex: 45 }), spine: { lean }, pelvis: { lean: pelvis } } });
        const now = placed(cloth);
        if (before) for (let i = 0; i < now.length; i += 3) { const far = Math.hypot(...[0, 1, 2].map(a => now[i + a] - 2 * last[i + a] + before[i + a])); if (far > worst) [worst, when] = [far, k]; }
        [before, last] = [last, now];
      }
      t.diagnostic(`${family} ${name}: ${(1000 * worst).toFixed(1)} mm at step ${when}`);
      jumps.push([name, 1000 * worst, way(0).most ?? 20]);
    }
    for (const [name, far, most] of jumps) assert.ok(far < most, `${family}, ${name}: a stitch jumps by ${far.toFixed(1)} mm`);
  }
});
