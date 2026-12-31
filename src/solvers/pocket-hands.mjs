// Hands in pockets. The hand rests in the frame of the pocket, so it lies
// against the cloth in the same way in every pose, and the arm reaches it there.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { anglesOf, handModel, syncHelpers } from '../shared/hand-model.mjs';
import { HANDSHAPES } from '../shared/hand-library.mjs';
import { armChain, carryShoulder, reach } from '../shared/lap-hands.mjs';
import { Y, rigFor, rotation, sides } from '../shared/limb-rig.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { asideCloth, coversOf, reachable } from '../shared/pocket-aside.mjs';
import { pocketCloth, pocketsOf } from '../shared/pocket-cloth.mjs';
import { handSkin, poseSkin } from '../shared/hand-contact.mjs';
import { hookThumb, waistbandOf } from './thumb-hook.mjs';

const { smoothstep } = MathUtils;
const down = new Vector3(0, -1, 0);

// A hand that lies flat and a little cupped on the thigh.
const flat = {
  index: { mcp: 16, pip: 32, dip: 14, spread: 3 }, middle: { mcp: 20, pip: 36, dip: 15, spread: 0 },
  ring: { mcp: 22, pip: 38, dip: 15, spread: -3, cup: 3 }, pinky: { mcp: 22, pip: 38, dip: 16, spread: -7, cup: 6 },
};
// A loose half fist, for the wide bag of a coat.
const loose = {
  index: { mcp: 28, pip: 44, dip: 20, spread: 2 }, middle: { mcp: 32, pip: 48, dip: 22, spread: 0 },
  ring: { mcp: 34, pip: 50, dip: 22, spread: -3, cup: 3 }, pinky: { mcp: 34, pip: 48, dip: 22, spread: -6, cup: 6 },
};
// Curled up, for a pocket shorter than the hand.
const curled = {
  index: { mcp: 40, pip: 66, dip: 28, spread: 2 }, middle: { mcp: 44, pip: 70, dip: 30, spread: 0 },
  ring: { mcp: 46, pip: 72, dip: 30, spread: -3, cup: 3 }, pinky: { mcp: 46, pip: 70, dip: 30, spread: -6, cup: 6 },
};
const shapes = { flat, loose, curled };
const thumbs = {
  in: { abduct: -8, flex: 0, roll: 6, mcp: 6, ip: 14 },
  out: { abduct: -26, flex: -14, roll: 4, mcp: 4, ip: 8 },
};
// How far the wrist lies past the mouth when the hand is all the way in, and
// how far the hand travels, as shares of its length.
const seat = { in: .02, out: -.34 }, travel = 1.02;
// In a sewn pouch even a hand with the thumb hanging over the rim can slide
// in past its middle knuckles. With the thumb in, it already fills the pouch.
const pouchSeat = -.12;
// How far the hand presses into what is under it.
const usualSink = .009;
const on = (pocket, side) => pocket.side === side[0] || pocket.side === 'both';
const outward = ['outerwear', 'top', 'bottom'];
// Below this depth the arm is still on its way and the pocket is empty.
const entry = .2;

function palmFrame(link, direction, normal) {
  const basis = (a, b) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(a, b, a.clone().cross(b)));
  return basis(direction, normal).multiply(basis(down, link.normal).invert());
}

// Where one point of the skin of the hand is in the present pose.
function liveSkin(side, { rest, slot, weight, inverse }, { hand, hinges }) {
  const n = hinges.length, bones = [hand, ...hinges.map(h => h.bone), ...hinges.map(h => h.helper), ...hinges.map(h => h.pad)], p = new Vector3();
  return (i, v) => {
    v.set(0, 0, 0);
    for (let k = 4 * i; k < 4 * i + 4; k++) {
      if (!weight[k]) continue;
      p.fromArray(rest, 3 * i);
      if (slot[k]) p.applyMatrix4(inverse[(slot[k] - 1) % n]);
      v.addScaledVector(p.applyMatrix4(bones[slot[k]].matrixWorld), weight[k]);
    }
    return v;
  };
}

