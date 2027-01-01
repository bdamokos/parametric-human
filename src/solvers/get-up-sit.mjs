// The way up of somebody who lies on the back and is quick on the legs: sits up over one hand, draws the feet in, swings over them into a crouch and rises.
// The stations of the trunk and the places of the hands and feet for the draft of get-up.mjs. Sources: docs/get-up.md.
import { draw } from '../shared/seeded.mjs';
import { about, palmDown, turned, unit, UP, Z } from './fall-body.mjs';
import { add, dot, inverse, times } from './rigid-bodies.mjs';

// When what is done, in seconds after the wait, at a pace of 1.
const TIMES = { sit: 1.9, crouch: 1.35, stand: 1.85 };

export function sitUp({ body, arms, first, size, f, l, k, trunk, spot, least, level, stood, wait, limbs, go, key }) {
  // A hand that lies under the hips props, as it only has to come out along the floor.
  const under = s => { const off = add(first['arm_' + s].p, first.hips, -1); return Math.hypot(dot(off, l), dot(off, f)) < .24 * size && -off[1] > .05 * size; }, [left, right] = [under('l'), under('r')];
  const at = {}, props = (left === right ? draw(key, 0) < .5 : left) ? 'l' : 'r', reaches = props === 'l' ? 'r' : 'l', early = draw(key, 1) < .5 ? 'l' : 'r';
  at.start = wait; at.sit = at.start + TIMES.sit; at.crouch = at.sit + TIMES.crouch; at.stand = at.crouch + TIMES.stand;
  const pelvis = body.of.get('pelvis'), joint = s => body.joints.find(j => j.name === 'thigh_' + s).at[0], middle = add(joint('l'), joint('r')).map(x => x / 2), seat = pitch => least(pelvis, middle, trunk(pitch));
  // The feet are set down where they stand in the end, as near to the hips as the knees bend.
  const hips = spot(first.hips, 0, 0, 0), foot = spot(hips, .46 * size, 0, 0), stand = stood({ x: foot[0], z: foot[2] });
  level(hips, [-.3 * size, 0, .4 * size, .7 * size]);
  const keys = [[0, first], [at.start, first]], key_ = (t, hips, pelvis, chest, head) => keys.push([t, { hips, pelvis, chest, head }]);
  // Over the hand that props, the trunk leans so far that the arm reaches the floor until the hips are off it.
  const upright = turned([l, UP, f]), leans = (q, by) => times(times(times(upright, about(Z, -by * k[props] * Math.PI / 180)), inverse(upright)), q), twist = 14 * k[props];
  key_(at.start + .35 * TIMES.sit, spot(hips, 0, 0, seat(-78)), trunk(-78), trunk(-50, .5 * twist), trunk(-28));
  key_(at.sit, spot(hips, .02 * size, 0, seat(-20)), leans(trunk(-20), 6), leans(trunk(4, twist), 18), leans(trunk(2), 6));
  key_(at.sit + .4 * TIMES.crouch, spot(hips, .08 * size, 0, seat(16) + .03 * size), leans(trunk(18), 8), leans(trunk(38, twist), 30), leans(trunk(20), 8));
  key_(at.crouch, spot(foot, -.19 * size, 0, .38 * size), trunk(38), trunk(50), trunk(18));
  key_(at.crouch + .45 * TIMES.stand, spot(foot, -.17 * size, 0, .58 * size), trunk(42), trunk(46), trunk(18));
  key_(at.stand, stand.hips, stand.pelvis, stand.chest, stand.head);

  // The other forearm rests over its knee, and the hand hangs from the wrist with the palm half inwards. It goes ahead with the hips.
  for (const s of ['l', 'r']) {
    const leg = stand['leg_' + s], late = s === early ? 0 : .22;
    go('leg_' + s, at.start + late, at.start + late + .68 * TIMES.sit, { ...leg, pole: unit(add(add(f, UP, .7), l, k[s] * .06)) }, .05);
    go('leg_' + s, at.crouch, at.stand, leg);
    const ahead = (far, high) => ({ p: spot(foot, far * size, k[s] * .24 * size, high * size), bends: { twist: arms[s === 'l' ? 'left' : 'right'].rolls, wrist: about(Z, -k[s] * 22 * Math.PI / 180) }, q: [0, 0, 0, 1], pole: unit(add(add(l.map(x => k[s] * x), UP, -.9), f, -.4)) });
    if (s === props) {
      const palm = palmDown(arms[s === 'l' ? 'left' : 'right'], unit(add(l.map(x => k[s] * x), f, .35)));
      go('arm_' + s, at.start, at.start + .62 * TIMES.sit, { p: spot(hips, -.06 * size, k[s] * .3 * size, least(body.of.get('hand_' + s), body.joints.find(j => j.name === 'hand_' + s).at[1], palm)), q: palm, pole: unit(add(add(f.map(x => -x), l, k[s] * .5), UP, .1)) }, .05, .1);
      go('arm_' + s, at.sit + .22 * TIMES.crouch, at.crouch + .3, ahead(.4, .5), 0, .1);
    } else {
      go('arm_' + s, at.start, at.sit, ahead(-.06, .5), .12, .05);
      go('arm_' + s, at.sit + .05 * TIMES.crouch, at.crouch - .1, ahead(.22, .5), 0, .04);
    }
    go('arm_' + s, at.crouch + (s === props ? .32 : .1), at.stand, { hangs: s }, 0, .12);
  }
  return { at, keys, stand, loose: reaches };
}
