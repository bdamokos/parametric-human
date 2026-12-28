// The lids must stay outside the turning, bulging eye and must not cross for
// any stack of expressions with the gaze at its limits. Checks whole faces on
// the drawn mesh, not the solver's own numbers.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, MathUtils, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { assembleChild } from 'parametric-human/children';
import { loadChild, loadHuman } from 'parametric-human/node';
import { createTissueMotion } from 'parametric-human/solvers';
import { frontView } from './support/front.mjs';
import contract from '../src/contract-data.mjs';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { rimLines } from '../src/optics/lidline.mjs';

const { eyeAim } = contract.pose;
const blinks = [0, .35, .7, 1];
const stacks = [
  {}, { expr_lid_tighten: 1 }, { expr_smile_duchenne: 1 }, { expr_lid_tighten: 1, expr_smile_duchenne: 1 },
  { expr_lid_tighten: 1, expr_smile_duchenne: 1, expr_nose_wrinkle: 1, expr_brow_furrow: 1 },
  { expr_upper_lid_raise: 1, expr_brow_raise: 1, expr_inner_brow_raise: 1 }, { smile: 1, expr_upper_lip_raise_l: 1, expr_upper_lip_raise_r: 1 },
];
const gazes = [-eyeAim.yaw, 0, eyeAim.yaw].flatMap(yaw => [-eyeAim.up, 0, eyeAim.down].map(pitch => ({ yaw, pitch })));
const builds = [{}, { face_narrow: 1 }, { face_soft: 1, body_fat_soft: 1 }];
// Shares of a triangle that find a dip in the middle of a face or an edge.
const spots = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, .5, 0], [0, .5, .5], [.5, 0, .5], [1 / 3, 1 / 3, 1 / 3]];

function eyes(human, shape) {
  const head = human.bones.head.getWorldQuaternion(new Quaternion());
  return ['l', 'r'].map(side => {
    const bone = human.bones['eye_' + side];
    return { centre: bone.getWorldPosition(new Vector3()), forward: new Vector3(0, 1, 0).transformDirection(bone.matrixWorld), head, shape };
  });
}

function clearance(body, sides, region) {
  const { index } = body.geometry, points = new Map(), at = new Vector3();
  const point = i => {
    if (!points.has(i)) points.set(i, body.localToWorld(body.getVertexPosition(i, new Vector3())));
    return points.get(i);
  };
  let least = Infinity;
  for (const [k, e] of region) {
    const { centre, forward, shape } = sides[e], face = [point(index.getX(k)), point(index.getX(k + 1)), point(index.getX(k + 2))];
    for (const [a, b, c] of spots) {
      at.set(0, 0, 0).addScaledVector(face[0], a).addScaledVector(face[1], b).addScaledVector(face[2], c).sub(centre);
      const r = at.length();
      least = Math.min(least, r - shape.reach(at.dot(forward) / r));
    }
  }
  return least;
}

function lidRegion(body, sides) {
  const { index } = body.geometry, out = [], p = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    body.localToWorld(body.getVertexPosition(index.getX(k), p));
    const e = sides.findIndex(({ centre, forward }) => p.distanceTo(centre) < .0165 && p.clone().sub(centre).dot(forward) > .002);
    if (e >= 0) out.push([k, e]);
  }
  return out;
}

