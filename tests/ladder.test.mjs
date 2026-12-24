// Levels: a budget buys steps for the parts of a figure.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman, contract, definePart, planLevel } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveFingerGrasp } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const office = { hair: 'side_part', wardrobe: ['oxford_shirt', 'blazer', 'pleated_trousers', 'derby'], accessories: ['glasses', 'dress_watch'] };
const at = (part, name) => Object.keys(contract.parts[part]).indexOf(name);
const rank = ({ parts }) => Object.entries(parts).map(([part, name]) => at(part, name));

test('a level depends on its arguments alone and keeps its budget', () => {
  assert.deepEqual(planLevel('live', { recipe: office }), planLevel('live', { recipe: office }));
  const least = planLevel({ ms: .001 }, { recipe: office }).estimate.total;
  let before = 0;
  for (const ms of [1, 2, 4, 6, 8, 12, 20, 40, 200]) {
    const plan = planLevel({ ms, pixels: 1080 }, { recipe: office });
    assert.ok(plan.estimate.total <= Math.max(ms, least) + .01, ms + ' ms buys ' + plan.estimate.total);
    assert.ok(plan.estimate.total >= before - .01, 'more time never buys a poorer figure');
    before = plan.estimate.total;
    for (const { reason } of plan.skipped) assert.ok(reason);
  }
  // What the budget leaves out is named, and a slower machine leaves out more.
  const fast = planLevel({ ms: 8 }, { recipe: office }), slow = planLevel({ ms: 8, device: { draw: .03, vertex: .03, pixel: 6, hook: 4 } }, { recipe: office });
  assert.ok(rank(slow).every((step, i) => step <= rank(fast)[i]) && slow.skipped.length > fast.skipped.length);
  // A named level looks the same whatever people wear.
  for (const name of Object.keys(contract.levels)) assert.deepEqual(planLevel(name, { recipe: office }).parts, contract.levels[name].parts);
});

test('detail smaller than half a pixel is never bought', () => {
  for (const pixels of [150, 400, 1080, 4320]) {
    const { parts } = planLevel({ ms: 1e6, pixels, name: 'film' }, { recipe: office });
    for (const [part, name] of Object.entries(parts)) {
      if (at(part, name)) assert.ok(contract.parts[part][name] >= 872.5 / pixels, `${part} ${name} at ${pixels} px`);
    }
  }
});

test('pins hold, limits explain themselves and mistakes are named', () => {
  const { parts } = planLevel({ ms: 1, hair: 'dense', motion: 'settled' }, { recipe: office });
  assert.equal(parts.hair + parts.motion, 'densesettled');
  for (const level of ['ultra', { hair: 'waves' }, { nose: 'fine' }, { ms: 3, seconds: 3 }, { ms: -1 }, { ms: 5, pixels: 0 }]) {
    assert.throws(() => planLevel(level), RangeError, JSON.stringify(level));
  }
  const undo = definePart('nails', { steps: [{ name: 'painted' }, { name: 'modelled', size: 2, gain: 1, work: { vertices: 2 } }] });
  try {
    assert.equal(planLevel({ ms: 1e3, pixels: 1080 }).parts.nails, 'modelled');
    assert.equal(planLevel({ ms: 1e3, pixels: 200 }).parts.nails, 'painted');
    assert.throws(() => definePart('nails', { steps: [{ name: 'other' }] }), /taken/);
  } finally { undo(); }
  assert.ok(!('nails' in planLevel('live').parts));
});

test('a level that cannot be one says what to write instead', () => {
  const base = syntheticHuman();
  for (const [recipe, words] of [
    [{ level: 8 }, /\{ ms: 8 \}/], [{ level: null }, /'live'/], [{ level: { ms: 8, device: Promise.resolve({}) } }, /await/], [{ level: { ms: 8, device: { draw: .01 } } }, /vertex/],
  ]) assert.throws(() => assembleHuman(base, recipe), words, JSON.stringify(recipe));
});

