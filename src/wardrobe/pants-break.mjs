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
import { worldRotation } from '../math.mjs';
import { motionPanels } from '../shared/cloth.mjs';
import { footColliders } from './pants-contact.mjs';

const { clamp, smoothstep } = MathUtils;
const { floor, max, min, sin, sqrt, PI } = Math;

// Areal density kg/m², bending rigidity N m, weft and diagonal compliance
// m/N, friction against leather. Memory is the share of the moulded or
// pressed tube that the cloth springs back to.
const cloths = {
  denim: { density: .41, bend: 2.7e-4, weft: 2e-5, bias: 5e-4, grip: .34, memory: 1 },
  wool: { density: .27, bend: 8e-5, weft: 6e-5, bias: 1.4e-3, grip: .22, memory: 1 },
  hopsack: { density: .25, bend: 7e-5, weft: 6e-5, bias: 1.6e-3, grip: .20, memory: 1 },
  twill: { density: .28, bend: 1.4e-4, weft: 3e-5, bias: 8e-4, grip: .28, memory: 1 },
  linen: { density: .21, bend: 1e-4, weft: 3e-5, bias: 1.1e-3, grip: .26, memory: 1 },
  canvas: { density: .33, bend: 2.2e-4, weft: 2e-5, bias: 5e-4, grip: .32, memory: 1 },
};

const cols = 32, rows = 21, count = cols * rows;
export const span = .21, fade = .10;
const dt = 1 / 120, dressing = 110, walking = 14;
const thick = .0072;

// One leg's shell. The draft supplies its rest shape in metres.
function legShell(draft, colliders, spec, sign) {
  const { density, bend, weft, bias, grip, memory } = cloths[spec.weave];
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
  function hinge(a, b, c, stiffness) {
    const s = .5 * (length(a, b) + length(b, c)), area = s * s;
    triples.push(3 * a, 3 * b, 3 * c);
    for (let k = 0; k < 3; k++) curve.push(memory * (rest[3 * a + k] - 2 * rest[3 * b + k] + rest[3 * c + k]));
    const u = inverse[a], v = inverse[b], w = inverse[c];
    const give = 1 / (u + 4 * v + w + s ** 4 / (bend * stiffness * area * dt * dt));
    curve.push(u * give, 2 * v * give, w * give);
  }
  for (let j = 1; j < top; j++) for (let i = 0; i < cols; i++) {
    hinge(id(i, j - 1), id(i, j), id(i, j + 1), j * span / top < hemmed ? 40 : 1);
  }
  const band = 3 * cols * floor(hemmed * top / span);
  for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
    hinge(id(i - 1, j), id(i, j), id(i + 1, j), j * span / top < hemmed ? 40 : 1);
  }
  const A = Uint16Array.from(pairs), E = Float64Array.from(reach);
  const T = Uint16Array.from(triples), C = Float64Array.from(curve);
  const n = [0, 0, 0], q = new Vector3(), back = new Quaternion();

  function constrain() {
    for (let e = 0, c = 0; c < E.length; e += 2, c += 3) {
      const a = A[e], b = A[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      const s = E[c] / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9) - 1, u = s * E[c + 1], w = s * E[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
    flex(T.length);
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
  // Raise the shoe into the leg by this much less than its final height.
  function collide(turn, below, old) {
    back.copy(turn).conjugate();
    for (let i = 0; i < top * cols; i++) {
      const k = 3 * i;
      if (colliders.shin) {
        const d = colliders.shin(x[k], x[k + 1], x[k + 2], n);
        if (d < thick) touch(k, d, old[k], old[k + 1], old[k + 2], ...n);
      }
      q.set(x[k], x[k + 1] + below, x[k + 2]).applyQuaternion(back);
      const d = colliders.foot(q.x, q.y, q.z, n);
      if (d >= thick) continue;
      q.fromArray(n).applyQuaternion(turn);
      touch(k, d, old[k], old[k + 1], old[k + 2], q.x, q.y, q.z);
    }
  }
  let stick = grip;
  const old = x.slice(), foot = new Quaternion();
  function run(steps, sweeps, from, to, down, lift, below) {
    const keep = .90;
    for (let step = 1; step <= steps; step++) {
      const ramp = smoothstep(step / steps, 0, .5);
      foot.slerpQuaternions(from, to, ramp);
      old.set(x);
      for (let i = 0; i < count; i++) {
        const k = 3 * i;
        if (i >= top * cols) { x[k + 1] = rest[k + 1] + lift * ramp; continue; }
        for (let m = 0; m < 3; m++) {
          v[k + m] = clamp(keep * v[k + m] + 9.81 * dt * down[m], -.8, .8);
          x[k + m] += v[k + m] * dt;
        }
      }
      // The foot slides in. It only grips once the weight is on it.
      stick = below && step < .7 * steps ? 0 : grip;
      const gap = below * (1 - smoothstep(step / steps, 0, .6));
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < sweeps; k++) constrain();
        hang();
        // The turned hem tilts as one piece where the leather flares.
        for (let k = 0; k < 2; k++) flex(band);
        collide(foot, gap, old);
      }
      for (let k = 0; k < x.length; k++) v[k] = (x[k] - old[k]) / dt;
    }
  }
  let standing, neutral;
  return {
    // Raise the shoe into the hanging leg, as when stepping into it. The
    // two sides carry a different set of small creases from being worn.
    dress(turn, down) {
      for (let j = 0; j < top; j++) for (let i = 0; i < cols; i++) {
        const k = 3 * id(i, j), a = 2 * PI * i / cols, h = j / top;
        const crease = .0016 * sin(PI * h) * (sin(a + (sign > 0 ? 7.1 : 8.3) * h + sign) + .7 * sin(2 * a - 9.7 * h + 2.1 * sign));
        x[k] += crease * sin(a - PI / 2);
        x[k + 2] += crease * Math.cos(a - PI / 2);
      }
      neutral = turn.clone();
      run(dressing, 2, turn, turn, down, 0, .075);
      standing = x.slice();
    },
    // Displacement of each knot from the draft.
    solve(turn, down, lift, out) {
      x.set(standing);
      v.fill(0);
      run(walking, 1, neutral, turn, down, lift, 0);
      for (let k = 0; k < x.length; k++) out[k] = x[k] - rest[k];
      return out;
    },
  };
}

