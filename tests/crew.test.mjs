import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assembleHuman } from 'parametric-human';
import { prepareClothes } from 'parametric-human/solvers';
import { motionStates } from '../src/shared/cloth.mjs';
import { crewOf } from '../src/shared/crew.mjs';
import { lapCrew, lapSolver } from '../src/shared/lap-solver.mjs';
import { finish, poseGrid, unsolved } from '../src/shared/pose-grid.mjs';
import { inTurn } from '../src/shared/spare-time.mjs';
import { shoulderCrew } from '../src/wardrobe/shoulder-shell.mjs';
import { tieCrew } from '../src/wardrobe/shoulder-ties.mjs';
import { sleeveCrew } from '../src/wardrobe/sleeve-shell.mjs';
import { trunkCrew } from '../src/wardrobe/trunk-solver.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Source, because the test runner puts marks into functions that a worker does not know.
async function sourceOf(file, name) {
  const text = await readFile(new URL('../src/' + file, import.meta.url), 'utf8'), from = text.indexOf('function ' + name + '(');
  return text.slice(from, text.indexOf('\n}\n', from) + 2);
}
const adds = crewOf(`() => ({ solve: ({ list, wrong }) => {
  if (wrong) throw new Error('A worker that fails');
  return Float64Array.from(list, v => v + 1);
} })`);

// A bundler can throw from import() at once rather than hand back a promise.
// A page without the kernels keeps its own solvers and asks for them once.
test('a page whose kernels cannot load keeps its own solvers and asks for them once', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'parametric-human-crew-')), file = join(folder, 'crew.mjs');
  t.after(() => rm(folder, { recursive: true, force: true }));
  const pose = pathToFileURL(fileURLToPath(new URL('../src/shared/pose-grid.mjs', import.meta.url))).href;
  const source = await readFile(new URL('../src/shared/crew.mjs', import.meta.url), 'utf8');
  await writeFile(file, 'let loaderAsks = 0;\nexport const asks = () => loaderAsks;\n' + source
    .replace("'./pose-grid.mjs'", JSON.stringify(pose))
    .replace("import('./kernels.mjs')", "(() => { loaderAsks++; throw new Error('no kernels'); })()"));
  const { faster, asks } = await import(pathToFileURL(file).href), own = { cloth: true };
  assert.equal(faster(own), own);
  assert.equal(faster(own), own);
  await new Promise(setImmediate);
  assert.equal(asks(), 1);
});

test('workers hand each result to whoever sent the work', async () => {
  const jobs = Array.from({ length: 9 }, (_, i) => adds.send({ list: [i, 2 * i] }));
  await Promise.all(jobs.map(job => job.settled));
  assert.deepEqual(jobs.map(({ result }) => [...result]), jobs.map((_, i) => [i + 1, 2 * i + 1]));
});

// Whoever stopped it halfway kept a worker that waited for the next piece for ever, and the
// eighth time nobody was left to do anything.
test('a worker takes data in pieces while there is more to do here, and is free again when that stops', async () => {
  const sums = crewOf(`() => ({ open(sum) { return piece => piece ? void (sum += piece) : sum; }, solve: v => v })`), done = [];
  function* asking(stops) {
    return yield* sums.ask(1, function* (give) { for (const v of [2, 3, 4]) { give(v); yield; if (stops) throw new Error('stop'); } }, function* () { done.push('beside'); });
  }
  for (let n = 0; n < 12; n++) await assert.rejects(inTurn(asking(true)), /stop/);
  assert.equal(await inTurn(asking()), 10);
  assert.deepEqual(done, ['beside']);
  assert.equal(finish(asking()), null, 'whoever can not wait does it');
  assert.deepEqual(done, ['beside', 'beside']);
});

// Clothes that were being prepared waited for ever once a pose had asked for
// the same fold and solved it at once.
test('nobody waits for work that somebody else has done or that no worker can do', async () => {
  const jobs = Array.from({ length: 9 }, () => adds.send({ list: [1] }));
  for (const job of jobs) job.drop();
  await Promise.all(jobs.map(job => job.settled));
  const failing = [adds.send({ wrong: true }), ...Array.from({ length: 9 }, () => adds.send({ list: [1] }))];
  await Promise.all(failing.map(job => job.settled));
  assert.equal(failing[0].result, null);
  assert.equal(adds.send({ list: [1] }), null, 'a crew that failed is asked again');
});