// How much of a point of the hand goes with the thumb, down to its root.
function thumbShare({ slot, weight }, { hinges }, i) {
  let share = 0;
  for (let k = 4 * i; k < 4 * i + 4; k++) if (slot[k] && hinges[(slot[k] - 1) % hinges.length].digit === 'thumb') share += weight[k];
  return share;
}

// Lay a thumb that stays outside on the cloth. `gaps` measures how far each of
// its points is from it, with the points of the last joint first.
function restThumb(model, values, gaps) {
  const names = ['abduct', 'flex', 'mcp', 'ip'], entries = names.map(control => model.angles.find(a => a.digit === 'thumb' && a.control === control));
  const start = values.slice(), room = .0015;
  function cost() {
    const { tip, all } = gaps(values);
    let sum = 0;
    for (const gap of all) sum += Math.max(0, room - gap) ** 2;
    const nearest = Math.min(.03, ...tip);
    return 60 * sum + 4 * Math.max(0, nearest - room) ** 2 + entries.reduce((t, { index }) => t + 2e-5 * (values[index] - start[index]) ** 2, 0);
  }
  let best = cost();
  for (let step = .24; step > .02; step /= 2) for (const { index, low, high } of entries) for (const way of [step, -step]) for (let go = 0; go < 3; go++) {
    const old = values[index];
    values[index] = MathUtils.clamp(old + way, low, high);
    const next = cost();
    if (next < best) best = next;
    else { values[index] = old; break; }
  }
}

// Turn the elbow out until the forearm in its sleeve passes beside the clothes
// below the waist. `points` are their stitches in the pattern.
const thick = .046, usual = .15, widest = 1.3;
function clearElbow({ shoulder, dir, a, b }, wrist, points) {
  const axis = wrist.clone().sub(shoulder), d = Math.min(axis.length(), a + b - 1e-6);
  axis.normalize();
  const along = (a * a + d * d - b * b) / (2 * d), rise = Math.sqrt(Math.max(0, a * a - along * along));
  const back = new Vector3(1, 0, 0).cross(axis).normalize(), side = axis.clone().cross(back), p = new Vector3();
  let best = usual, most = -Infinity;
  for (let swing = usual; swing <= widest; swing += .085) {
    const out = Math.atan(.55) + swing;
    const elbow = shoulder.clone().addScaledVector(axis, along).addScaledVector(back, rise * Math.cos(out)).addScaledVector(side, dir * rise * Math.sin(out));
    let room = Infinity;
    for (let t = 0; t < .65; t += .125) {
      p.copy(elbow).lerp(wrist, t);
      // The clothes behind the forearm, seen from the middle of the body.
      const r = Math.hypot(p.x, p.z), u = p.x / r, v = p.z / r;
      let cloth = 0;
      for (let i = 0; i < points.length; i += 3) {
        if (Math.abs(points[i + 1] - p.y) > .015) continue;
        const x = points[i], z = points[i + 2], out = x * u + z * v;
        if (out > cloth && Math.abs(z * u - x * v) < .015) cloth = out;
      }
      if (cloth) room = Math.min(room, r - cloth - thick);
    }
    if (room > most + 1e-4) { most = room; best = swing; }
    if (room >= 0) break;
  }
  return best;
}

