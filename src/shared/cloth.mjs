// Fixed-step XPBD in metres. Callers supply mutable points in one frame,
// either a skinned panel in figure space or a whole mesh in world space.
import { EARTH_GRAVITY, resolveGravity } from '../math.mjs';
import { Triangle, Vector3 } from 'three';
import { createHelperDriver } from './helpers.mjs';
import { heldSleeves } from './held-sleeve.mjs';
import { blendInto, layerContact, paletteOf } from './layers.mjs';
import { onOwnCloth } from './own-geometry.mjs';
import { asking, finish, incomplete, together, unsolved } from './pose-grid.mjs';

// `enableWardrobeStyling` puts in here what holds flaps and bands stiff, see `stays.mjs`.
export const stiffening = {};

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
    creaseMemory = .4, drag = 6, gravity, wind = [0, 0, 0],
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

  const { vector: weight, magnitude } = resolveGravity(gravity), decay = Math.exp(-drag * dt);
  const air = typeof wind === 'function' ? null : vector(wind);
  const alphaS = stretchCompliance / (dt * dt), alphaB = bendCompliance / (dt * dt) * Math.min(1, Math.max(.15, magnitude / EARTH_GRAVITY));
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
      if (k < 2) for (const h of hinges) hinge(h.edge, h, h.alpha ?? alphaB);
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
// The simple meshes, by skeleton.
export const simpleSurfaces = new WeakMap();
// All levels with the clothes as they were cut, by skeleton.
export const wornLevels = new WeakMap();
// The points of a worn mesh as it was cut, before a pose folds it.
export const asCut = mesh => wornLevels.get(mesh.skeleton)?.cut.get(mesh);
// A solver that moves the bones can lay the clothes over them as they stand, by
// skeleton: sit() before it measures the seat, lay() before it places the arms
// and sleeves() when they are in place. outline() tells how far out the sleeve of
// an arm goes round it as it hangs then. level() is the level it is done on.
export const drapes = new WeakMap();
// The top of the chair under a sitter, by skeleton: { at, forward, depth, width } in world
// metres, half the depth and half the width. Trousers lie flat on it.
export const seats = new WeakMap();

// The level of detail on display.
const shownLevel = ({ lod }) => +lod[1].some(mesh => mesh.visible && !lod[0].includes(mesh));
const trunkBone = /^(pelvis|spine|thigh|calf|foot|ball)/, armBone = /^(clavicle|scapula|upperarm|lowerarm|hand)/;

// Clothes that have nothing to settle between them.
const fitted = { cut: new Map(), prepare() {}, * measure() {}, settle() {}, * settling() {}, settled: () => true, shade() {}, stands: () => false, hold() {}, resume() {}, restore() {}, ask() {}, * ahead() {}, again: () => fitted };