// Double the lattice with a cubic through the knots. Cloth has no corner
// where the knots of the simulation happen to be.
const fine = 2 * cols, layers = 2 * rows - 1;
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
  const shin = bones['calf_' + side], foot = bones['foot_' + side];
  const bind = lower.clone().invert().multiply(worldRotation(shin));
  const inverse = worldRotation(foot).invert(), q = new Quaternion(), r = new Quaternion();
  const down = new Vector3();
  return turn => {
    shin.getWorldQuaternion(q).invert().premultiply(bind);
    down.set(0, -1, 0).applyQuaternion(q);
    turn.copy(q).multiply(foot.getWorldQuaternion(r)).multiply(inverse).normalize();
    return down;
  };
}

// The weight of the hem presses a bow against the tongue. Lay every
// strand down on the leather, keeping its own section round.
function flattenBow(bow, field, { ankle }) {
  const p = new Vector3(), n = [0, 0, 0];
  for (const { mesh, start, sides, rings } of bow) {
    const { position } = mesh.geometry.attributes;
    for (let j = 0; j < rings; j++) {
      const first = start + j * sides;
      p.setScalar(0);
      for (let i = 0; i < sides; i++) p.add(new Vector3().fromBufferAttribute(position, first + i));
      p.divideScalar(sides).sub(ankle);
      const d = field(p.x, p.y, p.z, n);
      if (!(d > .0015 && d < .05)) continue;
      const drop = .9 * (d - .0015);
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
    const sample = shinFrame(figure, leg), turn = new Quaternion();
    const field = new Float32Array(3 * count);
    const posed = new Float32Array(3 * fine * layers), moving = posed.slice(), result = { posed, moving, lift: 0, held: 0 };
    let shell, key = '';
    leg.settle = (lift, animated) => {
      if (!shell) {
        const meshes = figure.lod[0].filter(m => surfaces.includes(m.material.name)).map(mesh => ({
          mesh, ...mesh.geometry.attributes, position: fittedPositions(mesh), index: mesh.geometry.index.array }));
        const bow = motionPanels(figure).flatMap(({ mesh, kind, data }) => kind === 'cords' && mesh.material.name === surfaces[0]
          ? data.filter(cord => cord.foot === leg.sign).map(cord => ({ ...cord, mesh })) : []);
        const colliders = footColliders(figure, meshes, leg, span, bow);
        flattenBow(bow, colliders.foot, leg);
        shell = legShell(leg.draft, colliders, spec, leg.sign);
        shell.dress(leg.lower.clone().invert(), [0, -1, 0]);
      }
      const down = sample(turn);
      const next = [...turn, ...down, lift].map(n => n.toFixed(6)).join();
      if (next !== key) {
        refine(shell.solve(turn, down.toArray(), lift, field), moving);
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
