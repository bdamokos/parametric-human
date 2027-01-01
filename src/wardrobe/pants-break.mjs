// The break of a trouser leg over the shoe, simulated at a few poses and
// blended between them. Three angles and the pull of the knee shape it: the
// ankle, and the way the shin leans from plumb. The result depends on the
// pose, never on the pose before it.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { asCut, motionPanels } from '../shared/cloth.mjs';
import { asked, finish, incomplete, missing } from '../shared/pose-grid.mjs';
import { footColliders } from './pants-contact.mjs';
import { cols, count, drop, fine, layers, legShell, refine, rows, span } from './pants-sim.mjs';

const { clamp, smoothstep } = MathUtils;
const { abs, atan2, floor, hypot, max, min, sign } = Math;
export { span };
export const fade = drop;

// Shapes are solved at these angles in degrees and at these pulls in metres.
// The side lean only counts past `level`, for a shin that lies down.
const axes = [
  [-180, -90, -45, -20, 0, 20, 45, 65, 90, 180], // shin leaning back or forward
  [-90, 0, 90],                              // shin leaning to the side
  [-50, -30, -15, 0, 17, 35, 52],            // foot pointed or drawn up
  [0, .012, .032],                           // cuff pulled up by the knee
];
const level = 30;
// Close to a solved pose that shape holds alone. A figure that merely sways
// then needs no others.
const hold = .03;
function ease(v, knots) {
  let i = 0;
  while (i < knots.length - 2 && v > knots[i + 1]) i++;
  const a = knots[i], b = knots[i + 1];
  return a + (b - a) * clamp(((v - a) / (b - a) - hold) / (1 - 2 * hold), 0, 1);
}
// A leg that sways, a foot that turns or tilts under it and toes that bend up
// move the cloth a little and in proportion. In degrees, one shape each way.
const slight = { sway: level, yaw: 20, tilt: 15, toes: 50, low: 25 };
// Toes bend as the heel leaves the ground, so that is where their shape is
// solved. On the way down stairs the shin leans far over the foot then (low):
// the cloth hangs in front of it, and the toecap lifts it.
const bases = { toes: [0, 0, -15, .012], low: [65, 0, -30, .012] };
// Steps of a shape on its way to solve in one frame.
const slice = 8;

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const spin = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle * MathUtils.DEG2RAD);

// Rotation as an axis times an angle in degrees.
function vector(q, out) {
  const s = hypot(q.x, q.y, q.z), angle = s > 1e-9 ? 2 * atan2(s, abs(q.w)) / s * sign(q.w || 1) : 2;
  return out.set(q.x, q.y, q.z).multiplyScalar(angle * MathUtils.RAD2DEG);
}