test('a part defined later leaves the figures that are already there alone', () => {
  const human = assembleHuman(syntheticHuman()), before = human.setLevel({ ms: 3 });
  const undo = definePart('nails', { steps: [{ name: 'painted' }, { name: 'modelled', work: { vertices: 2 } }] });
  try {
    assert.deepEqual(human.setLevel({ ms: 3 }), before);
    assert.ok(human.atLeast('nails', 'painted') && !human.atLeast('nails', 'modelled'));
  } finally { undo(); }
  human.dispose();
});

// A solver moves the joints after setPose, and nobody else knows where they were.
test('asking for the cost or changing the level keeps what a solver did', () => {
  const human = assembleHuman(syntheticHuman(), { level: { ms: 1e6, pixels: 1000 } });
  human.setPose({ surfaceY: 0 });
  solveFingerGrasp(human.skeleton, 'left', { type: 'cylinder', radius: .02 });
  human.bones.pelvis.position.y += .05;
  const solved = frame(human), { pose } = human.state;
  assert.ok(human.cost().pose > 0);
  human.setLevel({ ms: 1e6, pixels: 1000, motion: 'joints' });
  human.setLevel();
  const now = frame(human);
  assert.ok(now.every((x, i) => Math.abs(x - solved[i]) < 1e-9) && human.state.pose === pose);
  human.dispose();
});

