// Look at the posed triangles and joints, independently of the solver's targets.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { createCar, createSeatbelt, moveCar } from 'parametric-human/props/vehicle';
import { checkSeatbelt, evaluateCarEntry, evaluateDriving, fitCarDriver, fitSeatbelt, planCarEntry, planDriving } from 'parametric-human/solvers/driving';
import { evaluateScooterRide, fitScooterRider, planScooterRide } from 'parametric-human/solvers/scooter';
import { hipOf } from '../src/shared/vehicle.mjs';
import { headRoom } from '../src/solvers/car-entry.mjs';
import { dressUp, placeFeet, seated } from '../src/solvers/car-seat.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { release } from './support/release.mjs';

enableWardrobeStyling();

const folder = process.env.HUMAN_BASES, degree = Math.PI / 180;
const at = bone => bone.getWorldPosition(new Vector3());
const up = new Vector3(0, 1, 0), hips = bones => at(bones.thigh_l).lerp(at(bones.thigh_r), .5);
const turn = bone => bone.getWorldQuaternion(new Quaternion());

for (const file of (folder ? await readdir(folder) : []).filter(f => /^(fe)?male_base\.glb$/.test(f))) {
  const female = file.startsWith('female'), base = await loadHuman(join(folder, file));
  function person(recipe) {
    const human = assembleHuman(base, { level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'], ...recipe });
    release(human);
    return human;
  }

  // The head used to dive between two raised arms. Check the actual pitch
  // through the opening, including between the planner's clearance samples.
  test(`${file}: a broad driver ducks under the rail without hanging from the door`, () => {
    const human = person({ build: female ? 'soft' : 'broad', heightScale: female ? 1 : 1.07 });
    const driver = fitCarDriver(human), plan = planCarEntry(driver), { bones } = human;
    const rest = turn(bones.spine_03).invert();
    for (let t = .85; t <= 2.1; t += .035) {
      const { hands } = evaluateCarEntry(driver, plan, t);
      const lean = up.angleTo(up.clone().applyQuaternion(turn(bones.spine_03).multiply(rest))) / degree;
      assert.ok(lean < 50, `chest tipped ${lean}° at ${t} s`);
      assert.ok(headRoom(human, driver) > 0, `head in the frame at ${t} s`);
      for (const hand of Object.values(hands)) if (hand.held) assert.ok(hand.positionError < .003, `missed ${hand.on} by ${hand.positionError} m at ${t} s`);
    }
  });

  test(`${file}: the trunk does not double over the inner knee on a seat-first exit`, () => {
    const human = person({ build: 'lean', heightScale: 1.07 }), driver = fitCarDriver(human);
    const plan = planCarEntry(driver, { style: 'seat_first', direction: 'out' }), { bones } = human;
    const rest = turn(bones.spine_03).invert().multiply(turn(bones.pelvis));
    for (let t = 3; t < 4.25; t += .04) {
      evaluateCarEntry(driver, plan, t);
      const fold = turn(bones.spine_03).multiply(rest).angleTo(turn(bones.pelvis)) / degree;
      assert.ok(fold < 43, `back folded ${fold}° at ${t} s`);
      assert.ok(headRoom(human, driver) > 0, `head in the frame at ${t} s`);
    }
  });

  test(`${file}: the outside arm clears the seat back and raised knee while the shins pass the sill`, () => {
    const human = person(female ? { build: 'soft' } : { build: 'lean', heightScale: 1.07 });
    const driver = fitCarDriver(human), { car, setting, back } = driver;
    const plan = planCarEntry(driver, { style: 'seat_first', direction: 'out' });
    const seat = new Vector3(...hipOf(car, setting)), front = new Vector3(0, Math.sin(back * degree), Math.cos(back * degree));
    for (let t = 2.64; t < 4.25; t += .04) {
      evaluateCarEntry(driver, plan, t);
      // When the inside foot is high over the sill, the outside leg
      // should already be dropping, not kicking out alongside it.
      if (t > 3.25 && t < 3.5) {
        const lead = at(human.bones.foot_r).y - at(human.bones.foot_l).y;
        assert.ok(lead > .15, `feet swung out together at ${t} s`);
      }
      // The centre of the backrest is 115 mm behind the seat reference point.
      const elbow = at(human.bones.lowerarm_l), local = elbow.clone().sub(seat);
      if (Math.abs(local.x) < car.seat.width / 2) assert.ok(local.dot(front) + .115 > .04, `elbow in seat at ${t} s`);
      // The knee can pass through the middle of the forearm even when
      // the elbow itself is clear on the far side.
      const thigh = new Line3(at(human.bones.thigh_l), at(human.bones.calf_l));
      const forearm = new Line3(elbow, at(human.bones.hand_l)), p = new Vector3(), q = new Vector3();
      for (let j = 0; j <= 12; j++) {
        forearm.at(j / 12, p);
        assert.ok(thigh.closestPointToPoint(p, true, q).distanceTo(p) > .12, `arm in thigh at ${t} s`);
      }
      // The stowed belt hangs beside the seat, behind the elbow.
      const strap = new Line3(new Vector3(...car.belt.guide), new Vector3(...car.belt.anchor));
      for (const [a, b] of [[at(human.bones.upperarm_l), elbow], [elbow, at(human.bones.hand_l)]]) for (let j = 0; j <= 12; j++) {
        p.lerpVectors(a, b, j / 12);
        assert.ok(strap.closestPointToPoint(p, true, q).distanceTo(p) > .1, `arm in the hanging belt at ${t} s`);
      }
      // The foot can land beyond the sill with the knee still inside the car.
      for (const side of ['l', 'r']) {
        const knee = at(human.bones['calf_' + side]), ankle = at(human.bones['foot_' + side]);
        for (let j = 0; j <= 20; j++) {
          const { x, y } = knee.clone().lerp(ankle, j / 20);
          const distance = Math.hypot(Math.max(0, car.half - x, x - car.half - car.sill.deep), Math.max(0, y - car.sill.top));
          assert.ok(distance > .055, `${side} shin in sill at ${t} s`);
        }
      }
    }
  });

  // Both hands used to hang in the air ahead of the driver, past the face,
  // and the elbow flew up beside the shoulder on the way down from the door.
  test(`${file}: hands hold the door and lie on the leg while the driver turns in the seat`, () => {
    const human = person(female ? { build: 'soft' } : { build: 'lean', heightScale: 1.07 }), { bones } = human;
    const driver = fitCarDriver(human), out = planCarEntry(driver, { style: 'seat_first', direction: 'out' });
    const rest = turn(bones.head).invert(), face = new Vector3(0, .06, .09);
    for (let t = 2.64; t < 4.05; t += .04) {
      const { hands } = evaluateCarEntry(driver, out, t);
      const nose = face.clone().applyQuaternion(turn(bones.head).multiply(rest)).add(at(bones.head));
      for (const s of ['l', 'r']) assert.ok(at(bones['hand_' + s]).distanceTo(nose) > .15, `${s} hand in the face at ${t} s`);
      if (t > 3.7) for (const hand of Object.values(hands)) assert.ok(hand.held && hand.positionError < .003, `hand on nothing at ${t} s`);
    }
    const enter = planCarEntry(driver);
    for (let t = 1.42; t < 2.2; t += .04) {
      evaluateCarEntry(driver, enter, t);
      const drop = at(bones.upperarm_l).y - at(bones.lowerarm_l).y;
      assert.ok(drop > .12, `elbow out beside the shoulder at ${t} s, ${drop} m below it`);
    }
    // The elbow whipped round the arm's own axis just before the hand landed.
    let previous;
    for (let t = 1.2; t < 1.9; t += .02) {
      evaluateCarEntry(driver, enter, t);
      const elbow = at(bones.lowerarm_l), moved = previous ? elbow.distanceTo(previous) : 0;
      assert.ok(moved < .065, `elbow jumped ${moved} m at ${t} s`);
      previous = elbow;
    }
  });

  // The toes of the last foot out went up to 15 cm into the lining of the open door.
  test(`${file}: the shoes pass between the open door and the seat on a seat-first exit`, () => {
    const human = person(female ? { build: 'soft' } : { build: 'lean', heightScale: 1.07 });
    const driver = fitCarDriver(human), plan = planCarEntry(driver, { style: 'seat_first', direction: 'out' });
    const car = createCar(driver.car), door = [], shoes = human.lod[0].filter(m => m.material.name === 'Garment_feet');
    car.getObjectByName('door').traverse(o => { if (o.isMesh) door.push(o); });
    for (const { geometry: g } of door) if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
    assert.ok(door.length && shoes.length);
    for (let t = 3.2; t < 3.7; t += .04) {
      moveCar(car, evaluateCarEntry(driver, plan, t));
      car.updateMatrixWorld(true);
      const hit = firstCrossing(shoes, door);
      assert.ok(!hit, `shoe in the door at ${t} s near ${hit?.point.toArray()}`);
    }
  });

  test(`${file}: a running kick follows through behind the hip without a stoop or a nod`, () => {
    const human = person({ build: female ? 'broad' : 'lean' }), { bones } = human;
    const rider = fitScooterRider(human, {}, { front: female ? 'right' : 'left' });
    const plan = planScooterRide(rider, { speed: 0, pushes: [.6, 1.7] }), rest = turn(bones.head).invert();
    let behind = 0;
    for (let t = 1.65; t < 2.65; t += .025) {
      const s = evaluateScooterRide(rider, plan, t), hip = hips(bones), ankle = at(bones['foot_' + rider.rear[0]]);
      const lean = at(bones.neck_01).sub(hip).angleTo(up) / degree;
      const nod = Math.asin(new Vector3(0, 0, 1).applyQuaternion(turn(bones.head).multiply(rest)).y) / degree;
      assert.ok(lean < 18 && Math.abs(nod) < 5, `lean ${lean}°, nod ${nod}° at ${t} s`);
      if (t > plan.kicks[1].end) behind = Math.max(behind, hip.z - ankle.z);
      for (const hand of Object.values(s.hands)) assert.ok(hand.positionError < .002, `missed grip at ${t} s`);
    }
    assert.ok(behind > .4 * rider.reach[rider.rear], `foot only swung back ${behind} m`);
  });

  test(`${file}: turning the wheel keeps the diagonal between the raised sleeve and the coat front`, () => {
    const human = person({ build: female ? 'soft' : 'broad', age: female ? 48 : 38,
      wardrobe: [{ id: 'oxford_shirt', tuck: 'out' }, 'peacoat', 'chinos', 'court_sneaker'] });
    const driver = fitCarDriver(human), belt = fitSeatbelt(driver), plan = planDriving(driver, { turns: [{ time: .5, angle: 270 }] });
    const coat = human.lod[0].filter(m => m.isSkinnedMesh && m.material.name === 'Garment_outerwear');
    let previous;
    for (const t of [1.35, 1.4, 1.45, 1.5]) {
      const { belt: worn } = evaluateDriving(driver, plan, t, { belt });
      // A steering hand travelling across the body must not make
      // the diagonal jump sideways by half its width in one frame.
      const neck = at(human.bones.neck_01);
      const track = worn.shoulder.rows.map(row => row[2].clone().sub(neck));
      if (previous) {
        const jump = Math.max(...track.map((p, i) => p.distanceTo(previous[i])));
        assert.ok(jump < worn.width / 2, `diagonal jumped ${jump} m at ${t} s`);
      }
      previous = track;
      const hit = firstCrossing([createSeatbelt(worn).getObjectByName('shoulder')], coat);
      assert.ok(!hit, `diagonal crossed the peacoat at ${t} s near ${hit?.point.toArray()}`);
      // A ray from the raised shoulder used to count the lap as a fold on the chest.
      const { through } = checkSeatbelt(driver, worn);
      assert.ok(through < .001, `body protruded by ${through} m at ${t} s`);
    }
  });

  const looks = female ? [['soft', 'peacoat', 'out'], ['lean', 'cardigan', null]] : [[undefined, null, 'out'], ['broad', 'blazer', 'in']];
  for (const [build, coat, tuck] of looks) test(`${file}: belt clears and compresses the ${coat ?? 'Oxford placket'} ${tuck ? 'with shirt tucked ' + tuck : 'on the passenger'}`, () => {
    const human = person({ age: coat ? 42 : 71, build, wardrobe: [...tuck ? [{ id: 'oxford_shirt', tuck }] : [], ...coat ? [coat] : [], 'chinos', 'court_sneaker'] });
    const passenger = tuck !== 'out', driver = fitCarDriver(human, { drive: passenger ? 'right' : 'left' }), belt = fitSeatbelt(driver);
    if (passenger) {
      // The opposite seat, hands at rest instead of on a wheel.
      const pose = seated(driver);
      for (const joint of ['shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r']) delete pose.joints[joint];
      human.setPose(pose);
      placeFeet(driver);
      dressUp(driver);
    } else {
      const plan = planDriving(driver, { turns: [{ time: .5, angle: 270 }] });
      evaluateDriving(driver, plan, 1.35);
    }
    const clothes = human.lod[0].filter(m => m.isSkinnedMesh && m.material.name.startsWith('Garment_'));
    const copy = () => clothes.map(m => m.geometry.attributes.position.array.slice());
    const before = copy(), worn = belt.lay(), group = createSeatbelt(worn);
    for (const name of ['lap', 'shoulder']) {
      const hit = firstCrossing([group.getObjectByName(name)], clothes);
      assert.ok(!hit, `${name} crossed ${hit?.meshB.material.name} at ${hit?.point.toArray()}`);
    }
    const { through, touching } = checkSeatbelt(driver, worn);
    assert.ok(through < .001 && touching > .1, `through ${through}, touching ${touching}`);
    const pressed = copy();
    assert.ok(pressed.some((p, i) => p.some((v, j) => Math.abs(v - before[i][j]) > .001)), 'no pressure under the belt');
    belt.lay();
    assert.deepEqual(copy(), pressed, 'the impression deepened on a second lay');
    belt.stow();
    assert.deepEqual(copy(), before, 'the clothes stayed dented after unbuckling');
  });
}
