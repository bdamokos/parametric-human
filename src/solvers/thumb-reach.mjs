// Place the pad of the thumb on a point. The three joints share the reach the
// way a relaxed thumb does: among all angles that put the pad on the point,
// take those closest to a comfortable `home`.
import { Vector3 } from 'three';
import { syncHelpers } from '../shared/hand-model.mjs';
import { longNails, nailEnd, nailGap } from '../shared/nail-reach.mjs';

// How much a joint resists leaving home: abduct, flex, roll, mcp, ip.
const STIFFNESS = [1, 1, 2.4, 1.5, 0.7];
// How firmly the tip holds its DIP towards the surface and the nail stays LEVEL
// across, against a joint's 1. The same patch of skin then touches wherever the
// thumb goes, so the joints move smoothly.
const HOLD = 14,
  LEVEL = 6,
  DIP = 0.7,
  // A thumb comes to the glass from the side, on the half of its pad that faces
  // the fingers. This much of the way across, the pad meets it at every reach.
  LEAN = 0.17,
  // How far the pad turns towards the fingers and the thumb stands off the palm,
  // in radians.
  TURN = 0.96,
  LIFT = 0.66,
  // How far a nail stays off what the pad touches.
  CLEAR = 0.0004,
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
// surface under the pad. `support(normal)` returns the lowest skin point of the
// last joint along the normal. With `tap: 'nail'` the end of a long nail goes
// there instead of the pad. Returns where that ends up.
export function reachThumb(model, { target, normal, home, support, tap = 'pad' }) {
  const { hand } = model,
    chain = model.digits.thumb;
  // On a screen the thumb turns no further than its root goes along with.
  const controls = chain.flatMap(h => h.controls).map(c => c.control === 'roll' ? { ...c, high: TURN } : c.control === 'abduct' ? { ...c, high: LIFT } : c),
    // The root and the knuckle share some of these turns.
    turns = controls.map(({ index }) => chain.flatMap(({ p, turns }) => turns.filter(t => t.index === index).map(({ line }) => ({ line, at: p })))),
    tip = chain[2],
    n = controls.length;
  // A long nail leads the pad, so the thumb lies down until the nail is clear.
  const nail = longNails(model.skeleton, 'thumb', model.side), leads = tap === 'nail';
  let tilt = DIP;
  const goal = target.clone(),
    out = normal.clone().transformDirection(hand.matrixWorld.clone().invert());
  const values = Float64Array.from(model.rest);
  controls.forEach((c, i) => (values[c.index] = home[i]));
  const place = () => {
    model.solve(values);
    for (const { bone, local } of chain) bone.quaternion.copy(local);
    syncHelpers(chain);
    chain[0].bone.updateMatrixWorld(true);
    tip.bone.updateWorldMatrix(true, false);
  };
  // The skin a little way up from the tip, found again as the joint bends.
  const lean = (model.side === 'r' ? 1 : -1) * LEAN;
  const dip = new Vector3(), found = new Vector3();
  const findPatch = () => {
    dip.set(lean, -Math.sin(tilt), -Math.cos(tilt)).transformDirection(tip.bone.matrixWorld);
    return tip.bone.worldToLocal(leads ? nailEnd(nail, tip.bone, dip.negate()) : support(dip));
  };
  place();
  let patch = findPatch();
  const local = new Vector3(),
    p = new Vector3(),
    column = new Vector3(),
    arm = new Vector3(),
    level = [new Vector3(), new Vector3()];

  function solve() {
    hand.worldToLocal(local.copy(goal));
    for (let round = 0; round < 12; round++) {
      model.solve(values);
      p.copy(patch).applyQuaternion(tip.q).add(tip.p);
      level[0].set(1, 0, 0).applyQuaternion(tip.q);
      level[1].set(0, 1, 0).applyQuaternion(tip.q);
      const rows = Array.from({ length: n + 3 }, () => new Float64Array(n + 4));
      const hold = (axis, wanted, firm) => {
        const slope = turns.map(own => own.reduce((sum, { line }) => sum + column.crossVectors(line, axis).dot(out), 0)),
          miss = wanted - axis.dot(out);
        for (let a = 0; a < n; a++) {
          for (let b = 0; b < n; b++) rows[a][b] += firm * slope[a] * slope[b];
          rows[a][n + 3] += firm * slope[a] * miss;
        }
      };
      controls.forEach((c, i) => {
        rows[i][i] = STIFFNESS[i];
        rows[i][n + 3] = STIFFNESS[i] * (home[i] - values[c.index]);
        column.set(0, 0, 0);
        for (const { line, at } of turns[i]) column.sub(arm.subVectors(p, at).cross(line));
        for (let a = 0; a < 3; a++) rows[i][n + a] = rows[n + a][i] = 20 * column.getComponent(a);
      });
      // The edge of a nail that leads lies level, or one corner would touch first.
      hold(level[0], 0, leads ? HOLD : LEVEL);
      hold(level[1], -Math.sin(tilt), HOLD);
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

  for (let k = 0; k < (nail.length ? 16 : 4); k++) {
    solve();
    patch = findPatch();
    const before = tilt;
    if (nail.length && !leads) {
      const { gap, reach } = nailGap(nail, tip.bone, target, normal);
      tilt = Math.max(-0.5, Math.min(DIP, tilt + (gap - CLEAR) / reach));
    }
    // A stretched thumb can touch with other skin first. Rest on that.
    let sunk = target.clone().sub(support(normal)).dot(normal);
    if (leads) sunk = Math.max(sunk, target.dot(normal) - nailEnd(nail, tip.bone, dip.copy(normal).negate(), found).dot(normal));
    if (tip.bone.localToWorld(local.copy(patch)).distanceTo(target) + Math.abs(sunk) + Math.abs(tilt - before) < 1e-7) break;
    goal.addScaledVector(normal, sunk);
  }
  return tip.bone.localToWorld(patch);
}
