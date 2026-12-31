// Lets a closed shoe bend with the foot in it. The pose alone decides, so frames can come in any order.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { shader } from '../shared/shade-again.mjs';
import { FIRM } from '../shared/sole-profile.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { shoeFlex, turned } from './flex.mjs';
import { footwearResponse } from './response-hooks.mjs';

const { clamp, RAD2DEG } = MathUtils;
const { abs, atan2, max, min } = Math;

/**
 * Give a pair of shoes its bend. `spec.loose` marks the free ends of laces, which hang and swing by themselves. The
 * response of `enableFootwearResponse` changes the shoe as it was cut first, by the degrees that the toes of each foot are bent back.
 */
export function shoeBend(figure, mesh, parts, spec) {
  const { geometry, skeleton } = mesh, { position, normal, skinIndex, skinWeight } = geometry.attributes, { array } = position;
  const rest = array.slice(), normals = normal.array.slice(), posed = array.slice(), q = new Quaternion(), flat = spec.firm ? FIRM : undefined;
  const feet = ['l', 'r'].map((side, f) => {
    const sign = f ? -1 : 1, toe = figure.bones['ball_' + side], ankle = figure.bones['foot_' + side], ball = worldPoint(toe), ids = [];
    let low = Infinity, high = -low;
    for (let o = 0; o < rest.length; o += 3) {
      const x = rest[o];
      if (x * sign <= 0) continue;
      ids.push(o / 3);
      if (abs(rest[o + 2] - ball.z) < .02) { low = min(low, x); high = max(high, x); }
    }
    return {
      toe, ankle, sign, ball, ids, stood: new Quaternion(0, 0, 0, 0),
      bind: toe.quaternion.clone().invert(), hinge: new Vector3(1, 0, 0).applyQuaternion(worldRotation(toe).invert()),
      flex: shoeFlex({ rest, skinIndex, skinWeight, ids, ankle: skeleton.bones.indexOf(ankle), toe: skeleton.bones.indexOf(toe), ball, flat, loose: spec.loose,
        across: i => clamp(sign * (2 * rest[3 * i] - low - high) / (high - low), -1.2, 1.2) }),
    };
  });
  const give = footwearResponse.give?.(figure, mesh, parts, { ...spec, feet });
  const ids = [...new Set([...feet.flatMap(({ flex }) => [...flex.list]), ...give?.ids ?? []])], paint = shader(geometry, ids, posed), moved = [...ids, ...feet.flatMap(({ flex }) => flex.front)];
  for (const { flex } of feet) flex.shade(paint);
  let active = false;
  function update() {
    if (!active) return;
    // Others move the bow. Leave it where it is.
    for (const i of moved) for (let k = 3 * i; k < 3 * i + 3; k++) array[k] = rest[k];
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
    for (const { stood } of feet) stood.set(0, 0, 0, 0);
  }
  function drape() {
    update();
    const turns = feet.map(({ toe, bind, hinge, stood }) => {
      stood.copy(toe.quaternion);
      q.copy(bind).multiply(toe.quaternion);
      return max(0, -2 * atan2(hinge.dot(q) * (q.w < 0 ? -1 : 1), abs(q.w)) * RAD2DEG);
    });
    const cut = give?.change(array, turns);
    active = cut || max(...turns) > .05;
    if (!active) return;
    // Folds and foam belong to the shoe as it was cut, and bend with it.
    posed.set(array);
    const bends = turns.map(angle => angle > .05 && turned(angle, flat));
    feet.forEach(({ flex }, f) => bends[f] && flex.bend(array, posed, bends[f]));
    paint();
    feet.forEach(({ flex }, f) => bends[f] && flex.unturn(normal.array, bends[f]));
    position.needsUpdate = true;
  }
  // For whoever turns the joints without laying the clothes. Toes that stay as they are need nothing.
  const tread = () => { if (feet.some(({ toe, stood }) => !stood.equals(toe.quaternion))) drape(); };
  // Many solvers and pages do that. So whoever reads the shape of a shoe, the renderer above all, gets it as its toes stand,
  // except for clothes that are just being laid.
  for (let [name, attribute] of Object.entries({ position, normal })) Object.defineProperty(geometry.attributes, name, {
    enumerable: true, configurable: true, set(value) { attribute = value; }, get() {
      if (motionStates.get(figure)?.busy() === false) tread();
      return attribute;
    },
  });
  return { update, drape, tread };
}
