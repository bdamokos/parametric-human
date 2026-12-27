import test from 'node:test';
import assert from 'node:assert/strict';
import { planSweating } from 'parametric-human/solvers/sweating';
import { sampleBloodFlow, stepBloodFlow } from 'parametric-human/solvers/blood-flow';

const minutes = m => m * 60;
const work = [{ at: 0, exertion: 1 }, { at: minutes(30), exertion: 0 }];
const leaves = (plan, t) => JSON.stringify(plan.at(t));

test('the state at a time does not depend on what was asked before', () => {
  const plan = planSweating({ timeline: work, clothing: {} }), times = [minutes(95), minutes(3), minutes(20), minutes(61), minutes(3.3), 0, 9e9];
  const first = times.map(t => leaves(plan, t));
  [...times].reverse().forEach((t, i) => assert.equal(leaves(plan, t), first[times.length - 1 - i]));
  assert.equal(leaves(planSweating({ timeline: work, clothing: {} }), minutes(20)), first[2]);
});

test('zones wet in the order of the sweat they give', () => {
  const { zones } = planSweating({ timeline: work }).at(minutes(5)).sweat;
  assert.ok(zones.forehead > zones.upper_back && zones.upper_back > zones.chest && zones.chest > zones.arms, JSON.stringify(zones));
  const women = planSweating({ sex: 'female', timeline: work }).at(minutes(5)).sweat.zones;
  assert.ok(women.forehead < zones.forehead);
});

test('skin is dry again after hours in dry moving air and still wet in humid still air', () => {
  const after = weather => planSweating({ timeline: [...work, { at: minutes(30), ...weather }], clothing: {} }).at(minutes(30 + 180)).sweat.zones;
  const dry = after({ temperature: 22, humidity: .3, airflow: 2 }), humid = after({ temperature: 36, humidity: .9, airflow: .1 });
  assert.ok(Math.max(...Object.values(dry)) < .01, JSON.stringify(dry));
  assert.ok(humid.forehead > .3, JSON.stringify(humid));
});

test('cloth wets after the skin and dries after it', () => {
  const plan = planSweating({ timeline: work, clothing: {} }), at = m => plan.at(minutes(m));
  assert.ok(at(8).sweat.cloth.zones.chest < at(8).sweat.zones.chest);
  assert.ok(at(60).sweat.zones.chest < .05 && at(60).sweat.cloth.zones.chest > .5);
  assert.ok(at(60).sweat.cloth.zones.chest > at(150).sweat.cloth.zones.chest);
  assert.equal(at(20).sweat.cloth.zones.forehead, 0);
  assert.ok(at(30).water.cloth.chest <= 400);
});

test('the face stays red after work and the flush reaches the limbs last', () => {
  const plan = planSweating({ timeline: work }), { regions: during } = plan.at(minutes(10)).blood, { regions: after } = plan.at(minutes(40)).blood;
  assert.ok(during.face > during.neck && during.neck > during.chest && during.chest > during.torso && during.torso > during.legs, JSON.stringify(during));
  assert.ok(after.face > .2 && plan.at(minutes(30)).sweat.zones.forehead > plan.at(minutes(60)).sweat.zones.forehead);
});

test('no work at 22 °C leaves everything at exactly zero', () => {
  const state = planSweating({ clothing: {} }).at(minutes(50));
  const flat = o => Object.values(o).flatMap(v => typeof v === 'object' ? flat(v) : typeof v === 'number' ? [v] : []);
  flat({ ...state, sweat: { ...state.sweat, time: 0 } }).forEach(v => assert.equal(v, 0));
});

test('blood flow without the new inputs keeps its keys, and regions step the same at any frame rate', () => {
  assert.deepEqual(Object.keys(sampleBloodFlow({ exertion: .4 })), ['blush', 'heat', 'pallor']);
  const goal = { exertion: 1, regional: true, sunburn: .3 };
  let slow, fast;
  for (let i = 0; i < 4; i++) slow = stepBloodFlow(slow, 15, goal);
  for (let i = 0; i < 600; i++) fast = stepBloodFlow(fast, .1, goal);
  for (const name of Object.keys(slow.regions)) assert.ok(Math.abs(slow.regions[name] - fast.regions[name]) < 1e-9);
  assert.equal(fast.sunburn, .3);
  const feeling = sampleBloodFlow({ embarrassment: 1, regional: true }).regions;
  assert.ok(feeling.face > feeling.chest && feeling.chest > 0 && feeling.legs === 0);
});

test('bad input throws a plain error', () => {
  assert.throws(() => planSweating({ sex: 'robot' }), RangeError);
  assert.throws(() => planSweating({ timeline: [{ at: 5 }, { at: 1 }] }), /in order/);
  assert.throws(() => planSweating({ timeline: [{ at: 0, exertion: 2 }] }), RangeError);
  assert.throws(() => planSweating({ timeline: [{ at: 0, humidity: NaN }] }), TypeError);
  assert.throws(() => planSweating({ timeline: 'work' }), TypeError);
  assert.throws(() => planSweating({ clothing: { zones: ['hat'] } }), /Unknown zone/);
  assert.throws(() => planSweating({ duration: 0 }), RangeError);
  assert.throws(() => planSweating().at('now'), TypeError);
});
