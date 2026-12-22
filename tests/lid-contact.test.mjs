// The lids must stay outside the turning, bulging eye and must not cross for
// any stack of expressions with the gaze at its limits. Checks whole faces on
// the drawn mesh, not the solver's own numbers.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import contract from '../src/contract-data.mjs';
import { eyeShape } from '../src/optics/anatomy.mjs';
import { lidLine } from '../src/optics/lidline.mjs';

const { eyeAim } = contract.pose;
const blinks = [0, .35, .7, 1];
const stacks = [
  {}, { expr_lid_tighten: 1 }, { expr_smile_duchenne: 1 }, { expr_lid_tighten: 1, expr_smile_duchenne: 1 },
  { expr_lid_tighten: 1, expr_smile_duchenne: 1, expr_nose_wrinkle: 1, expr_brow_furrow: 1 },
  { expr_upper_lid_raise: 1, expr_brow_raise: 1 }, { smile: 1, expr_upper_lip_raise_l: 1, expr_upper_lip_raise_r: 1 },
];
const gazes = [-eyeAim.yaw, 0, eyeAim.yaw].flatMap(yaw => [-eyeAim.up, 0, eyeAim.down].map(pitch => ({ yaw, pitch })));
const builds = [{}, { face_narrow: 1, adult_age: 1 }, { face_soft: 1, body_fat_soft: 1 }];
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
      const gap = r - shape.reach(at.dot(forward) / r);
      if (gap < least) {
        least = gap;
        if (process.env.DBG) clearance.at = [e, at.toArray().map(v => (v * 1e3).toFixed(2)).join(), face.map(f => f.clone().sub(centre).toArray().map(v => (v * 1e3).toFixed(1)).join()).join(' | '), [a, b, c].join()];
      }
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

// Least opening between the two margins, as an angle at the eye's centre.
function opening(body, line, { centre, head }) {
  const p = new Vector3(), v = new Vector3(), back = head.clone().invert();
  const [upper, lower] = ['upper', 'lower'].map(key => line[key].map(row => {
    p.set(0, 0, 0);
    for (const [i, w] of row) p.addScaledVector(body.getVertexPosition(i, v), w);
    body.localToWorld(p).sub(centre).applyQuaternion(back);
    return [p.x, Math.atan2(p.y, p.z)];
  }).sort((a, b) => a[0] - b[0]));
  let least = Infinity; opening.at='';
  for (const [x, y] of upper.slice(4, -4)) {
    const i = lower.findIndex(row => row[0] >= x);
    if (i <= 0) continue;
    const [a, b] = [lower[i - 1], lower[i]];
    const gap = y - a[1] - (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1);
    if (process.env.DBG && gap < -.005) opening.at = (opening.at ?? '') + ' ' + (x * 1e3).toFixed(1) + ':' + (gap * 12).toFixed(2);
    least = Math.min(least, gap);
  }
  return least;
}

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps its lids outside the turning eye', async () => {
    const base = await loadHuman(join(folder, file)), worst = {};
    for (const [b, morphs] of builds.entries()) for (const quality of b ? ['standard'] : ['standard', 'studio']) {
      const human = assembleHuman(base, { quality, morphs }), { meta } = human, shape = eyeShape(meta.eyes);
      const bodies = human.lod.map(level => level.find(mesh => /_body$/.test(mesh.name)));
      human.root.updateMatrixWorld(true);
      const regions = bodies.map(body => lidRegion(body, eyes(human, shape)));
      const template = base.scene.getObjectByName('LOD0_body');
      const lines = ['l', 'r'].map((side, e) => lidLine(template, new Vector3(...meta.eyes[side]), shape.radius, e ? -1 : 1));
      for (const level of b || quality === 'studio' ? [0] : [0, 1]) {
        human.setLOD(level);
        for (const blink of blinks) for (const stack of stacks) for (const gaze of gazes) {
          human.updateControls({});
          const morphs = { ...stack, blink };
          aim(human, gaze);
          human.updateOptics({ morphs }, {});
          human.root.updateMatrixWorld(true);
          const sides = eyes(human, shape), gap = clearance(bodies[level], sides, regions[level]);
          const label = JSON.stringify({ quality, build: b, level, blink, stack: Object.keys(stack), gaze });
          if (!(gap >= worst.gap)) Object.assign(worst, { gap, at: label });
          assert.ok(gap > 0, 'lid inside the eye by ' + -gap * 1e3 + ' mm at ' + label + (clearance.at ?? ''));
          if (!level) for (const [e, line] of lines.entries()) {
            const open = opening(bodies[0], line, sides[e]);
            if (!(open >= worst.open)) Object.assign(worst, { open, openAt: label, where: opening.at });
            assert.ok(open > -.08, 'lids cross by ' + -open * 12 + ' mm at ' + label + (opening.at ?? ''));
          }
        }
      }
      human.dispose();
    }
    if (process.env.VERBOSE) console.log(file, worst);
  });
}

// Turn both eyes in the head like the gaze solver does.
function aim(human, { yaw, pitch }) {
  human.setPose({ eyes: { yaw, pitch } });
}