// All shapes of one leg. A shape grows out of the one next to it on the way
// back to standing, first by the pull, then the foot and the lean.
function legShapes(shell, turn) {
  const made = { turn, toe: new Quaternion(), lift: 0, down: [0, -1, 0] };
  const shapes = new Map(), home = axes.map(knots => knots.indexOf(0));
  function pose([lean, side, foot, lift], { yaw = 0, tilt = 0, sway = 0, toes = 0, low = 0 } = {}) {
    const x = side + sway, angle = hypot(x, lean), s = angle ? Math.sin(angle * MathUtils.DEG2RAD) / angle : 0;
    return { turn: spin(Y, yaw).multiply(spin(Z, tilt)).multiply(spin(X, foot)),
      toe: spin(X, -toes - low), lift, down: [s * x, -Math.cos(angle * MathUtils.DEG2RAD), s * lean] };
  }
  function parent(at) {
    const last = at.findLastIndex((i, a) => i !== home[a]);
    return last < 0 ? null : at.with(last, at[last] - sign(at[last] - home[last]));
  }
  // Work under way, by the same key. Asked for in full, it is finished at once.
  // Nothing is handed back while somebody only asks what is missing.
  const jobs = new Map(), index = values => values.map((v, a) => axes[a].indexOf(v));
  function shape(at) {
    const key = at.join();
    if (!shapes.has(key)) {
      if (missing(shapes, key, () => solve(at))) return null;
      work(at, key, Infinity);
    }
    return shapes.get(key);
  }
  function work(at, key, steps) {
    if (!jobs.has(key)) {
      const from = parent(at), to = pose(at.map((i, a) => axes[a][i]));
      jobs.set(key, from ? shell.move(shape(from), to) : shell.dress(made, to));
    }
    const found = jobs.get(key)(steps);
    if (!found) return;
    shapes.set(key, found);
    jobs.delete(key);
  }
  // Between knots, blend the corners of the tetrahedron around the pose. They
  // are fewer than those of the whole cell, so fewer shapes need solving.
  const cell = axes.map(() => 0), part = cell.slice(), order = axes.map((_, a) => a);
  function around(values, visit) {
    axes.forEach((knots, a) => {
      let i = 0;
      while (i < knots.length - 2 && values[a] >= knots[i + 1]) i++;
      cell[a] = i;
      part[a] = clamp((values[a] - knots[i]) / (knots[i + 1] - knots[i]), 0, 1);
    });
    order.sort((a, b) => part[b] - part[a]);
    const at = cell.slice();
    let before = 1;
    for (const a of order) {
      if (before > part[a]) visit(at.slice(), before - part[a]);
      before = part[a];
      at[a]++;
    }
    if (before) visit(at, before);
  }
  // What a slight angle adds, on the side it leans to.
  const slights = new Map();
  function extra(name, way) {
    const key = name + way;
    if (!slights.has(key)) {
      if (missing(slights, key, () => solveExtra(name, way))) return null;
      finish(solveExtra(name, way));
    }
    return slights.get(key);
  }
  // Both in short steps.
  function* solve(at) {
    const key = at.join(), from = parent(at);
    if (from) yield* solve(from);
    for (; !shapes.has(key); yield) work(at, key, slice);
  }
  function* solveExtra(name, way) {
    const values = bases[name] ?? axes.map(() => 0), at = index(values);
    yield* solve(at);
    const from = shape(at), move = shell.move(from, pose(values, { [name]: way * slight[name] }));
    let found;
    while (!(found = move(slice))) yield;
    slights.set(name + way, found.x.map((v, k) => v - from.x[k]));
  }
  // What is still missing for a pose and its slight angles, before they are
  // blended.
  function* solved(values, ways) {
    const corners = [];
    around(values, at => { if (!shapes.has(at.join())) corners.push(at); });
    for (const at of corners) yield* solve(at);
    for (const [name, way] of ways) if (!slights.has(name + way)) yield* solveExtra(name, way);
  }
  // Do a little of the work for a pose that is on its way.
  function prepare(values, steps) {
    let next;
    around(values, at => { if (!next && !shapes.has(at.join())) next = at; });
    if (!next) return false;
    for (let from = parent(next); !shapes.has(from.join()); from = parent(next)) next = from;
    work(next, next.join(), steps);
    return true;
  }
  function blend(values, visit) {
    around(values, (at, weight) => {
      const found = shape(at);
      if (found) visit(found, weight);
    });
  }
  return { blend, extra, prepare, solved, count: () => shapes.size + slights.size };
}

