import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { DoubleSide, Matrix4, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createUmbrella, umbrellas } from 'parametric-human/props/umbrella';
import { createArrival, evaluateLocomotionPose, planFootsteps, planStanding } from 'parametric-human/solvers';
import { createUmbrellaHold } from 'parametric-human/solvers/rain';
import { createWeather } from 'parametric-human/solvers/weather';
import { syntheticHuman } from './support/synthetic.mjs';

const folder = process.env.HUMAN_BASES, files = (folder ? await readdir(folder) : []).filter(file => /^(fe)?male_base\.glb$/.test(file));
const part = (umbrella, name) => umbrella.getObjectByName('umbrella_' + name);
const triangles = root => { let n = 0; root.traverse(o => { n += (o.geometry?.index ?? o.geometry?.attributes.position)?.count / 3 || 0; }); return n; };
const across = mesh => { const { position } = mesh.geometry.attributes; let r = 0; for (let i = 0; i < position.count; i++) r = Math.max(r, Math.hypot(position.getX(i), position.getZ(i))); return r; };

test('both umbrellas open to a canopy about a metre wide and roll up as thick as a wrist at most', () => {
  for (const type of Object.keys(umbrellas)) for (const handle of ['crook', 'straight']) {
    const sizes = ['film', 'live', 'crowd'].map(level => { const u = createUmbrella({ type, handle, level }), n = triangles(u); u.userData.dispose(); return n; });
    assert.ok(sizes[0] > 2 * sizes[1] && sizes[1] > 2 * sizes[2], sizes.join(' > '));
    const u = createUmbrella({ type, handle }), { state, record, setOpen } = u.userData, canopy = part(u, 'canopy');
    for (const open of [1, .7, .4, .15, .05, 0, .3, 1]) {
      setOpen(open);
      u.traverse(o => { if (o.geometry) assert.ok(o.geometry.attributes.position?.array.every(Number.isFinite) ?? true, type + ' at ' + open); });
      // Cloth and ribs neither stretch nor shrink.
      const length = state.rows.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.r - state.rows[i].r, p.y - state.rows[i].y), 0);
      assert.ok(Math.abs(length - record.rib) < .012, `${type} rib ${length} long at ${open}`);
      if (open === 1) assert.ok(across(canopy) > .42 && across(canopy) < .56);
      if (!open) assert.ok(across(canopy) < .034, across(canopy) + ' m from the shaft');
    }
    u.userData.dispose();
  }
  for (const wrong of [{ type: 'golf' }, { handle: 'loop' }, { level: 'best' }, { size: 3 }, { ribs: 9 }, { colors: { rim: 'red' } }]) assert.throws(() => createUmbrella(wrong), RangeError);
});

const still = human => human.setPose({ surfaceY: 0 });
test('the umbrella leans against the slanted rain, whoever holds it in whichever hand', () => {
  for (const hand of ['left', 'right']) {
    const human = assembleHuman(syntheticHuman(), { level: 'live' }), umbrella = createUmbrella(), axis = new Vector3();
    const lean = wind => {
      still(human);
      const hold = createUmbrellaHold(human, umbrella, { hand, weather: createWeather({ velocity: wind, turbulence: 0, rain: 4 }) }), { positionError } = hold.update();
      hold.dispose();
      assert.ok(positionError < .002, 'the hand is ' + positionError + ' m from the grip');
      return axis.set(0, 1, 0).transformDirection(umbrella.matrixWorld).clone();
    };
    const calm = lean([0, 0, 0]);
    assert.ok(lean([0, 0, -6]).z > calm.z + .15 && lean([0, 0, 6]).z < calm.z - .1);
    assert.ok(lean([-6, 0, 0]).x > calm.x + .15 && lean([6, 0, 0]).x < calm.x - .15);
    human.dispose();
    umbrella.userData.dispose();
  }
});

test('it is held the same way whichever way its bearer faces, high and low', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' }), umbrella = createUmbrella(), inverse = new Matrix4(), seen = new Matrix4();
  const held = (turn, raise) => {
    human.root.rotation.y = turn;
    still(human);
    umbrella.userData.setOpen(raise ? 1 : 0);
    const hold = createUmbrellaHold(human, umbrella), { positionError } = hold.update({ raise });
    hold.dispose();
    assert.ok(positionError < .002, `${turn} ${raise}: ${positionError}`);
    human.root.updateMatrixWorld(true);
    return seen.multiplyMatrices(inverse.copy(human.root.matrixWorld).invert(), umbrella.matrixWorld).toArray();
  };
  for (const raise of [0, 1]) {
    const ahead = held(0, raise);
    for (const turn of [Math.PI / 2, 2.6, -2]) held(turn, raise).forEach((x, i) => assert.ok(Math.abs(x - ahead[i]) < .02, `turned by ${turn}, raised ${raise}: ${x} for ${ahead[i]}`));
  }
  human.dispose();
  umbrella.userData.dispose();
});

