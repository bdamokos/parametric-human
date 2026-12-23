import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { crewOf } from '../src/shared/crew.mjs';
import { lapCrew, lapSolver } from '../src/shared/lap-solver.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Source, because the test runner puts marks into functions that a worker does not know.
const adds = crewOf(`() => ({ solve: ({ list, wrong }) => {
  if (wrong) throw new Error('A worker that fails');
  return Float64Array.from(list, v => v + 1);
} })`);

test('workers hand each result to whoever sent the work', async () => {
  const jobs = Array.from({ length: 9 }, (_, i) => adds.send({ list: [i, 2 * i] }));
  await Promise.all(jobs.map(job => job.settled));
  assert.deepEqual(jobs.map(({ result }) => [...result]), jobs.map((_, i) => [i + 1, 2 * i + 1]));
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

// A worker knows the solver's source and nothing around it. If the solver used
// anything else, every worker would fail and preparing clothes take twice as
// long, without a word.
test('a worker lays a skirt to the last digit as the page does', async t => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), { send } = lapCrew, sent = [];
  t.after(() => figure.dispose());
  t.after(() => { lapCrew.send = send; });
  lapCrew.send = data => { sent.push(structuredClone(data)); return null; };
  const { motionStates } = await import('../src/shared/cloth.mjs'), work = motionStates.get(figure).ahead(0, [{ joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } }]);
  while (sent.length < 1 && !work.next().done);
  motionStates.get(figure).back();
  const source = await readFile(new URL('../src/shared/lap-solver.mjs', import.meta.url), 'utf8'), from = source.indexOf('function lapWork()');
  const crew = crewOf(source.slice(from, source.indexOf('\n}\n', from) + 2)), job = crew.send(sent[0]);
  await job.settled;
  const solver = lapSolver(sent[0].net, sent[0].task);
  for (let k = solver.first; k < solver.steps; k++) solver.advance(k);
  const wanted = solver.press();
  assert.equal(job.result?.length, wanted.length);
  assert.ok(wanted.every((v, i) => v === job.result[i]));
});
