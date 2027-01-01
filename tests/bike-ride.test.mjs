// A ride on a bicycle with everything in it, looked at from outside the solver: the
// joints and the skin of the rider against the bicycle and the road.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createBicycle } from 'parametric-human/props/activities';
import { evaluateBikeRide, planBikeRide } from 'parametric-human/solvers/bike-ride';
import { brakeLever } from '../src/shared/bicycle.mjs';
import { posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' }, sides = ['left', 'right'], degree = Math.PI / 180;
const whole = { duration: 19, standing: [{ time: 1, seconds: 2.4 }], turns: [{ time: 5, seconds: 2, radius: 7 }], stops: [{ time: 12, seconds: 2.8 }] };
const v = (x, y, z) => new Vector3(x, y, z), at = (human, name) => human.bones[name].getWorldPosition(v());
const stand = assembleHuman(syntheticHuman());

test('one second gives one pose, and nothing jumps from one part of the ride to the next', () => {
  const plan = planBikeRide({ skeleton: stand.skeleton, yaw: .6, ...whole }), pose = posing(stand)(t => evaluateBikeRide(stand.skeleton, plan, t));
  smooth('bicycle ride', t => { const places = pose(t), hub = evaluateBikeRide(stand.skeleton, plan, t).origin; return { ...Object.fromEntries(Object.entries(places).map(([name, p]) => [name, name.endsWith('turn') ? p : p.clone().sub(hub)])), hub }; }, { to: plan.duration, step: 1 / 25, fastest: 7 });
});

// Fails when a wheel slides sideways, floats, or turns by another way than it goes.
test('both wheels roll on the road without slipping, upright and in a bend', () => {
  const plan = planBikeRide({ skeleton: stand.skeleton, yaw: -.4, ...whole }), bicycle = createBicycle(plan), { wheelRadius } = plan.bike;
  const look = t => {
    bicycle.update(evaluateBikeRide(stand.skeleton, plan, t)); bicycle.group.updateMatrixWorld(true);
    return ['front', 'rear'].map(name => { const wheel = bicycle.group.getObjectByName(name + '-wheel'), axle = v(1, 0, 0).transformDirection(wheel.matrixWorld); return { hub: wheel.getWorldPosition(v()), axle, spin: wheel.rotation.x }; });
  };
  for (let t = 0; t < 18.9; t += .1) {
    const h = .01, now = look(t), then = look(t + h);
    now.forEach((wheel, i) => {
      const { hub, axle } = wheel, tilt = Math.hypot(axle.x, axle.z), low = hub.y - plan.tyre - (wheelRadius - plan.tyre) * tilt;
      assert.ok(Math.abs(low) < .002, `wheel ${i} is ${(1000 * low).toFixed(1)} mm off the road at ${t.toFixed(1)} s`);
      // Seen on the road: the way of the lowest point, not that of the hub, which swings with the lean.
      const touch = ({ hub, axle }) => hub.clone().add(v(0, -1, 0).projectOnPlane(axle).normalize().multiplyScalar(wheelRadius - plan.tyre)).setY(0);
      const way = touch(then[i]).sub(touch(wheel)), aside = way.dot(axle.clone().setY(0).normalize()) / h;
      assert.ok(Math.abs(aside) < .16, `wheel ${i} slides sideways at ${aside.toFixed(2)} m/s at ${t.toFixed(1)} s`);
      if (i) assert.ok(Math.abs(way.length() - (then[i].spin - wheel.spin) * wheelRadius) / h < .05, 'the rear wheel spins or drags at ' + t.toFixed(1) + ' s');
    });
  }
  bicycle.dispose();
});

test('the lean holds the rider up in the bend, to the side of the bend', () => {
  for (const [radius, speed] of [[7, 4], [-6, 3.5], [14, 6]]) {
    const plan = planBikeRide({ skeleton: stand.skeleton, speed, duration: 9, turns: [{ time: 2, seconds: 3, radius }] }), h = .05;
    const { lean, steer, pedals } = evaluateBikeRide(stand.skeleton, plan, 4.2), p = [4.2 - h, 4.2, 4.2 + h].map(t => evaluateBikeRide(stand.skeleton, plan, t).origin);
    const pull = p[0].add(p[2]).addScaledVector(p[1], -2).divideScalar(h * h).setY(0).length();
    assert.ok(Math.abs(Math.tan(Math.abs(lean)) - pull / 9.81) < .02 && Math.sign(lean) === Math.sign(radius) && Math.sign(steer) === Math.sign(radius), `${lean / degree}° for ${pull} m/s²`);
    // A pedal on the inside would scrape along the road.
    if (Math.abs(lean) > 9 * degree) assert.ok(pedals[radius > 0 ? 'right' : 'left'].y > .8 * plan.bike.crankLength, 'the inner pedal is down');
    // A bicycle is steered the other way for a moment to make it lean.
    assert.ok(Math.sign(evaluateBikeRide(stand.skeleton, plan, 2.12).steer) === -Math.sign(radius));
  }
});

test('requests that nobody can ride are refused', () => {
  const { skeleton } = stand, no = (options, say) => assert.throws(() => planBikeRide({ skeleton, ...options }), say);
  no({ turns: [{ time: 2, radius: 3 }], speed: 6 }, /tight/); no({ turns: [{ time: 2, radius: NaN }] }); no({ sped: 3 }, /sped/); no({ speed: 0 }, RangeError);
  no({ stops: [{ time: 1 }] }, /braking/); no({ stops: [{ time: 5, seconds: 2 }, { time: 7 }] }, /between two stops/); no({ stops: [{ time: 6, foot: 'left' }] }, /foot/); no({ stops: [{ time: 6, side: 'up' }] }, /left or right/);
  no({ turns: [{ time: 5, radius: 9 }], stops: [{ time: 7 }] }, /stop/); no({ standing: [{ time: 1, seconds: 3 }, { time: 3, seconds: 3 }] }, /overlap/);
  assert.throws(() => evaluateBikeRide(skeleton, planBikeRide({ skeleton }), NaN), TypeError);
});

test('a ride can start on one foot, on either side, and end on it', () => {
  for (const side of sides) {
    const plan = planBikeRide({ skeleton: stand.skeleton, duration: 14, stops: [{ time: 0, seconds: 2, side }, { time: 11, side }] });
    const { origin, feet } = evaluateBikeRide(stand.skeleton, plan, 0), first = origin.clone(), planted = feet[side].ankle.clone();
    assert.equal(Math.sign(planted.x - first.x), side === 'left' ? 1 : -1);
    for (const t of [.5, 1, 1.8]) { const now = evaluateBikeRide(stand.skeleton, plan, t); assert.ok(now.feet[side].ankle.distanceTo(planted) < 2e-3 && now.origin.distanceTo(first) < 2e-3); }
    assert.equal(evaluateBikeRide(stand.skeleton, plan, 6).down, 0);
    const end = evaluateBikeRide(stand.skeleton, plan, 14); assert.ok(end.down === 1 && end.speed === 0);
  }
});

// Fails when a wrist reaches its limit at a stop and turns the fist off its grip.
test('both fists stay straight on their grips before, at and after a stop', () => {
  for (const side of sides) {
    const plan = planBikeRide({ skeleton: stand.skeleton, duration: 11, stops: [{ time: 4, seconds: 2.5, side }] });
    for (let t = 1; t < 9; t += .1) {
      const { hands, orientation, steer } = evaluateBikeRide(stand.skeleton, plan, t), bar = v(1, 0, 0).applyQuaternion(orientation.clone().multiply(new Quaternion().setFromAxisAngle(plan.joints.axis, -steer)));
      for (const hand of sides) { const askew = v(1, 0, 0).applyQuaternion(hands[hand].orientation).angleTo(bar) / degree; assert.ok(askew < 1, `the ${hand} fist is ${askew.toFixed(1)}° askew on its grip at ${t.toFixed(1)} s`); }
    }
  }
});

for (const family of ['female', 'male']) {
  const rider = async (t, recipe) => { const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['hoodie', 'chinos', 'runner'], accessories: ['backpack'], ...recipe }); t.after(() => human.dispose()); return human; };
  // Fails when a fist slides along the bar, a shoe leaves its pedal or floats over it,
  // or the foot at a stop walks, hangs in the air or sinks in.
  test(`${family}: hands and feet stay on what they hold through the whole ride`, needs, async t => {
    const human = await rider(t), { skeleton } = human, plan = planBikeRide({ skeleton, position: { x: 2, y: .3, z: -1 }, yaw: 1.1, ...whole }), bicycle = createBicycle(plan), drive = createHelperDriver(human), held = {};
    let planted = null, stood = 0;
    for (let s = 0; s <= plan.duration; s += .06) {
      const state = evaluateBikeRide(skeleton, plan, s); bicycle.update(state); drive(); human.root.updateMatrixWorld(true); bicycle.group.updateMatrixWorld(true);
      const steering = bicycle.group.getObjectByName('bicycle-steering');
      for (const side of sides) for (const name of ['hand_', 'middle_01_', 'ring_03_']) {
        const own = steering.worldToLocal(at(human, name + side[0])).sub(plan.bike.grips[side]);
        // The fist turns about the bar as the trunk rises. It never moves along it or off it.
        const now = [own.x, Math.hypot(own.y, own.z)], was = held[name + side] ??= now;
        now.forEach((x, i) => assert.ok(Math.abs(x - was[i]) < .003, `${name}${side} slips ${(1000 * (x - was[i])).toFixed(1)} mm at ${s.toFixed(2)} s`));
      }
      for (const side of sides) {
        const foot = human.bones['foot_' + side[0]], pedal = bicycle.group.getObjectByName(side + '-pedal'), off = side === 'left' && s > plan.rest[0].off && s < plan.rest[0].back;
        if (!off) {
          const ball = pedal.worldToLocal(at(human, 'ball_' + side[0])), was = held['ball' + side] ??= ball;
          assert.ok(ball.distanceTo(was) < .002, `${side} shoe moves ${(1000 * ball.distanceTo(was)).toFixed(1)} mm on its pedal at ${s.toFixed(2)} s`);
        }
        assert.ok(foot.getWorldPosition(v()).distanceTo(state.feet[side].ankle) < 1e-3, `the ${side} leg is too short at ${s.toFixed(2)} s`);
        if (side === 'left' && state.down) {
          const now = at(human, 'ball_l'); planted ??= now; stood++;
          assert.ok(now.distanceTo(planted) < .002, `the foot on the road walks at ${s.toFixed(2)} s`);
          let low = Infinity; const p = v();
          for (const mesh of human.lod[0]) if (/feet/.test(mesh.material.name)) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 3) { mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld); if (p.distanceTo(now) < .16) low = Math.min(low, p.y - .3); }
          assert.ok(Math.abs(low) < .008, `the shoe is ${(1000 * low).toFixed(1)} mm off the road at ${s.toFixed(2)} s`);
        }
      }
    }
    assert.ok(stood > 40, 'the foot hardly stands');
    bicycle.dispose();
  });

  // Fails when nobody brakes, when the lever stays behind or when a finger goes through it.
  test(`${family}: two fingers pull each brake lever before a stop and let go after it`, needs, async t => {
    const human = await rider(t), { skeleton } = human, plan = planBikeRide({ skeleton, duration: 10, stops: [{ time: 4, seconds: 2 }] }), bicycle = createBicycle(plan), p = v();
    const skin = human.lod[0].filter(m => /Human_skin/.test(m.material.name)).map(mesh => { const { skinIndex, position } = mesh.geometry.attributes, ids = []; for (let i = 0; i < position.count; i++) { const [, digit, s] = /^(index|middle)_0[1-3].*_([lr])$/.exec(skeleton.bones[skinIndex.getX(i)].name) ?? []; if (digit) ids.push([i, digit + s]); } return { mesh, ids }; });
    const look = s => {
      const state = evaluateBikeRide(skeleton, plan, s); bicycle.update(state); human.root.updateMatrixWorld(true); bicycle.group.updateMatrixWorld(true);
      const near = {};
      for (const { mesh, ids } of skin) for (const [i, finger] of ids) {
        const side = finger.endsWith('l') ? 'left' : 'right', lever = bicycle.group.getObjectByName('bicycle-brake-' + side), { a, b, pivot, radius } = brakeLever(side), way = b.clone().sub(a);
        lever.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld)).add(pivot).sub(a);
        near[finger] = Math.min(near[finger] ?? 1, p.distanceTo(way.multiplyScalar(Math.min(1, Math.max(0, p.dot(way) / way.lengthSq())))) - radius);
      }
      return { brake: state.brake, near: Object.values(near), turn: bicycle.group.getObjectByName('bicycle-brake-left').rotation.y };
    };
    for (let s = 1; s < 7; s += .07) {
      const { brake, near } = look(s);
      // A finger may graze the lever for a frame or two on its way out.
      assert.ok(Math.min(...near) > (brake > .75 ? -.002 : -.006), `a finger is ${(-1000 * Math.min(...near)).toFixed(1)} mm in the lever at ${s.toFixed(2)} s`);
      if (brake > .75) assert.ok(near.every(d => d < .003), `fingers ${near.map(d => (1000 * d).toFixed(0))} mm off the lever at ${s.toFixed(2)} s`);
    }
    assert.ok(look(3).turn > .15 && look(3).brake > .75 && look(5).brake > .75 && look(1).brake === 0 && look(6.5).brake === 0);
    bicycle.dispose();
  });

  // How far the figure and all it wears reach into the tubes, as rods. Fails when the
  // frame cuts through a thigh, a trouser leg, a coat or a backpack.
  test(`${family}: thighs, trousers, coat and backpack stay clear of the frame`, needs, async t => {
    const human = await rider(t, { build: 'broad', wardrobe: ['puffer_jacket', 'wide_leg_trousers', 'hiking_boot'] }), { skeleton } = human, plan = planBikeRide({ skeleton, ...whole }), drive = createHelperDriver(human), { joints: j, bike } = plan;
    const tubes = { 'top tube': [j.low, j.top, .018], 'down tube': [v(0, 0, 0), j.headBottom, .022], 'seat tube': [v(0, 0, 0), j.seatTube, .02], 'head tube': [j.headTop, j.headBottom, .024], stem: [j.headTop, j.grip, .013] };
    for (const s of [1.6, 1.9, 2.25, 2.6, 4.2, 6, 10.9, 11.3, 11.6, 11.9, 13, 14.2, 15, 15.3, 15.6, 15.9, 16.3]) {
      const state = evaluateBikeRide(skeleton, plan, s), into = new Quaternion().copy(state.orientation).invert(), p = v(), d = v();
      drive(); human.root.updateMatrixWorld(true);
      for (const mesh of human.lod[0]) for (let i = 0, { count } = mesh.geometry.attributes.position; i < count; i += 2) {
        mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).sub(state.origin).applyQuaternion(into);
        if (Math.abs(p.x) > .03) continue;
        assert.ok(p.y > bike.wheelRadius || Math.hypot(p.y - bike.front.y, p.z - bike.front.z) > bike.wheelRadius, `${mesh.material.name} in the front wheel at ${s} s`);
        for (const [name, [a, b, r]] of Object.entries(tubes)) {
          d.subVectors(b, a); const u = Math.min(1, Math.max(0, v().subVectors(p, a).dot(d) / d.lengthSq())), deep = r - p.distanceTo(d.multiplyScalar(u).add(a));
          assert.ok(deep < .010, `${mesh.material.name} ${(1000 * deep).toFixed(0)} mm in the ${name} at ${s} s`);
        }
      }
    }
  });
}