// One that ran out of memory reports an error and then leaves, one that is
// stopped from outside only leaves. Whoever had sent it work waited for ever,
// or a second report took a sound worker out of the crew.
test('a worker that fails or leaves frees whoever waits and nobody else from the crew', async t => {
  const threads = process.getBuiltinModule('node:worker_threads'), { Worker } = threads, workers = [];
  threads.Worker = class extends EventEmitter {
    constructor() { super(); workers.push(this); }
    postMessage({ data }) { this.data = data; }
    ref() {}
    unref() {}
    terminate() { this.emit('exit', 1); }
  };
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
  t.after(() => { threads.Worker = Worker; delete navigator.hardwareConcurrency; });
  const { crewOf } = await import('../src/shared/crew.mjs?alone'), sound = crewOf('work'), { mock } = t.mock.method(console, 'warn', () => {});
  for (const event of ['error', 'messageerror', 'exit']) {
    const lost = crewOf('work').send(event), kept = sound.send('sound');
    const [bad, good] = [event, 'sound'].map(data => workers.findLast(worker => worker.data === data));
    bad.emit(event);
    assert.ok(lost.done && lost.result === null, 'nobody hears of ' + event);
    good.emit('message', event);
    assert.equal(kept.result, event);
    const before = workers.length, again = sound.send('more');
    assert.equal(workers.length, before, 'a sound worker is gone after ' + event);
    good.emit('message', 1);
    assert.equal(again.result, 1);
  }
  // A page that allows no workers says so itself. Only an error in the work is worth a word, and one.
  assert.equal(mock.callCount(), 0);
  const broken = crewOf('work'), both = ['one', 'two'].map(data => broken.send(data));
  for (const data of ['one', 'two']) workers.findLast(worker => worker.data === data).emit('error', new ReferenceError('helper is not defined'));
  assert.ok(both.every(({ done, result }) => done && result === null));
  assert.equal(broken.send('three'), null);
  assert.deepEqual(mock.calls.map(({ arguments: [text] }) => /helper is not defined/.test(text)), [true]);
});

// A loop without a pause never hears from a worker. It went on asking whether
// one was ready until the memory was full.
test('a loop that never pauses solves the shapes itself, one that waits leaves them to the workers', async () => {
  const doubles = crewOf(`() => ({ solve: v => 2 * v })`), knots = Array.from({ length: 20 }, (_, i) => i);
  let here = 0, sent = 0;
  const { send } = doubles;
  doubles.send = data => { sent++; return send(data); };
  const make = () => poseGrid([knots], function* ([v]) {
    const solved = yield* doubles.ask(v);
    if (solved === null) here++;
    return [solved ?? 2 * v];
  });
  const loop = make(), work = loop.ahead([0]);
  for (let steps = 0; !work.next().done; steps++) assert.ok(steps < 200, 'still asking after 200 steps');
  assert.equal(loop.solved, 20);
  assert.equal(here, 20);
  // Two that wait for the same shapes share them.
  here = sent = 0;
  const waiting = make();
  await Promise.all([0, 19].map(async v => { for (const step of waiting.ahead([v])) await step; }));
  assert.deepEqual([here, sent], [0, 20]);
  assert.deepEqual(knots.map(v => waiting.blend([v], [0])[0]), knots.map(v => loop.blend([v], [0])[0]));
});

// Whoever bakes a clip in a plain loop gives no worker a chance to answer.
test('2,000 poses in a row without a pause ask no worker and fit in 160 MB', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--max-old-space-size=160', fileURLToPath(new URL('support/many-poses.mjs', import.meta.url))], { encoding: 'utf8', timeout: 110e3 });
  assert.equal(status, 0, stderr.slice(-600));
  const { looped, most, ready, last } = JSON.parse(stdout);
  assert.equal(looped, 0);
  assert.ok(most <= 8, most + ' folds were with the workers at once');
  assert.deepEqual([ready, last], [1, true], 'only the last call goes on');
});

