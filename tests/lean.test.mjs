import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from '../src/index.mjs';
import { loadHuman } from '../src/node/index.mjs';
import { createLean } from '../src/solvers/lean.mjs';
import { legRoom } from './support/leg-room.mjs';

const bases = process.env.HUMAN_BASES;
const used = new WeakMap();
const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());

async function adult(t, family, recipe = {}) {
  const human = assembleHuman(await loadHuman(join(bases, `${family}_base.glb`)), { level: 'live', wardrobe: ['oxford_shirt', 'chinos', 'derby'], ...recipe });
  t.after(() => human.dispose());
  return human;
}

// Read rendered geometry independently of the solver's contact patches and
// report both the extreme and the vertex at which it occurs.
function extreme(human, cost, part = /./) {
  let value = Infinity, on;
  const p = new Vector3();
  for (const mesh of human.lod[0]) {
    if (!mesh.visible || mesh.skeleton !== human.skeleton || mesh.userData.contact === false) continue;
    if (!used.has(mesh)) {
      const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
      const ids = index ? [...new Set(index.array)] : Array.from({ length: position.count }, (_, i) => i);
      used.set(mesh, ids.map(id => {
        let strongest = 0;
        for (let k = 1; k < skinWeight.itemSize; k++) if (skinWeight.getComponent(id, k) > skinWeight.getComponent(id, strongest)) strongest = k;
        return [id, human.skeleton.bones[skinIndex.getComponent(id, strongest)].name];
      }));
    }
    for (const [id, bone] of used.get(mesh)) if (part.test(bone)) {
      mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
      const next = cost(p);
      if (next < value) { value = next; on = bone; }
    }
  }
  return { value, on };
}

function near({ value, on }, min, max, label) {
  assert.ok(value >= min && value <= max, `${label}: ${(1000 * value).toFixed(2)} mm at ${on}`);
}

function feet(human, floor) {
  return ['l', 'r'].map(side => {
    near(extreme(human, p => p.y - floor, new RegExp(`^(foot|ball)_${side}$`)), -.002, .003, `sole ${side}`);
    return at(human, 'foot_' + side);
  });
}

function snapshot(human) {
  return [human.root, ...human.skeleton.bones].flatMap(b => [...b.position, ...b.quaternion]);
}