// Least opening between the two margins, as an angle at the eye's centre: over
// the middle of the lids, and towards the corners, where the upper lid laps
// over the lower one when it closes.
function opening(body, line, { centre, head }) {
  const p = new Vector3(), v = new Vector3(), back = head.clone().invert();
  const [upper, lower] = ['upper', 'lower'].map(key => line[key].map(row => {
    p.set(0, 0, 0);
    for (const [i, w] of row) p.addScaledVector(body.getVertexPosition(i, v), w);
    body.localToWorld(p).sub(centre).applyQuaternion(back);
    return [p.x, Math.atan2(p.y, p.z)];
  }).sort((a, b) => a[0] - b[0]));
  let middle = Infinity, ends = Infinity;
  for (const [x, y] of upper.slice(4, -4)) {
    const i = lower.findIndex(row => row[0] >= x);
    if (i <= 0) continue;
    const [a, b] = [lower[i - 1], lower[i]];
    const gap = y - a[1] - (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1);
    const along = (x - upper[0][0]) / (upper.at(-1)[0] - upper[0][0]);
    if (along > .2 && along < .8) middle = Math.min(middle, gap);
    else ends = Math.min(ends, gap);
  }
  return { middle, ends };
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps its lids outside the turning eye', async () => {
    const base = await loadHuman(join(folder, file));
    for (const [b, morphs] of builds.entries()) for (const quality of b ? ['live'] : ['live', 'preview']) {
      const human = assembleHuman(base, { level: quality, morphs }), { meta } = human, shape = eyeShape(meta.eyes);
      const bodies = human.lod.map(level => level.find(mesh => /_body$/.test(mesh.name)));
      human.root.updateMatrixWorld(true);
      const regions = bodies.map(body => lidRegion(body, eyes(human, shape)));
      const lines = rimLines([0, 1].map(level => base.scene.getObjectByName(`LOD${level}_body`)), ['l', 'r'].map(side => new Vector3(...meta.eyes[side])), shape.radius);
      for (const level of b || quality === 'preview' ? [0] : [0, 1]) {
        human.setLOD(level);
        for (const blink of blinks) for (const stack of stacks) for (const gaze of gazes) {
          human.updateControls({});
          const morphs = { ...stack, blink };
          aim(human, gaze);
          human.updateOptics({ morphs }, {});
          human.root.updateMatrixWorld(true);
          const sides = eyes(human, shape), gap = clearance(bodies[level], sides, regions[level]);
          const label = JSON.stringify({ quality, build: b, level, blink, stack: Object.keys(stack), gaze });
          // On the coarse skin the back of a closing lid may sink out of sight.
          if (!level || !blink && gaze.pitch <= 0) assert.ok(gap > 0, 'lid inside the eye by ' + -gap * 1e3 + ' mm at ' + label);
          for (const [e, line] of lines[level].entries()) {
            const { middle, ends } = opening(bodies[level], line, sides[e]);
            // The coarse lids lap by a millimetre to close their wide faces.
            assert.ok(middle > (level ? -.12 : -.02), 'lids cross by ' + -middle * 12 + ' mm at ' + label);
            assert.ok(ends > (level ? -.12 : -.06), 'lids cross by ' + -ends * 12 + ' mm near a corner at ' + label);
          }
        }
      }
      human.dispose();
    }
  });
}

// Skin and eyes of the bases are the same on both sides, so the wet edge is too.
for (const file of folder ? ['female_base.glb', 'male_base.glb', 'child_10.glb'] : []) {
  test(file + ' opens both eyes equally wide between the wet edges', async () => {
    const human = file.startsWith('child') ? assembleChild(await loadChild(join(folder, file)), { level: 'live' }) : assembleHuman(await loadHuman(join(folder, file)), { level: 'live' });
    human.setPose({});
    const { position } = human.lod[0].find(mesh => mesh.name === 'LOD0_waterline').geometry.attributes, half = position.count / 2, left = new Vector3(), right = new Vector3();
    let off = 0;
    for (let i = 0; i < half; i++) off = Math.max(off, left.fromBufferAttribute(position, i).distanceTo(right.fromBufferAttribute(position, half + i).multiply(new Vector3(-1, 1, 1))));
    assert.ok(off < 2e-4, `the wet edges differ by ${off * 1e3} mm`);
    human.dispose();
  });
}

// Shut lids hide the eye, and no lid shows its back, whatever the face and
// whatever pulls the lids or the brow up.
const raising = [
  {}, { expr_upper_lid_raise: 1 }, { expr_brow_raise: 1 }, { expr_upper_lid_raise: 1, expr_brow_raise: 1, expr_inner_brow_raise: 1 },
  { expr_smile_duchenne: 1 }, { expr_lid_tighten: 1 },
];
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  test(file + ' hides its eyes behind shut lids', async () => {
    const base = await loadHuman(join(folder, file));
    for (const morphs of [{}, { face_narrow: .5 }, { face_narrow: 1 }, { height_delta: 1 }]) {
      const human = assembleHuman(base, { level: 'live', morphs });
      for (const level of [0, 1]) for (const stack of raising) for (const blink of [.5, 1]) {
        human.setLOD(level);
        human.setPose({ morphs: { ...stack, blink } });
        for (const side of ['l', 'r']) {
          const { eyeball, backs } = frontView(human, level, side), label = JSON.stringify({ morphs, level, stack: Object.keys(stack), blink, side });
          if (blink === 1) assert.ok(eyeball <= (level ? 1 : .5), `${eyeball.toFixed(1)} mm2 of eyeball at ${label}`);
          assert.ok(backs <= 3, `${backs.toFixed(1)} mm2 of lid backs at ${label}`);
        }
      }
      human.dispose();
    }
  });
}

