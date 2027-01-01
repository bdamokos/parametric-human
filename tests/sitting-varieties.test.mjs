// Crossed legs, work at a desk and slouching on a sofa: whether what should touch
// does, on the skin and the clothes that are drawn.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planSitting } from 'parametric-human/solvers';
import { createDesk } from '../src/props/desk.mjs';
import { planDeskWork } from '../src/solvers/desk-work.mjs';
import { planLounging } from '../src/solvers/lounging.mjs';
import { daily, posing, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { bare, placed, showing, sides } from './support/showing.mjs';
import { sinking } from './support/sinking.mjs';

enableSeatedFolds();
registerLegwear();

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));
const mm = x => Math.round(1000 * x) + ' mm';

// Visits what is drawn: the point, and the bone that moves it most.
function drawn(human, accept, visit) {
  const p = new Vector3();
  human.root.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !mesh.visible || !accept(mesh.material.name)) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      visit(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld), human.skeleton.bones[skinIndex.getComponent(i, most)].name);
    }
  });
}
const skin = name => name === 'Human_skin', cloth = name => name === 'Garment_bottom';

test('legs cross to the side that was asked for, over a foot that stays flat', () => {
  const human = assembleHuman(syntheticHuman());
  show(human, { surfaceY: 0 });
  const up = new Vector3(0, 1, 0).applyQuaternion(human.bones.foot_l.getWorldQuaternion(new Quaternion()).invert()), ankle = at(human, 'foot_l').y;
  for (const legs of ['knee_over_knee', 'ankle_over_knee']) for (const [cross, upper, lower, sign] of [['left', 'l', 'r', 1], ['right', 'r', 'l', -1]]) {
    const plan = planSitting(human, { seed: 3, legs, cross }), foot = `foot_${lower}`;
    assert.equal(plan.legs, legs);
    show(human, plan.pose);
    assert.ok(Math.abs(at(human, foot).y - ankle) < .008, `${legs}: the lower foot is ${mm(at(human, foot).y - ankle)} off the floor`);
    if (lower === 'l') assert.ok(up.clone().applyQuaternion(human.bones.foot_l.getWorldQuaternion(new Quaternion())).y > .999, legs + ': the lower sole is tilted');
    // The upper ankle ends up on the other side of the lower knee.
    const past = sign * (at(human, 'calf_' + lower).x - at(human, 'foot_' + upper).x);
    assert.ok(at(human, 'foot_' + upper).y > ankle + .1 && past > -.06, `${legs} ${cross}: the upper ankle is ${mm(past)} past the lower knee`);
  }
  human.dispose();
});

test('no seed crosses its legs unasked', () => {
  const human = assembleHuman(syntheticHuman());
  for (let seed = 0; seed < 12; seed++) assert.doesNotMatch(planSitting(human, { seed, hands: 'thighs' }).legs, /over/);
  human.dispose();
});

test('what cannot be is refused with a reason', () => {
  const human = assembleHuman(syntheticHuman(), { wardrobe: ['pencil_skirt'] }), { layout } = createDesk();
  assert.throws(() => planSitting(human, { legs: 'ankle_over_knee' }), /skirt/);
  assert.throws(() => planLounging(human, { legs: 'ankle_over_knee' }), /skirt/);
  assert.throws(() => planSitting(human, { legs: 'even', cross: 'left' }), /cross/);
  assert.throws(() => planSitting(human, { legs: 'knee_over_knee', cross: 'up' }), /cross/);
  assert.throws(() => planDeskWork(human, { ...layout, task: 'dancing' }), /typing, mouse, reading/);
  assert.throws(() => planDeskWork(human, { desk: layout.desk }), /keyboard/);
  assert.throws(() => planDeskWork(human, { ...layout, desk: { height: .5, edge: .3 } }), /knees .*0\.\d\d m/);
  assert.throws(() => planLounging(human, { sofa: { seat: 4 } }), /0\.25 to 0\.6/);
  assert.throws(() => planLounging(human, { arms: 'armrest' }), /armrests/);
  human.dispose();
});

