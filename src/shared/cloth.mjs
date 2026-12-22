// Fixed-step XPBD in metres. Callers supply mutable points in one frame,
// either a skinned panel in figure space or a whole mesh in world space.
import { Triangle, Vector3 } from 'three';
import { layerContact } from './layers.mjs';

export function finite(v) {
  if (!Number.isFinite(v.lengthSq())) throw RangeError('Non-finite cloth or collider position');
  return v;
}

export function vector(value) {
  return finite(value?.isVector3 ? value.clone() : new Vector3().fromArray(value));
}

// Signed hinge angle about ab. c and d lie on oppositely wound faces.
// The angle gradients sum to zero and include *both* edge endpoints.
function hingeKernel() {
  const e = new Vector3(), f = new Vector3(), g = new Vector3(), cross = new Vector3();
  const qa = new Vector3(), qb = new Vector3(), qc = new Vector3(), qd = new Vector3();
  return function hinge({ a, b, c, d }, constraint, alpha) {
    e.subVectors(b.p, a.p); f.subVectors(c.p, a.p); g.subVectors(d.p, a.p);
    qc.crossVectors(e, f); qd.crossVectors(g, e);
    const l2 = e.lengthSq(), c2 = qc.lengthSq(), d2 = qd.lengthSq();
    if (Math.min(l2, c2, d2) < 1e-22) return 0;
    const length = Math.sqrt(l2);
    const angle = Math.atan2(cross.crossVectors(qc, qd).dot(e) / length, qc.dot(qd));
    if (!constraint) return angle;
    if (alpha && Math.abs(angle) > 1.65) alpha *= .08;
    qc.multiplyScalar(-length / c2); qd.multiplyScalar(-length / d2);
    qb.copy(qc).multiplyScalar(-e.dot(f) / l2).addScaledVector(qd, -e.dot(g) / l2);
    qa.copy(qb).add(qc).add(qd).negate();
    const w = a.w * qa.lengthSq() + b.w * qb.lengthSq() + c.w * qc.lengthSq() + d.w * qd.lengthSq();
    if (!w) return;
    const dl = (constraint.rest - angle - alpha * constraint.lambda) / (alpha + w);
    constraint.lambda += dl;
    a.p.addScaledVector(qa, a.w * dl); b.p.addScaledVector(qb, b.w * dl);
    c.p.addScaledVector(qc, c.w * dl); d.p.addScaledVector(qd, d.w * dl);
  };
}

function stretch(edges, fallback) {
  for (const edge of edges) {
    const alpha = edge.alpha ?? fallback;
    const { a, b } = edge, p = a.p, q = b.p;
    const dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz), w = a.w + b.w;
    if (!w || !len) continue;
    // Over-relax the sequential edge sweep, including the multiplier.
    const dl = 1.35 * (edge.length - len - alpha * edge.lambda) / (alpha + w);
    edge.lambda += dl;
    const x = dl * a.w / len, y = dl * b.w / len;
    p.x += x * dx; p.y += x * dy; p.z += x * dz;
    q.x -= y * dx; q.y -= y * dy; q.z -= y * dz;
  }
}

