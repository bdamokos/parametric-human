import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract, library } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { enableFootwearResponse } from 'parametric-human/wardrobe/footwear';
import { registerWorkwear } from 'parametric-human/wardrobe/workwear';
import { footwearResponse } from '../src/footwear/response-hooks.mjs';
import { drapes } from '../src/shared/cloth.mjs';
import { poseLeg, rigFor, rotation, setWorld, X } from '../src/solvers/locomotion-rig.mjs';
import { firstCrossing } from './support/clearance.mjs';
import { release } from './support/release.mjs';

enableFootwearResponse();
registerWorkwear(library);

const DEG = Math.PI / 180;

function poseFoot(figure, rig, { pitchDeg = 0, toeBendDeg = 0, liftY = 0, surfaceY = 0 } = {}) {
  figure.setPose({ surfaceY });
  if (!pitchDeg && !toeBendDeg && !liftY) {
    figure.root.updateMatrixWorld(true);
    drapes.get(figure.skeleton)?.lay(0);
    figure.root.updateMatrixWorld(true);
    return;
  }
  const { pelvis, left, right } = rig;
  const pitch = pitchDeg * DEG, toeBend = toeBendDeg * DEG;
  const { height: hL, forward: fL } = left.sole(pitch, toeBend);
  const { height: hR, forward: fR } = right.sole(0, 0);
  const ankleL = new Vector3(left.offset.x, surfaceY + hL + liftY, -.15 + fL);
  const ankleR = new Vector3(right.offset.x, surfaceY + hR, .15 + fR);
  const pelY = surfaceY + Math.min(left.a + left.b - .08, right.a + right.b - .08) + Math.min(hL, hR) - left.offset.y;
  const center = new Vector3(0, pelY, 0), hipTurn = rotation(X, 5 * DEG);
  pelvis.b.position.copy(pelvis.b.parent.worldToLocal(center.clone()));
  setWorld(pelvis, hipTurn);
  poseLeg(left, { hip: left.offset.clone().applyQuaternion(hipTurn).add(center), ankle: ankleL, pitch, toeBend, yaw: 0 }, 0);
  poseLeg(right, { hip: right.offset.clone().applyQuaternion(hipTurn).add(center), ankle: ankleR, pitch: 0, toeBend: 0, yaw: 0 }, 0);
  figure.root.updateMatrixWorld(true);
  drapes.get(figure.skeleton)?.lay(0);
  figure.root.updateMatrixWorld(true);
}

// The places of the vertices of a shoe as it stands, with the way out that they are drawn with.
function standing(shoe) {
  const { position, normal } = shoe.geometry.attributes, points = new Float64Array(position.array.length), ways = new Float64Array(points.length), p = new Vector3(), q = new Vector3();
  for (let i = 0; i < position.count; i++) {
    shoe.getVertexPosition(i, p).applyMatrix4(shoe.matrixWorld).toArray(points, 3 * i);
    // Bones turn a normal as they turn a short step along it.
    shoe.applyBoneTransform(i, q.fromBufferAttribute(position, i).addScaledVector(p.fromBufferAttribute(normal, i), 1));
    shoe.applyBoneTransform(i, p.fromBufferAttribute(position, i));
    q.sub(p).normalize().toArray(ways, 3 * i);
  }
  return { points, ways };
}

// Where a joint is in the pose that the shoe was cut in.
const jointAsCut = ({ skeleton }, name) => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert());

// The same shoe of leather that never creases, for comparison.
function smooth(work) {
  const { give } = footwearResponse;
  footwearResponse.give = (figure, mesh, parts, spec) => give(figure, mesh, parts, { ...spec, leather: { ...spec.leather, depth: 0 } });
  try { return work(); } finally { footwearResponse.give = give; }
}

const cross = (P, a, b, c) => {
  const [ux, uy, uz, vx, vy, vz] = [0, 1, 2].map(k => P[3 * b + k] - P[3 * a + k]).concat([0, 1, 2].map(k => P[3 * c + k] - P[3 * a + k]));
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
};

