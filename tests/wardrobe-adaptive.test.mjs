import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { Ray, Raycaster, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { eachFace, firstCrossing } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { release } from './support/release.mjs';
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';

enableWardrobeStyling();

registerAdaptive();

const both = (joint, value) => ({ [joint + '_l']: value, [joint + '_r']: value });
const standing = { surfaceY: 0, joints: both('shoulder', { abduct: 13 }) };
const seated = { seat: true, surfaceY: .45, joints: {
  ...standing.joints, ...both('hip', { raise: 96, abduct: 6 }), ...both('knee', { flex: 103 }),
} };
const at = bone => bone.getWorldPosition(new Vector3());
const point = (mesh, i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);

// Find the belt in the standing cut. Once seated, a knee can be
// higher than the belt and further forward than the fly.
function rise(figure, level) {
  figure.setLOD(level);
  figure.setPose(standing);
  const mesh = figure.lod[level].find(m => m.material.name === 'Garment_bottom');
  const { position } = mesh.geometry.attributes;
  const front = [], back = [];
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getX(i)) > .035) continue;
    (position.getZ(i) > 0 ? front : back).push(i);
  }
  const high = ids => Math.max(...ids.map(i => point(mesh, i).y));
  const cut = high(back) - high(front);
  figure.setPose(seated);
  return { cut, back: high(back) - at(figure.bones.spine_01).y };
}

test('the band dips in front and covers more of the seated back than chinos', () => {
  const figures = ['seated_trousers', 'chinos'].map(id => assembleHuman(syntheticHuman(), { wardrobe: [id] }));
  figures.forEach(release);
  for (const level of [0, 1]) {
    const [high, plain] = figures.map(figure => rise(figure, level));
    assert.ok(high.cut > .045 && high.cut > plain.cut + .045, 'rise from front to back ' + high.cut);
    assert.ok(high.back > .035 && high.back > plain.back + .030, 'seated back ' + high.back + ' vs ' + plain.back);
  }
});

// All the trim is separate from the continuous cloth. Follow its faces
// to catch even a soft pocket bag under the seat, as well as a hard stud.
function shell({ index, attributes: { position } }) {
  const near = Array.from({ length: position.count }, () => []);
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = index.array.subarray(i, i + 3);
    near[a].push(b); near[b].push(c); near[c].push(a);
  }
  const cloth = new Set([index.getX(0)]);
  for (const i of cloth) for (const j of near[i]) cloth.add(j);
  return cloth;
}

test('only plain cloth rests on the seat and both hems reach past the ankle', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['basic_top', 'seated_trousers', 'derby'] });
  release(figure);
  for (const level of [0, 1]) {
    figure.setLOD(level);
    figure.setPose(seated);
    const mesh = figure.lod[level].find(m => m.material.name === 'Garment_bottom');
    const cloth = shell(mesh.geometry), { position } = mesh.geometry.attributes;
    const hip = at(figure.bones.thigh_l);
    for (let i = 0; i < position.count; i++) if (!cloth.has(i)) {
      const p = point(mesh, i);
      // The zip ends below the hip joint, clear of the seat and backrest.
      if (p.z < hip.z + .29) {
        assert.ok(p.y > seated.surfaceY + .04, 'raised trim under the wearer at ' + p.toArray());
        assert.ok(p.z > hip.z - .05, 'trim against the backrest at ' + p.toArray());
      }
    }
    // Follow the entire turn of the hem, including the high point over the laces.
    const { uv } = mesh.geometry.attributes;
    let end = Infinity;
    for (const i of cloth) end = Math.min(end, uv.getY(i));
    for (const side of ['l', 'r']) {
      const ankle = at(figure.bones['foot_' + side]), axis = at(figure.bones['calf_' + side]).sub(ankle).normalize();
      const sign = side === 'l' ? 1 : -1;
      const rim = [...cloth].filter(i => uv.getY(i) === end && sign * position.getX(i) > 0);
      assert.ok(rim.length > 10);
      const high = Math.max(...rim.map(i => point(mesh, i).sub(ankle).dot(axis)));
      assert.ok(high < 0, side + ' cuff above ankle by ' + high);
    }
  }
});