export function registerMotion(figure, clothes) {
  const panels = [], { skeleton } = figure;
  const layers = figure.form.clothesFitted ? fitted : layerContact(figure, panels);
  let own = null;
  // `dressed` says whether there is anything that folds or swings.
  const state = { panels, controls: {}, owner: null, layers, get dressed() { return clothes.size > 0 || panels.length > 0; }, level: () => shownLevel(figure), busy: () => busy > 0, following, follow: level => quietly(() => finish(following(level))), sit, ahead, back, quietly, pause() {}, pocket: hands => quietly(() => pocket(hands)), pockets: null, reach: null, floor: null, over: null,
    // Loose cloth lies on what swings, so it is laid once that has swung.
    laidOver(level) { for (const { sleeves } of clothes) sleeves?.over?.(level); } };
  motionStates.set(figure, state);
  contactSurfaces.set(skeleton, figure.lod[0]);
  simpleSurfaces.set(skeleton, figure.lod[1]);
  wornLevels.set(skeleton, { lod: figure.lod, cut: layers.cut, quietly, reading, fine: () => ['still', 'film'].includes(figure.level?.name) });
  const jointDriven = () => figure.level?.parts.motion === 'joints';

  // The built-in clothes fold on the level that is read or displayed. The other
  // stays as it was cut until it is shown. What hangs from the trunk and the
  // legs comes first, with the contact between the layers. The sleeves follow
  // once the arms have come to rest on it.
  // Flaps, bands and zips take on the broad shape of what the folds have left.
  // Then an open front closes as far as a hand has it, and last a sleeve gives way
  // under the other hand.
  const joints = paletteOf(figure), stays = stiffening.figureStays?.(figure, layers.cut, { read() { joints.read(); return joints.bones; }, blend: blendInto });
  const held = heldSleeves(figure), draped = new Set(), sleeved = new Set(), driveHelpers = createHelperDriver(figure);
  const drape = (level, arms) => finish(draping(level, arms));
  function* draping(level, arms = true) {
    if (!draped.has(level)) {
      draped.add(level);
      for (const hook of clothes) {
        yield* hook.drape?.(figure.state, level) ?? [];
        yield;
      }
      state.pockets?.lay(level);
    }
    const fresh = !layers.settled(level);
    yield* layers.settling(level, undefined, state.pockets?.part(level));
    yield;
    // Clothes with a contact of their own lie on the others before the arms do.
    if (fresh && arms) for (const hook of clothes) hook.rest?.();
    // Motion lights what it moves by itself.
    if (fresh && !state.owner) layers.shade(level);
    state.pockets?.show(level);
    return level;
  }
  const sleeves = level => finish(sleeving(level));
  function* sleeving(level) {
    if (sleeved.has(level) || incomplete()) return;
    sleeved.add(level);
    for (const hook of clothes) if (hook.sleeves) {
      yield* hook.sleeves.hang(level) ?? [];
      yield;
    }
    stays?.hang(level);
    for (const hook of clothes) hook.closing?.hang(level);
    held.hang(level);
    trunk.note();
    arms.note();
  }
  function release() {
    state.belt?.clear();
    // Cloth that a solver laid on the floor comes up before anything else moves.
    state.floor?.undo();
    if (own) own.still = false;
    for (const level of sleeved) {
      held.release(level);
      for (const hook of clothes) hook.closing?.release(level);
      stays?.release(level);
      for (const hook of clothes) hook.sleeves?.release(level);
    }
    sleeved.clear();
  }
  function restore() {
    release();
    state.pockets?.hide();
    layers.restore();
    state.pockets?.lift();
    draped.clear();
  }
  // Take the clothes off a pose. They lie in the next one once they are read.
  function lift() {
    state.owner?.restore();
    driveHelpers();
    restore();
    for (const hook of clothes) if (hook.drape) hook.update?.();
  }
  function lay(level = shownLevel(figure), arms) {
    lift();
    return drape(level, arms);
  }
  // Whether joints have turned by more than a fifth of a degree since.
  function watch(name) {
    const joints = skeleton.bones.filter(bone => name.test(bone.name)), stood = new Float64Array(4 * joints.length);
    return {
      note: () => joints.forEach(({ quaternion }, j) => quaternion.toArray(stood, 4 * j)),
      turned: () => joints.some(({ quaternion: { x, y, z, w } }, j) => Math.abs(x * stood[4 * j] + y * stood[4 * j + 1]
        + z * stood[4 * j + 2] + w * stood[4 * j + 3]) < 1 - 1.5e-6),
    };
  }
  const trunk = watch(trunkBone), arms = watch(armBone);
  // Whoever reads the shape of a garment gets it as it lies in the pose, on
  // either level. The one that is not on display folds when it is first read.
  let busy = 0, folding = false;
  function reading(work) {
    busy++;
    try { return work(); } finally { busy--; }
  }
  // The same for whoever may fold the clothes, on the cloth itself.
  function quietly(work) {
    if (folding) return reading(work);
    folding = true;
    try { return onOwnCloth(new Set(figure.lod.flat()), () => reading(work)); } finally { folding = false; }
  }
  function guard() {
    const [near, far] = figure.lod;
    for (const [level, meshes] of [near, far].entries()) for (const mesh of meshes) {
      if (!mesh.isSkinnedMesh || !/^Garment_(?!feet)/.test(mesh.material.name) || near.includes(mesh) && far.includes(mesh)) continue;
      for (const name of ['position', 'normal']) {
        let attribute = mesh.geometry.attributes[name];
        Object.defineProperty(mesh.geometry.attributes, name, { enumerable: true, configurable: true, set(value) { attribute = value; }, get() {
          if (!busy && !jointDriven() && !(draped.has(level) && sleeved.has(level) && layers.settled(level))) quietly(() => {
            drape(level);
            sleeves(level);
          });
          return attribute;
        } });
      }
    }
  }
  // Shoes bend with the toes, also where the other clothes stay as they are.
  function tread() { for (const hook of clothes) hook.tread?.(); }
  // A solver can move the bones after the pose. Bring the clothes up to date. It
  // runs quietly: a read halfway through would lay the clothes again and leave
  // some of their folds in the cut.
  function* following(level) {
    driveHelpers();
    if (jointDriven()) return tread();
    if (!sleeved.has(level) || trunk.turned()) {
      lift();
      yield;
      yield* draping(level, false);
    } else if (arms.turned()) release();
    yield* sleeving(level);
  }
  // Hands that go into pockets, or come out, change the cloth itself. They hold
  // until the next pose.
  function pocket(hands) {
    state.owner?.restore();
    if (hands !== state.pockets) {
      restore();
      state.pockets = hands;
    }
    const level = shownLevel(figure);
    lay(level);
    sleeves(level);
  }
  // Trousers as the seat presses them in this pose, or as they were cut. With joints
  // alone nothing presses them, and the figure sits on them as they lie.
  function sit(pressed = true) {
    if (jointDriven()) return;
    for (const hook of clothes) if (hook.sit) (pressed ? hook.sit : hook.update)();
  }
  // The folds that a pose needs and that are not solved yet. The figure takes it
  // up to find them, and stays there until `back` returns it to its own pose.
  // Each look starts from that one, or what the figure went through before would
  // show in the skin of its hands. A brief look only asks, and leaves the clothes
  // as they lie. The first one at a pose also asks for the way there.
  const stem = skeleton.bones.filter(bone => !bone.parent?.isBone), turn = () => { for (const bone of stem) bone.updateWorldMatrix(true, true); };
  const lacking = (look, level) => unsolved(() => finish(taking(look, level)));
  function* taking(look, level) {
    const { pose, brief, seen, passing } = look;
    if (own) stand(own, own.still);
    else own = { still: true, state: figure.state, ...standing() };
    if (typeof pose === 'function') pose(figure);
    else figure.setPose(pose);
    if (incomplete()) return;
    if (brief) {
      turn();
      driveHelpers();
      for (const hook of clothes) hook.ask?.(level);
    } else if (typeof pose === 'function') {
      figure.root.updateMatrixWorld(true);
      yield* following(level);
    }
    layers.ask(level, !seen);
    look.seen = true;
    if (!passing) look.joints = Float64Array.from(own.joints.flatMap(([joint]) => [...joint.position.toArray(), ...joint.quaternion.toArray()]));
  }
  // The same in short steps, for whoever leaves the figure alone meanwhile. It
  // keeps the pose until the look is over.
  let looking = false;
  function* looked(look, level) {
    looking = true;
    try { return yield* asking(taking(look, level)); } finally { looking = false; }
  }
  const standing = () => ({ joints: [figure.root, ...skeleton.bones].map(joint => [joint, joint.position.clone(), joint.quaternion.clone(), joint.scale.clone()]),
    morphs: [...new Set(figure.lod.flat())].filter(mesh => mesh.morphTargetInfluences).map(mesh => [mesh, mesh.morphTargetInfluences.slice()]) });
  // The way from one of the poses to the next, in turns of a few degrees at most
  // and on the curve that the poses before and after make of it. A limb in a hurry
  // goes through folds there that neither of the two calls for. Poses far apart are
  // not one movement.
  function* between(looks) {
    const turns = [Infinity], far = .8;
    for (let i = 1; i < looks.length; i++) {
      const { joints: a } = looks[i - 1], { joints: b } = looks[i];
      let least = 1;
      for (let j = 3; j < b.length; j += 7) {
        const dot = a[j] * b[j] + a[j + 1] * b[j + 1] + a[j + 2] * b[j + 2] + a[j + 3] * b[j + 3];
        // Both signs of a quaternion are the same turn.
        if (dot < 0) for (let k = j; k < j + 4; k++) b[k] *= -1;
        least = Math.min(least, Math.abs(dot));
      }
      turns.push(2 * Math.acos(least));
    }
    for (let i = 1; i < looks.length; i++) {
      const steps = turns[i] < .045 || turns[i] > far ? 0 : Math.max(2, Math.ceil(turns[i] / .09)), from = looks[i - 1].joints, to = looks[i].joints;
      const before = turns[i - 1] < far ? looks[i - 2].joints : null, after = turns[i + 1] < far ? looks[i + 1].joints : null, now = new Float64Array(from.length);
      for (let step = 1; step < steps; step++) yield () => {
        const s = step / steps;
        for (let k = 0; k < now.length; k++) {
          const a = from[k], b = to[k], p = before ? before[k] : 2 * a - b, q = after ? after[k] : 2 * b - a;
          now[k] = a + .5 * s * (b - p + s * (2 * p - 5 * a + 4 * b - q + s * (3 * (a - b) + q - p)));
        }
        [figure.root, ...skeleton.bones].forEach((joint, j) => {
          joint.position.fromArray(now, 7 * j);
          joint.quaternion.fromArray(now, 7 * j + 3).normalize();
        });
      };
    }
  }
  function stand({ joints, morphs }, brief) {
    for (const [joint, position, quaternion, scale] of joints) {
      joint.position.copy(position);
      joint.quaternion.copy(quaternion);
      joint.scale.copy(scale);
    }
    for (const [{ morphTargetInfluences: now }, before] of morphs) before.forEach((v, i) => { now[i] = v; });
    if (brief) turn();
    else figure.root.updateMatrixWorld(true);
  }
  // False while a look that takes several steps still needs the pose.
  function back() {
    if (looking) return false;
    if (!own) return true;
    const { state, still } = own, posed = figure.state !== state;
    if (posed) figure.setPose(state.pose);
    stand(own);
    own = null;
    if (posed ? trunk.turned() || arms.turned() : !still) lift();
    return true;
  }
  // Folds solved at fixed poses in short steps: those of some poses, or all.
  // `still` promises that the figure stays as it is between them, so that the
  // first look can take several. `known` clothes have been through that before.
  function* ahead(level, poses, { still = false, known = false } = {}) {
    if (jointDriven()) return;
    if (poses) {
      // Hands on a lap move the arms, so one fold can call for another.
      const [first, ...others] = poses, looks = [], find = function* (look) {
        for (let works; (works = still && !look.brief ? yield* looked(look, level) : lacking(look, level)).length;) yield* together(works);
      };
      // The arms are measured against the clothes in the first pose they take,
      // and the layers get ready in it.
      if (first) yield* find(looks[0] = { pose: first, brief: known });
      // While the folds of one pose are with the workers, look at the next. A
      // movement may begin again where it ends.
      if (!others.length) return;
      for (const pose of [...others, first]) looks.push({ pose, brief: typeof pose === 'function' });
      yield* together(looks.slice(1).map(find), 4);
      yield* together(Array.from(between(looks), pose => find({ pose, brief: true, seen: true, passing: true })), 4);
      return;
    }
    for (const { sleeves } of clothes) yield* sleeves?.ahead?.(level) ?? [];
    for (const hook of clothes) yield* hook.ahead?.(level) ?? [];
    yield* layers.ahead(level);
  }
  const quiet = work => (...values) => quietly(() => work(...values));
  drapes.set(skeleton, { level: state.level, lay: quiet((level = shownLevel(figure), arms) => {
    if (!jointDriven()) return lay(level, arms);
    tread();
    return level;
  }), sleeves: quiet(() => {
    if (jointDriven()) return;
    driveHelpers();
    sleeves(shownLevel(figure));
  }), outline: quiet((side, towards) => {
    if (jointDriven()) return held.outline(shownLevel(figure), side, towards);
    const level = lay();
    sleeves(level);
    held.release(level);
    const outline = held.outline(level, side, towards);
    held.hang(level);
    return outline;
  }), sit: quiet(() => {
    if (jointDriven()) return;
    state.owner?.restore();
    driveHelpers();
    restore();
    sit();
  }) });
  return {
    quietly,
    guard,
    // `pockets` of a pose. createPocketHands takes it up once it has been called.
    // Clothes that move with the joints alone stay `shut`.
    reach(pockets, shut) {
      if (pockets && !state.reach) throw new TypeError('Call createPocketHands(human) once before a pose with pockets');
      state.reach?.(pockets, shut);
    },
    // Folds of some poses ahead of time. Between the steps the figure stays as it is.
    * ready(poses) {
      const level = shownLevel(figure), work = ahead(level, poses);
      for (let step; ; yield step.value) {
        step = quietly(() => {
          try { return work.next(); } finally { back(); }
        });
        if (step.done) return;
      }
    },
    // Keep the clothes and the skin as they were cut. A first pose may bend both.
    prepare() {
      layers.prepare();
      stays?.prepare();
    },
    // A pose of a figure in the making, which `laying` takes up in short steps:
    // over and over from where it stands, until every fold of it is solved.
    * first(laying) {
      this.prepare();
      yield* layers.measure(shownLevel(figure));
      const before = standing();
      for (let works; (works = yield* asking(laying())).length;) {
        stand(before);
        yield* together(works);
      }
    },
    drape: quiet(drape),
    // The same in short steps.
    * draping(level) {
      for (let step, work = draping(level); ; yield step.value) {
        step = quietly(() => work.next());
        if (step.done) return;
      }
    },
    sleeves: quiet(sleeves),
    // Return every garment to its cut before the next pose.
    restore: quiet(() => {
      state.owner?.restore();
      restore();
      state.pockets = null;
    }),
    // Another level takes up the pose, and the motion if there is any.
    show: quiet(level => {
      state.belt?.clear();
      const moving = state.owner?.restore();
      drape(level);
      sleeves(level);
      if (moving) state.owner.redraw();
    }),
    // Keep only the applied controls the solver needs. The caller can
    // reuse the same pose object, even before a controller is installed.
    pose(applied) {
      seats.delete(skeleton);
      this.prepare();
      if (!panels.length) return;
      const { joints, seat } = applied;
      state.controls.seated = Boolean(seat);
      state.controls.ankle_l = joints?.ankle_l?.flex ?? 0;
      state.controls.ankle_r = joints?.ankle_r?.flex ?? 0;
    },
    dispose() {
      // From here on nobody lays the clothes: the skin below them goes first.
      busy++;
      state.belt?.dispose();
      state.owner?.dispose();
      // What is taken apart doesn't fold any more when it is read.
      busy++;
      panels.length = 0;
      motionStates.delete(figure);
      for (const map of [contactSurfaces, simpleSurfaces, wornLevels, drapes]) map.delete(skeleton);
    },
  };
}

export function motionPanel(figure, mesh, kind, data) {
  // Seat contact looks through a skirt to the legs that carry the weight.
  if (kind === 'skirt') mesh.userData.hangs = true;
  // The ends of a scarf swing though it is worn as an accessory, and a crowd bakes them.
  if (kind === 'scarf') mesh.userData.swings = true;
  motionStates.get(figure).panels.push({ mesh, kind, data });
}

export function motionPanels(figure) {
  return motionStates.get(figure)?.panels ?? [];
}