const bases = process.env.HUMAN_BASES, real = (name, run) => bases ? test(name, run) : test(name, { skip: 'set HUMAN_BASES to a folder of generated bases' }, () => {});
const figure = async (t, sex, recipe) => {
  const human = assembleHuman(await loadHuman(join(bases, sex + '_base.glb')), { wardrobe: ['henley', 'chinos', 'court_sneaker'], ...recipe });
  t.after(() => human.dispose());
  return human;
};

// The least height of the upper leg over the lower thigh, column by column. `part`
// picks the points of the upper leg.
function between(human, lower, part, worn) {
  const top = new Map(), cell = p => Math.round(p.x / .014) + ',' + Math.round(p.z / .014), hip = at(human, 'thigh_' + lower), knee = at(human, 'calf_' + lower), ends = [];
  const beside = p => { const u = (p.z - hip.z) / (knee.z - hip.z); return u > .3 && u < 1.1 && Math.abs(p.x - hip.x - u * (knee.x - hip.x)) < .035; };
  drawn(human, worn, (p, bone) => { if (bone.startsWith('thigh') && bone.endsWith('_' + lower) && beside(p)) top.set(cell(p), Math.max(top.get(cell(p)) ?? -1, p.y)); });
  drawn(human, name => skin(name) || name === 'Garment_feet', (p, bone) => { if (bone.endsWith(lower === 'l' ? '_r' : '_l') && part(p, bone) && top.has(cell(p))) ends.push(p.y - top.get(cell(p))); });
  assert.ok(ends.length > 5, 'the upper leg is not over the lower one');
  return Math.min(...ends);
}

for (const [label, sex, recipe] of [['a woman', 'female', {}], ['a man', 'male', {}], ['somebody broad', 'female', { build: 'soft', age: 60 }]]) {
  real(`the upper leg of ${label} lies on the lower one`, async t => {
    const human = await figure(t, sex, recipe);
    show(human, planSitting(human, { seed: 1, legs: 'knee_over_knee', cross: 'right' }).pose);
    const hip = at(human, 'thigh_r'), line = at(human, 'calf_r').sub(hip), knees = between(human, 'l', (p, bone) => /^thigh/.test(bone) && p.clone().sub(hip).dot(line) > .78 * line.lengthSq(), cloth);
    assert.ok(knees > -.018 && knees < .012, `knee over knee: the thighs are ${mm(knees)} apart`);
    show(human, planSitting(human, { seed: 1, legs: 'ankle_over_knee', cross: 'right' }).pose);
    const ankle = between(human, 'l', (p, bone) => /^(calf|foot)/.test(bone), cloth);
    // Soft thighs give way a little more.
    assert.ok(ankle > (recipe.build === 'soft' ? -.020 : -.018) && ankle < .012, `ankle over knee: the shin is ${mm(ankle)} above the thigh`);
  });
}