const made = new WeakMap();
// A figure has one pair of hands: a second call returns the same object.
export function createPocketHands(figure, options = {}) {
  if (made.has(figure)) return made.get(figure).set(options);
  const state = motionStates.get(figure), { skeleton } = figure;
  if (!state) throw new TypeError('Expected an assembled figure');
  const { cut } = state.layers;
  const wanted = { left: null, right: null }, onWay = {}, asides = new Map(), cloths = new Map(), plans = new Map(), rig = rigFor(skeleton);
  let written = null;

  // The pockets of one side that a hand can go in, the outermost clothes first.
  function choose(side, name, thumb) {
    if (thumb === 'hook') return chooseHook(side, name);
    const own = pocketsOf(figure).filter(p => on(p, side) && !p.level && reachable(figure, p)).sort((a, b) => outward.indexOf(a.slot) - outward.indexOf(b.slot));
    const found = name === 'auto' || name === true ? own[0] : own.find(p => p.name === name);
    if (!found) {
      const names = own.map(p => p.name).join(', ');
      throw new RangeError(names ? `No pocket ${name} on the ${side}. This outfit has: ${names}` : `These clothes have no pocket for the ${side} hand`);
    }
    return found;
  }

  // Where a thumb can hook in: the waistband where it shows, or a pocket of
  // the trousers.
  const bands = new Map();
  function band(side, level) {
    const key = side[0] + level;
    if (!bands.has(key)) bands.set(key, waistbandOf(figure, side, level, cut));
    return bands.get(key);
  }
  function hooks(side) {
    const edge = band(side, 0), front = pocketsOf(figure).filter(p => p.slot === 'bottom' && p.side === side[0] && !p.level && reachable(figure, p));
    const bare = edge && !coversOf(figure, edge).length;
    return [...bare ? [edge] : [], ...front, ...!bare && edge && reachable(figure, edge) ? [edge] : []];
  }
  function chooseHook(side, name) {
    const own = hooks(side), found = name === 'auto' || name === true ? own[0] : own.find(p => p.name === name);
    if (!found) throw new RangeError(own.length ? `No ${name} for the thumb on the ${side}. This outfit has: ${own.map(p => p.name).join(', ')}` : `These clothes have nothing to hook the ${side} thumb in`);
    return found;
  }

  function clothFor(pocket, level) {
    const own = pocket.rim ? band(pocket.side === 'l' ? 'left' : 'right', level) : pocketsOf(figure).find(p => p.side === pocket.side && p.name === pocket.name && p.level === level);
    if (!cloths.has(own)) cloths.set(own, pocketCloth(figure, own, cut));
    return cloths.get(own);
  }

  // The hand on its way in comes along the line it will lie on, clear of the
  // cloth above the mouth.
  function place(side, { pocket, thumb, depth }) {
    const plan = settled(side, pocket, thumb);
    if (depth === 1) return plan;
    const key = [plan.key, depth].join();
    // Only the last one, or a hand going in would fill the memory.
    if (onWay[side]?.key !== key) {
      const shift = plan.direction.clone().multiplyScalar(plan.travel * (depth - 1)).addScaledVector(plan.normal, (1 - depth) * ((pocket.sink ?? usualSink) + .012));
      const moved = list => list.map((v, i) => v + shift.getComponent(i % 3));
      onWay[side] = { ...plan, key, origin: plan.origin.clone().add(shift), points: moved(plan.points), arm: moved(plan.arm) };
    }
    return onWay[side];
  }

  // Lay the hand on the wearer all the way in, in the pattern of the garment.
  function settled(side, pocket, thumb) {
    const key = [side, pocket.name, thumb].join();
    if (plans.has(key)) return plans.get(key);
    if (thumb === 'hook') return plans.set(key, hooked(side, pocket, key)).get(key);
    const { chart, line, find, blendOf, front = -Infinity } = clothFor(pocket, 0), skin = handSkin(skeleton, side), model = handModel(skeleton, side), link = rig[side].hand;
    const values = anglesOf(model, { ...shapes[pocket.hand ?? 'flat'], thumb: thumbs[thumb] }, anglesOf(model, HANDSHAPES.relaxed.angles));
    const posed = poseSkin(skin, values), size = 2.2 * skin.size, heading = pocket.heading;
    // The right hand comes into a pouch from its other side.
    const thumbOverPouch = thumb === 'out' && pocket.sewn && pocket.side === 'both';
    const way = pocket.side === 'both' && side === 'right' ? -1 : 1, mouth = line.at((pocket.entry ?? .56) - (thumbOverPouch ? .06 : 0));
    const ds = -way * Math.sin(heading), dy = -Math.cos(heading);
    mouth[0] *= way;
    // No finger goes past the bottom of the bag or its front edge.
    let long = 0;
    for (let i = 1; i < posed.length; i += 3) long = Math.max(long, posed[i]);
    const at = d => [mouth[0] + d * ds, mouth[1] + d * dy];
    const radius = d => find(...at(d))?.r, spot = [0, 0, 0], tip = new Vector3();
    let bag = Math.min(size * (thumbOverPouch ? pouchSeat : seat[thumb]) + long, pocket.bag ?? Infinity);
    if (Number.isFinite(front)) for (const ahead = chart.out(at(bag / 2)[0], new Vector3()); bag > .06; bag -= .004) {
      chart.from(...mouth, radius(0) ?? .12, tip);
      tip.x += chart.sign * bag * ds * ahead.z; tip.z -= chart.sign * bag * ds * ahead.x;
      if (chart.to(tip.x, tip.y, tip.z, spot)[0] > front + .006) break;
    }
    const into = bag - long;
    const knuckle = into + .45 * size, out = chart.out(at(knuckle)[0], new Vector3());
    const [near, far] = [radius(knuckle - .05), radius(knuckle + .06)], slope = near && far ? (far - near) / .11 : 0;
    const across = new Vector3(chart.sign * out.z, 0, -chart.sign * out.x);
    const direction = across.clone().multiplyScalar(ds).addScaledVector(Y, dy).addScaledVector(out, slope).normalize();
    // Round the belly the hand lies along the chord, with the wrist drawn in.
    if (pocket.arched) {
      const place = d => { const [s, y] = at(into + d * size); return chart.from(s, y, radius(into + d * size) ?? radius(knuckle), new Vector3()); };
      direction.copy(place(.8)).sub(place(.05)).normalize();
    }
    const origin = chart.from(...at(into), radius(into) ?? radius(knuckle), new Vector3()), points = new Float64Array(posed.length);
    const p = new Vector3(), place = [0, 0, 0], sink = pocket.sink ?? usualSink, reach = pocket.arched ? .05 : 0;
    // Lay the hand down in one direction, a share of its skin pressed in.
    function rest(direction) {
      const normal = out.clone().projectOnPlane(direction).normalize(), palm = palmFrame(link, direction, normal.clone().negate());
      const q = palm.clone().multiply(link.q), depths = [];
      for (let i = 0; i < posed.length; i += 3) {
        p.fromArray(posed, i).applyQuaternion(q).add(origin).toArray(points, i);
        chart.to(p.x, p.y, p.z, place);
        const hit = line.near(place[0], place[1]).d < reach && find(place[0], place[1]);
        if (hit) depths.push(place[2] - hit.r);
      }
      depths.sort((a, b) => a - b);
      const low = depths[Math.floor(.06 * depths.length)] ?? 0;
      return { direction, normal, palm, q, low, tall: (depths.at(-1) ?? 0) - low };
    }
    let laid = rest(direction);
    // On the belly the hand arches: the wrist and the fingertips lie on it and
    // the knuckles stand out.
    if (pocket.arched) {
      const axis = direction.clone().cross(laid.normal).normalize();
      for (let turn = .1; turn < .85; turn += .1) {
        const next = rest(direction.clone().applyAxisAngle(axis, turn));
        if (next.tall < laid.tall) laid = next;
      }
      laid = rest(laid.direction);
    }
    const { normal, palm, q } = laid, lift = -sink - laid.low;
    direction.copy(laid.direction);
    origin.addScaledVector(normal, lift);
    for (let i = 0; i < points.length; i += 3) for (let c = 0; c < 3; c++) points[i + c] += lift * normal.getComponent(c);
    // The skin of the hand ends at the wrist. The arm goes on from there.
    const low = skin.faces.filter(f => f.every(i => skin.rest[3 * i + 1] < .03)), arm = [];
    for (let k = 1; k < 7; k++) for (const f of low) for (const i of f) for (let c = 0; c < 3; c++) arm.push(points[3 * i + c] - .012 * k * direction.getComponent(c));
    const anchor = d => blendOf(find(...at(d)) ?? find(...at(knuckle)));
    const outside = i => thumb === 'out' && thumbShare(skin, model, i) > .3;
    const plan = { key, direction, normal, travel: size * travel, points, arm, faces: thumb === 'out' ? skin.faces.filter(f => !f.some(outside)) : skin.faces, origin, palm, values, model, carried: anchor(knuckle), tips: anchor(knuckle + .45 * size) };
    if (thumb === 'out') {
      const cloth = clothFor(pocket, 0), own = [...skin.region.keys()].filter(outside), last = model.hinges.findIndex(h => h.name === 'thumb_03');
      cloth.shape([{ ...plan, live: null }]);
      cloth.holds = '';
      restThumb(model, values, angles => {
        const posed = poseSkin(skin, angles), tip = [], all = [];
        for (const i of own) {
          p.fromArray(posed, 3 * i).applyQuaternion(q).add(origin);
          chart.to(p.x, p.y, p.z, place);
          const r = line.near(place[0], place[1]).d < .004 ? cloth.over(place[0], place[1]) : null;
          if (r === null) continue;
          all.push(place[2] - r);
          if (skin.link[i] === last) tip.push(place[2] - r);
        }
        return { tip, all };
      });
    }
    const chain = armChain(skeleton, side, trunk()), hang = figure.bones['upperarm_' + side[0]], stitches = [];
    chain.shoulder.setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(hang)]).invert());
    for (const { mesh, apart, rest, trunk } of [...pocket.shells, ...coversOf(figure, pocket)]) {
      const p = rest ?? cut.get(mesh);
      for (let i = 0; i < p?.length; i += 3) if (chain.dir * p[i] > .04 && !apart?.(i / 3) && (!trunk || trunk[i / 3])) stitches.push(p[i], p[i + 1], p[i + 2]);
    }
    plan.swing = clearElbow(chain, origin, stitches);
    model.solve(values);
    plan.live = liveSkin(side, skin, model);
    plan.local = model.hinges.map(h => h.local.clone());
    plans.set(key, plan);
    return plan;
  }

  function hooked(side, pocket, key) {
    const skin = handSkin(skeleton, side), model = handModel(skeleton, side), arm = armChain(skeleton, side, trunk()), cloth = clothFor(pocket, 0);
    arm.shoulder.setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(figure.bones['upperarm_' + side[0]])]).invert());
    const hem = Math.min(Infinity, ...coversOf(figure, pocket).filter(cover => !cover.open).map(({ belt, length }) => belt - length));
    const above = figure.lod[0].filter(mesh => /^Garment_(top|outerwear)$/.test(mesh.material.name)).flatMap(mesh => [...cut.get(mesh) ?? []]);
    const plan = hookThumb({ side, pocket, cloth, skin, model, arm, hem, above, link: rig[side].hand, frame: palmFrame, rest: anglesOf(model, HANDSHAPES.relaxed.angles), inside(hand) { cloth.shape([hand]); cloth.holds = ''; } });
    model.solve(plan.values);
    return Object.assign(plan, { key, live: liveSkin(side, skin, model), local: model.hinges.map(h => h.local.clone()) });
  }

  const m = new Matrix4(), sum = new Matrix4();
  function carry(anchor) {
    sum.elements.fill(0);
    for (const [bone, w] of anchor) {
      const e = m.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone]).elements;
      for (let k = 0; k < 16; k++) sum.elements[k] += w * e[k];
    }
    return { matrix: sum.clone(), turn: new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(sum)) };
  }

  const armBones = side => ['clavicle_', 'scapula_', 'upperarm_', 'upperarm_half_', 'upperarm_twist_01_', 'upperarm_twist_02_', 'lowerarm_', 'hand_'].map(name => figure.bones[name + side[0]]).filter(Boolean);
  function digitBones(side) { return handModel(skeleton, side).hinges.map(h => h.bone); }

  function reachIn(side, plan, share) {
    const body = trunk(), chain = armChain(skeleton, side, body), palmAt = carry(plan.carried), tipAt = carry(plan.tips);
    const target = plan.origin.clone().applyMatrix4(palmAt.matrix), palm = palmAt.turn.clone().multiply(plan.palm);
    const bones = [...armBones(side), ...digitBones(side)], free = share < 1 && bones.map(b => b.quaternion.clone());
    chain.swing = plan.swing;
    carryShoulder(chain, target);
    reach(chain, target, palm, 0);
    // The fingers follow the cloth over the thigh, a third at each joint.
    const bend = tipAt.turn.multiply(palmAt.turn.clone().invert()), { hinges } = plan.model;
    const partial = [1, 2, 3].map(k => new Quaternion().slerp(bend, k / 3));
    hinges.forEach(({ bone, name, digit }, i) => {
      bone.quaternion.copy(plan.local[i]);
      const k = digit === 'thumb' ? 0 : +name.at(-1);
      if (!k) return bone.updateWorldMatrix(false, false);
      const parent = bone.parent.getWorldQuaternion(new Quaternion()), before = k > 1 ? partial[k - 2] : new Quaternion();
      const step = partial[k - 1].clone().multiply(before.invert());
      bone.quaternion.premultiply(parent.clone().invert().multiply(step).multiply(parent)).normalize();
      bone.updateWorldMatrix(false, false);
    });
    if (free) bones.forEach((b, i) => b.quaternion.copy(free[i].slerp(b.quaternion, share)));
    syncHelpers(hinges);
    figure.bones['clavicle_' + side[0]].updateMatrixWorld(true);
    shoulderGirdle(skeleton).drive(side);
  }

  const p = new Vector3(), q = new Vector3();
  function trunk() {
    const at = (name, v) => v.setFromMatrixPosition(figure.bones[name].matrixWorld);
    const forward = at('thigh_l', p).sub(at('thigh_r', q)).cross(Y).normalize().clone();
    return { forward, facing: rotation(Y, Math.atan2(forward.x, forward.z)) };
  }

  // How far the wrist has gone from its place in the pattern of the pelvis.
  const stray = new Vector3(), pelvis = skeleton.bones.indexOf(figure.bones.pelvis);
  function strayed({ origin, carried }) {
    stray.copy(origin).applyMatrix4(carry(carried).matrix);
    return stray.applyMatrix4(m.multiplyMatrices(figure.bones.pelvis.matrixWorld, skeleton.boneInverses[pelvis]).invert()).sub(origin);
  }

  // The clothes that hang over a pocket, out of the way of the arm. The hand
  // brushes them aside before it reaches the pocket.
  function asideFor(side, spec, level) {
    const plan = settled(side, spec.pocket, spec.thumb), key = plan.key + level;
    if (!asides.has(key)) asides.set(key, coversOf(figure, { ...spec.pocket, level }).map(cover => {
      const cloth = asideCloth(cover, side === 'left' ? 1 : -1, !cover.open && plan.brush || plan, cut);
      return cover.hold?.(cloth) ?? cloth;
    }));
    return asides.get(key);
  }

  // What the hands do to the clothes, for as long as the pose lasts.
  let active = [];
  // In the order they were laid: two pieces can hold the same stitch.
  const laid = [];
  const hold = {
    lay(level) {
      const within = new Map();
      for (const { side, spec } of active) {
        for (const cloth of asideFor(side, spec, level)) {
          cloth.lay(strayed(place(side, spec)), Math.max(spec.aside, smoothstep(spec.depth, 0, .15)));
          laid.push(cloth);
        }
        const cloth = clothFor(spec.pocket, level);
        within.set(cloth, [...within.get(cloth) ?? [], place(side, spec)]);
      }
      for (const [cloth, plans] of within) {
        const holds = plans.map(plan => plan.key).join(' ');
        if (cloth.holds !== holds) { cloth.shape(plans); cloth.holds = holds; }
        cloth.lay();
        laid.push(cloth);
      }
    },
    // The pattern of what hangs over the pockets, with its fronts parted.
    part(level) {
      const all = active.flatMap(({ side, spec }) => asideFor(side, spec, level));
      if (!all.length) return null;
      const key = active.map(({ side, spec }) => side + spec.pocket.name + spec.thumb).join();
      return Object.assign(cut => {
        const parted = new Map(cut);
        for (const { mesh, at, by } of all) if (parted.has(mesh)) {
          const shape = parted.get(mesh).slice();
          at.forEach((i, n) => { for (let c = 0; c < 3; c++) shape[i + c] += by[3 * n + c]; });
          parted.set(mesh, shape);
        }
        return parted;
      }, { key, closed: Object.assign(new Map(cut), { fastened: true }) });
    },
    show(level) { for (const { spec } of active) clothFor(spec.pocket, level).show(); },
    hide() { for (const cloth of cloths.values()) cloth.hide(); },
    lift() { while (laid.length) laid.pop().lift(); },
  };

  function restoreBones() {
    if (!written) return;
    let back = false;
    for (const [bone, own, before] of written) if (bone.quaternion.equals(own)) {
      bone.quaternion.copy(before);
      back = true;
    }
    written = null;
    if (back) for (const side of sides) {
      syncHelpers(handModel(skeleton, side).hinges);
      shoulderGirdle(skeleton).drive(side);
    }
  }

  // Lay the arms, and open the clothes for the hands unless they stay `shut`.
  function put(shut = figure.level?.parts.motion === 'joints') {
    restoreBones();
    figure.root.updateMatrixWorld(true);
    const used = sides.filter(side => wanted[side]?.depth > 0), bones = used.flatMap(side => [...armBones(side), ...digitBones(side)]);
    const before = bones.map(b => b.quaternion.clone());
    active = [];
    for (const side of used) {
      const spec = wanted[side], share = smoothstep(spec.depth, 0, entry), within = Math.max(0, (spec.depth - entry) / (1 - entry));
      const inside = { ...spec, depth: within };
      reachIn(side, place(side, inside), share);
      if ((within > 0 || spec.aside) && !shut) active.push({ side, spec: inside });
    }
    figure.root.updateMatrixWorld(true);
    written = bones.map((b, i) => [b, b.quaternion.clone(), before[i]]);
    if (active.length || state.pockets === hold) state.pocket(active.length ? hold : null);
  }

  // The pose can say it as well. What it asked for goes with it.
  let posed = false;
  state.reach = (pockets, shut) => {
    if (!pockets && !posed) return;
    posed = !!pockets;
    api.set({ left: null, right: null, ...pockets });
    state.quietly(() => put(shut));
  };

  const api = {
    // Name a pocket for each hand, or null to leave that arm alone.
    set(next = {}) {
      for (const side of sides) if (side in next) {
        const value = next[side];
        if (!value) { wanted[side] = null; continue; }
        const { pocket = 'auto', thumb = 'in', depth = 1, aside = 0 } = typeof value === 'object' ? value : { pocket: value };
        if (!thumbs[thumb] && thumb !== 'hook') throw new RangeError("Expected thumb 'in', 'out' or 'hook'");
        if (!(depth >= 0 && depth <= 1)) throw new RangeError('Expected depth from 0 to 1');
        if (!(aside >= 0 && aside <= 1)) throw new RangeError('Expected aside from 0 to 1');
        // Clothes over the pocket go `aside` with the hand, or before it for what it brings.
        wanted[side] = { pocket: choose(side, pocket, thumb), thumb, depth, aside };
      }
      return api;
    },
    // Call after every pose or step of a walk.
    apply: () => state.quietly(() => { put(); return api; }),
    pockets: side => pocketsOf(figure).filter(p => on(p, side) && !p.level && reachable(figure, p)).map(p => p.name),
    // The same for a thumb that hooks in while the hand stays outside.
    hooks: side => hooks(side).map(p => p.name),
    dispose() {
      restoreBones();
      if (state.pockets === hold) state.pocket(null);
      for (const cloth of cloths.values()) cloth.dispose();
      cloths.clear();
      asides.clear();
      state.reach = null;
      made.delete(figure);
    },
  };
  api.set(options);
  made.set(figure, api);
  return api;
}
