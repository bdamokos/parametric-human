// Motion and body fitting for both fitted recipes and population draws.
import { Vector3 } from 'three';
import { assembleHuman } from '../../src/index.mjs';
import { bakePerson, packPeople, standClip, walkClip } from '../../src/crowd/index.mjs';
import { gesture } from '../../src/export/index.mjs';
import { fitPerson } from '../../src/population/bodies.mjs';
import { createAid, moveAid } from '../../src/props/aids.mjs';
import { evaluateAided, evaluatePropel, evaluatePush, planAided, planPropel, planPush, steadyCycle } from '../../src/solvers/index.mjs';

export const aidTypes = ['wheelchair', 'pram', 'rollator', 'stick', 'crutches', 'axillary_crutches', 'walker'];
const route = [[0, 0], [0, 9]];

export function aidedStandClip({ root, bones: { pelvis } }, things, rest) {
  const centre = new Vector3(), shift = new Vector3();
  return {
    duration: 2, frames: 16, settle: .5, steps: 10,
    pose() {
      rest();
      // The bake centres stationary clips on the root and moving clips on the hips.
      pelvis.getWorldPosition(centre);
      root.getWorldPosition(shift);
      shift.subVectors(centre, shift).setY(0);
      pelvis.position.copy(pelvis.parent.worldToLocal(centre.sub(shift)));
      for (const thing of things) thing.position.sub(shift);
    },
  };
}

export function aidedClips(human, type, things) {
  human.setPose({ surfaceY: 0 });
  let plan, move, rest;
  if (type === 'wheelchair') {
    plan = planPropel({ rider: human, chair: type, route });
    const thing = createAid(type);
    things.push(thing);
    move = t => moveAid(thing, evaluatePropel(human, plan, t).thing);
  } else if (type === 'pram' || type === 'rollator') {
    plan = planPush({ skeleton: human.skeleton, thing: type, route, variability: 0 });
    const thing = createAid(plan.thing);
    things.push(thing);
    move = t => {
      human.setPose({ surfaceY: 0 });
      moveAid(thing, evaluatePush(human.skeleton, plan, t).thing);
    };
  } else {
    plan = planAided({ human, aid: type, route, variability: 0 });
    // Both hands move one pickup walker. A pair of crutches moves separately.
    const supports = plan.aid.support.hands === 2 ? ['frame'] : plan.holding;
    for (const key of supports) things.push(createAid(plan.aid, key === 'frame' ? {} : { side: key }));
    move = t => {
      const { aids } = evaluateAided(human, plan, t);
      supports.forEach((key, i) => moveAid(things[i], aids[key]));
    };
    rest = () => {
      human.setPose({ surfaceY: 0 });
      move(0);
    };
  }
  const { start, duration } = steadyCycle(plan);
  return {
    walk: { duration, frames: 24, settle: Math.min(1, start), pose: (_, t) => move(start + t) },
    stand: aidedStandClip(human, things, rest ?? (() => move(0))),
  };
}

const talkClip = human => {
  const name = human.root.name, n = [...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
  const { duration, pose } = gesture(human, 'explain', { seed: name, side: n & 1 ? 'left' : 'right', hold: 1.4 + n % 5 / 5 });
  return { duration, frames: Math.ceil(12 * duration), loop: false, settle: .5, pose: (_, t) => pose(t) };
};
const waitClip = way => human => standClip(human, { seconds: 6, seed: human.root.name, way });

export function bakeRecipe(source, row, id, { levels, more }) {
  const { base, name, person, look, met, aid } = row, cloth = row.cloth ?? met ?? false;
  const recipe = row.recipe ?? (person ? fitPerson(source, person, { recipe: look, steps: 3 }).recipe : {});
  const human = assembleHuman(source, { ...recipe, name, level: 'live' }), things = [];
  try {
    const walk = person ? human => walkClip(human, { manner: name, walker: { age: Math.max(16, person.age), sex: base, spread: 1, seed: id + 1 } }) : walkClip;
    const clips = aid ? aidedClips(human, aid.type, things) : {
      walk, stand: standClip, ...more && { wait1: waitClip(1), wait2: waitClip(2), talk: talkClip },
    };
    const baked = bakePerson(human, { name, levels, clips, things, cloth, ...met && { extra: 28 } });
    if (!Number.isFinite(baked.height) || !Number.isFinite(baked.radius) || baked.levels.some(level => !level.position.every(Number.isFinite))) {
      throw new Error('the baked surface contains non-finite coordinates');
    }
    for (const [clip, { data, miss }] of Object.entries(baked.clips)) {
      if (!data.every(Number.isFinite) || !miss.every(Number.isFinite)) throw new Error(clip + ' has a non-finite motion fit');
    }
    const note = Object.entries(baked.clips).map(([clip, { miss }]) => clip + ' ' + miss.map(m => (m * 1000).toFixed(1)).join('/') + ' mm').join(', ');
    return { bytes: packPeople([baked]), recipe, note };
  } finally {
    human.dispose();
    for (const thing of things) thing.userData.dispose();
  }
}