// Read both joints from the posed skeleton. Locomotion and IK can move
// them after setPose, independently of the joint controls.
function shinFrame({ bones }, { side, lower }) {
  const shin = bones['calf_' + side], foot = bones['foot_' + side], ball = bones['ball_' + side];
  const knee = bones[side === 'l' ? 'calf_r' : 'calf_l'], across = new Vector3(), other = new Vector3(), plumb = new Vector3(0, -1, 0);
  const bind = lower.clone().invert().multiply(worldRotation(shin));
  const inverse = worldRotation(foot).invert(), hinge = worldRotation(ball).invert();
  const q = new Quaternion(), r = new Quaternion();
  const down = new Vector3();
  return (turn, toe) => {
    shin.getWorldQuaternion(q).invert().premultiply(bind);
    down.set(0, -1, 0).applyQuaternion(q);
    // An ankle resting across the other knee carries the hem. Fade back to
    // the folds along the grain as the knee takes the weight, or the whole
    // loose tube sags through the supporting thigh.
    if (abs(down.y) < .6) {
      foot.getWorldPosition(across);
      const length = across.distanceTo(other.setFromMatrixPosition(shin.matrixWorld));
      across.sub(knee.getWorldPosition(other));
      const height = across.y / length, reach = hypot(across.x, across.z) / length;
      const supported = smoothstep(height, .06, .2) * (1 - smoothstep(height, .45, .6))
        * (1 - smoothstep(reach, .28, .5)) * (1 - smoothstep(abs(down.y), .36, .6));
      if (supported) down.lerp(plumb, supported).normalize();
    }
    turn.copy(q).multiply(foot.getWorldQuaternion(r)).multiply(inverse).normalize();
    toe.copy(r).multiply(inverse).invert().multiply(ball.getWorldQuaternion(r)).multiply(hinge).normalize();
    return down;
  };
}

// The weight of the hem presses a bow against the tongue. Lay every
// strand down on the leather, keeping its own section round.
function flattenBow(bow, field, { ankle }) {
  const p = new Vector3(), n = [0, 0, 0];
  for (const { mesh, cord } of bow) {
    const { start, sides, rings } = cord;
    cord.pressed = true;
    const { position } = mesh.geometry.attributes;
    for (let j = 0; j < rings; j++) {
      const first = start + j * sides;
      p.setScalar(0);
      for (let i = 0; i < sides; i++) p.add(new Vector3().fromBufferAttribute(position, first + i));
      p.divideScalar(sides).sub(ankle);
      const d = field.contact(p.x, p.y, p.z, n);
      if (!(d > .0015 && d < .05)) continue;
      const drop = d - .0015;
      for (let i = first; i < first + sides; i++) {
        position.setXYZ(i, position.getX(i) - drop * n[0], position.getY(i) - drop * n[1], position.getZ(i) - drop * n[2]);
      }
    }
    position.needsUpdate = true;
  }
}

