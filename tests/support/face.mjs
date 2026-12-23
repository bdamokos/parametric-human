// What every face has to do, whatever its shape and age: close its lips and lids,
// keep them off teeth and eyes, and carry glasses.
import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { articulate } from 'parametric-human/solvers';
import { crossingTest } from './clearance.mjs';
import { frontView } from './front.mjs';
import { band, depth, named, seen, surface, through } from './mouth.mjs';

// Lips meet for P, B and M, stay off the teeth and hide what lies behind them.
// `deep` is how far behind them, in mm, the skin counts as lip, and `sliver` how
// much of the gums or the lining, in square millimetres, may show.
export function lips(human, recipe, { deep = 20, limit = .5, sliver = 0 } = {}) {
  const label = JSON.stringify({ face: recipe.face, age: recipe.age, ageing: recipe.ageing });
  for (const [k, pose] of [articulate({ PP: 1 }), {}, articulate({ PP: 1 }, { expr_smile_duchenne: .7, jaw_open: .15 }), { morphs: { expr_lip_press: 1 } }].entries()) {
    human.setPose(pose);
    for (const level of k ? [0] : [0, 1]) assert.deepEqual(seen(human, level), ['skin'], JSON.stringify([level, pose]) + label);
  }
  // For F the upper teeth rest on the red of the lower lip.
  for (const [pose, start] of [[{}], [articulate({ FF: 1 }), 8], [articulate({ I: 1 })], [{ morphs: { smile: 1 } }]]) {
    human.setPose(pose);
    const pressed = depth(band(human, -deep, 12), surface(named(human, 'LOD0_teeth')));
    assert.ok(pressed < limit, pressed + ' mm into the teeth in ' + JSON.stringify(pose) + label);
    assert.ok(through(human, start) <= sliver, 'gums or lining show in ' + JSON.stringify(pose) + label);
  }
}

// A blink covers the eyeball, also under raised brows and in a smile.
export function lids(human, recipe) {
  for (const level of [0, 1]) for (const stack of [{}, { expr_brow_raise: 1, expr_upper_lid_raise: 1 }, { expr_smile_duchenne: 1 }]) {
    human.setLOD(level);
    human.setPose({ morphs: { ...stack, blink: 1 } });
    for (const side of ['l', 'r']) {
      const { eyeball, backs } = frontView(human, level, side), label = JSON.stringify([level, side, stack, recipe.face, recipe.age, recipe.ageing]);
      assert.ok(eyeball <= (level ? 1 : .5), eyeball.toFixed(1) + ' mm2 of eyeball at ' + label);
      assert.ok(backs <= 3, backs.toFixed(1) + ' mm2 of lid backs at ' + label);
    }
  }
}

// Glasses rest on the nose without cutting the face, each lens before its eye.
export function carries(human, id, recipe) {
  const label = id + ' ' + JSON.stringify({ face: recipe.face, age: recipe.age, ageing: recipe.ageing });
  human.root.updateMatrixWorld(true);
  const worn = (finish = '') => human.lod[0].filter(m => m.material.name.startsWith('Accessory_' + id + '_' + finish)), skin = human.lod[0].filter(m => m.material.name === 'Human_skin');
  const hit = crossingTest(skin)(worn());
  if (hit) assert.fail(hit.meshB.name + ' cuts the face, ' + label);
  const lens = new Box3(), p = new Vector3(), socket = human.socket('head'), { position } = worn('lenses')[0].geometry.attributes, eye = socket.worldToLocal(human.bones.eye_l.getWorldPosition(new Vector3()));
  for (let i = 0; i < position.count; i++) if (position.getX(i) > 0) lens.expandByPoint(p.fromBufferAttribute(position, i));
  assert.ok(lens.containsPoint(p.copy(eye).setZ((lens.min.z + lens.max.z) / 2)), 'the pupil is behind its lens, ' + label);
  assert.ok(lens.min.z - eye.z > .012 && lens.min.z - eye.z < .034, 'lens at ' + (lens.min.z - eye.z) + ', ' + label);
  // Moved 1.5 mm towards the face, they touch the nose.
  const pads = worn('pads').length ? worn('pads') : worn('frame');
  for (const m of pads) {
    m.position.z -= .0015;
    m.updateMatrixWorld(true);
  }
  assert.ok(crossingTest(skin)(pads), 'floats, ' + label);
}