export function clothSystem(points, index, config, project, separate, compliance) {
  const { pins = [], density = .24, stretchCompliance = .00001, bendCompliance = 9000,
    creaseMemory = .4, drag = 6, gravity = [0, -9.81, 0], wind = [0, 0, 0],
    dt = .01, iterations = 8 } = config;
  if (![density, dt, bendCompliance, stretchCompliance, drag, creaseMemory].every(Number.isFinite)
    || density <= 0 || dt <= 0 || bendCompliance < 0 || stretchCompliance < 0 || drag < 0
    || creaseMemory < 0 || creaseMemory > 1 || !Number.isInteger(iterations) || iterations < 1)
    throw RangeError('Invalid cloth settings');
  if (!index?.length || index.length % 3) throw Error('Expected indexed triangles');
  const hinge = hingeKernel();
  const particles = points.map(p => ({ p: finite(p), old: p.clone(), v: new Vector3(), w: 0 }));
  const edges = [], hinges = [], map = new Map(), count = particles.length;
  function edge(i, j, k) {
    const id = Math.min(i, j) * count + Math.max(i, j);
    const a = particles[i], b = particles[j], e = map.get(id);
    if (!e) {
      const item = { a, b, c: particles[k], d: null, length: a.p.distanceTo(b.p), lambda: 0 };
      // Woven panels know the grain of each edge in pattern space.
      if (compliance) item.alpha = compliance(i, j) / (dt * dt);
      map.set(id, item); edges.push(item);
    } else {
      if (e.d || a === e.a || e.c === particles[k]) throw Error('Non-manifold or inconsistent cloth winding');
      e.d = particles[k];
      hinges.push({ edge: e, rest: hinge(e) * creaseMemory, lambda: 0 });
    }
  }
  for (let t = 0; t < index.length; t += 3) {
    const i = index[t], j = index[t + 1], k = index[t + 2];
    const a = particles[i], b = particles[j], c = particles[k];
    if (![i, j, k].every(Number.isInteger) || !a || !b || !c) throw RangeError('Invalid cloth index');
    const mass = new Triangle(a.p, b.p, c.p).getArea() * density / 3;
    if (!(mass > 1e-14)) throw Error('Degenerate cloth triangle');
    a.w += mass; b.w += mass; c.w += mass;
    edge(i, j, k); edge(j, k, i); edge(k, i, j);
  }
  for (const p of particles) p.w = p.w ? 1 / p.w : 0;
  for (const pin of pins) {
    const i = pin?.index ?? pin, particle = particles[i];
    if (!Number.isInteger(i) || !particle) throw RangeError('Invalid pin');
    if (pin.position != null) particle.p.copy(vector(pin.position));
    particle.w = 0;
  }

  const weight = vector(gravity), decay = Math.exp(-drag * dt);
  const air = typeof wind === 'function' ? null : vector(wind);
  const alphaS = stretchCompliance / (dt * dt), alphaB = bendCompliance / (dt * dt);
  function step(frame) {
    const flow = air ?? vector(wind(frame * dt));
    for (const item of particles) {
      if (!item.w) continue;
      const { p, old, v } = item;
      if (!frame && project) {
        old.copy(p);
        project(item, true);
      }
      old.copy(p);
      v.multiplyScalar(decay).addScaledVector(flow, 1 - decay).addScaledVector(weight, dt);
      p.addScaledVector(v.clampLength(0, .025 / dt), dt);
    }
    for (const e of edges) e.lambda = 0;
    for (const h of hinges) h.lambda = 0;
    for (let k = 0; k < iterations; k++) {
      if (k < 2) for (const h of hinges) hinge(h.edge, h, alphaB);
      stretch(edges, alphaS);
      separate?.();
      if (project && (!(k % 3) || k === iterations - 1)) for (const item of particles) if (item.w) project(item);
    }
    let displacement = 0;
    for (const { p, old, v, w } of particles) if (w) {
      displacement = Math.max(displacement, v.subVectors(p, old).lengthSq());
      v.divideScalar(dt);
    }
    return Math.sqrt(displacement);
  }
  return { particles, edges, hinges, hinge, step, gravity: weight };
}

// Pattern-specific coordinates are available while the pieces are cut.
// Retain them only for the lifetime of the fitted figure. Simulation
// and per-frame buffers are allocated by the optional solver.
export const motionStates = new WeakMap();
// Skeleton-only solvers can measure the worn surfaces on an assembled
// character. Keep the LOD0 list by reference as patterns are installed.
export const contactSurfaces = new WeakMap();
// They can also lay the clothes over the bones as they stand, by skeleton.
export const drapes = new WeakMap();

export function registerMotion(figure) {
  const panels = [], folds = [];
  const state = { panels, folds, controls: {}, owner: null, layers: layerContact(figure, panels) };
  motionStates.set(figure, state);
  contactSurfaces.set(figure.skeleton, figure.lod[0]);
  function restore() {
    state.owner?.restore();
    state.layers.restore();
  }
  // Contact reads the detailed level. The one on display follows it.
  drapes.set(figure.skeleton, () => {
    restore();
    const shown = figure.lod.findLastIndex(meshes => meshes.some(mesh => mesh.visible && !figure.lod[0].includes(mesh)));
    for (const { mesh, follow } of folds) if (figure.lod[0].includes(mesh) || figure.lod[shown]?.includes(mesh)) follow();
    state.layers.settle(0);
    if (shown > 0) state.layers.settle(shown);
  });
  return {
    restore,
    // Separate the layers once every garment has taken up the pose.
    settle(level) {
      state.owner?.restore();
      state.layers.settle(level);
    },
    // Another level takes up the contact, and the motion if there is any.
    show(level) {
      const moving = state.owner?.restore();
      state.layers.settle(level);
      if (moving) state.owner.redraw();
    },
    // Keep only the applied controls the solver needs. The caller can
    // reuse the same pose object, even before a controller is installed.
    pose(applied) {
      state.layers.prepare();
      if (!state.panels.length) return;
      const { joints, seat } = applied;
      state.controls.seated = Boolean(seat);
      state.controls.ankle_l = joints?.ankle_l?.flex ?? 0;
      state.controls.ankle_r = joints?.ankle_r?.flex ?? 0;
    },
    dispose() {
      state.owner?.dispose();
      state.panels.length = state.folds.length = 0;
      motionStates.delete(figure);
      contactSurfaces.delete(figure.skeleton);
      drapes.delete(figure.skeleton);
    },
  };
}

export function motionPanel(figure, mesh, kind, data) {
  // Seat contact looks through a skirt to the legs that carry the weight.
  if (kind === 'skirt') mesh.userData.hangs = true;
  motionStates.get(figure).panels.push({ mesh, kind, data });
}

// A panel that folds with the joints below it, whoever moves them.
export function foldPanel(figure, mesh, follow) {
  motionStates.get(figure).folds.push({ mesh, follow });
}

export function motionPanels(figure) {
  return motionStates.get(figure)?.panels ?? [];
}
