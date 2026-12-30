// The driver, the belt and the rider against the very things that they touch.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { CAR, createCar, createEScooter, moveCar, moveEScooter, readCar, readEScooter } from 'parametric-human/props/vehicle';
import { bodyCapsules } from 'parametric-human/solvers';
import { checkSeatbelt, evaluateCarEntry, evaluateDriving, fitCarDriver, fitSeatbelt, planCarEntry, planDriving } from 'parametric-human/solvers/driving';
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';

const folder = process.env.HUMAN_BASES, skip = !folder && 'Set HUMAN_BASES to a folder with the adult bases', degree = Math.PI / 180;
const person = async (sex, recipe) => assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { level: 'live', ...recipe });
const at = b => b.getWorldPosition(new Vector3()), sides = ['left', 'right'];
const PEOPLE = { small: ['female', { heightScale: .93, wardrobe: ['contrast_v_neck', 'jeans', 'court_sneaker'] }], broad: ['female', { build: 'soft', wardrobe: ['henley', 'chinos', 'court_sneaker'] }], tall: ['male', { heightScale: 1.07, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] }] };
const triangles = root => { let n = 0; root.traverse(m => { if (m.isMesh && m.visible) n += (m.geometry.index ?? m.geometry.attributes.position).count / 3; }); return n; };

test('a car or a scooter that nobody fits is refused, and so is a misspelt measure', () => {
  assert.throws(() => readCar({ wheel: { size: .4 } }), /size/);
  assert.throws(() => readCar({ sill: { top: .2 } }), /sill/);
  assert.throws(() => readCar({ opening: CAR.opening.map(([z, y]) => [z, Math.min(y, 1.1)]) }), /roof rail/);
  assert.throws(() => readEScooter({ bar: { height: .7 } }), /too small/);
  assert.equal(readCar({ wheel: { radius: .19 } }).wheel.grip, CAR.wheel.grip);
});

test('each level of the car and the scooter is lighter than the next', () => {
  for (const make of [level => createCar({}, { level }), level => createEScooter({}, { level })]) {
    const [crowd, live, still] = ['crowd', 'live', 'still'].map(level => triangles(make(level)));
    assert.ok(crowd < live / 2 && live < still / 1.5, [crowd, live, still].join(' '));
  }
});

// One person after the other: each stands for a size, and all get the whole drive.
for (const [name, [sex, recipe]] of Object.entries(PEOPLE)) test(`a ${name} driver reaches everything and lets go of nothing in a turn`, { skip }, async () => {
  const human = await person(sex, recipe), driver = fitCarDriver(human), car = createCar(driver.car, { level: 'crowd' }), far = [], held = s => sides.filter(side => s.hands[side].held === 1);
  const rim = car.getObjectByName('rim');
  for (const technique of ['hand_over_hand', 'pull_push']) {
    const plan = planDriving(driver, { duration: 6, technique, turns: [{ time: .8, angle: 300 }] }), marks = {};
    for (let t = 0; t <= 6; t += .05) {
      const s = evaluateDriving(driver, plan, t);
      moveCar(car, s); car.updateMatrixWorld(true);
      if (!held(s).length) far.push([technique, t, 'no hand']);
      for (const side of sides) {
        if (!held(s).includes(side)) { delete marks[side]; continue; }
        // A closed hand goes round with the rim: it keeps its place along it.
        // 13 mm: the palm rolls round the rim as the arm comes down, which takes the knuckle up to 12.5 mm along it in a grip that stays closed.
        const spot = rim.worldToLocal(at(human.bones['middle_01_' + side[0]])), angle = Math.atan2(spot.y, spot.x), slip = 1000 * driver.car.wheel.radius * Math.abs(Math.atan2(Math.sin(angle - (marks[side] ??= angle)), Math.cos(angle - marks[side])));
        if (slip > 13) far.push([technique, +t.toFixed(2), side, 'slips', +slip.toFixed(0)]);
        if (s.hands[side].positionError > .003) far.push([technique, +t.toFixed(2), side, 'misses', +(1000 * s.hands[side].positionError).toFixed(0)]);
      }
    }
  }
  assert.deepEqual(far, []);
  // The gear changes under the hand and with the clutch down.
  const plan = planDriving(driver, { duration: 4, gear: 3, gears: [{ time: 1.5, gear: 4 }] });
  for (let t = 1.5; t <= 1.92; t += .06) {
    const s = evaluateDriving(driver, plan, t), knob = new Vector3(...s.gear), palm = at(human.bones['hand_' + driver.inner[0]]).lerp(at(human.bones['middle_01_' + driver.inner[0]]), .7);
    assert.ok(s.pedals.clutch > .95, 'the clutch is up at ' + t);
    assert.ok(palm.distanceTo(knob) < .06, 'the palm is ' + palm.distanceTo(knob).toFixed(3) + ' m from the knob');
  }
  // The head is under the roof, and the driver looks over the rim.
  evaluateDriving(driver, plan, 0);
  const eye = at(human.bones.head).y;
  assert.ok(eye < driver.car.roof - .1 && eye > driver.car.wheel.at[1] + .12, 'the head is at ' + eye);
  human.dispose();
});

