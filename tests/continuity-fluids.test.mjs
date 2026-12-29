import assert from 'node:assert/strict';
import test from 'node:test';
import { arterialPressure, bloodLook, bloodStage, bruiseAbsorption, flightAt, planFluid, planeSurface, sampleStrand, woundFlow, woundStage } from 'parametric-human/solvers';
import { smooth } from './support/continuity.mjs';

test('the pulse in an artery and the spurts it drives have no step', () => {
  smooth('pulse', t => ({ pressure: arterialPressure(t) }), { to: 3, step: 1 / 60, jump: .01 });
  smooth('spurts', t => { const { speed, flow } = woundFlow('arterial', t, { pressed: [4, 8] }); return { speed, flow: 1e6 * flow }; }, { from: .01, to: 10, step: 1 / 60 });
});

test('a drop flies on from its last place', () => {
  const plan = planFluid({ fluid: 'water', at: [0, 1.2, 0], direction: [0, .3, 1], diameter: .004, speed: 1.6, duration: .4, surfaces: [planeSurface()], seed: 3 });
  assert.ok(plan.parcels.length > 5);
  for (const parcel of plan.parcels.slice(0, 5)) smooth('drop', t => ({ point: flightAt(parcel, t).point }), { from: parcel.born, to: parcel.ends - 1e-6, step: 1 / 120, fastest: 8 });
});

test('a thread of drool sinks until it tears', () => {
  const strand = t => sampleStrand('saliva', { at: [0, 1.5, 0], t });
  let tears = .5;
  while (!strand(tears).broken) tears += .05;
  smooth('drool', t => { const { drop, length } = strand(t); return { point: drop.point, width: drop.diameter, length }; }, { from: .01, to: tears - .1, step: 1 / 30 });
});

test('blood sets and dries, and a bruise and a crust change, without a step', () => {
  smooth('film', hours => bloodLook(8e-5, bloodStage(3600 * hours, { height: 8e-5 })), { from: .001, to: 30, step: .05, jump: 1e-3 });
  smooth('skin', days => ({ bruise: bruiseAbsorption(days), ...woundStage(days) }), { to: 30, step: .05, jump: 1e-3 });
});