// Triangles of the left vamp that creases turn over, against the smooth shoe.
function invertedVampTriangles(shoe, creased, plain, restArr, ballZ) {
  const idx = shoe.geometry.index.array;
  let flipped = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const ids = idx.subarray(t, t + 3), mean = k => (restArr[3 * ids[0] + k] + restArr[3 * ids[1] + k] + restArr[3 * ids[2] + k]) / 3;
    if (restArr[3 * ids[0]] <= 0 || mean(1) < .010 || Math.abs(mean(2) - ballZ) > .075) continue;
    const a = cross(creased, ...ids), b = cross(plain, ...ids);
    if (Math.hypot(...a) > 1e-12 && Math.hypot(...b) > 1e-12 && a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0) flipped++;
  }
  return flipped;
}

// Creases of the left shoe, how far they reach on the vamp and at the tip, and its sole against the cut.
function measureLeftShoe(shoe, restArr, ball, creased, plain) {
  const pos = shoe.geometry.attributes.position, p = new Vector3();
  let minY = Infinity, maxVamp = 0, maxToeTip = 0, maxSoleY = 0, maxSoleLat = 0, maxRight = 0, tips = 0;
  for (let i = 0; i < pos.count; i++) {
    const rx = restArr[3 * i], ry = restArr[3 * i + 1], rz = restArr[3 * i + 2];
    const dx = pos.array[3 * i] - rx, dy = pos.array[3 * i + 1] - ry, dz = pos.array[3 * i + 2] - rz;
    if (rx <= 0) { maxRight = Math.max(maxRight, Math.hypot(dx, dy, dz)); continue; }
    shoe.getVertexPosition(i, p).applyMatrix4(shoe.matrixWorld);
    if (p.y < minY) minY = p.y;
    if (plain) {
      const move = Math.hypot(...[0, 1, 2].map(k => creased[3 * i + k] - plain[3 * i + k]));
      if (ry > ball.y + .010 && Math.abs(rz - ball.z) < .055) maxVamp = Math.max(maxVamp, move);
      if (Math.abs(rx - ball.x) < .025 && ry > ball.y && rz > ball.z + .048) { maxToeTip = Math.max(maxToeTip, move); tips++; }
    }
    if (ry < .018) {
      maxSoleY = Math.max(maxSoleY, Math.abs(dy));
      maxSoleLat = Math.max(maxSoleLat, Math.abs(dx));
    }
  }
  return { minY, maxVamp, maxToeTip: tips ? maxToeTip : NaN, maxSoleY, maxSoleLat, maxRight };
}

// The share of the area of the left shoe that is drawn with a normal which leans away from its triangles.
function shadedWrong(shoe, { points, ways }, restArr) {
  const idx = shoe.geometry.index.array, sums = new Float64Array(points.length), size = new Float64Array(points.length / 3);
  for (let t = 0; t < idx.length; t += 3) {
    const ids = idx.subarray(t, t + 3), n = cross(points, ...ids);
    for (const i of ids) { size[i] += Math.hypot(...n); for (let k = 0; k < 3; k++) sums[3 * i + k] += n[k]; }
  }
  let all = 0, wrong = 0;
  for (let i = 0; i < size.length; i++) {
    const long = Math.hypot(sums[3 * i], sums[3 * i + 1], sums[3 * i + 2]);
    // An edge that is turned under has no single way out.
    if (restArr[3 * i] <= 0 || long < .7 * size[i]) continue;
    all += size[i];
    if ((sums[3 * i] * ways[3 * i] + sums[3 * i + 1] * ways[3 * i + 1] + sums[3 * i + 2] * ways[3 * i + 2]) / long < Math.cos(12 * DEG)) wrong += size[i];
  }
  return wrong / all;
}