test('wall supports the upper back while staggered or crossed feet stay planted', { skip: !bases }, async t => {
  const human = await adult(t, 'female', { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  const position = { x: .7, y: .12, z: -.4 }, yaw = .59;
  const ahead = p => (p.x - position.x) * Math.sin(yaw) + (p.z - position.z) * Math.cos(yaw);
  const across = p => (p.x - position.x) * Math.cos(yaw) - (p.z - position.z) * Math.sin(yaw);
  for (const stance of ['staggered', 'crossed']) {
    const lean = createLean(human, { kind: 'wall', stance, position, yaw });
    let planted;
    for (const time of [0, 3.25, 1.2, lean.duration]) {
      lean.sample(time);
      const contact = extreme(human, ahead);
      near(contact, -.001, .002, `${stance} wall at ${time}s`);
      near(extreme(human, ahead, /^(spine_0[23]|clavicle|scapula)/), -.001, .018, `${stance} upper back at ${time}s, nearest ${contact.on}`);
      const ankles = feet(human, position.y);
      if (planted) ankles.forEach((p, i) => assert.ok(p.distanceTo(planted[i]) < .001, `${stance} foot slides`));
      else planted = ankles;
      assert.ok(ahead(at(human, 'pelvis')) > .13);
      assert.ok((across(ankles[0]) > across(ankles[1])) === (stance === 'staggered'));
    }
    lean.dispose();
    lean.dispose();
    assert.throws(() => lean.sample(0), /disposed/);
  }
});

test('wall offers the existing pocket and folded arm poses', { skip: !bases }, async t => {
  const human = await adult(t, 'male', { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  for (const hands of ['pockets', 'folded']) {
    const lean = createLean(human, { kind: 'wall', hands });
    lean.sample(2);
    near(extreme(human, p => p.z), -.001, .002, hands);
    const wrist = at(human, 'hand_l'), pelvis = at(human, 'pelvis');
    if (hands === 'folded') assert.ok(wrist.y > pelvis.y + .10 && wrist.x < pelvis.x, `${hands}: ${wrist.toArray()} relative to ${pelvis.toArray()}`);
    else assert.ok(wrist.y < pelvis.y + .08 && wrist.z > pelvis.z, `${hands}: ${wrist.toArray()} relative to ${pelvis.toArray()}`);
    lean.dispose();
  }
});

test('forearms and palms brace against counters at both ends of the height range', { skip: !bases }, async t => {
  const human = await adult(t, 'male', { stature: 'tall', heightScale: 1.86 / 1.91 });
  for (const [height, hands] of [[.85, 'forearms'], [1.15, 'forearms'], [.85, 'palms'], [1.15, 'palms']]) {
    const lean = createLean(human, { kind: 'counter', height, hands, duration: 4 });
    let planted;
    for (const time of [.5, 2.8]) {
      lean.sample(time);
      for (const s of ['l', 'r']) {
        const palm = new RegExp(`^hand_${s}$`), arm = new RegExp(`^(lowerarm|upperarm|hand|thumb|index|middle|ring|pinky).*_${s}$`);
        const inside = p => p.z >= 0 ? p.y - height : Infinity;
        near(extreme(human, inside, arm), -.001, .012, `${height} ${hands} ${s} contact`);
        near(extreme(human, inside, palm), -.001, .016, `${height} ${hands} ${s} palm`);
        if (hands === 'forearms') near(extreme(human, inside, new RegExp(`^lowerarm.*_${s}$`)), -.001, .012, `${height} ${s} sleeve`);
      }
      const ankles = feet(human, 0);
      if (planted) ankles.forEach((p, i) => assert.ok(p.distanceTo(planted[i]) < .001, `${height} ${hands} foot slides`));
      else planted = ankles;
    }
    lean.dispose();
  }
});

test('railing palms rest on the cap and samples seek in either direction', { skip: !bases }, async t => {
  const human = await adult(t, 'female', { stature: 'short', heightScale: 1.60 / 1.58, wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  const lean = createLean(human, { kind: 'railing', height: 1.03, duration: 3 });
  assert.equal(lean.duration, 3);
  assert.deepEqual(lean.sample(1.17), { time: 1.17 });
  const first = snapshot(human);
  for (const s of ['l', 'r']) {
    near(extreme(human, p => p.z >= 0 && p.z <= .14 ? p.y - 1.03 : Infinity, new RegExp(`^hand_${s}$`)), -.001, .012, `rail palm ${s}`);
  }
  assert.deepEqual(lean.sample(20), { time: 3 });
  assert.notDeepEqual(snapshot(human), first);
  assert.deepEqual(lean.sample(-1), { time: 0 });
  lean.sample(1.17);
  assert.ok(snapshot(human).every((value, i) => Math.abs(value - first[i]) < 1e-8), 'seeking depends on prior samples');
  assert.throws(() => lean.sample(NaN), /seconds/);
  lean.dispose();
});

// Wide trouser legs went through each other at the ankles and at the knees, and with
// both knees bent the pose was a lunge.
for (const [family, wardrobe] of [['female', ['oxford_shirt', 'chinos', 'penny_loafer']], ['male', ['hoodie', 'jeans', 'derby']]]) test(`${family} ankles cross at a counter, a railing and a wall, clear of each other`, { skip: !bases }, async t => {
  const human = await adult(t, family, { wardrobe }), position = { x: -.3, y: .1, z: .5 }, yaw = -.7;
  const across = p => (p.x - position.x) * Math.cos(yaw) - (p.z - position.z) * Math.sin(yaw), ahead = p => (p.x - position.x) * Math.sin(yaw) + (p.z - position.z) * Math.cos(yaw);
  for (const [kind, height, hands] of [['counter', .9, 'forearms'], ['counter', 1.1, 'palms'], ['railing', 1.05, 'palms']]) {
    const lean = createLean(human, { kind, height, hands, stance: 'crossed', position, yaw, duration: 4 }), what = `${kind} at ${height} m`;
    let planted;
    for (const time of [0, 1.4, 4]) {
      lean.sample(time);
      const [left, right] = feet(human, position.y), { room, height: where } = legRoom(human, { floor: position.y, top: .58 });
      assert.ok(room > .002, `${what}: ${(1000 * room).toFixed(1)} mm between the legs at ${where} m`);
      assert.ok(across(right) > across(left) + .05, what + ': the ankles are not crossed');
      assert.ok(left.distanceTo(right) < .45, `${what}: the feet are ${left.distanceTo(right).toFixed(2)} m apart`);
      const [hip, knee] = ['thigh_l', 'calf_l'].map(name => at(human, name)), bend = knee.clone().sub(hip).angleTo(left.clone().sub(knee)) * 180 / Math.PI;
      assert.ok(bend < 36, `${what}: the leg that carries bends ${bend.toFixed(0)} degrees`);
      if (planted) [left, right].forEach((p, i) => assert.ok(p.distanceTo(planted[i]) < .001, what + ': a foot slides'));
      planted ??= [left, right];
      for (const s of ['l', 'r']) near(extreme(human, p => { const z = ahead(p); return z >= 0 && z <= .14 + (kind === 'counter') ? p.y - position.y - height : Infinity; }, new RegExp(`^hand_${s}$`)), -.001, .016, `${what} palm ${s}`);
    }
    lean.dispose();
  }
  const wall = createLean(human, { kind: 'wall', stance: 'crossed', position, yaw });
  wall.sample(4);
  const { room, height } = legRoom(human, { floor: position.y, top: .58 });
  assert.ok(room > .002, `wall: ${(1000 * room).toFixed(1)} mm between the legs at ${height} m`);
  wall.dispose();
});
