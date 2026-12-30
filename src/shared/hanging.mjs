// Things that hang loose in the world's gravity: an earring from its hole, a
// pearl below its hook, a tag on a bag. The solver knows joints and contacts
// only, so a figure, a prop or a bare Object3D can carry them.
//
// A contact is { update(), push(point, radius, out) }: `update` takes up a new
// frame, and `push` writes the way out of the surface for a ball and returns
// true, or false when the ball is free. It may leave in `gap` how far that ball
// can go at least before it touches.
//
// A pendulum turns about `pivot`, a point in the space of its `anchor`:
//   { anchor, pivot, down, length, radius, shape, axis, thickness, limits,
//     frequency, damping, target, parent, contacts, near, points, middle }
// `down` points from the pivot to the centre of mass as the part was built and
// `length` is that distance. A `ring` lies in the plane with normal `axis`, about
// `middle` if that is not where the mass is: a wire through a lobe turns in the hole
// that shows, and hangs from both. The
// solver writes position and quaternion of `target` (one object or a list, all
// children of the anchor with geometry in its space). `parent` is the pendulum
// it hangs from, which has the same anchor. `limits` are radians in the plane
// of the ring (`along`) and out of it (`across`): the last 30% resists, so that
// gravity from the side holds it at the limit. A pendulum may also hang from a
// chain, at its `node`. Then the limits are against the links there, and it slides
// along with a load on that node that does.
//
// { kind: 'chain', ... } adds a chain, which hanging-chain.mjs describes.
//
// A contact with `follows` goes along with the anchor, as the skin goes with a
// socket. It may leave in `travel` how far its surface has moved against the
// anchor at most, summed over all frames.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { EARTH_GRAVITY, resolveGravity } from '../math.mjs';
import { createChain } from './hanging-chain.mjs';

const STEP = 1 / 240;
const v3 = p => p?.isVector3 ? p.clone() : new Vector3().fromArray(p);
const m = new Matrix4(), scale = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), force = new Vector3(), local = new Vector3(), arm = new Vector3(), out = new Vector3(), toLocal = new Quaternion(), turn = new Quaternion();

// The shortest turn from `from` to `to`, about `axis` when they are opposite.
function shortest(from, to, axis, q) {
  const w = 1 + from.dot(to);
  if (w < 1e-9) return q.setFromAxisAngle(axis, Math.PI);
  c.crossVectors(from, to);
  // An upright rest is exactly the part as it was built.
  if (w > 1 && c.lengthSq() < 1e-12) return q.identity();
  return q.set(c.x, c.y, c.z, w).normalize();
}

// Points of the body that can touch something, in the space of the anchor.
function outline({ shape, pivot, down, length, axis, radius, thickness, points, middle }, near) {
  if (points) return points.map(({ at, radius = 0 }) => ({ at: v3(at).sub(pivot), radius }));
  const centre = middle ? v3(middle).sub(pivot) : down.clone().multiplyScalar(length);
  if (shape !== 'ring') return [{ at: centre, radius }];
  const side = axis.clone().cross(down), list = [];
  const put = angle => {
    const at = centre.clone().addScaledVector(down, radius * Math.cos(angle)).addScaledVector(side, radius * Math.sin(angle));
    if (at.length() > near) list.push({ at, radius: thickness });
  };
  // From the far side to the pivot, closer together where the ring passes the
  // edge of what it goes through.
  put(0);
  for (let angle = 0, away; ; ) {
    away = 2 * radius * Math.cos(angle / 2);
    angle += Math.min(.4, (away > .024 ? .009 : .0025) / radius);
    if (angle >= Math.PI) break;
    put(angle);
    put(-angle);
  }
  return list;
}