const folder = process.env.HUMAN_BASES;
for (const family of ['female', 'male']) {
  const path = folder && join(folder, family + '_base.glb');
  if (!path || !existsSync(path)) continue;

  test(family + ' closed-shoe vamp flex stays smooth with zero inverted triangles or skin clipping at 20/35/50 deg', async () => {
    const base = await loadHuman(path);
    const vampAt50 = {}, angles = [20, 35, 50];
    for (const id of ['derby', 'oxford_shoes', 'chelsea_boot', 'runner', 'high_top', 'work_boot']) {
      const worn = () => {
        const figure = assembleHuman(base, { wardrobe: [id] });
        release(figure);
        return { figure, shoe: figure.lod[0].find(m => m.material.name === 'Garment_feet') };
      };
      const twin = smooth(worn), even = angles.map(deg => {
        poseFoot(twin.figure, rigFor(twin.figure.skeleton), { pitchDeg: -deg, toeBendDeg: deg });
        return standing(twin.shoe).points;
      });
      twin.figure.dispose();
      const { figure, shoe } = worn(), rig = rigFor(figure.skeleton);
      poseFoot(figure, rig);
      const restArr = shoe.geometry.attributes.position.array.slice();
      const ball = jointAsCut(figure, 'ball_l');

      let prevVamp = 0, stats;
      for (const [n, deg] of angles.entries()) {
        poseFoot(figure, rig, { pitchDeg: -deg, toeBendDeg: deg });
        const drawn = standing(shoe);
        stats = measureLeftShoe(shoe, restArr, ball, drawn.points, even[n]);
        // Outsole stays on or above floor plane without sinking through surfaceY.
        assert.ok(stats.minY >= -.0005, `${family} ${id} at ${deg}deg sank to ${stats.minY} m`);
        // Progressive vamp creasing grows monotonically with toe dorsiflexion.
        assert.ok(stats.maxVamp > prevVamp + .0002, `${family} ${id} vamp failed to grow at ${deg}deg (${prevVamp} -> ${stats.maxVamp})`);
        assert.ok(stats.maxVamp < .007, `${family} ${id} vamp over-deformed at ${deg}deg (${stats.maxVamp} m)`);
        prevVamp = stats.maxVamp;
        // Zero inverted triangles on the flexing vamp.
        const flipped = invertedVampTriangles(shoe, drawn.points, even[n], restArr, ball.z);
        assert.equal(flipped, 0, `${family} ${id} had ${flipped} inverted vamp triangles at ${deg}deg`);
        // Light falls on the shoe as it stands, not as it was cut.
        const wrong = shadedWrong(shoe, drawn, restArr);
        assert.ok(wrong < .02, `${family} ${id} is shaded wrong on ${(100 * wrong).toFixed(1)}% of its surface at ${deg}deg`);
        // Unbent right shoe remains untouched.
        assert.ok(stats.maxRight < 1e-6, `${family} ${id} spilled deformation into right shoe (${stats.maxRight} m)`);
        // Zero toe/skin-through-shoe clipping on both LODs.
        for (const level of [0, 1]) {
          figure.setLOD(level);
          const skin = figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);
          const hit = firstCrossing([skin], [shoe]);
          assert.equal(hit, null, `${family} ${id} LOD${level} clipped skin at ${deg}deg: ${hit?.point.toArray()}`);
        }
        figure.setLOD(0);
      }
      vampAt50[id] = prevVamp;
      // Steel toe cap on work_boot and rubber toe cap on high_top remain firm at the toe tip.
      if (id === 'work_boot' || id === 'high_top') {
        const tip = stats.maxToeTip;
        assert.ok(tip < .0015, `${family} ${id} rigid toe cap deformed by ${tip} m at 50deg`);
      }
      figure.dispose();
    }
    // Material stiffness: leather dress shoes & boots crease deeper than knit runner sneakers.
    assert.ok(vampAt50.derby > vampAt50.runner * 1.15, `${family} leather derby (${vampAt50.derby}) did not crease sharper than knit runner (${vampAt50.runner})`);
    assert.ok(vampAt50.chelsea_boot > vampAt50.runner * 1.15, `${family} chelsea_boot (${vampAt50.chelsea_boot}) did not crease sharper than knit runner (${vampAt50.runner})`);
  });

  test(family + ' cushioned midsoles compress and bulge under grounded load without sinking or mid-air bulging', async () => {
    const base = await loadHuman(path);
    for (const [id, foam] of [['runner', .0042], ['court_sneaker', .0024], ['hiking_boot', .0026], ['derby', 0]]) {
      const figure = assembleHuman(base, { wardrobe: [id] });
      release(figure);
      const shoe = figure.lod[0].find(m => m.material.name === 'Garment_feet');
      const rig = rigFor(figure.skeleton);
      poseFoot(figure, rig);
      const restArr = shoe.geometry.attributes.position.array.slice();
      const ball = jointAsCut(figure, 'ball_l');

      // Heel-strike (+20 deg pitch): grounded heel carries load, outsole stays flush on floor.
      poseFoot(figure, rig, { pitchDeg: 20, toeBendDeg: 0 });
      const strike = measureLeftShoe(shoe, restArr, ball);
      assert.ok(strike.minY >= -.0005 && strike.minY < .002, `${family} ${id} heel-strike floor contact ${strike.minY} m`);
      if (foam) {
        assert.ok(strike.maxSoleY > foam * .5 && strike.maxSoleY <= foam + .0008, `${family} ${id} heel-strike sole swell ${strike.maxSoleY} m`);
        assert.ok(strike.maxSoleLat > .0003 && strike.maxSoleLat < .0025, `${family} ${id} heel-strike lateral bulge ${strike.maxSoleLat} m`);
      } else {
        assert.ok(strike.maxSoleY < 1e-5 && strike.maxSoleLat < 1e-5, `${family} ${id} rigid dress sole deformed at heel-strike`);
      }

      // Mid-air swing (lifted 12 cm above surfaceY): foam decompresses, zero ground-contact bulge.
      poseFoot(figure, rig, { pitchDeg: -25, toeBendDeg: 0, liftY: .12 });
      const air = measureLeftShoe(shoe, restArr, ball);
      assert.ok(air.maxSoleLat < .0001, `${family} ${id} bulged laterally in mid-air (${air.maxSoleLat} m)`);
      if (foam) assert.ok(air.maxSoleY > foam * .5 && air.maxSoleY <= foam + .0005, `${family} ${id} airborne sole decompression ${air.maxSoleY} m`);
      figure.dispose();
    }
  });

  test(family + ' vamp flex and midsole response are deterministic and match rest geometry cleanly', async () => {
    const base = await loadHuman(path);
    for (const id of ['derby', 'runner', 'chelsea_boot']) {
      const figure = assembleHuman(base, { wardrobe: [id] });
      release(figure);
      const shoe = figure.lod[0].find(m => m.material.name === 'Garment_feet');
      const { position, normal } = shoe.geometry.attributes;
      const rig = rigFor(figure.skeleton);

      // Rest parity
      poseFoot(figure, rig);
      const restPos = position.array.slice(), restNorm = normal.array.slice();

      // Direct arrival at 35 deg push-off
      poseFoot(figure, rig, { pitchDeg: -35, toeBendDeg: 35 });
      const directPos = position.array.slice(), directNorm = normal.array.slice();

      // Order-independence: arrive at 35 deg push-off via kneel 50 deg and heel-strike 20 deg
      poseFoot(figure, rig, { pitchDeg: -50, toeBendDeg: 50 });
      poseFoot(figure, rig, { pitchDeg: 20, toeBendDeg: 0 });
      poseFoot(figure, rig, { pitchDeg: -35, toeBendDeg: 35 });
      for (let i = 0; i < directPos.length; i++) {
        assert.ok(Math.abs(position.array[i] - directPos[i]) < 1e-6, `${family} ${id} non-deterministic position at ${i}`);
        assert.ok(Math.abs(normal.array[i] - directNorm[i]) < 1e-5, `${family} ${id} non-deterministic normal at ${i}`);
      }

      // Returning to rest restores exact rest positions and normals
      poseFoot(figure, rig);
      assert.deepEqual(position.array, restPos, `${family} ${id} rest position drifted`);
      assert.deepEqual(normal.array, restNorm, `${family} ${id} rest normal drifted`);
      figure.dispose();
    }
  });
}