// The shoe may be installed after the trousers. Measure it at the first
// pose, once, and share the solution between LODs, braid and stitching.
export function trouserBreak(figure, fit, spec) {
  const surfaces = ['Garment_feet', contract.asset.materials.skin];
  for (const leg of fit.legs) {
    const sample = shinFrame(figure, leg), turn = new Quaternion(), toe = new Quaternion();
    leg.ball = worldPoint(figure.bones['ball_' + leg.side]).sub(leg.ankle);
    const field = new Float64Array(3 * count), near = new Float64Array(2 * count);
    const base = new Float32Array(3 * fine * layers), at = axes.map(() => 0), last = at.slice(), rate = at.slice();
    const posed = base.slice(), moving = base.slice(), result = { posed, moving };
    const foot = new Vector3(), tip = new Vector3();
    let shell, shapes, key = '';
    function gather({ x, room }, weight) {
      for (let k = 0; k < field.length; k++) field[k] += weight * x[k];
      for (let k = 0; k < near.length; k++) near[k] += weight * room[k];
    }
    const shareOf = angle => sign(angle) * max(0, abs(angle) - hold) / (1 - hold);
    function add(name, angle) {
      const share = shareOf(angle);
      if (!share) return;
      const shift = shapes.extra(name, sign(share));
      if (shift) for (let k = 0; k < field.length; k++) field[k] += abs(share) * shift[k];
    }
    // Where a pose lies between the solved ones, and the slight angles.
    function place(turn, toe, down, lift) {
      vector(turn, foot);
      const angle = Math.acos(clamp(-down.y, -1, 1)) * MathUtils.RAD2DEG, across = hypot(down.x, down.z) || 1;
      const lean = angle * down.z / across, side = angle * down.x / across;
      const over = sign(side) * max(0, abs(side) - slight.sway) * 90 / (90 - slight.sway);
      const yaw = clamp(foot.y / slight.yaw, -1.5, 1.5), tilt = clamp(foot.z / slight.tilt, -1.5, 1.5);
      const toes = clamp(-vector(toe, tip).x / slight.toes, 0, 1.2), far = clamp(lean / bases.low[0], 0, 1);
      return { values: [lean, over, foot.x, lift].map((v, a) => ease(v, axes[a])), angles: { sway: clamp(side / slight.sway, -1, 1) * (1 - min(1, abs(over) / 90)), yaw, tilt,
        toes: toes * (1 - far), low: min(1.6, toes * far * slight.toes / slight.low) }, toes };
    }
    // False while a shape that it takes is missing.
    function* shape(turn, toe, down, lift, ahead) {
      const { values, angles, toes } = place(turn, toe, down, lift), { yaw, tilt } = angles, before = shapes.count();
      values.forEach((v, a) => {
        at[a] = v;
        rate[a] = at[a] - last[a];
        last[a] = at[a];
      });
      // Whoever only asks what is missing gets told by the blend.
      if (!asked()) yield* shapes.solved(at, Object.entries(angles).filter(([, angle]) => shareOf(angle)).map(([name, angle]) => [name, sign(angle)]));
      field.fill(0);
      near.fill(0);
      shapes.blend(at, gather);
      for (const name in angles) add(name, angles[name]);
      if (incomplete()) return false;
      yield;
      for (let k = 0; k < field.length; k++) field[k] -= leg.draft[k];
      refine(field, moving);
      // The solved clearances do not know about the turned foot and the toes.
      yield* shell.clear(base, moving, near, .025 * toes + .02 * (abs(yaw) + abs(tilt)), turn, toe);
      // Spread the work of a new movement over its first frames. What is shown
      // does not depend on it.
      if (ahead && shapes.count() === before) {
        for (const frames of [1, 2, 3, 5]) if (shapes.prepare(at.map((v, a) => v + frames * rate[a]), slice)) break;
      }
      return true;
    }
    function* measure() {
      if (shapes) return;
      const meshes = figure.lod[0].filter(m => surfaces.includes(m.material.name)).map(mesh => ({
        mesh, ...mesh.geometry.attributes, position: mesh.material.name === surfaces[0] && asCut(mesh) || fittedPositions(mesh), index: mesh.geometry.index.array, whole: mesh.geometry.userData.fullIndex?.array }));
      const bow = motionPanels(figure).flatMap(({ mesh, kind, data }) => kind === 'cords' && mesh.material.name === surfaces[0]
        ? data.filter(cord => cord.foot === leg.sign).map(cord => ({ cord, mesh })) : []);
      const colliders = yield* footColliders(figure, meshes, leg, span + .02, bow);
      // Someone may have finished it in the meantime.
      if (shapes) return;
      flattenBow(bow, colliders.foot, leg);
      shell = legShell(leg, colliders, spec, figure.gravity, fit.stack);
      refine(leg.draft, base);
      shapes = legShapes(shell, leg.lower.clone().invert());
    }
    function measured() {
      if (!shapes && !missing(leg, 'shoe', measure)) finish(measure());
      return !!shapes;
    }
    leg.ask = () => {
      if (!measured()) return;
      const { values, angles } = place(turn, toe, sample(turn, toe), 0);
      shapes.blend(values, () => {});
      for (const name in angles) if (shareOf(angles[name])) shapes.extra(name, sign(angles[name]));
    };
    leg.settle = function* (lift, animated) {
      if (!measured()) return result;
      const down = sample(turn, toe);
      const next = [...turn, ...toe, ...down, lift].map(n => n.toFixed(6)).join();
      if (next !== key && (yield* shape(turn, toe, down, lift, animated))) key = next;
      if (!animated) posed.set(moving);
      return result;
    };
  }
}