// A worker knows the solver's source and nothing around it. If the solver used
// anything else, every worker would fail and preparing clothes take twice as
// long, without a word.
test('a worker lays a skirt to the last digit as the page does', async t => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), { send } = lapCrew, sent = [];
  t.after(() => figure.dispose());
  t.after(() => { lapCrew.send = send; });
  lapCrew.send = data => { sent.push(structuredClone(data)); return null; };
  const work = motionStates.get(figure).ahead(0, [{ joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } }]);
  while (sent.length < 1 && !work.next().done);
  motionStates.get(figure).back();
  const crew = crewOf(await sourceOf('shared/lap-solver.mjs', 'lapWork')), job = crew.send(sent[0]);
  await job.settled;
  const solver = lapSolver(sent[0].net, sent[0].task);
  for (let k = solver.first; k < solver.steps; k++) solver.advance(k);
  const wanted = solver.press();
  assert.equal(job.result?.length, wanted.length);
  assert.ok(wanted.every((v, i) => v === job.result[i]));
});

// The same for a shirt. Getting ready lays it in the first pose alone and only
// asks what the others need. A fold that it forgot would come up later, in the
// middle of a movement.
test('a shirt that workers got ready lacks no fold and lies to the last digit as the page lays it', async t => {
  const shoulder = await sourceOf('wardrobe/shoulder-shell.mjs', 'shoulderWork'), jobs = [];
  const crews = [[trunkCrew, await sourceOf('wardrobe/trunk-solver.mjs', 'trunkWork')], [sleeveCrew, await sourceOf('wardrobe/sleeve-shell.mjs', 'sleeveWork')],
    [shoulderCrew, shoulder], [tieCrew, await sourceOf('wardrobe/shoulder-ties.mjs', 'tieWork'), shoulder]].map(([crew, ...source], kind) => {
    const { send, ask } = crew, own = crewOf(...source);
    t.after(() => Object.assign(crew, { send, ask }));
    crew.send = data => {
      const job = own.send(data);
      jobs.push({ kind, job });
      return job;
    };
    return crew;
  });
  const [ready, plain] = [0, 1].map(() => assembleHuman(syntheticHuman(), { wardrobe: ['oxford_shirt'] }));
  t.after(() => { ready.dispose(); plain.dispose(); });
  // A clip turns the joints and leaves the clothes to follow.
  const guide = assembleHuman(syntheticHuman());
  t.after(() => guide.dispose());
  guide.setPose({ joints: { spine: { lean: 20 }, elbow_l: { flex: 90 }, shoulder_r: { raise: 100 } } });
  const turn = figure => figure.skeleton.bones.forEach((bone, i) => bone.quaternion.copy(guide.skeleton.bones[i].quaternion));
  await prepareClothes(ready, { poses: [() => {}, turn] });
  assert.deepEqual([...new Set(jobs.filter(({ job }) => job?.result).map(({ kind }) => kind))].sort(), [0, 1, 2, 3], 'a crew gave no result');
  jobs.length = 0;
  // Whoever solves a fold asks a crew first.
  for (const crew of crews) crew.ask = function* () { jobs.push(crew); return null; };
  const [cloth, wanted] = [ready, plain].map((figure, i) => {
    turn(figure);
    figure.root.updateMatrixWorld(true);
    motionStates.get(figure).follow(0);
    if (!i) assert.equal(jobs.length, 0, 'a fold was not ready');
    return figure.lod[0].filter(({ material }) => /^Garment_/.test(material.name)).flatMap(({ geometry: { attributes } }) => [attributes.position.array, attributes.normal.array]);
  });
  assert.equal(new Set(jobs).size, 4, 'the pose does not need every kind of fold');
  assert.ok(cloth.every((list, i) => list.every((v, k) => v === wanted[i][k])));
});

// Neither of the two poses needs a fold over the lap, but a few degrees on the
// way do. It came up in the middle of a stride and held the page up for a second.
test('a skirt that got ready for a stride has the folds between two of its poses too', async t => {
  const [figure, guide] = [['a_line_skirt'], []].map(wardrobe => assembleHuman(syntheticHuman(), { wardrobe })), { ask } = lapCrew, asked = [];
  t.after(() => { lapCrew.ask = ask; figure.dispose(); guide.dispose(); });
  lapCrew.ask = function* ({ net, task }) { asked.push(task); return net.pattern.slice(); };
  const turn = share => {
    guide.setPose({ joints: { hip_l: { raise: 14.6 + 8.8 * share }, hip_r: { raise: 9 - 5.3 * share } } });
    figure.skeleton.bones.forEach((bone, i) => bone.quaternion.copy(guide.skeleton.bones[i].quaternion));
  };
  await prepareClothes(figure, { poses: [() => turn(0), () => turn(1)] });
  assert.ok(asked.length, 'the way needs no fold');
  asked.length = 0;
  for (let k = 0; k <= 16; k++) {
    turn(k / 16);
    figure.root.updateMatrixWorld(true);
    motionStates.get(figure).follow(0);
    assert.equal(asked.length, 0, `a fold was not ready at ${k} of 16`);
  }
});