test('the magnetic placket stays closed with or without decorative buttons', () => {
  const base = syntheticHuman();
  assert.throws(() => assembleHuman(base, { wardrobe: [{ id: 'magnetic_shirt', buttons: 'yes' }] }), /boolean/);
  for (const buttons of [false, true]) {
    const figure = assembleHuman(base, { wardrobe: [{ id: 'magnetic_shirt', buttons }] });
    release(figure);
    for (const level of [0, 1]) {
      figure.setLOD(level);
      const shirt = figure.lod[level].filter(m => m.material.name === 'Garment_top');
      figure.setPose(standing);
      let front = Infinity, back = Infinity;
      for (const mesh of shirt) {
        const { position } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i++) {
          const p = point(mesh, i);
          if (Math.abs(p.x) > .035) continue;
          if (p.z > 0) front = Math.min(front, p.y);
          else back = Math.min(back, p.y);
        }
      }
      assert.ok(front - back > .04, 'shirt tail too short');
      const trim = shirt.find(m => m.userData.coatInsert && !m.userData.shirtPart);
      const stand = shirt.find(m => m.userData.shirtPart === 'stand');
      const leaf = shirt.find(m => m.userData.shirtPart === 'fall');
      assert.ok(!stand.geometry.attributes.metalness, 'fastener exposed on the stand');
      const fromFront = (x, y) => new Raycaster(new Vector3(x, y, .4), new Vector3(0, 0, -1));
      // A single sheet can look like a folded collar head on. Check
      // the turn of both leaves and the unbroken cloth at the throat.
      const throat = at(figure.bones.neck_01).y;
      assert.ok(fromFront(.003, throat - .005).intersectObject(stand, false).length);
      for (const sign of [-1, 1]) {
        const [outside, inside] = fromFront(sign * .054, throat - .026).intersectObject(leaf, false);
        assert.ok(inside && inside.distance - outside.distance > .001, 'thin or missing collar point');
      }
      // The folded strip must stay proud of the cloth across the
      // join. A strip drawn back inside there leaves a dark bar.
      const waist = at(figure.bones.spine_01).y + .012;
      for (const h of [-.006, -.001, .002, .006]) {
        const [band, shell] = fromFront(.003, waist + h).intersectObjects(shirt, false);
        assert.ok(shell && shell.distance - band.distance > .001 && shell.distance - band.distance < .006,
          'placket lost at the waist');
      }
      assert.equal(Boolean(trim.geometry.attributes.metalness?.array.some(v => v > 0)), buttons);
      for (const pose of [standing, seated]) {
        figure.setPose(pose);
        const belt = at(figure.bones.spine_01), neck = at(figure.bones.neck_01);
        const rays = new Set(), hit = new Vector3();
        for (let y = belt.y + .025; y < neck.y - .15; y += .005) {
          for (const x of [-.009, 0, .009]) rays.add(new Ray(new Vector3(x, y, belt.z), new Vector3(0, 0, 1)));
        }
        assert.ok(rays.size > 50);
        eachFace(trim, (face, { min, max }) => {
          for (const ray of rays) if (ray.origin.y >= min.y && ray.origin.y <= max.y &&
            ray.intersectTriangle(...face, false, hit)) rays.delete(ray);
        }, true);
        assert.equal(rays.size, 0, 'gap in the overlap');
      }
    }
  }
});

const folder = process.env.HUMAN_BASES;
if (folder) for (const family of ['male', 'female']) {
  test(family + ' skin stays inside the seated outfit on both levels', async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const [build, shoe, cut] of [['lean', 'shoes', 'straight'], ['broad', 'chelsea_boot', 'fitted'], ['soft', 'derby']]) {
      const wardrobe = [{ id: 'magnetic_shirt', buttons: build === 'soft', cut }, { id: 'seated_trousers', cut }, shoe];
      const figure = assembleHuman(base, { wardrobe, build, level: 'live' });
      try {
        for (const pose of [standing, seated]) for (const level of [0, 1]) {
          figure.setLOD(level);
          figure.setPose(pose);
          const meshes = figure.lod[level], skin = meshes.find(m => m.material.name === 'Human_skin');
          const hit = firstCrossing([skin], meshes.filter(m => /^Garment_(top|bottom)$/.test(m.material.name)));
          if (hit) assert.fail([build, pose.seat ? 'seated' : 'standing', level, hit.meshB.material.name, hit.point.toArray()].join(' '));
          // The shoulder can swallow part of the collar even when
          // both points and the roll at the back look clear.
          const shirt = meshes.find(m => m.material.name === 'Garment_top' && !m.userData.coatInsert);
          const leaf = meshes.find(m => m.userData.shirtPart === 'fall');
          assert.ok(!firstCrossing([leaf], [shirt]), 'collar cuts into the shoulder');
          if (!pose.seat) continue;
          // Check well ahead of the sitting bones. An arched thigh
          // leaves daylight here even with a perfectly level seat.
          const pants = meshes.find(m => m.material.name === 'Garment_bottom');
          for (const side of ['l', 'r']) {
            const hip = at(figure.bones['thigh_' + side]);
            let low = Infinity;
            for (let i = 0; i < pants.geometry.attributes.position.count; i++) {
              const p = point(pants, i);
              if (Math.abs(p.x - hip.x) < .064 && Math.abs(p.z - hip.z - .18) < .025) low = Math.min(low, p.y);
            }
            assert.ok(Math.abs(low - seated.surfaceY) < .015, side + ' thigh over seat by ' + (low - seated.surfaceY));
          }
        }
      } finally { figure.dispose(); }
    }
  });
}

// A horizontal shirt hem can poke out under the raised back or part
// from it when the arms lift. Trace the entire join on the fitted body.
if (folder) test('a tucked shirt follows the waistband over both hips as the wearer sits', async () => {
  for (const [family, build, top] of [['female', 'soft', 'pintuck_blouse'], ['male', 'broad', 'western_shirt']]) {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    const figure = assembleHuman(base, { build, level: 'live', wardrobe: [top, 'seated_trousers', 'derby'] });
    try {
      for (const pose of [standing, seated]) for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ ...pose, joints: { ...pose.joints, ...both('shoulder', { abduct: 66 }) } });
        const meshes = figure.lod[level];
        const shirt = meshes.find(m => m.material.name === 'Garment_top' && !m.userData.coatInsert);
        const pants = meshes.find(m => m.material.name === 'Garment_bottom');
        const { uv } = pants.geometry.attributes, belt = at(figure.bones.spine_01).y;
        const hem = [];
        for (let i = 0; i < shirt.geometry.attributes.position.count; i++) {
          const p = point(shirt, i);
          if (Math.abs(p.y - belt) < .10) hem.push(p);
        }
        let count = 0;
        for (let i = 0; i < uv.count; i++) if (uv.getY(i) === 0) {
          const p = point(pants, i);
          assert.ok(hem.some(q => q.distanceToSquared(p) < 1e-6), top + ' parted at ' + p.toArray());
          count++;
        }
        assert.ok(count > 12);
      }
    } finally { figure.dispose(); }
  }
});