for (const [label, sex, recipe, most] of [['a man', 'male', { wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] }, 20], ['an old woman', 'female', { age: 72 }, 30]]) {
  real(`the hands of ${label} hang over crossed legs, whose trousers keep their shape`, async t => {
    const human = await figure(t, sex, recipe);
    for (const legs of ['knee_over_knee', 'ankle_over_knee']) for (const cross of ['left', 'right']) {
      const what = `${legs}, ${cross}`, plan = planSitting(human, { seed: 1, legs, cross, hands: 'thighs' }), s = cross[0];
      show(human, plan.pose);
      const hip = at(human, 'thigh_' + s), knee = at(human, 'calf_' + s), ankle = at(human, 'foot_' + s);
      if (legs === 'ankle_over_knee') {
        const slope = Math.asin((knee.y - ankle.y) / knee.distanceTo(ankle)) * 180 / Math.PI;
        assert.ok(slope > 0 && slope < most, `${what}: the shank stands at ${slope.toFixed(0)} degrees`);
        // A single low point can leave the raised side perched on a tip.
        // Measure the breadth of cloth near the seat across the thigh.
        const across = knee.clone().sub(hip).cross(new Vector3(0, 1, 0)).normalize(), shin = ankle.clone().sub(knee);
        const patch = [];
        let sag = 0;
        drawn(human, cloth, (p, bone) => {
          if (Math.abs(p.y - plan.pose.surfaceY) < .015 && Math.hypot(p.x - hip.x, p.z - hip.z) < .075) patch.push(p.dot(across));
          if (bone !== 'calf_' + s) return;
          const off = p.clone().sub(knee), t = off.dot(shin) / shin.lengthSq();
          if (t > .6 && t < .9) sag = Math.max(sag, t * shin.y - off.y);
        });
        const breadth = patch.length ? Math.max(...patch) - Math.min(...patch) : 0;
        assert.ok(breadth > .04, `${what}: only ${mm(breadth)} of cloth bears on the seat under the raised hip`);
        assert.ok(sag > 0 && sag < .11, `${what}: the trouser leg hangs ${mm(sag)} below the supported shin`);
      }
      const under = [], tips = new Map();
      let wide = 0;
      drawn(human, name => cloth(name) || skin(name), (p, bone) => {
        under.push([p.x, p.y, p.z, bone]);
        // Near the hip the cloth of the seat hangs down to the chair.
        const line = knee.clone().sub(hip), off = p.clone().sub(hip);
        if (bone === 'thigh_' + s && off.dot(line) > line.lengthSq() / 3) wide = Math.max(wide, off.cross(line).length() / line.length());
        const [, finger] = /^((?:index|middle|ring|pinky)_03_[lr])$/.exec(bone) ?? [];
        if (finger) (tips.get(finger) ?? tips.set(finger, []).get(finger)).push([p.x, p.y, p.z]);
      });
      assert.ok(wide < .15, `${what}: the trousers stand ${mm(wide)} off the middle of the thigh`);
      const far = [...tips].filter(([finger, points]) => {
        const rest = under.filter(([, , , bone]) => !new RegExp(`^(hand|lowerarm|thumb|index|middle|ring|pinky).*_${finger.at(-1)}$`).test(bone));
        return !points.some(([x, y, z]) => rest.some(([a, b, c]) => Math.hypot(a - x, b - y, c - z) < .014));
      }).map(([finger]) => finger);
      assert.ok(far.length < 2, `${what}: fingers in the air: ${far}`);
      for (const side of ['l', 'r']) {
        const [elbow, wrist, knuckle] = ['lowerarm_', 'hand_', 'middle_01_'].map(name => at(human, name + side)), bent = wrist.clone().sub(elbow).angleTo(knuckle.sub(wrist)) * 180 / Math.PI;
        assert.ok(bent < 35, `${what}: the ${side} wrist is bent by ${bent.toFixed(0)} degrees`);
      }
    }
  });
}

real('a hand finds the thin shin of somebody tall and lean', async t => {
  const human = await figure(t, 'male', { stature: 'tall', build: 'lean', wardrobe: ['basic_top', 'trousers', 'shoes'] });
  assert.equal(planSitting(human, { seed: 1, legs: 'ankle_over_knee', cross: 'left', hands: 'thighs' }).hands, 'thighs');
});

// Planned as over two legs side by side, the forearms go through the one that lies across.
real('hands that are asked for between crossed knees lie on them', async t => {
  const human = await figure(t, 'male', {});
  for (const [legs, more] of [['knee_over_knee', {}], ['ankle_over_knee', { backrest: { lean: 12, behind: .2 } }]]) {
    const [asked, usual] = ['between', 'thighs'].map(hands => planSitting(human, { seed: 1, legs, cross: 'left', hands, ...more }));
    assert.deepEqual(asked, usual, legs);
  }
});

