// The driver, the way into the car, the belt and the rider of a scooter: nothing
// jumps and nothing depends on what was shown before.
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createCar, createEScooter, createSeatbelt, moveCar, moveEScooter, moveSeatbelt, readCar, readEScooter } from 'parametric-human/props/vehicle';
import { checkSeatbelt, evaluateCarEntry, evaluateDriving, fitCarDriver, fitSeatbelt, planCarEntry, planDriving } from 'parametric-human/solvers/driving';
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { posing, smooth } from './support/continuity.mjs';

const skip = !process.env.HUMAN_BASES && 'Set HUMAN_BASES to a folder with the adult bases';
const person = async () => assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), { level: 'crowd', wardrobe: ['contrast_v_neck', 'jeans', 'court_sneaker'] });
// What a thing looks like: the corners of a box round each moving part.
const parts = (root, names) => Object.fromEntries(names.map(name => { root.updateMatrixWorld(true); const part = root.getObjectByName(name); return ['the ' + name, [[0, 0, 0], [.1, 0, 0], [0, .1, 0]].flatMap(p => part.localToWorld(new Vector3(...p)).toArray())]; }));

test('driving, with every part of the car', { skip }, async () => {
  const human = await person(), driver = fitCarDriver(human, readCar()), car = createCar(driver.car, { level: 'crowd' }), pose = posing(human);
  for (const [technique, more] of [['hand_over_hand', { gears: [{ time: 4.6, gear: 4 }] }], ['pull_push', { looks: [{ time: 3.6, seconds: .6, at: 'left_shoulder' }], reaches: [{ time: 5, seconds: .3 }] }]]) {
    const plan = planDriving(driver, { duration: 6, technique, turns: [{ time: .7, angle: 200 }], pedals: [{ time: 2.4, seconds: .6, brake: .5 }], ...more });
    smooth('driving ' + technique, t => ({ ...pose(t => moveCar(car, evaluateDriving(driver, plan, t)))(t), ...parts(car, ['rim', 'gas', 'brake', 'clutch', 'gear']) }), { to: 6, step: 1 / 30, fastest: 4, jump: 2e-3 });
  }
  human.dispose();
});

for (const style of ['legs_first', 'seat_first']) test('into the car and out, ' + style, { skip }, async () => {
  const human = await person(), driver = fitCarDriver(human), car = createCar(driver.car, { level: 'crowd' }), pose = posing(human);
  for (const direction of ['in', 'out']) {
    const plan = planCarEntry(driver, { style, direction });
    smooth(style + ' ' + direction, t => ({ ...pose(t => moveCar(car, evaluateCarEntry(driver, plan, t)))(t), ...parts(car, ['door']) }), { to: plan.duration, step: 1 / 30, fastest: 6, jump: 2e-3 });
  }
  human.dispose();
});

test('the belt goes along with the breath and with a turn', { skip }, async () => {
  const human = await person(), driver = fitCarDriver(human), belt = fitSeatbelt(driver), plan = planDriving(driver, { duration: 1.5, turns: [{ time: .2, angle: 120 }] }), group = createSeatbelt(belt.stow());
  // The band lies on the triangles of the clothes, so it moves on in small steps.
  smooth('belt', t => { const { belt: worn } = evaluateDriving(driver, plan, t, { belt }); moveSeatbelt(group, worn); checkSeatbelt(driver, worn); return { shoulder: worn.shoulder.rows[50][2], lap: worn.lap.rows[40][2] }; }, { to: 1.5, step: 1 / 10, fastest: 1, jump: 6e-3 });
  human.dispose();
});

test('riding a scooter: kicks, a bend, a bump and a stop', { skip }, async () => {
  const human = await person(), rider = fitScooterRider(human, readEScooter()), scooter = createEScooter(rider.scooter, { level: 'crowd' }), pose = posing(human);
  const plan = planScooterRide(rider, { duration: 8, speed: 0, cruise: 4, pushes: [.6, 1.6], turns: [{ time: 3.2, seconds: 1, radius: 12 }], bumps: [{ time: 5 }], brake: { time: 5.6, to: 0 } });
  smooth('scooter', t => ({ ...pose(t => moveEScooter(scooter, evaluateScooterRide(rider, plan, t)))(t), ...parts(scooter, ['steering', 'rear_wheel', 'lever']) }), { to: 8, step: 1 / 30, fastest: 14, jump: 1e-3 });
  human.dispose();
});
