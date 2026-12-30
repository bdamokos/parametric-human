import test from 'node:test';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createNapkin, updateNapkin } from 'parametric-human/props/napkins';
import { planNapkin } from 'parametric-human/solvers/napkins';
import { ACROSS, DOWN, GRIP } from '../src/shared/napkin.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES;
test('the elbows, fingertips and fabric move continuously through extraction, contact and release',
  { skip: !folder && 'Set HUMAN_BASES' }, async t => {
    const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['basic_top', 'jeans'] });
    t.after(() => human.dispose());
    for (const action of ['lap_place', 'hand_wipe', 'nose_blow', 'eye_dab']) {
      const plan = planNapkin(human, { action, pull: action === 'nose_blow' });
      const prop = createNapkin(plan.kind);
      const body = posing(human)(time => updateNapkin(prop, plan.napkinAt(time)));
      const point = (i, j) => new Vector3().fromBufferAttribute(prop.mesh.geometry.attributes.position, j * (ACROSS + 1) + i);
      smooth(action, time => ({
        ...body(time), corner: point(0, 0), pinch: point(ACROSS / 2, GRIP), hem: point(ACROSS / 2, DOWN),
      }), { to: plan.duration, step: .15, ...touching });
      prop.dispose();
    }
  });