for (const [family, seed] of [['female', 3], ['male', 1], ['male', 3]]) {
  real(family + ' has the same fingers on crossed knees from the first sitting plan, seed ' + seed, async t => {
    const human = await figure(t, family, { level: 'live', wardrobe: ['basic_top', 'trousers', 'derby'] });
    const plan = () => planSitting(human, { seed, legs: 'knee_over_knee', cross: 'right', hands: 'thighs' });
    const first = plan();
    assert.deepEqual(plan(), first);
    human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 120 } } });
    assert.deepEqual(plan(), first);
  });
}

real('both hips stay on the seat under crossed legs', async t => {
  for (const [family, cross] of [['female', 'left'], ['male', 'right']]) {
    const human = await figure(t, family, {}), seat = .45;
    for (const legs of ['knee_over_knee', 'ankle_over_knee']) {
      show(human, planSitting(human, { seed: 2, seat, legs, cross, hands: 'clasp' }).pose);
      for (const s of ['l', 'r']) {
        const hip = at(human, 'thigh_' + s);
        let low = Infinity;
        drawn(human, cloth, p => { if (Math.hypot(p.x - hip.x, p.z - hip.z) < .06) low = Math.min(low, p.y - seat); });
        assert.ok(low > -.005 && low < .04, `${legs} on ${family}: the ${s} hip is ${mm(low)} over the seat`);
      }
    }
  }
});

real('a skirt lies over both thighs of crossed legs, right side out', async t => {
  for (const [family, skirt, cross] of [['female', 'a_line_skirt', 'left'], ['male', 'pencil_skirt', 'right']]) {
    const human = await figure(t, family, { wardrobe: ['basic_top', skirt] }), ray = new Raycaster(), meshes = [];
    show(human, planSitting(human, { seed: 1, seat: .45, legs: 'knee_over_knee', cross }).pose);
    human.root.traverse(mesh => { if (mesh.isSkinnedMesh && mesh.visible && (skin(mesh.material.name) || cloth(mesh.material.name))) meshes.push(mesh); });
    let bare = 0, inside = 0, all = 0;
    for (const s of ['l', 'r']) for (const share of [.35, .5, .65, .8, .95]) for (const from of [[0, 1, .15], [0, .8, .6], [.5, .8, .3], [-.5, .8, .3]]) {
      const way = new Vector3(...from).normalize().negate(), aim = at(human, 'thigh_' + s).lerp(at(human, 'calf_' + s), share);
      ray.set(aim.addScaledVector(way, -.4), way);
      // The hands lie on the knee, so they don't count.
      const hit = ray.intersectObjects(meshes, false).find(({ object, face }) => cloth(object.material.name) || /^(thigh|calf)/.test(human.skeleton.bones[object.geometry.attributes.skinIndex.getX(face.a)].name));
      assert.ok(hit, `${skirt}: nothing over the ${s} thigh`);
      all++;
      if (skin(hit.object.material.name)) bare++;
      else if (hit.face.normal.dot(way) > 0) inside++;
    }
    assert.ok(bare <= .05 * all && inside <= .05 * all, `${skirt} on ${family}: of ${all} places on the thighs ${bare} are bare and ${inside} show the inside of the cloth`);
  }
});

// Tucked in beside the hips, the cloth rolled up under the upper thigh, on the side that its
// knee points to.
real('a skirt falls straight down beside the upper thigh of crossed legs', async t => {
  for (const [family, item, cross] of [['male', 'shift_dress', 'right'], ['female', 'pencil_skirt', 'left']]) {
    const human = await figure(t, family, { wardrobe: item === 'shift_dress' ? [item] : ['basic_top', item] }), seat = .45, ray = new Raycaster(), side = cross === 'left' ? -1 : 1;
    show(human, planSitting(human, { seed: 1, seat, legs: 'knee_over_knee', cross }).pose);
    const name = cross === 'left' ? '_l' : '_r', from = at(human, 'thigh' + name).lerp(at(human, 'calf' + name), .8), meshes = human.lod[0].filter(mesh => cloth(mesh.material.name)), way = new Vector3(-side, 0, 0);
    let far = -Infinity, back = 0, all = 0;
    // Somebody at that side looks at it from above the thigh down to where it lies on the seat.
    for (let y = from.y + .08; y > seat + .035; y -= .01) {
      ray.set(new Vector3(from.x + .5 * side, y, from.z), way);
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit) continue;
      all++;
      far = Math.max(far, side * hit.point.x);
      back = Math.max(back, far - side * hit.point.x);
    }
    assert.ok(all > 20 && back < .025, `${item} on ${family}, ${cross} leg on top: the cloth goes ${mm(back)} back in below the thigh, in ${all} places`);
  }
});