test('the source asks for steps that exist', async () => {
  const src = new URL('../src/', import.meta.url), wrong = [];
  for (const file of await readdir(src, { recursive: true })) {
    if (!file.endsWith('.mjs') || ['ladder.mjs', 'contract-data.mjs'].includes(file)) continue;
    for (const [i, line] of (await readFile(new URL(file, src), 'utf8')).split('\n').entries()) {
      const code = line.replace(/(^|\s)\/\/.*|^\s*\/?\*.*/, '');
      // A step that no part has never matches.
      const named = [...code.matchAll(/(?:atLeast\(|reaches\([^,()]+, *)'(\w+)', *'(\w+)'|\bdetail\??\.(\w+) *[!=]==? *'(\w+)'/g)].some(([, part, step, own = part, value = step]) => !Object.hasOwn(contract.parts[own] ?? {}, value));
      if (named) wrong.push(`src/${file}:${i + 1} ${line.trim().slice(0, 120)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('a small step gives way when a better one would fit in its place', () => {
  const undo = [definePart('ribbon', { steps: [{ name: 'none' }, { name: 'silk', work: { hook: 1 }, gain: 1 }] }), definePart('cape', { steps: [{ name: 'none' }, { name: 'velvet', work: { hook: 10 }, gain: 6 }] })];
  try {
    const rest = Object.fromEntries(Object.entries(contract.parts).map(([part, steps]) => [part, Object.keys(steps)[0]])), buy = more => planLevel({ ...rest, ms: buy.least + more });
    buy.least = planLevel({ ...rest, ms: 1e-3 }).estimate.total;
    assert.deepEqual([5, 10.5, 12].map(more => { const { ribbon, cape } = buy(more).parts; return ribbon + ' ' + cape; }), ['silk none', 'none velvet', 'silk velvet']);
    assert.match(buy(10.5).skipped.at(-1).reason, /takes 1\.0 ms more/);
  } finally { for (const back of undo) back(); }
});

const lunge = { surfaceY: 0, joints: { hip_l: { raise: 40 }, knee_l: { flex: 60 }, shoulder_l: { raise: 60 } } };
const stride = { surfaceY: 0, joints: { hip_r: { raise: 30 }, knee_r: { flex: 30 }, shoulder_r: { raise: 40 } } };
const shape = human => human.lod.flat().map(mesh => mesh.geometry.attributes.position.array.slice());
const frame = human => { human.root.updateMatrixWorld(true); return human.skeleton.bones.flatMap(bone => bone.matrixWorld.elements); };

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' moves to a cheaper level and back without a trace', async () => {
    const base = await loadHuman(join(folder, file)), all = { ms: 1e6, pixels: 1000 };
    const recipe = { hair: 'bob', wardrobe: ['hoodie', 'jeans', 'court_sneaker'], accessories: ['backpack'] };
    const human = assembleHuman(base, { ...recipe, level: all }), still = assembleHuman(base, { ...recipe, level: { ...all, motion: 'joints' } });
    assert.equal(human.level.parts.motion + still.level.parts.motion, 'settledjoints');
    human.setPose(stride);
    const [bones, first] = [frame(human), shape(human)];
    human.setPose(lunge);
    human.setLevel({ ...all, motion: 'joints' });
    human.setPose(stride);
    still.setPose(stride);
    assert.deepEqual(shape(human), shape(still), 'the way to a level leaves nothing behind');
    const worn = () => still.lod.flat().filter(mesh => !/^(Human|Hair)_/.test(mesh.material.name)).map(mesh => mesh.geometry.attributes.position.array.slice()), before = worn();
    still.setPose(lunge);
    assert.deepEqual(worn(), before, 'clothes and bags follow the joints and nothing else');
    human.setLevel({ ms: 1e6, pixels: 1000, body: 'coarse' });
    assert.ok(human.lod[1].every(mesh => mesh.visible) && human.level.parts.hair === still.level.parts.hair);
    human.setLevel();
    human.setPose(stride);
    assert.deepEqual(shape(human), first);
    assert.deepEqual(frame(human), bones);
    const { parts, pose } = human.cost();
    assert.ok(parts.cloth.draws > 0 && parts.trim.vertices > 0 && pose > 0);
    human.dispose();
    still.dispose();
  });

  test(file + ' rounds the head without opening a seam', async () => {
    const base = await loadHuman(join(folder, file)), skin = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
    const pins = { ms: 1e6, pixels: 1080 }, [full, round, smooth] = ['full', 'round', 'smooth'].map(body => assembleHuman(base, { level: { ...pins, name: 'film', body } }));
    const [a, b, c] = [full, round, smooth].map(human => skin(human).geometry.index.count);
    assert.ok(a < b && b < c, 'a rounded head costs less than a smooth body');
    // Welded by place, a triangle edge that has no partner is a crack. The
    // imported skin has openings of its own.
    const open = human => {
      const { position } = skin(human).geometry.attributes, { array } = skin(human).geometry.index, place = Array.from({ length: position.count }, (_, i) => [0, 1, 2].map(k => Math.round(position.getComponent(i, k) * 1e6)).join()), seen = new Map();
      for (let k = 0; k < array.length; k++) {
        const [p, q] = [place[array[k]], place[array[k % 3 === 2 ? k - 2 : k + 1]]].sort();
        if (p !== q) seen.set(p + '|' + q, (seen.get(p + '|' + q) ?? 0) + 1);
      }
      const length = key => { const [p, q] = key.split('|').map(s => s.split(',').map(Number)); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 1e6; };
      return [...seen].filter(([, n]) => n === 1).reduce((sum, [key]) => sum + length(key), 0);
    };
    assert.ok(open(round) <= open(full) * 1.02, `${open(round)} m open against ${open(full)} m`);
    for (const human of [full, round, smooth]) human.dispose();
  });
}

test('a base without skin maps says why it stays plain', () => {
  const human = assembleHuman(syntheticHuman(), { level: { ms: 1e3, pixels: 1080 } });
  assert.equal(human.level.parts.skin, 'plain');
  assert.ok(human.level.skipped.some(({ part, reason }) => part === 'skin' && /no skin maps/.test(reason)));
  assert.ok(human.atLeast('body', 'full') && !human.atLeast('skin', 'mapped'));
  human.dispose();
});