// Bilinear weights on the refined lattice for every vertex of a panel.
export function fitCuffs(position, fit, points) {
  return fit.legs.map(leg => {
    const list = [], ids = [];
    for (const { id, leg: owner, h, t } of points) {
      if (owner !== leg) continue;
      const u = MathUtils.euclideanModulo((t + 1) / 4, 1) * fine, v = clamp(h / span, 0, 1) * (layers - 1);
      const i = floor(u) % fine, j = min(floor(v), layers - 2);
      ids.push(3 * id, 3 * (j * fine + i), 3 * (j * fine + (i + 1) % fine));
      // Above the shell the cloth goes along with its top row, less and less up to the knee.
      list.push(u - floor(u), v - j, max(0, min(1, 1 - (h - span) / fade)) ** 1.6);
    }
    const at = Uint32Array.from(ids), weights = Float32Array.from(list), step = 3 * fine;
    const e = leg.lower, m = new Vector3(), axes = [0, 1, 2].map(k => m.set(0, 0, 0).setComponent(k, 1).applyQuaternion(e).toArray());
    const [X, Y, Z] = axes;
    return {
      vertices: Array.from({ length: at.length / 3 }, (_, k) => at[3 * k] / 3),
      mark(moving) { for (let k = 0; k < at.length; k += 3) moving[at[k] / 3] = 1; },
      // setPose lays out the settled leg. A step only adds what changed.
      * apply(lift, animated = false) {
        const { posed, moving } = yield* leg.settle(lift, animated), buffer = position.array;
        for (let k = 0; k < at.length; k += 3) {
          const a = at[k], l = at[k + 1], r = at[k + 2], x = weights[k], y = weights[k + 1], share = weights[k + 2];
          const w00 = share * (1 - x) * (1 - y), w10 = share * x * (1 - y), w01 = share * (1 - x) * y, w11 = share * x * y;
          let dx = w00 * moving[l] + w10 * moving[r] + w01 * moving[l + step] + w11 * moving[r + step];
          let dy = w00 * moving[l + 1] + w10 * moving[r + 1] + w01 * moving[l + step + 1] + w11 * moving[r + step + 1];
          let dz = w00 * moving[l + 2] + w10 * moving[r + 2] + w01 * moving[l + step + 2] + w11 * moving[r + step + 2];
          if (animated) {
            dx -= w00 * posed[l] + w10 * posed[r] + w01 * posed[l + step] + w11 * posed[r + step];
            dy -= w00 * posed[l + 1] + w10 * posed[r + 1] + w01 * posed[l + step + 1] + w11 * posed[r + step + 1];
            dz -= w00 * posed[l + 2] + w10 * posed[r + 2] + w01 * posed[l + step + 2] + w11 * posed[r + step + 2];
          }
          buffer[a] += X[0] * dx + Y[0] * dy + Z[0] * dz;
          buffer[a + 1] += X[1] * dx + Y[1] * dy + Z[1] * dz;
          buffer[a + 2] += X[2] * dx + Y[2] * dy + Z[2] * dz;
        }
      },
    };
  });
}

// Knots of the simulation on the finished draft, in the shin's frame.
export function draftLeg(fit, cut) {
  const p = new Vector3();
  for (const leg of fit.legs) {
    if (leg.draft) return;
    const inverse = leg.lower.clone().invert();
    leg.draft = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      p.copy(cut(leg, 4 * i / cols - 1, { d: fit.hem - span * j / (rows - 1) }).p);
      leg.draft.push(...p.sub(leg.ankle).applyQuaternion(inverse));
    }
  }
}