// `posed` says that the owner has brought all world matrices up to date.
export function createHangingSolver({ gravity, posed = false } = {}) {
  const g = new Vector3(), falls = new Vector3(), bodies = [];
  let pull, carried = 0, frame = 0;
  setGravity(gravity);

  function setGravity(value) {
    g.copy(resolveGravity(value).vector);
    pull = g.length();
    falls.copy(g).normalize();
  }

  function add(spec) {
    if (spec.kind === 'chain') {
      const body = createChain(spec, { gravity: g, step: STEP });
      bodies.push(body);
      return handleOf(body);
    }
    const { anchor, target, parent = null, shape = 'ball', damping = .15, frequency, contacts = [], near = 0 } = spec;
    if (!anchor?.isObject3D) throw new TypeError('A pendulum needs an anchor');
    if (!(spec.length > 0)) throw new RangeError('A pendulum needs a length above zero');
    if (parent && (!bodies.includes(parent.body) || parent.body.anchor !== anchor)) throw new RangeError('Expected a parent in this solver with the same anchor');
    const node = parent?.body.chain ? spec.node : 0;
    if (parent?.body.chain && !(node >= 0 && node < parent.body.count)) throw new RangeError('Expected the node of the chain that it hangs from');
    const pivot = v3(spec.pivot ?? [0, 0, 0]), down = v3(spec.down ?? [0, -1, 0]).normalize();
    const axis = v3(spec.axis ?? [1, 0, 0]);
    axis.addScaledVector(down, -axis.dot(down));
    if (axis.lengthSq() < 1e-8) axis.set(down.y, down.z, down.x).cross(down);
    axis.normalize();
    const radius = spec.radius ?? 0, length = spec.length, { along = Infinity, across = Infinity } = spec.limits ?? {};
    const body = {
      anchor, pivot, down, axis, side: axis.clone().cross(down), parent: parent?.body ?? null, contacts, damping, frequency,
      targets: target ? [target].flat() : [], limits: [along, across],
      // The simple pendulum that swings as fast: I / (m l), about the rim for a ring.
      swing: length + (shape === 'ring' ? 1 : .4) * radius * radius / length,
      outline: contacts.length ? outline({ shape, pivot, down, length, axis, radius, thickness: spec.thickness ?? 0, points: spec.points, middle: spec.middle }, near) : [],
      size: 1, d: new Vector3(), speed: new Vector3(), q: new Quaternion(), place: new Vector3(), before: new Vector3(), move: new Vector3(),
      // Where the anchor's side of the joint is: now and in the two frames before.
      p: [new Vector3(), new Vector3(), new Vector3()], frames: [0, 0], turned: [new Quaternion(), new Quaternion()], frameTurn: new Quaternion(), ready: false,
    };
    // A push almost along the arm turns nothing. In a small ring the arms are short,
    // so there a flatter push counts too.
    body.least = 1e-3 * Math.min(1, Math.max(0, ...body.outline.map(({ at }) => at.length())) / .02) ** 2;
    body.node = node;
    body.hook = parent?.body.chain ? parent.body.hook(node) : null;
    body.offset = body.parent ? pivot.clone().sub(body.parent.chain ? body.parent.rest[node] : body.parent.pivot) : null;
    body.root = body.parent ? body.parent.root ?? body.parent : body;
    bodies.push(body);
    return handleOf(body);
  }
  function handleOf(body) {
    return { body, remove() {
      const i = bodies.indexOf(body);
      if (i < 0) return;
      if (bodies.some(other => other.parent === body)) throw new Error('Remove what hangs from it first');
      bodies.splice(i, 1);
      for (const object of body.targets) { object.position.set(0, 0, 0); object.quaternion.identity(); object.updateMatrix(); }
    } };
  }

  const asleep = body => body.chain ? body.asleep : body.root.asleep;
  function look(body, position, rotation) {
    m.copy(body.anchor.matrixWorld).decompose(a, rotation, scale);
    body.size = scale.y;
    position.copy(body.pivot).applyMatrix4(m);
  }
  // From the free end to the turn of the whole body in the world.
  function orient(body) {
    local.copy(body.d).applyQuaternion(toLocal.copy(body.frameTurn).invert());
    body.q.copy(body.frameTurn).multiply(shortest(body.down, local, body.axis, turn));
  }
  // Acceleration of the end on its sphere of radius one, from gravity and limits.
  function pullOf(body, omega) {
    const { d } = body;
    force.copy(falls).multiplyScalar(omega);
    let stiff = 0;
    local.copy(d).applyQuaternion(toLocal.copy(body.frameTurn).invert());
    const u = local.dot(body.down), s = local.dot(body.side), x = MathUtils.clamp(local.dot(body.axis), -1, 1);
    for (let k = 0; k < 2; k++) {
      const limit = body.limits[k];
      if (!(limit < Math.PI)) continue;
      const angle = k ? Math.asin(x) : Math.atan2(s, u), over = Math.abs(angle) - .7 * limit;
      if (over <= 0) continue;
      const K = (pull ? omega : EARTH_GRAVITY / (body.swing * body.size)) / (.3 * Math.max(limit, 1e-6));
      // Along the ring the end moves on a smaller circle when it is tipped out.
      if (k) n.copy(body.axis); else n.copy(body.side).multiplyScalar(u).addScaledVector(body.down, -s).normalize();
      n.applyQuaternion(body.frameTurn);
      n.addScaledVector(d, -n.dot(d));
      if (n.lengthSq() < 1e-6) continue;
      n.normalize();
      force.addScaledVector(n, -Math.sign(angle) * K * over);
      stiff += K;
    }
    force.addScaledVector(d, -force.dot(d));
    return omega + stiff;
  }
  function built({ pivot, root }, part) {
    b.copy(part.at).add(pivot);
    return root.chain ? b : b.sub(root.pivot);
  }
  // Whether a ball at `a`, `arm` from the joint, is under a surface that goes with
  // the anchor. It is known for the end of the frame, so ask there.
  function meets(body, contact, part, i) {
    const { root } = body, seen = (part.seen ??= [])[i] ??= { from: new Vector3(), gap: 0, travel: 0 };
    local.subVectors(a, root.place).applyQuaternion(toLocal.copy(root.frameTurn).invert());
    const spent = contact.travel === undefined ? 0 : contact.travel - seen.travel, left = seen.gap - spent;
    if (left > 0 && (contact.travel !== undefined || seen.frame === frame) && seen.from.distanceToSquared(local) < left * left) return false;
    const end = root.chain ? root.end : root.p[0], turned = root.chain ? root.endTurn : root.turned[0];
    a.copy(local).applyQuaternion(turned).add(end);
    // `snug` is the room of a point near the place where it was built.
    const room = part.snug === undefined ? part.radius : MathUtils.lerp(part.snug, part.radius, MathUtils.smoothstep(built(body, part).distanceTo(c.copy(local).divideScalar(body.size)), .002, .008));
    if (contact.push(a, room * body.size - (part.slack?.[i] ?? 0), out)) { seen.gap = 0; return true; }
    seen.from.copy(local);
    seen.gap = contact.gap ?? 0;
    seen.travel = contact.travel ?? 0;
    seen.frame = frame;
    return false;
  }
  function under(body, contact, part, i) {
    // A point that has not used up its last gap can't have arrived.
    const seen = (part.seen ??= [])[i] ??= { from: new Vector3(), gap: 0, frame: -1 };
    if (seen.frame === frame && seen.gap > 0 && seen.from.distanceToSquared(a) < seen.gap * seen.gap) return false;
    if (contact.push(a, part.radius * body.size, out)) return true;
    seen.from.copy(a);
    seen.gap = contact.gap ?? 0;
    seen.frame = frame;
    return false;
  }
  // As it was built, a part goes through the surface near its pivot. That much is
  // no contact.
  function pierce(body) {
    body.pierced = true;
    const { root } = body, size = body.size;
    if (root.chain) return;
    for (const [i, contact] of body.contacts.entries()) if (contact.follows) for (const part of body.outline) {
      local.copy(part.at).add(body.pivot).sub(root.pivot).multiplyScalar(size);
      if (local.length() > .02 * size) continue;
      a.copy(local).applyQuaternion(root.turned[0]).add(root.p[0]);
      if (contact.push(a, part.radius * size, out)) (part.slack ??= [])[i] = out.length() + 1e-4;
    }
  }
  // Turn the body until none of its points is under a surface.
  function touch(body, moving) {
    let touched = false;
    for (let pass = 0; pass < 3; pass++) {
      let hit = false;
      for (const [i, contact] of body.contacts.entries()) for (const part of body.outline) {
        arm.copy(part.at).multiplyScalar(body.size).applyQuaternion(body.q);
        a.copy(arm).add(body.place);
        if (!(contact.follows ? meets : under)(body, contact, part, i)) continue;
        // The turn that lifts this point, without a twist about the body itself.
        b.crossVectors(arm, out);
        b.addScaledVector(body.d, -b.dot(body.d));
        c.crossVectors(b, arm);
        const gain = c.dot(out);
        // Standing on its end it could fall to any side: take the one it was built for.
        if (gain < body.least * arm.length() * out.lengthSq()) {
          if (arm.dot(out) > -.5 * arm.length() * out.length()) continue;
          b.copy(body.side).applyQuaternion(body.q).multiplyScalar(Math.min(.05, 4 * out.length() / arm.length()));
        } else b.multiplyScalar(Math.min(out.lengthSq() / gain, .2 / b.length()));
        n.crossVectors(b, body.d);
        body.d.add(n).normalize();
        if (moving && n.lengthSq() > 0) {
          n.normalize();
          const into = body.speed.dot(n);
          if (into < 0) body.speed.addScaledVector(n, -into);
        }
        hit = touched = true;
        orient(body);
      }
      if (!hit) break;
    }
    // What it touches rubs on it.
    if (moving && touched) body.speed.multiplyScalar(.98);
    return touched;
  }
  const rate = body => body.frequency ? (2 * Math.PI * body.frequency) ** 2 : pull / (body.swing * body.size);

  // The place of the joint and the turn of the anchor, `t` seconds before the
  // end of a frame. A parabola through three frames has the pivot's acceleration.
  function joint(body, t) {
    if (body.parent?.chain) {
      body.hook.turn(body.frameTurn);
      return body.hook.place(body.place).add(a.copy(body.offset).multiplyScalar(body.size).applyQuaternion(body.frameTurn));
    }
    if (body.parent) {
      body.frameTurn.copy(body.parent.frameTurn);
      return body.place.copy(body.offset).multiplyScalar(body.size).applyQuaternion(body.parent.q).add(body.parent.place);
    }
    const [now, last, first] = body.p, [h, k] = body.frames;
    if (!h) { body.frameTurn.copy(body.turned[0]); return body.place.copy(now); }
    const s = 1 - t / h;
    body.frameTurn.slerpQuaternions(body.turned[1], body.turned[0], s);
    body.place.lerpVectors(last, now, s);
    if (k) {
      // Second difference, zero at both ends of the frame.
      a.subVectors(now, last).divideScalar(h).sub(b.subVectors(last, first).divideScalar(k)).divideScalar(h + k);
      body.place.addScaledVector(a, (h - t) * -t);
    }
    return body.place;
  }

  function write(body, ahead = 0) {
    arm.copy(body.d);
    if (ahead) body.d.addScaledVector(body.speed, ahead).normalize();
    orient(body);
    // From the world back into the space of the anchor.
    const { hook } = body, own = body.root.chain ? body.root : null;
    turn.copy(own ? own.endTurn : body.frameTurn).invert();
    if (own && own.mixed < 1) turn.multiply(toLocal.slerpQuaternions(own.shapedTurn(hook ? body.node : 0), body.q, own.mixed));
    else turn.multiply(body.q);
    if (Math.abs(turn.w) > 1 - 1e-13) turn.identity();
    body.shown ??= { q: new Quaternion(), p: new Vector3() };
    body.shown.q.copy(turn);
    if (hook) {
      m.copy(body.anchor.matrixWorld).invert();
      body.shown.p.copy(body.offset).multiplyScalar(body.size).applyQuaternion(hook.seenTurn(toLocal)).add(hook.seen(a)).applyMatrix4(m);
    } else if (body.parent) body.shown.p.copy(body.offset).applyQuaternion(body.parent.shown.q).add(body.parent.shown.p);
    else body.shown.p.copy(body.pivot);
    for (const object of body.targets) {
      object.quaternion.copy(turn);
      object.position.copy(body.pivot).applyQuaternion(turn).negate().add(body.shown.p);
      if (object.position.lengthSq() < 1e-20) object.position.set(0, 0, 0);
      object.updateMatrix();
      object.updateMatrixWorld(true);
    }
    if (ahead) { body.d.copy(arm); orient(body); }
  }
  const measure = () => {
    if (!posed) for (const object of new Set(bodies.flatMap(body => body.objects ?? body.anchor))) object.updateWorldMatrix(true, false);
    frame++;
    for (const contact of new Set(bodies.flatMap(body => asleep(body) ? [] : body.contacts))) contact.update?.();
  };

  // Equilibrium in the pose of this moment. It does not depend on what was before.
  function settle() {
    for (const body of bodies) if (body.chain) body.wake();
    measure();
    carried = 0;
    for (const body of bodies) {
      if (asleep(body)) continue;
      if (body.chain) { body.settle(); continue; }
      look(body, body.p[0], body.turned[0]);
      body.p[1].copy(body.p[0]); body.p[2].copy(body.p[0]);
      body.turned[1].copy(body.turned[0]);
      body.frames = [0, 0];
      body.ready = true;
      joint(body, 0);
      body.speed.set(0, 0, 0);
      if (!body.pierced) pierce(body);
      // Start inside the limits, on the side that gravity pulls to.
      if (pull) local.copy(falls).applyQuaternion(toLocal.copy(body.frameTurn).invert());
      // Start a free end out in the plane of its joint, where it can coast.
      else local.copy(body.down).multiplyScalar(.35).add(body.side).normalize();
      const [along, across] = body.limits.map(l => Math.min(l, Math.PI));
      const y = MathUtils.clamp(Math.atan2(local.dot(body.side), local.dot(body.down)), -along, along), x = MathUtils.clamp(Math.asin(MathUtils.clamp(local.dot(body.axis), -1, 1)), -across, across);
      const flat = Math.hypot(local.dot(body.side), local.dot(body.down)) < 1e-4 ? 0 : y;
      local.copy(body.down).multiplyScalar(Math.cos(x) * Math.cos(flat)).addScaledVector(body.side, Math.cos(x) * Math.sin(flat)).addScaledVector(body.axis, Math.sin(x));
      body.d.copy(local).applyQuaternion(body.frameTurn).normalize();
      orient(body);
      // If something is in the way there, swing over from the rest, which is
      // free, so that the part stays on its own side of what it meets.
      if (touch(body, false)) {
        body.d.copy(body.down).applyQuaternion(body.frameTurn);
        orient(body);
      }
      const omega = rate(body);
      for (let i = 0; i < 120; i++) {
        body.before.copy(body.d);
        const stiff = pullOf(body, omega);
        if (!stiff) break;
        body.d.add(force.multiplyScalar(.7 / stiff).clampLength(0, .12)).normalize();
        orient(body);
        const touched = touch(body, false);
        if (body.before.distanceToSquared(body.d) < (touched ? 1e-10 : 1e-14)) break;
      }
      write(body);
    }
  }

  function update(dt) {
    if (!(dt > 0)) return;
    if (bodies.some(body => !body.ready && !asleep(body))) return settle();
    measure();
    for (const body of bodies) {
      if (asleep(body)) continue;
      if (body.chain) { body.next(dt); continue; }
      const { p, turned, frames } = body;
      p[2].copy(p[1]); p[1].copy(p[0]); turned[1].copy(turned[0]);
      frames[1] = frames[0]; frames[0] = dt;
      look(body, p[0], turned[0]);
      // A jump to another place is a cut and not a pull.
      if (p[0].distanceTo(p[1]) > Math.max(.3, 12 * dt)) { p[1].copy(p[0]); p[2].copy(p[0]); }
    }
    carried += dt;
    while (carried >= STEP - 1e-9) {
      carried = Math.max(0, carried - STEP);
      for (const body of bodies) {
        if (asleep(body)) continue;
        if (body.chain) { body.step(carried); continue; }
        const { d, speed } = body, omega = rate(body), length = pull ? pull / omega : body.swing * body.size;
        // The far end keeps its way through the world while the joint moves on.
        body.before.copy(body.place);
        joint(body, carried);
        a.subVectors(body.place, body.before).divideScalar(STEP);
        if (body.moving) {
          b.subVectors(a, body.move).divideScalar(-length);
          speed.add(b);
        }
        body.move.copy(a);
        body.moving = true;
        pullOf(body, omega);
        speed.addScaledVector(force, STEP).multiplyScalar(Math.exp(-2 * body.damping * Math.sqrt(omega) * STEP));
        speed.addScaledVector(d, -speed.dot(d)).clampLength(0, 60);
        d.addScaledVector(speed, STEP).normalize();
        speed.addScaledVector(d, -speed.dot(d));
        orient(body);
        if (body.outline.length) touch(body, true);
      }
    }
    for (const body of bodies) {
      if (asleep(body)) continue;
      if (body.chain) { body.basis(0); body.write(carried); continue; }
      joint(body, 0);
      write(body, carried);
    }
    // Go on from the last whole step.
    for (const body of bodies) if (body.chain) body.basis(carried); else if (!asleep(body)) { joint(body, carried); orient(body); }
  }

  return {
    add, settle, update, setGravity,
    get gravity() { return g.clone(); },
    // How its chains were built, and whether something slides on them.
    chains: () => bodies.filter(body => body.chain).map(({ rest, beads }) => ({ rest, loaded: beads.length > 0 })),
    // Whether it moves this object.
    holds: object => bodies.some(body => body.targets.includes(object)),
    get bodies() { return bodies.length; },
    reset() {
      for (const body of bodies) { body.ready = body.moving = false; body.move?.set(0, 0, 0); }
      settle();
    },
    save: () => ({ carried, bodies: bodies.map(body => body.chain ? body.save() : (({ d, speed, place, move, moving, ready, p, frames, turned, frameTurn, q }) => ({
      d: d.toArray(), speed: speed.toArray(), place: place.toArray(), move: move.toArray(), moving, ready, p: p.map(x => x.toArray()), frames: [...frames], turned: turned.map(x => x.toArray()), frameTurn: frameTurn.toArray(), q: q.toArray() }))(body)) }),
    load(state) {
      if (state.bodies.length !== bodies.length) throw new RangeError('Expected the state of ' + bodies.length + ' hanging bodies');
      carried = state.carried;
      state.bodies.forEach((from, i) => {
        const body = bodies[i];
        if (body.chain) { body.load(from); body.basis(0); body.write(0); body.basis(carried); return; }
        for (const key of ['d', 'speed', 'place', 'move', 'frameTurn', 'q']) body[key].fromArray(from[key]);
        from.p.forEach((x, k) => body.p[k].fromArray(x));
        from.turned.forEach((x, k) => body.turned[k].fromArray(x));
        body.frames = [...from.frames];
        body.moving = from.moving; body.ready = from.ready;
        write(body);
      });
    },
  };
}

// What hangs loose on each figure, for the parts that add to it, the assembly
// and the motion.
const records = new WeakMap();
export const hangingOf = figure => records.get(figure);
export function hangingFor(figure) {
  if (!records.has(figure)) records.set(figure, { solver: createHangingSolver({ posed: true, gravity: figure.gravity }), moving: null });
  return records.get(figure);
}

// Bring everything to rest in the pose of this moment, also after the figure
// was laid down or turned through its root.
export function settleHanging(figure) {
  const record = records.get(figure);
  if (!record?.solver.bodies) return;
  figure.root.updateWorldMatrix(true, false);
  figure.root.updateMatrixWorld(true);
  record.solver.settle();
}

// For the assembly, after each pose. A motion that runs keeps its swing.
export function restHanging(figure) {
  if (!records.get(figure)?.moving) settleHanging(figure);
}
