// How people differ on their way besides their pace: how far the arms swing,
// how much the chest works against the hips, how upright they go, how bent
// their elbows are and where the head points. Feet and hips stay as they are.
import { Quaternion, Vector3 } from 'three';
import { createRandom, mixSeed } from '../population/math.mjs';
import { solveArmClearance } from '../shared/arm-clearance.mjs';

const usual = { left: 1, right: 1, chest: 1, lean: 0, elbows: 0, head: 0 }, degree = Math.PI / 180;
const most = { left: [0, 1.6], right: [0, 1.6], chest: [0, 2], lean: [-5, 10], elbows: [0, 60], head: [-10, 20] };

// The manner of somebody: `seed` draws one, or give what differs. `left`,
// `right` and `chest` are shares of the usual swing. `lean` is how far the chest
// tips forward, `elbows` how much further they bend and `head` how far down the
// face points, in degrees.
export function mannerOf(seed) {
  if (typeof seed === 'object') {
    for (const [key, value] of Object.entries(seed)) {
      if (!(key in usual)) throw new TypeError(`A manner of walking has no "${key}". It has ${Object.keys(usual).join(', ')}`);
      if (!(value >= most[key][0] && value <= most[key][1])) throw new RangeError(`Expected ${key} from ${most[key].join(' to ')}`);
    }
    return { ...usual, ...seed };
  }
  const random = createRandom([...String(seed)].reduce((sum, c) => mixSeed(sum, c.charCodeAt(0)), 7)), of = (low, high) => low + (high - low) * random();
  const arms = of(.55, 1.4), apart = of(-.15, .15), still = random();
  const manner = { left: arms + apart, right: arms - apart, chest: of(.5, 1.7), lean: of(-2, 4), elbows: 28 * random() ** 2, head: of(-3, 8) };
  // One in five hardly swings one of the two arms.
  if (still < .2) manner[still < .1 ? 'left' : 'right'] *= .25;
  return manner;
}

const turned = new Quaternion(), above = new Quaternion(), X = new Vector3(1, 0, 0);
// Turn a joint in the world.
function turn(bone, by) {
  bone.parent.getWorldQuaternion(above);
  bone.quaternion.premultiply(turned.copy(above).invert().multiply(by).multiply(above)).normalize();
  bone.updateWorldMatrix(false, true);
}

// Let a figure walk in its manner. `walk` poses a stride along +z that takes
// `duration` seconds.
export function inManner({ skeleton, bones }, manner, duration, walk) {
  const swings = [['spine_01', 'chest'], ['spine_02', 'chest'], ['spine_03', 'chest'], ['upperarm_l', 'left'], ['upperarm_r', 'right']].map(([name, key]) => ({ bone: bones[name], share: manner[key], mean: new Quaternion(0, 0, 0, 0) }));
  const by = new Quaternion(), face = new Quaternion(), axis = new Vector3(), along = new Vector3(), at = name => bones[name].getWorldPosition(new Vector3()), count = 24;
  for (let i = 0; i < count; i++) {
    walk(duration * i / count);
    for (const { bone: { quaternion: q }, mean } of swings) {
      const way = mean.dot(q) < 0 ? -1 : 1;
      mean.set(mean.x + way * q.x, mean.y + way * q.y, mean.z + way * q.z, mean.w + way * q.w);
    }
  }
  for (const { mean } of swings) mean.normalize();
  return t => {
    walk(t);
    bones.head.getWorldQuaternion(face);
    for (const { bone, share, mean } of swings) bone.quaternion.slerpQuaternions(mean, bone.quaternion.clone(), share);
    bones.pelvis.updateWorldMatrix(false, true);
    for (const name of ['spine_01', 'spine_02', 'spine_03']) turn(bones[name], by.setFromAxisAngle(X, manner.lean * degree / 3));
    for (const side of ['l', 'r']) {
      // The elbow bends in the plane that upper arm and forearm lie in.
      const elbow = at('lowerarm_' + side);
      axis.subVectors(elbow, at('upperarm_' + side)).cross(along.subVectors(at('hand_' + side), elbow)).normalize();
      turn(bones['lowerarm_' + side], by.setFromAxisAngle(axis, manner.elbows * degree));
    }
    // The eyes stay on the way.
    bones.head.quaternion.copy(bones.head.parent.getWorldQuaternion(above).invert()).multiply(by.setFromAxisAngle(X, manner.head * degree).multiply(face));
    bones.pelvis.updateWorldMatrix(false, true);
    solveArmClearance(skeleton, { swing: 1 });
  };
}