// The skin above a shutting margin used to turn by the angle of the margin. Close
// to a corner that is a longer way, so it hung over the corner as a hook. On deep
// set eyes the eye pushed the back of the lid out through its skin, and lashes
// stood off the margin.
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  test(file + ' shuts its lids smoothly from corner to corner', async () => {
    const base = await loadHuman(join(folder, file)), { eyes: centres } = base.meta ?? assembleHuman(base).meta;
    const [lines] = rimLines([base.scene.getObjectByName('LOD0_body')], ['l', 'r'].map(side => new Vector3(...centres[side])), eyeShape(centres).radius);
    for (const recipe of [{}, { morphs: { face_narrow: .95 }, face: { eye_opening: .86, eye_tilt: -.46, lid_hood: .4, lid_crease: .57, eye_width: .36 } }]) {
      const human = assembleHuman(base, { level: 'live', ...recipe }), body = human.lod[0].find(mesh => /_body$/.test(mesh.name)), lash = human.lod[0].find(mesh => mesh.material.name === 'Human_lash_fibres');
      const { normal } = body.geometry.attributes, at = new Vector3(), place = i => body.localToWorld(body.getVertexPosition(i, new Vector3()));
      const rims = () => {
        human.root.updateMatrixWorld(true);
        return lines.map(line => ['upper', 'lower'].map(key => line[key].map(row => row.reduce((sum, [i, w]) => sum.addScaledVector(place(i), w), new Vector3()))));
      };
      const height = (row, x) => {
        const i = Math.max(1, row.findIndex((p, k) => k && (p.x - x) * (row[k - 1].x - x) <= 0)), a = row[i - 1], b = row[i];
        return MathUtils.lerp(a.y, b.y, MathUtils.clamp((x - a.x) / (b.x - a.x || 1), 0, 1));
      };
      // Skin over the ends of the upper margins, as it lies with the eyes open.
      human.setPose({});
      const over = rims().map(([upper]) => {
        const ends = [upper[0].x, upper.at(-1).x].sort((a, b) => a - b), out = [];
        for (let i = 0; i < normal.count; i++) if (normal.getZ(i) > .3) {
          const p = place(i), y = p.y - height(upper, p.x), inside = Math.min(p.x - ends[0], ends[1] - p.x);
          if (inside > 0 && inside < .007 && y > .0005 && y < .008 && p.z > upper[0].z - .012) out.push(i);
        }
        assert.ok(out.length > 10);
        return out;
      });
      for (const blink of [.5, .9, 1]) {
        human.setPose({ morphs: { blink } });
        const label = JSON.stringify({ recipe, blink }), now = rims();
        now.forEach(([upper], e) => {
          const hang = Math.max(...over[e].map(i => place(i)).map(p => height(upper, p.x) - p.y));
          assert.ok(hang < .0004, `skin hangs ${(hang * 1e3).toFixed(2)} mm below the margin at ${label}`);
        });
        const { position, strand } = lash.geometry.attributes, thick = i => strand.getX(i), sides = Array.from(strand.array).findIndex(r => r !== thick(0));
        let off = 0;
        for (let i = 0; i < position.count; i += sides) if (!i || thick(i) > thick(i - 1)) {
          const root = new Vector3();
          for (let j = 0; j < sides; j++) root.addScaledVector(at.fromBufferAttribute(position, i + j), 1 / sides);
          lash.localToWorld(root);
          off = Math.max(off, Math.min(...now.flat().flatMap(row => row.slice(1).map((b, k) => new Line3(row[k], b).closestPointToPoint(root, true, at).distanceTo(root)))));
        }
        assert.ok(off < .0002, `a lash starts ${(off * 1e3).toFixed(2)} mm off the margin at ${label}`);
        if (blink === 1) for (const side of ['l', 'r']) assert.ok(frontView(human, 0, side).backs < 1, 'the back of a lid shows at ' + label);
      }
      human.dispose();
    }
  });
}

