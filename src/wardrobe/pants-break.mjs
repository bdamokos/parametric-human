// The last hand's breadths of a trouser leg, simulated as a shell of
// cloth. Its length is fixed by the cut. When the shoe stands in the way
// the surplus buckles, and weight, stiffness and friction decide where.
//
// Everything is measured from the ankle in the frame of the straight
// shin, so the panel skins as before and only inherits a displacement.
// Each solve starts from the same standing shape and takes a set number
// of steps. The result depends on the pose, never on the pose before it.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions } from '../garment.mjs';
import { worldPoint, worldRotation } from '../math.mjs';
import { motionPanels } from '../shared/cloth.mjs';
import { footColliders } from './pants-contact.mjs';

const { clamp, smoothstep } = MathUtils;
const { cos, floor, max, min, sin, sqrt, PI } = Math;

// Areal density kg/m², bending rigidity N m, weft and diagonal compliance
// m/N, friction against leather, seams and laces. A felled denim hem is
// thicker than a blind one.
const cloths = {
  denim: { density: .41, bend: 2.7e-4, weft: 2e-5, bias: 5e-4, grip: .75, hem: .0102 },
  wool: { density: .27, bend: 8e-5, weft: 6e-5, bias: 1.4e-3, grip: .62 },
  hopsack: { density: .25, bend: 7e-5, weft: 6e-5, bias: 1.6e-3, grip: .58 },
  twill: { density: .28, bend: 1.4e-4, weft: 3e-5, bias: 8e-4, grip: .68 },
  linen: { density: .21, bend: 1e-4, weft: 3e-5, bias: 1.1e-3, grip: .66 },
  canvas: { density: .33, bend: 2.2e-4, weft: 2e-5, bias: 5e-4, grip: .75 },
};

const cols = 32, rows = 28, count = cols * rows;
const fine = 2 * cols, layers = 2 * rows - 1;
export const span = .28, fade = .08;
const dt = 1 / 120, dressing = 110, walking = 11;
const thick = .0066;