// A quick arm turns by more than 20 degrees from one pose to the next and goes
// through folds that neither calls for. A coat solved them in the middle of
// sitting down, for most of a second.
test('a shirt that got ready for a quick arm has the folds between two of its poses too', async t => {
  const [figure, guide] = [['oxford_shirt'], []].map(wardrobe => assembleHuman(syntheticHuman(), { wardrobe }));
  t.after(() => { figure.dispose(); guide.dispose(); });
  const turn = share => {
    guide.setPose({ joints: { shoulder_l: { abduct: 40 + 22 * share, raise: 10 * share } } });
    figure.skeleton.bones.forEach((bone, i) => bone.quaternion.copy(guide.skeleton.bones[i].quaternion));
  };
  await prepareClothes(figure, { poses: [() => turn(0), () => turn(1)] });
  for (let k = 0; k <= 8; k++) assert.equal(unsolved(() => {
    turn(k / 8);
    figure.root.updateMatrixWorld(true);
    motionStates.get(figure).follow(0);
  }).length, 0, `a fold was not ready at ${k} of 8`);
});

// A misspelt `poses` solved every fold there is. A call that was stopped before
// it began ended the one under way, and one stopped later went on waiting for a
// worker or a frame that might never come.
test('getting ready names an unknown option and stops at once, by itself', async t => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), { send } = lapCrew, never = new Promise(() => {});
  t.after(() => { lapCrew.send = send; figure.dispose(); });
  const poses = [{ joints: { hip_l: { raise: 60 }, hip_r: { raise: 60 } } }];
  await assert.rejects(prepareClothes(figure, { pose: poses }), /Unknown option pose\b/);
  // Get ready until a worker is asked, and until a frame is due.
  let asked, due, frames = 0;
  const worker = new Promise(resolve => { asked = resolve; }), frame = new Promise(resolve => { due = resolve; });
  lapCrew.send = () => { asked(); return { settled: never, done: false, drop() {} }; };
  for (const [until, wait] of [[worker, async () => {}], [frame, () => { due(); return never; }]]) {
    const stop = new AbortController(), work = prepareClothes(figure, { poses, signal: stop.signal, wait });
    await until;
    stop.abort();
    assert.equal(await work, false);
  }
  const stop = new AbortController(), work = prepareClothes(figure, { signal: stop.signal, wait: async () => {
    if (++frames === 1) assert.equal(await prepareClothes(figure, { poses, signal: AbortSignal.abort() }), false);
    else stop.abort();
    return { didTimeout: false, timeRemaining: () => 0 };
  } });
  assert.equal(await work, false);
  assert.equal(frames, 2, 'the call under way was stopped');
});

test('figures that get ready together share the spare time of a frame and stop when it is over', async t => {
  const asked = [], { requestIdleCallback } = globalThis;
  t.after(() => { globalThis.requestIdleCallback = requestIdleCallback; });
  globalThis.requestIdleCallback = resolve => asked.push(resolve);
  const figures = Array.from({ length: 2 }, () => assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] })), stop = new AbortController(), begun = new Set();
  t.after(() => { for (const figure of figures) figure.dispose(); });
  const work = figures.map(figure => prepareClothes(figure, { signal: stop.signal, budget: 1e6, poses: [() => { begun.add(figure); figure.setPose({ joints: { hip_l: { raise: 60 } } }); }] }));
  for (let frame = 1; frame < 3; frame++) {
    await new Promise(setImmediate);
    assert.equal(asked.length, 1, 'more than one figure asks for the same frame');
    asked.pop()({ didTimeout: false, timeRemaining: () => 0 });
    await new Promise(setImmediate);
    assert.equal(begun.size, frame, 'a slice goes on without time to spare, or the next in turn has to wait');
  }
  stop.abort();
  while (asked.length) {
    asked.pop()({ didTimeout: false, timeRemaining: () => 0 });
    await new Promise(setImmediate);
  }
  assert.deepEqual(await Promise.all(work), [false, false]);
});