// How deep a capsule of the body is in the lintel, the pillars or the sill.
function insideFrame(human, car, k, parts) {
  let deep = -Infinity;
  const p = new Vector3(), q = new Vector3();
  for (const c of bodyCapsules(human)) if (parts.includes(c.part)) for (let i = 0; i <= 6; i++) {
    p.fromArray(c.a).lerp(q.fromArray(c.b), i / 6);
    if (k * p.x < car.half || k * p.x > car.half + car.sill.deep) continue;
    for (let j = 1; j < car.opening.length - 1; j++) {
      // Inwards of each edge of the opening, from the rear pillar to the hinges.
      const [[z0, y0], [z1, y1]] = [car.opening[j - 1], car.opening[j]], long = Math.hypot(z1 - z0, y1 - y0), inward = ((z1 - z0) * (y0 - p.y) + (y1 - y0) * (p.z - z0)) / long;
      deep = Math.max(deep, c.radius - inward);
    }
  }
  return deep;
}

for (const style of ['legs_first', 'seat_first']) test(`${style}: in under the roof and over the sill, and out the same way`, { skip }, async () => {
  for (const [sex, recipe] of [PEOPLE.small, PEOPLE.tall]) {
    const human = await person(sex, recipe), driver = fitCarDriver(human), { car, k } = driver, plan = planCarEntry(driver, { style }), out = planCarEntry(driver, { style, direction: 'out' });
    let head = -Infinity, low = Infinity;
    for (let t = 0; t <= plan.duration; t += .04) {
      const s = evaluateCarEntry(driver, plan, t);
      head = Math.max(head, insideFrame(human, car, k, ['head']));
      for (const side of sides) {
        const { ankle } = s.feet[side], sole = ankle.y - driver.rig[side].height;
        if (k * ankle.x > car.half && k * ankle.x < car.half + car.sill.deep) low = Math.min(low, sole - car.sill.top);
        // Outside on the road and inside on the floor, never below either.
        assert.ok(sole > (k * ankle.x > car.half ? 0 : car.floor) - .06, `${side} foot at ${sole.toFixed(3)} at ${t.toFixed(2)} s`);
      }
    }
    assert.ok(head < 0, `the head is ${(1000 * head).toFixed(0)} mm in the frame`);
    assert.ok(low > 0, `a foot goes ${(-1000 * low).toFixed(0)} mm through the sill`);
    // Getting in ends where driving begins, and getting out begins there.
    const names = ['pelvis', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'], pose = show => (show(), names.map(n => at(human.bones[n])));
    const drive = pose(() => evaluateDriving(driver, planDriving(driver), 0));
    for (const [what, show] of [['in', () => evaluateCarEntry(driver, plan, plan.duration)], ['out', () => evaluateCarEntry(driver, out, 0)]]) pose(show).forEach((p, i) => assert.ok(p.distanceTo(drive[i]) < .03, `${what}: ${names[i]} is ${p.distanceTo(drive[i]).toFixed(3)} m from where driving has it`));
    human.dispose();
  }
});

test('a door on the right is entered as the mirror image of one on the left', { skip }, async () => {
  const human = await person(...PEOPLE.small), show = drive => { const d = fitCarDriver(human, { drive }), plan = planCarEntry(d); evaluateCarEntry(d, plan, 1.4); return ['pelvis', 'head', 'foot_l', 'foot_r'].map(n => at(human.bones[n])); };
  const [pelvis, head, l, r] = show('left'), mirror = show('right');
  for (const [a, b] of [[pelvis, mirror[0]], [head, mirror[1]], [l, mirror[3]], [r, mirror[2]]]) assert.ok(Math.hypot(a.x + b.x, a.y - b.y, a.z - b.z) < .02);
  human.dispose();
});

test('the belt lies on every chest and coat without going through', { skip }, async () => {
  for (const [sex, recipe] of [['female', { wardrobe: ['contrast_v_neck', 'jeans', 'court_sneaker'], chest: { size: .9 } }], ['female', { build: 'soft', wardrobe: ['peacoat', 'jeans', 'court_sneaker'] }], ['male', { morphs: { weight: .5 }, wardrobe: ['puffer_jacket', 'chinos', 'court_sneaker'] }]]) {
    const human = await person(sex, recipe), driver = fitCarDriver(human), belt = fitSeatbelt(driver), plan = planDriving(driver, { turns: [{ time: .5, angle: 270 }] });
    // At rest, and with one arm lifted across the other, where a belt could slip off the shoulder.
    for (const t of [0, 1.3, 1.5]) {
      const { belt: worn } = evaluateDriving(driver, plan, t, { belt }), { through, touching } = checkSeatbelt(driver, worn), { bones } = human;
      assert.ok(through < .001, `${recipe.wardrobe[0]}: ${(1000 * through).toFixed(1)} mm of the body is in front of the belt`);
      assert.ok(touching > (t ? .1 : .2), `${recipe.wardrobe[0]}: only ${(100 * touching).toFixed(0)}% of the belt lies on anything`);
      // Across the shoulder between the neck and the joint of the arm, and low on the hips.
      const neck = at(bones.neck_01), arm = at(bones.upperarm_l), collar = at(bones.clavicle_l).z, rows = worn.shoulder.rows.map(row => row[2]).filter(p => p.y > arm.y - .1), n = rows.findIndex((p, i) => i && p.z >= collar);
      const across = rows[n - 1].clone().lerp(rows[n], (collar - rows[n - 1].z) / (rows[n].z - rows[n - 1].z)), share = (across.x - neck.x) / (arm.x - neck.x);
      assert.ok(share > .25 && share < 1 && across.y > arm.y, 'the belt crosses the collarbone at ' + share.toFixed(2));
      assert.ok(Math.max(...worn.lap.rows.map(row => row[2].y)) < at(bones.thigh_l).y + .2, 'the lap belt has slipped up to the belly');
    }
    human.dispose();
  }
});

test('the foot that kicks stays where it is on the road, the other one on the deck', { skip }, async () => {
  for (const [sex, recipe] of [PEOPLE.small, PEOPLE.tall]) {
    const human = await person(sex, recipe), rider = fitScooterRider(human), scooter = createEScooter(rider.scooter, { level: 'crowd' }), { front, rear } = rider, ball = side => at(human.bones['ball_' + side[0]]);
    const plan = planScooterRide(rider, { duration: 8, speed: 0, cruise: 3, pushes: [.6, 1.7], brake: { time: 4.5, to: 0 } });
    let start, deck, kicks = 0;
    for (let t = 0; t <= 8; t += .05) {
      const s = evaluateScooterRide(rider, plan, t), foot = ball(rear);
      moveEScooter(scooter, s); scooter.updateMatrixWorld(true);
      if (s.down) { if (!start) { start = foot.clone(); kicks++; } assert.ok(start.distanceTo(foot) < .012, `the foot slides ${(1000 * start.distanceTo(foot)).toFixed(0)} mm at ${t.toFixed(2)} s`); assert.ok(foot.y < .06, 'the foot is above the road'); } else start = null;
      const stands = scooter.worldToLocal(ball(front));
      deck ??= stands.clone();
      assert.ok(deck.distanceTo(stands) < .004, `the standing foot moves ${(1000 * deck.distanceTo(stands)).toFixed(0)} mm on the deck`);
      for (const side of sides) assert.ok(s.hands[side].positionError < .002, side + ' hand misses the grip');
    }
    assert.equal(kicks, 3, 'two pushes and a stop');
    human.dispose();
  }
});

test('the scooter leans by what its speed and its bend ask for', { skip }, async () => {
  const human = await person(...PEOPLE.tall), rider = fitScooterRider(human), plan = planScooterRide(rider, { duration: 5, speed: 5, cruise: 5, turns: [{ time: .5, seconds: 3, radius: -9 }] });
  const { lean, speed } = evaluateScooterRide(rider, plan, 2.5), right = plan.read.turn(4.8);
  assert.ok(Math.abs(lean + Math.atan(speed ** 2 / 9 / 9.81)) < .4 * degree, 'leans by ' + lean / degree);
  assert.ok(right < -.5, 'goes round to the left');
  assert.throws(() => planScooterRide(rider, { speed: 7, turns: [{ time: 1, radius: 6 }] }), /too tight/);
  human.dispose();
});