// Tights stand off the skin that a skirt was laid on, and came through it at the hip.
real('a skirt covers the tights at the hips of crossed legs', async t => {
  for (const [family, skirt, cross] of [['female', 'a_line_skirt', 'left'], ['male', 'a_line_skirt', 'right']]) {
    const human = await figure(t, family, { wardrobe: ['basic_top', 'opaque_tights', skirt] }), worn = kind => human.lod[0].find(mesh => mesh.material.name.startsWith(kind)), tights = worn('Garment_legwear');
    show(human, planSitting(human, { seat: .45, seed: 5, legs: 'knee_over_knee', cross }).pose);
    // The outside of both hips, up to the waistband.
    const p = placed(tights), [left, right] = ['thigh_l', 'thigh_r'].map(name => at(human, name)), hip = i => (p[3 * i] > left.x || p[3 * i] < right.x) && p[3 * i + 1] > left.y - .05 && p[3 * i + 2] < left.z + .15;
    const out = showing(worn('Garment_bottom'), [tights], (mesh, i) => mesh !== tights || hip(i) ? 1 : 0);
    assert.ok(out < 1, `${out} cm² of the tights show through the ${skirt} with the ${cross} leg on top`);
  }
});

// Skin is drawn some way up under a hem. At the front of the upper thigh its end stood out
// above the band.
real('no thigh shows above the band of a skirt over crossed legs', async t => {
  for (const [cross, tights] of [['right', []], ['left', ['opaque_tights']]]) {
    const human = await figure(t, 'female', { wardrobe: ['basic_top', ...tights, 'pencil_skirt'] }), worn = human.lod[0].filter(mesh => mesh.isSkinnedMesh);
    show(human, planSitting(human, { seat: .45, seed: 5, legs: 'knee_over_knee', cross }).pose);
    const inward = cross === 'left' ? -1 : 1, thigh = human.skeleton.bones.map(({ name }) => name.startsWith('thigh')), high = at(human, inward < 0 ? 'thigh_l' : 'thigh_r').y + .06;
    const points = new Map(worn.map(mesh => [mesh, placed(mesh)])), parts = (mesh, i) => thigh[mesh.geometry.attributes.skinIndex.getX(i)] && points.get(mesh)[3 * i + 1] > high;
    const legs = worn.filter(({ material: { name } }) => skin(name) || name.startsWith('Garment_legwear')), clothes = worn.filter(({ material: { name } }) => /^Garment_(?!legwear)/.test(name));
    // From the side the knee points to, and from in front and above.
    let out = 0;
    for (const [lean, view] of [[0, sides[inward < 0 ? 'right' : 'left']], [.8, [0, 1, 2, 1]]]) {
      human.root.rotation.x = lean;
      human.root.updateMatrixWorld(true);
      out = Math.max(out, bare(clothes, legs, parts, [view]));
    }
    assert.ok(out < .3, `${[...tights, 'pencil_skirt'].join(' under ')} with the ${cross} leg on top: ${out.toFixed(1)} cm² of the thigh can be seen above the band`);
  }
});

