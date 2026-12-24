// Poses a skirt 2,000 times without a pause, as somebody does who bakes a clip
// in a plain loop, and asks each time for the folds of the pose after it.
// crew.test.mjs runs it with little memory and reads what it prints.
import { assembleHuman } from 'parametric-human';
import { prepareClothes } from 'parametric-human/solvers';
import { lapCrew } from '../../src/shared/lap-solver.mjs';
import { syntheticHuman } from './synthetic.mjs';

const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] }), { send } = lapCrew, jobs = [], asked = [];
let most = 0;
figure.setLOD(1);
lapCrew.send = data => {
  const job = send(data);
  if (job) jobs.push(job);
  most = Math.max(most, jobs.filter(({ done }) => !done).length);
  return job;
};
const pose = i => {
  const [hip, knee] = [.021, .034].map(pace => .5 - .5 * Math.cos(i * pace)), leg = side => ({ ['hip_' + side]: { raise: 95 * hip }, ['knee_' + side]: { flex: 100 * knee } });
  return { joints: { ...leg('l'), ...leg('r') } };
};
for (let i = 0; i < 2000; i++) {
  figure.setPose(pose(i));
  asked.push(prepareClothes(figure, { poses: [pose(i + 1)] }));
}
const looped = jobs.length;
// The page has gone on to something else: one more call, with folds that no pose needed yet.
asked.push(prepareClothes(figure, { poses: [{ joints: { spine: { lean: 25 }, hip_l: { raise: 80 }, hip_r: { raise: 80 }, knee_l: { flex: 60 }, knee_r: { flex: 60 } } }] }));
const ready = await Promise.all(asked);
figure.dispose();
console.log(JSON.stringify({ looped, most, ready: ready.filter(Boolean).length, last: ready.at(-1) }));