// One leg's shell. The draft supplies its rest shape in metres.
function legShell({ draft, lower, sign, ball }, colliders, spec) {
  const { density, bend, weft, bias, grip, hem = .0076 } = cloths[spec.weave];
  const rest = Float64Array.from(draft), x = rest.slice(), v = new Float64Array(rest.length);
  const id = (i, j) => (i + cols) % cols + cols * j;
  const length = (a, b) => Math.hypot(rest[3 * a] - rest[3 * b], rest[3 * a + 1] - rest[3 * b + 1], rest[3 * a + 2] - rest[3 * b + 2]);
  const inverse = new Float32Array(count), tether = new Float32Array(count);
  const top = rows - 1, hemmed = max(.032, spec.cuff + .004);
  // Rows count up from the turned edge. Start each sweep at the seam.
  for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
    const w = .5 * (length(id(i, j), id(i + 1, j)) + length(id(i, j), id(i - 1, j)));
    const h = length(id(i, j), id(i, j + 1)) * (j ? 1 : .5);
    // The turned hem holds two or three plies.
    inverse[id(i, j)] = 1 / (density * w * h * (j * span / top < hemmed ? 2 : 1));
  }
  for (let j = top - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
    tether[id(i, j)] = tether[id(i, j + 1)] + length(id(i, j), id(i, j + 1));
  }
  const pairs = [], reach = [];
  function edge(a, b, compliance) {
    const u = inverse[a], w = inverse[b], s = 1 / (u + w + compliance / (dt * dt));
    pairs.push(3 * a, 3 * b);
    reach.push(length(a, b), u * s, w * s);
  }
  for (let j = top - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
    edge(id(i, j), id(i, j + 1), 0);
    edge(id(i, j), id(i + 1, j), weft);
    // Alternate the bias so that shear cannot wind the leg into a spiral.
    const lean = (i + j) % 2 ? 1 : -1;
    edge(id(i, j), id(i + lean, j + 1), .5 * bias);
  }
  // Second differences along both yarns. A finite rest curvature keeps
  // the leg a tube instead of letting the seams collapse on the shin.
  const triples = [], curve = [];
  function hinge(a, b, c, stiffness, memory) {
    const s = .5 * (length(a, b) + length(b, c)), area = s * s;
    triples.push(3 * a, 3 * b, 3 * c);
    for (let k = 0; k < 3; k++) curve.push(memory * (rest[3 * a + k] - 2 * rest[3 * b + k] + rest[3 * c + k]));
    const u = inverse[a], v = inverse[b], w = inverse[c];
    const give = 1 / (u + 4 * v + w + s ** 4 / (bend * stiffness * area * dt * dt));
    curve.push(u * give, 2 * v * give, w * give);
  }
  for (let j = 1; j < top; j++) for (let i = 0; i < cols; i++) {
    // Pressed cloth is folded along the grain and set there. It takes
    // several times the moment to buckle, and kinks when it does.
    const edge = 5 * (spec.pressed && i % (cols / 2) === cols / 4 ? 2 : 1);
    hinge(id(i, j - 1), id(i, j), id(i, j + 1), j * span / top < hemmed ? 40 : edge, 1);
  }
  const band = 3 * cols * floor(hemmed * top / span);
  for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
    const sewn = j * span / top < hemmed;
    hinge(id(i - 1, j), id(i, j), id(i + 1, j), sewn ? 6 : 1, sewn ? 1 : .5);
  }
  // A fold keeps a radius. Plies cannot lie closer than their own bulk,
  // so knots two and three courses apart hold a minimum distance.
  const folds = [], room = [];
  for (let j = 0; j < 15; j++) for (let i = 0; i < cols; i++) for (const [step, part] of [[2, .72], [3, .6]]) {
    const a = id(i, j), b = id(i, j + step), sum = inverse[a] + inverse[b];
    folds.push(3 * a, 3 * b);
    room.push(part * (tether[a] - tether[b]), inverse[a] / sum, inverse[b] / sum);
  }
  const F = Uint16Array.from(folds), M = Float64Array.from(room);
  const A = Uint16Array.from(pairs), E = Float64Array.from(reach);
  const T = Uint16Array.from(triples), C = Float64Array.from(curve);
  const n = [0, 0, 0], q = new Vector3(), back = new Quaternion(), still = new Vector3();
  const unbend = new Quaternion(), bent = new Quaternion(), flat = new Quaternion();
  const front = new Vector3();
  let flexed = false;

  function constrain() {
    for (let e = 0, c = 0; c < E.length; e += 2, c += 3) {
      const a = A[e], b = A[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      const s = E[c] / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9) - 1, u = s * E[c + 1], w = s * E[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
    flex(T.length);
    for (let e = 0, c = 0; c < M.length; e += 2, c += 3) {
      const a = F[e], b = F[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      const square = dx * dx + dy * dy + dz * dz;
      if (square >= M[c] * M[c]) continue;
      const s = M[c] / (sqrt(square) + 1e-9) - 1, u = s * M[c + 1], w = s * M[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
  }
  function flex(end) {
    for (let e = 0, c = 0; e < end; e += 3, c += 6) {
      const a = T[e], b = T[e + 1], d = T[e + 2], u = C[c + 3], v = C[c + 4], w = C[c + 5];
      const fx = C[c] - x[a] + 2 * x[b] - x[d], fy = C[c + 1] - x[a + 1] + 2 * x[b + 1] - x[d + 1];
      const fz = C[c + 2] - x[a + 2] + 2 * x[b + 2] - x[d + 2];
      x[a] += u * fx; x[a + 1] += u * fy; x[a + 2] += u * fz;
      x[b] -= v * fx; x[b + 1] -= v * fy; x[b + 2] -= v * fz;
      x[d] += w * fx; x[d + 1] += w * fy; x[d + 2] += w * fz;
    }
  }
  // Cloth hangs from the seam, however few sweeps there have been.
  function hang() {
    for (let i = 0; i < top * cols; i++) {
      const k = 3 * i, a = 3 * (top * cols + i % cols);
      const dx = x[k] - x[a], dy = x[k + 1] - x[a + 1], dz = x[k + 2] - x[a + 2];
      const s = tether[i] / sqrt(dx * dx + dy * dy + dz * dz);
      if (s < 1) { x[k] = x[a] + s * dx; x[k + 1] = x[a + 1] + s * dy; x[k + 2] = x[a + 2] + s * dz; }
    }
  }
  // Leather pushes the cloth out along the field's gradient. Cancel the
  // tangential travel within the friction cone.
  function touch(k, distance, px, py, pz, nx, ny, nz) {
    const push = thick - distance;
    if (!(push > 0)) return;
    x[k] += nx * push; x[k + 1] += ny * push; x[k + 2] += nz * push;
    let dx = x[k] - px, dy = x[k + 1] - py, dz = x[k + 2] - pz;
    const along = dx * nx + dy * ny + dz * nz;
    dx -= along * nx; dy -= along * ny; dz -= along * nz;
    const slip = sqrt(dx * dx + dy * dy + dz * dz);
    if (!slip) return;
    const hold = min(1, stick * push / slip);
    x[k] -= hold * dx; x[k + 1] -= hold * dy; x[k + 2] -= hold * dz;
  }
  // Distance to the shoe and its outward normal, both seen from the shin.
  // Leather near the ankle turns with the foot only in part. At the ball
  // the sole hinges and lifts the vamp, so look for that leather too
  // where it lay before the bend.
  function leather(px, py, pz, turn) {
    const { contact, weight } = colliders.foot;
    q.set(px, py, pz).applyQuaternion(back);
    const w = weight(q.x, q.y, q.z), hinged = flexed && q.z > ball.z - .06;
    if (hinged) front.copy(q).sub(ball).applyQuaternion(unbend).add(ball);
    if (w > 0) q.lerp(still.set(px, py, pz).applyQuaternion(lower), w);
    else if (w < 0 && hinged) q.lerp(front, -w);
    let d = contact(q.x, q.y, q.z, n);
    q.set(n[0], n[1], n[2]);
    if (hinged && weight(front.x, front.y, front.z) < -.5) {
      const near = contact(front.x, front.y, front.z, n);
      if (near < d) {
        d = near;
        q.set(n[0], n[1], n[2]).applyQuaternion(bent);
      }
    }
    q.applyQuaternion(turn);
    return d;
  }
  // A knot well clear of the leather is safe until it could have
  // travelled there. Most of the leg never needs a second look.
  const clearance = new Float32Array(top * cols), stride = .004;
  function collide(turn, old) {
    back.copy(turn).conjugate();
    for (let i = 0; i < top * cols; i++) {
      if ((clearance[i] -= stride) > 0) continue;
      const k = 3 * i;
      let near = Infinity;
      if (colliders.shin) {
        near = colliders.shin.contact(x[k], x[k + 1], x[k + 2], n);
        if (near < thick) touch(k, near, old[k], old[k + 1], old[k + 2], n[0], n[1], n[2]);
      }
      const d = leather(x[k], x[k + 1], x[k + 2], turn);
      clearance[i] = min(near, d) - thick;
      if (d >= thick) continue;
      touch(k, d, old[k], old[k + 1], old[k + 2], q.x, q.y, q.z);
    }
  }
  let stick = grip;
  const old = x.slice(), foot = new Quaternion();
  function run(steps, sweeps, from, to, toe, down, lift, loose) {
    const keep = .90;
    clearance.fill(0);
    for (let step = 1; step <= steps; step++) {
      const ramp = smoothstep(step / steps, 0, .5);
      foot.slerpQuaternions(from, to, ramp);
      bent.slerpQuaternions(flat, toe, ramp);
      unbend.copy(bent).conjugate();
      flexed = bent.w < .9999;
      old.set(x);
      for (let i = 0; i < count; i++) {
        const k = 3 * i;
        if (i >= top * cols) { x[k + 1] = rest[k + 1] + lift * ramp; continue; }
        for (let m = 0; m < 3; m++) {
          v[k + m] = clamp(keep * v[k + m] + 9.81 * dt * down[m], -.8, .8);
          x[k + m] += v[k + m] * dt;
        }
      }
      stick = step < loose * steps ? 0 : grip;
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < sweeps; k++) constrain();
        hang();
        // The turned hem tilts as one piece where the leather flares.
        for (let k = 0; k < 2; k++) flex(band);
        collide(foot, old);
      }
      for (let k = 0; k < x.length; k++) v[k] = (x[k] - old[k]) / dt;
    }
  }
  let standing, neutral;
  return {
    // Lay every knot on the outside of the shoe, straight out from the
    // shin and up the vamp in front, and let the yarns draw the leg snug.
    // The cloth slips into place before it grips. Both sides carry small
    // creases of their own from being worn.
    dress(turn, down) {
      back.copy(turn).conjugate();
      for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
        const k = 3 * id(i, j), a = 2 * PI * i / cols, h = j / top, u = sign * -cos(a), v = sin(a);
        const crease = .0016 * sin(PI * h) * (sin(a + (sign > 0 ? 7.1 : 8.3) * h + sign) + .7 * sin(2 * a - 9.7 * h + 2.1 * sign));
        const roll = .012 * max(0, v) * Math.exp(-(((h * span - .085) / .03) ** 2));
        x[k] += crease * u;
        x[k + 2] += roll;
        x[k + 2] += crease * v;
        const rise = .6 * max(0, v);
        let out = 0;
        for (let t = 0; t < .16; t += .004) {
          const px = x[k] + t * u, py = x[k + 1] + t * rise, pz = x[k + 2] + t * v;
          if (leather(px, py, pz, turn) < thick || colliders.shin?.contact(px, py, pz, n) < thick) out = t + .004;
        }
        x[k] += out * u; x[k + 1] += out * rise; x[k + 2] += out * v;
      }
      neutral = turn.clone();
      run(dressing, 2, turn, turn, flat, down, 0, .7);
      standing = x.slice();
    },
    // Displacement of each knot from the draft.
    solve(turn, toe, down, lift, out) {
      x.set(standing);
      v.fill(0);
      run(walking, 1, neutral, turn, toe, down, lift, 0);
      for (let k = 0; k < x.length; k++) out[k] = x[k] - rest[k];
      return out;
    },
    // A heel loop or a knot can fit between two knots of the lattice.
    // Lift the refined cloth over it, allowing for the plies at the hem.
    clear(base, moving, turn) {
      back.copy(turn).conjugate();
      for (let j = 0; j < layers - 2; j++) {
        const margin = hem - .0020 * smoothstep(j * span / (layers - 1), .014, .06);
        for (let k = 3 * j * fine; k < 3 * (j + 1) * fine; k += 3) {
          let px = base[k] + moving[k], py = base[k + 1] + moving[k + 1], pz = base[k + 2] + moving[k + 2];
          const shaft = colliders.shin ? margin - colliders.shin.contact(px, py, pz, n) : 0;
          if (shaft > 0) { px += n[0] * shaft; py += n[1] * shaft; pz += n[2] * shaft; }
          const push = margin - leather(px, py, pz, turn);
          if (push > 0) {
            px += q.x * push; py += q.y * push; pz += q.z * push;
          } else if (!(shaft > 0)) continue;
          moving[k] = px - base[k]; moving[k + 1] = py - base[k + 1]; moving[k + 2] = pz - base[k + 2];
        }
      }
    },
  };
}

// Double the lattice with a cubic through the knots. Cloth has no corner
// where the knots of the simulation happen to be.
function refine(coarse, out) {
  const at = (i, j, m) => {
    const c = 3 * ((i + cols) % cols);
    if (j < 0) return 2 * coarse[c + m] - coarse[c + 3 * cols + m];
    if (j >= rows) return coarse[c + 3 * cols * (rows - 1) + m];
    return coarse[c + 3 * cols * j + m];
  };
  for (let j = 0; j < layers; j++) for (let i = 0; i < cols; i++) for (let m = 0; m < 3; m++) {
    const r = j >> 1;
    out[3 * (j * fine + 2 * i) + m] = j % 2
      ? (9 * (at(i, r, m) + at(i, r + 1, m)) - at(i, r - 1, m) - at(i, r + 2, m)) / 16 : at(i, r, m);
  }
  for (let j = 0; j < layers; j++) for (let i = 1; i < fine; i += 2) for (let m = 0; m < 3; m++) {
    const k = c => out[3 * (j * fine + (c + fine) % fine) + m];
    out[3 * (j * fine + i) + m] = (9 * (k(i - 1) + k(i + 1)) - k(i - 3) - k(i + 3)) / 16;
  }
  return out;
}

// Read both joints from the posed skeleton. Locomotion and IK can move
// them after setPose, independently of the joint controls.
function shinFrame({ bones }, { side, lower }) {
  const shin = bones['calf_' + side], foot = bones['foot_' + side], ball = bones['ball_' + side];
  const bind = lower.clone().invert().multiply(worldRotation(shin));
  const inverse = worldRotation(foot).invert(), hinge = worldRotation(ball).invert();
  const q = new Quaternion(), r = new Quaternion();
  const down = new Vector3();
  return (turn, toe) => {
    shin.getWorldQuaternion(q).invert().premultiply(bind);
    down.set(0, -1, 0).applyQuaternion(q);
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
    const field = new Float32Array(3 * count);
    const base = new Float32Array(3 * fine * layers);
    const posed = base.slice(), moving = base.slice(), result = { posed, moving, lift: 0, held: 0 };
    let shell, key = '';
    leg.settle = (lift, animated) => {
      if (!shell) {
        const meshes = figure.lod[0].filter(m => surfaces.includes(m.material.name)).map(mesh => ({
          mesh, ...mesh.geometry.attributes, position: fittedPositions(mesh), index: mesh.geometry.index.array }));
        const bow = motionPanels(figure).flatMap(({ mesh, kind, data }) => kind === 'cords' && mesh.material.name === surfaces[0]
          ? data.filter(cord => cord.foot === leg.sign).map(cord => ({ cord, mesh })) : []);
        const colliders = footColliders(figure, meshes, leg, span, bow);
        flattenBow(bow, colliders.foot, leg);
        shell = legShell(leg, colliders, spec);
        refine(leg.draft, base);
        shell.dress(leg.lower.clone().invert(), [0, -1, 0]);
      }
      const down = sample(turn, toe);
      const next = [...turn, ...toe, ...down, lift].map(n => n.toFixed(6)).join();
      if (next !== key) {
        refine(shell.solve(turn, toe, down.toArray(), lift, field), moving);
        shell.clear(base, moving, turn);
        key = next;
      }
      result.lift = lift;
      if (!animated) { posed.set(moving); result.held = lift; }
      return result;
    };
  }
}

// Bilinear weights on the refined lattice for every vertex of a panel.
export function fitCuffs(position, fit, points) {
  return fit.legs.map(leg => {
    const list = [], ids = [], up = new Vector3(0, 1, 0).applyQuaternion(leg.lower);
    for (const { id, leg: owner, h, t } of points) {
      if (owner !== leg) continue;
      const u = MathUtils.euclideanModulo((t + 1) / 4, 1) * fine, v = clamp(h / span, 0, 1) * (layers - 1);
      const i = floor(u) % fine, j = min(floor(v), layers - 2);
      ids.push(3 * id, 3 * (j * fine + i), 3 * (j * fine + (i + 1) % fine));
      list.push(u - floor(u), v - j, h > span ? 1 - smoothstep(h, span, span + fade) : -1);
    }
    const at = Uint32Array.from(ids), weights = Float32Array.from(list), step = 3 * fine;
    const e = leg.lower, m = new Vector3(), axes = [0, 1, 2].map(k => m.set(0, 0, 0).setComponent(k, 1).applyQuaternion(e).toArray());
    const [X, Y, Z] = axes;
    return {
      mark(moving) { for (let k = 0; k < at.length; k += 3) moving[at[k] / 3] = 1; },
      // setPose lays out the settled leg. A step only adds what changed.
      apply(lift, animated = false) {
        const { posed, moving, held } = leg.settle(lift, animated), buffer = position.array;
        const raise = lift - (animated ? held : 0);
        for (let k = 0; k < at.length; k += 3) {
          const a = at[k], l = at[k + 1], r = at[k + 2], x = weights[k], y = weights[k + 1], hung = weights[k + 2];
          if (hung >= 0) {
            buffer[a] += up.x * raise * hung; buffer[a + 1] += up.y * raise * hung; buffer[a + 2] += up.z * raise * hung;
            continue;
          }
          const w00 = (1 - x) * (1 - y), w10 = x * (1 - y), w01 = (1 - x) * y, w11 = x * y;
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