// The front of a coat was laid on each thigh by itself. Over crossed legs it sank into
// the skirt, folded in under the upper knee and let the forearms into the lap.
real('a coat lies over crossed legs, and the arms on it', async t => {
  for (const [family, cross, wardrobe] of [
    ['male', 'right', ['oxford_shirt', 'trousers', 'blazer', 'derby']], ['male', 'left', ['trousers', 'peacoat', 'chelsea_boot']],
    ['female', 'right', ['trousers', 'peacoat', 'chelsea_boot']], ['female', 'left', ['pleated_skirt', 'peacoat', 'chelsea_boot']],
  ]) {
    const human = await figure(t, family, { wardrobe }), worn = kind => human.lod[0].find(mesh => mesh.material.name.startsWith(kind)), what = `${wardrobe.join(', ')} with the ${cross} leg on top`;
    show(human, planSitting(human, { seat: .45, seed: 5, legs: 'knee_over_knee', cross, hands: 'clasp' }).pose);
    // Seen from where the upper knee points to. Some of that knee stands before the hem.
    const out = showing(worn('Garment_outerwear'), [worn('Garment_bottom')], () => 1, [sides[cross === 'right' ? 'left' : 'right']]), { sleeves } = sinking(human);
    assert.ok(out < 10, `${what}: ${out.toFixed(1)} cm² of what is worn below come through the coat`);
    assert.ok(sleeves < .04, `${what}: a forearm lies ${mm(sleeves)} deep in the lap`);
  }
});

real('fingertips go down on the keys that are struck, and the forearms stay clear of the desk', async t => {
  const human = await figure(t, 'female', {}), desk = createDesk(), { layout } = desk, work = planDeskWork(human, { ...layout, seed: 2 });
  const { desk: { height, edge }, keyboard: { keys, travel } } = layout, tried = new Set();
  for (let s = 0; s < work.duration && tried.size < 9; s += .02) {
    const [name] = Object.entries(work.props(s).keys).find(([name, down]) => down === 1 && !tried.has(name)) ?? [];
    if (!name) continue;
    tried.add(name);
    show(human, work.pose(s));
    const { at: [x, y, z], width } = keys[name];
    let low = Infinity, sunk = 0;
    drawn(human, () => true, (p, bone) => {
      if (/_03_/.test(bone) && Math.abs(p.x - x) < width / 2 && Math.abs(p.z - z) < .009) low = Math.min(low, p.y - y);
      if (/^(lowerarm|hand)/.test(bone) && p.z > edge) sunk = Math.min(sunk, p.y - height);
    });
    assert.ok(Math.abs(low + travel) < .003, `the finger is ${mm(low)} over the top of ${JSON.stringify(name)}, which is down by ${mm(travel)}`);
    assert.ok(sunk > -.006, `an arm is ${mm(-sunk)} under the desk top`);
  }
  assert.ok(tried.size > 6, 'too few keys go down: ' + [...tried]);
  smooth('typing', posing(human)(s => human.setPose(work.pose(s))), { ...daily, from: 1, to: 4 });
  // The text begins again without a jump.
  smooth('typing', posing(human)(s => human.setPose(work.pose(s))), { ...daily, from: work.duration - .2, to: work.duration + .2 });
  desk.dispose();
});

real('the hand stays on the mouse as it moves', async t => {
  const human = await figure(t, 'male', {});
  for (const hand of ['right', 'left']) {
    const desk = createDesk({ mouse: hand }), { layout } = desk, { size: [a, b, c], round } = layout.mouse, work = planDeskWork(human, { ...layout, task: 'mouse', seed: 4 }), far = new Set();
    for (const s of [0, 2, 4, 6]) {
      show(human, work.pose(s));
      const { position: [x, y, z], yaw } = work.props(s).mouse;
      far.add(x.toFixed(3));
      let near = Infinity;
      drawn(human, skin, (p, bone) => {
        if (!bone.endsWith(hand === 'left' ? '_l' : '_r') || !/^(hand|index|middle|thumb|ring|pinky)/.test(bone)) return;
        const u = p.x - x, w = p.z - z, across = Math.cos(yaw) * u - Math.sin(yaw) * w, along = Math.sin(yaw) * u + Math.cos(yaw) * w;
        near = Math.min(near, (Math.hypot(...[across / a, (p.y - y) / b, along / c].map(q => Math.abs(q) ** (round / 2))) ** (2 / round) - 1) * b);
      });
      assert.ok(near > -.005 && near < .003, `${hand} at ${s} s: the hand is ${mm(near)} off the mouse`);
    }
    assert.ok(far.size > 1, 'the mouse stays where it is');
    if (hand === 'right') smooth('mouse', posing(human)(s => human.setPose(work.pose(s))), { ...daily, to: 4 });
    desk.dispose();
  }
});