test('the umbrella goes along without a jerk while its bearer walks, stops and lowers it', () => {
  const human = assembleHuman(syntheticHuman(), { level: 'live' }), umbrella = createUmbrella(), weather = createWeather({ velocity: [1, 0, -4], turbulence: .2, rain: 4 });
  still(human);
  const arrival = createArrival(human, { route: planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 2.5 }, standing: planStanding(human, { seed: 2 }) }), seed: 2 }), hold = createUmbrellaHold(human, umbrella, { weather });
  const at = new Vector3(), last = [];
  let most = 0;
  for (let i = 0; i < 60 * 6; i++) {
    const t = i / 60;
    arrival.pose(t);
    weather.seek(t);
    hold.update({ raise: Math.min(1, Math.max(0, 5.5 - t)) });
    at.set(0, umbrella.userData.state.crown, 0).applyMatrix4(umbrella.matrixWorld);
    if (last.length > 1) most = Math.max(most, at.clone().addScaledVector(last[0], -2).add(last[1]).length());
    last.unshift(at.clone());
    last.length = Math.min(2, last.length);
  }
  // A change of speed within one frame, in metres per frame.
  assert.ok(most < .012, 'the crown jumps by ' + most);
  human.dispose();
  umbrella.userData.dispose();
});

// Nothing on the head comes through the canopy, its frame or the shaft.
function pokes(human, umbrella) {
  const { bones } = human, back = new Matrix4().copy(umbrella.matrixWorld).invert(), p = new Vector3(), neck = new Vector3().setFromMatrixPosition(bones.neck_01.matrixWorld);
  const { state, record } = umbrella.userData, solid = ['canopy', 'ribs'].map(name => part(umbrella, name)), ray = new Raycaster(), up = new Vector3(0, 1, 0).transformDirection(umbrella.matrixWorld);
  let above = 0, shaft = Infinity, room = Infinity;
  for (const mesh of human.lod[0]) for (let i = 0; i < mesh.geometry.attributes.position.count; i += 7) {
    mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
    if (p.y < neck.y + .1 || p.distanceTo(neck) > .5) continue;
    ray.set(p, up);
    const local = p.clone().applyMatrix4(back), wide = Math.hypot(local.x, local.z);
    if (local.y < state.crown) shaft = Math.min(shaft, wide - record.shaft);
    if (wide > .9 * state.radius) continue;
    if (i % 49) continue;
    const [hit] = ray.intersectObjects(solid, false);
    // Near the rim, a way up can lead out between two ribs, where the cloth curves in.
    if (hit) room = Math.min(room, hit.distance);
    else if (local.y > umbrella.userData.under(wide)) above++;
  }
  return { above, shaft, room };
}

for (const file of files) test(file + ' keeps hats and hair clear of the canopy, the frame and the shaft', async () => {
  const base = await loadHuman(join(folder, file));
  const looks = [{ hair: 'afro' }, { hair: 'bun' }, { hair: 'short', accessories: ['fedora'] }, { hair: 'long_layers', accessories: ['beanie'] }], ways = [['right', [0, 0, -5]], ['left', [5, 0, 2]]];
  for (const [i, look] of looks.entries()) {
    const human = assembleHuman(base, { wardrobe: ['basic_top', 'trousers', 'shoes'], ...look, level: 'live' });
    for (const [j, type] of ['stick', 'compact'].entries()) {
      const [hand, wind] = ways[(i + j) % 2];
      still(human);
      const umbrella = createUmbrella({ type }), weather = createWeather({ velocity: wind, turbulence: .2, rain: 5 }), hold = createUmbrellaHold(human, umbrella, { weather, hand });
      umbrella.userData.materials.canopy.side = DoubleSide;
      const plan = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 3 }, variability: 0, armSwing: { [hand]: false } });
      for (const t of [.2, 1.1, 1.45]) {
        evaluateLocomotionPose(human.skeleton, plan, t);
        weather.seek(t);
        const { positionError } = hold.update({ velocity: [0, 0, 1.3] }), { above, shaft, room } = pokes(human, umbrella), label = `${type} over ${look.accessories?.[0] ?? look.hair} in the ${hand} hand at ${t} s: `;
        assert.ok(positionError < .002, label + 'the hand misses by ' + positionError);
        assert.equal(above, 0, label + above + ' points above the canopy');
        assert.ok(shaft > .012, label + 'the shaft comes within ' + shaft);
        assert.ok(room > .008, label + 'the canopy comes within ' + room);
      }
      umbrella.userData.dispose();
    }
    human.dispose();
  }
});
