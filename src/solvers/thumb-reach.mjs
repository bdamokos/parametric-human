// Place the pad of the thumb on a point. The three joints share the reach the
// way a relaxed thumb does: among all angles that put the pad on the point,
// take those closest to a comfortable `home`.
import { Matrix4, Vector3 } from 'three';
import { syncHelpers } from '../shared/hand-model.mjs';

// How much a joint resists leaving home: abduct, flex, roll, mcp, ip.
const STIFFNESS = [1, 1, 1.6, 1.5, 0.7];
// How firmly the nail stays level and the tip keeps its DIP towards the
// surface, against a joint's 1. The same patch of skin then touches wherever
// the thumb goes, so the joints move smoothly.
const HOLD = 14,
  DIP = 0.86,
  // Lets a target out of reach go rather than strain every joint.
  SLACK = 1e-6;

// Solve a small symmetric system in place.
function eliminate(rows, n) {
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(rows[r][i]) > Math.abs(rows[pivot][i])) pivot = r;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = rows[r][i] / rows[i][i];
      if (f) for (let c = i; c <= n; c++) rows[r][c] -= f * rows[i][c];
    }
  }
  return rows.map((row, i) => row[n] / row[i]);
}

// `target` and `normal` are in world space, the normal pointing out of the
// surface under the pad. `support(normal, rise)` returns the lowest skin point of
// the last joint along the normal, less `rise(point)`. Returns where the pad ends up.
export function reachThumb(model, { target, normal, home, support }) {
  const { hand } = model,
    chain = model.digits.thumb;
  const controls = chain.flatMap(h => h.controls),
    tip = chain[2],
    n = controls.length;
  const goal = target.clone(),
    out = normal.clone().transformDirection(hand.matrixWorld.clone().invert());
  const values = Float64Array.from(model.rest);
  controls.forEach((c, i) => (values[c.index] = home[i]));
  const toTip = new Matrix4();
  const place = () => {
    model.solve(values);
    for (const { bone, local } of chain) bone.quaternion.copy(local);
    syncHelpers(chain);
    chain[0].bone.updateMatrixWorld(true);
    tip.bone.updateWorldMatrix(true, false);
    toTip.copy(tip.bone.matrixWorld).invert();
  };
  // The skin a little way up from the tip, found again as the joint bends. A pad
  // is flat across, so its middle goes before a point as low on one side.
  const across = new Vector3(), aside = point => -25 * across.copy(point).applyMatrix4(toTip).x ** 2;
  const dip = new Vector3();
  const findPatch = () =>
    tip.bone.worldToLocal(
      support(dip.set(0, -Math.sin(DIP), -Math.cos(DIP)).transformDirection(tip.bone.matrixWorld), aside)
    );
  place();
  let patch = findPatch();
  const local = new Vector3(),
    p = new Vector3(),
    column = new Vector3(),
    nail = [new Vector3(), new Vector3()];

  function solve() {
    hand.worldToLocal(local.copy(goal));
    for (let round = 0; round < 12; round++) {
      model.solve(values);
      p.copy(patch).applyQuaternion(tip.q).add(tip.p);
      nail[0].set(1, 0, 0).applyQuaternion(tip.q);
      nail[1].set(0, 1, 0).applyQuaternion(tip.q);
      const rows = Array.from({ length: n + 3 }, () => new Float64Array(n + 4));
      const hold = (axis, wanted) => {
        const slope = controls.map(c => column.crossVectors(c.line, axis).dot(out)),
          miss = wanted - axis.dot(out);
        for (let a = 0; a < n; a++) {
          for (let b = 0; b < n; b++) rows[a][b] += HOLD * slope[a] * slope[b];
          rows[a][n + 3] += HOLD * slope[a] * miss;
        }
      };
      controls.forEach((c, i) => {
        rows[i][i] = STIFFNESS[i];
        rows[i][n + 3] = STIFFNESS[i] * (home[i] - values[c.index]);
        column.subVectors(p, model.hinges[c.hinge].p).cross(c.line).negate();
        for (let a = 0; a < 3; a++) rows[i][n + a] = rows[n + a][i] = 20 * column.getComponent(a);
      });
      hold(nail[0], 0);
      hold(nail[1], -Math.sin(DIP));
      for (let a = 0; a < 3; a++) {
        rows[n + a][n + a] = -SLACK;
        rows[n + a][n + 3] = 20 * (local.getComponent(a) - p.getComponent(a));
      }
      // A joint that would pass its limit stops there and the others make up for
      // it. Every round asks again, so the way in never decides which ones.
      let step;
      for (let k = 0, over = -1; k <= n; k++, over = -1) {
        step = eliminate(rows.map(row => row.slice()), n + 3);
        let most = 1e-9;
        controls.forEach(({ index, low, high }, i) => {
          const next = values[index] + step[i], past = Math.max(low - next, next - high);
          if (past > most) {
            most = past;
            over = i;
          }
        });
        if (over < 0) break;
        const { index, low, high } = controls[over];
        rows[over][over] += 1e7;
        rows[over][n + 3] += 1e7 * ((values[index] + step[over] < low ? low : high) - values[index]);
      }
      // A thumb near full stretch would overshoot, so shorten long steps.
      const longest = Math.max(...step.slice(0, n).map(Math.abs)),
        scale = Math.min(1, 0.35 / longest);
      controls.forEach((c, i) => {
        values[c.index] = Math.max(c.low, Math.min(c.high, values[c.index] + scale * step[i]));
      });
      if (longest < 1e-8) break;
    }
    place();
  }

  for (let k = 0; k < 4; k++) {
    solve();
    patch = findPatch();
    // A stretched thumb can touch with other skin first. Rest on that.
    const sunk = target.clone().sub(support(normal)).dot(normal);
    if (tip.bone.localToWorld(local.copy(patch)).distanceTo(target) + Math.abs(sunk) < 1e-7) break;
    goal.addScaledVector(normal, sunk);
  }
  return tip.bone.localToWorld(patch);
}