// A breathing solver swaps in its own copy of the skin, at any pose. The lids
// have to work on that copy without freezing the chest or moving twice.
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' moves lids and chest on the same skin', async t => {
    const base = await loadHuman(join(folder, file)), a = new Vector3(), b = new Vector3();
    for (const quality of ['live', 'preview']) {
      const [still, alive] = [0, 1].map(() => assembleHuman(base, { level: quality }));
      t.after(() => [still, alive].forEach(human => human.dispose()));
      const skins = human => human.lod.map(level => level.find(mesh => /_body$/.test(mesh.name)));
      const breath = { chest: .004, abdomen: .004, lift: .002 }, shut = { morphs: { blink: 1 } }, smile = { morphs: { expr_smile_duchenne: 1, blink: .3 } };
      alive.setPose(shut);
      const own = skins(alive).map(mesh => mesh.geometry), motion = createTissueMotion(skins(alive));
      const compare = (pose, chest) => {
        for (const human of [still, alive]) human.setPose(pose);
        if (chest) motion.apply(breath);
        for (const [level, mesh] of skins(alive).entries()) {
          for (const human of [still, alive]) human.setLOD(level);
          const other = skins(still)[level], eye = alive.meta.eyes.l;
          let lids = 0, torso = 0;
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            const d = mesh.getVertexPosition(i, a).distanceTo(other.getVertexPosition(i, b));
            if (a.y > eye[1] - .05) lids = Math.max(lids, d);
            else torso = Math.max(torso, d);
          }
          const label = `${quality} LOD${level} ${JSON.stringify(pose)}`;
          assert.ok(lids < 1e-6, label + ' lids differ by ' + lids * 1e3 + ' mm');
          // A partial upload would leave out the chest.
          if (chest) assert.deepEqual(mesh.geometry.attributes.position.updateRanges, [], label);
          assert.ok(chest ? torso > .003 : torso < 1e-6, label + ' chest moved ' + torso * 1e3 + ' mm');
          for (const human of [still, alive]) human.setLOD(0);
        }
      };
      compare(smile, true);
      compare(shut, true);
      motion.dispose();
      assert.deepEqual(skins(alive).map(mesh => mesh.geometry), own);
      compare(smile, false);
    }
  });
}

// Lips, lids and breath write to one skin. Keep the copy that Three.js would
// hold on the graphics card and compare it with what was solved.
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  test(file + ' sends every moved part of the skin to the renderer', async t => {
    const human = assembleHuman(await loadHuman(join(folder, file)), { level: 'preview' });
    t.after(() => human.dispose());
    const skin = human.lod[0].find(mesh => /_body$/.test(mesh.name)), card = new Map();
    const draw = label => {
      const { position } = skin.geometry.attributes, known = card.get(position), { array, updateRanges, version } = position;
      if (known?.version !== version) {
        if (!known) card.set(position, { array: array.slice(), version });
        else {
          if (!updateRanges.length) known.array.set(array);
          for (const { start, count } of updateRanges) known.array.set(array.subarray(start, start + count), start);
          known.version = version;
          position.clearUpdateRanges();
        }
        position.onUploadCallback();
      }
      const sent = card.get(position).array;
      assert.ok(array.every((value, i) => value === sent[i]), label);
    };
    const pose = i => human.setPose({ eyes: { yaw: 4 * i, pitch: 0 }, morphs: { blink: .1 * i, jaw_open: .08 * i, expr_lip_seal: i % 2 } });
    for (let i = 0; i < 4; i++) {
      pose(i);
      draw('eyes and lips, frame ' + i);
    }
    const motion = createTissueMotion([skin]);
    for (let i = 0; i < 4; i++) {
      pose(i);
      motion.apply({ chest: .001 * i, abdomen: .001 * i, lift: 0 });
      draw('with breath, frame ' + i);
      pose(i + 1);
      draw('without a new breath, frame ' + i);
    }
    motion.dispose();
  });
}

// Each eye is solved only when something that shapes its own lids changes. A
// missed change would leave a lid, its lining or its lashes in an old pose.
for (const file of folder ? ['female_base.glb', 'male_base.glb'] : []) {
  test(file + ' forgets the poses before', async t => {
    const base = await loadHuman(join(folder, file)), poses = [
      { morphs: { blink_l: .7 } }, { eyes: { yaw: 25, pitch: 10 }, morphs: { blink_l: .7 } }, { morphs: { expr_smile_duchenne: 1 } },
      { eyes: { yaw: -20, pitch: -10 }, morphs: { blink: .4, blink_r: .5, expr_brow_raise: 1 } }, {},
    ];
    const walked = assembleHuman(base, { level: 'live' });
    t.after(() => walked.dispose());
    const read = (human, level) => Object.fromEntries([...new Set(human.lod[level])].filter(mesh => /body|waterline|tear|fibres/.test(mesh.name))
      .flatMap(mesh => ['position', 'normal', 'color'].filter(key => mesh.geometry.attributes[key]).map(key => [mesh.name + ' ' + key, mesh.geometry.attributes[key].array.slice()])));
    for (const pose of poses) {
      const fresh = assembleHuman(base, { level: 'live' });
      for (const human of [walked, fresh]) human.setPose(pose);
      for (const level of [0, 1]) {
        for (const human of [walked, fresh]) human.setLOD(level);
        const [now, wanted] = [walked, fresh].map(human => read(human, level));
        for (const key in wanted) assert.deepEqual(now[key], wanted[key], `${key} at ${JSON.stringify(pose)}`);
      }
      walked.setLOD(0);
      fresh.dispose();
    }
  });
}

// Turn both eyes in the head like the gaze solver does.
function aim(human, { yaw, pitch }) {
  human.setPose({ eyes: { yaw, pitch } });
}