// The thigh above sinks in and lifts the lower leg. Its foot stood up to 9 mm over the floor.
real('the lower foot of crossed legs stands on the floor', async t => {
  const human = await figure(t, 'female', { wardrobe: ['basic_top', 'jeans', 'court_sneaker'] });
  for (const [seat, cross, seed, hands] of [[.48, 'left', 3, 'crossed'], [.42, 'right', 2, 'clasp']]) {
    show(human, planSitting(human, { seat, legs: 'knee_over_knee', cross, seed, hands }).pose);
    const lower = cross === 'left' ? 'r' : 'l';
    let low = Infinity;
    drawn(human, () => true, (p, bone) => { if (bone === 'foot_' + lower || bone === 'ball_' + lower) low = Math.min(low, p.y); });
    assert.ok(Math.abs(low) < .001, `seat ${seat}: the sole is ${(1000 * low).toFixed(1)} mm off the floor`);
  }
});

real('nobody floats over a sofa or goes through its backrest', async t => {
  const people = { 'a man': await figure(t, 'male', {}), 'a small woman': await figure(t, 'female', { age: 55, heightScale: .93 }) }, sofa = { seat: .43, depth: .56, lean: 14, give: .06, height: .42 }, slope = Math.tan(14 * Math.PI / 180);
  for (const [who, human] of Object.entries(people)) for (const [way, arms] of [['stretched', 'backrest'], ['ankles', 'belly'], ['ankle_over_knee', 'thighs']]) {
    const what = `${who}, ${way}`;
    show(human, planLounging(human, { sofa, legs: way, arms, seed: 1 }).pose);
    let low = Infinity, back = Infinity, floor = { l: Infinity, r: Infinity }, front = Infinity;
    drawn(human, () => true, (p, bone) => {
      if (/^(pelvis|thigh)/.test(bone) && p.z < .4) low = Math.min(low, p.y);
      if (/^spine/.test(bone) && p.y < sofa.seat + sofa.height) back = Math.min(back, p.z + (p.y - sofa.seat) * slope);
      if (/^(foot|ball)/.test(bone)) floor[bone.at(-1)] = Math.min(floor[bone.at(-1)], p.y);
      // Below the loose cushion is a solid base, inset 3 cm from the front.
      if (way === 'ankles' && /^(calf|foot|ball|toe)/.test(bone) && p.y > .06 && p.y < sofa.seat - .13) front = Math.min(front, p.z);
    });
    assert.ok(low > sofa.seat - 1.4 * sofa.give && low < sofa.seat - .5 * sofa.give, `${what}: the seat is pressed down by ${mm(sofa.seat - low)}`);
    assert.ok(back > -.045 && back < .005, `${what}: the back is ${mm(back)} off the backrest`);
    const [one, other] = Object.values(floor).sort((a, b) => a - b);
    assert.ok(Math.abs(one) < .008 && (way === 'ankle_over_knee' || Math.abs(other) < .008), `${what}: the feet are ${mm(one)} and ${mm(other)} off the floor`);
    if (way === 'ankles') {
      assert.ok(front >= sofa.depth - .03, `${what}: lower leg inside the sofa by ${mm(sofa.depth - .03 - front)}`);
      assert.ok(at(human, 'foot_l').x < at(human, 'foot_r').x, `${what}: the ankles have not crossed`);
    }
  }
});
