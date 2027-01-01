// Clothes that reach the floor lie on it. Skirts and the tails of coats are nets
// that fall over the legs, from standing on, and are worn as they were then. A
// hand that lies on them presses them down. What of a trouser hem would hang below
// the floor comes up on to it, pressed as thin as cloth is, in the order in which
// it hung. The cut comes back before the next pose.
import { BufferGeometry, Matrix3, Matrix4, SkinnedMesh, Vector3 } from 'three';
import { drapes, motionPanels, motionStates, wornLevels } from '../shared/cloth.mjs';
import { ease, evenly, fall, netCrew, solidsOf } from '../shared/cloth-net.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { asking, made, together } from '../shared/pose-grid.mjs';
import { clothedBody, sortedAhead } from '../shared/seat-contact.mjs';
import { createShortTails, makingFloorCoats } from './floor-coat.mjs';
import { limbs } from './floor-rods.mjs';
import { makingFloorSkirt } from './floor-skirt.mjs';

// The height within which cloth lies on the floor, in metres, and how often the
// nets are looked at, in a second. The seconds in which they come back to their cut.
const THICK = .006, RATE = 20, BACK = .4;
// The time of one small step of the nets.
const STEP = 1 / 120;
// How far from a leg a hand still lies on it, in metres, and how far it goes up at most to do so.
const ON = [.2, .26], RISE = .05, ASIDE = .12;
// In which seconds before the end cloth comes clear of the edges of a seat. On the way it
// would jump there.
const SITS = [.1, .5];
// How high a hand is that lies on the floor.
const LOW = [.08, .12], DOWN = new Vector3(0, -1, 0);
const p = new Vector3(), blend = new Matrix4(), joint = new Matrix4(), turn = new Matrix3();

// The skin matrix of a vertex, without its place.
function skinOf(mesh, id) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton, sum = blend.elements.fill(0);
  for (let j = 0; j < 4; j++) {
    const w = skinWeight.getComponent(id, j), i = skinIndex.getComponent(id, j);
    if (!w) continue;
    joint.multiplyMatrices(bones[i].matrixWorld, boneInverses[i]);
    for (let e = 0; e < 16; e++) sum[e] += w * joint.elements[e];
  }
  return turn.setFromMatrix4(blend.multiply(mesh.bindMatrix));
}

// Work in short steps on a figure, for as long as there is one.
export function* lasting(human, work) {
  try {
    for (;;) {
      if (human?.disposed) throw new Error('This figure was disposed');
      const step = work.next();
      if (step.done) return step.value;
      yield step.value;
    }
  } finally { work.return(); }
}

// Do something that lays the clothes, with the folds that it needs for the first time made
// in short steps before. `run` may take short steps itself.
export function* laying(run) {
  const again = function* () { return yield* made(run()); };
  for (let works; (works = yield* asking(again())).length;) yield* together(works);
  return yield* again();
}

// `seat` is what the cloth rests on as well: { seat, list, parts } for solidsOf, and `at`,
// where its parts are at a moment. On the way of a `quick` one legs swing. In short steps.
export function* makingFloorCloth(human, floorY, seat = null) {
  const { skeleton } = human, state = motionStates.get(human), worn = wornLevels.get(skeleton), panels = worn ? motionPanels(human).filter(({ mesh }) => mesh.isSkinnedMesh) : [], bone = name => skeleton.getBoneByName(name);
  const skirted = panels.some(({ kind }) => kind === 'skirt'), dressed = skirted || panels.some(({ kind }) => kind === 'tails');
  // What nets lie on: the skin and the shoes, and trousers. Between two moments and
  // under the hands they have to lie on what is drawn.
  const flesh = skirted ? /^(Human_skin|Garment_feet)$/ : /^(Human_skin|Garment_bottom|Garment_feet)$/, box = seat && solidsOf(seat), body = dressed ? yield* limbs(human, flesh, false, box) : null;
  yield;
  const drawn = dressed ? yield* limbs(human, flesh, true, box) : null;
  yield;
  if (box) box.quick = Boolean(seat.quick);
  const skirt = skirted ? yield* makingFloorSkirt(human, body, floorY, panels.some(({ kind, data }) => kind === 'tails' && !data.open)) : null, nets = dressed ? [...skirt ? [skirt] : [], ...yield* makingFloorCoats(human, body, floorY, skirt ? [skirt] : [])] : [];
  yield;
  const short = dressed && !(seat && !nets.length) ? worn.quietly(() => createShortTails(human, drawn, skinOf, seat && skirt)) : null;
  const netted = new Set(nets.flatMap(({ meshes }) => [...meshes]));
  let kept = [], shots = [], long = 0;
  function undo() {
    if (state?.floor === own) {
      state.floor = null;
      if (seat) state.layers.netted = false;
    }
    for (const net of nets) net.undo();
    if (!kept.length) return;
    worn.quietly(() => {
      for (const { position, ids, from } of kept.reverse()) {
        ids.forEach((id, n) => { for (let a = 0; a < 3; a++) position.array[3 * id + a] = from[3 * n + a]; });
        position.needsUpdate = true;
      }
    });
    kept = [];
  }
  // The frame of a snapshot: under the hips, on the floor, turned with them.
  const [left, right] = ['thigh_l', 'thigh_r'].map(bone), l = new Vector3(), r = new Vector3();
  function frame() {
    l.setFromMatrixPosition(left.matrixWorld); r.setFromMatrixPosition(right.matrixWorld);
    const x = l.x - r.x, z = l.z - r.z, d = Math.hypot(x, z) || 1;
    return { x: (l.x + r.x) / 2, z: (l.z + r.z) / 2, c: x / d, s: z / d };
  }
  // How far somebody stands on straight legs, from 0 to 1.
  function upright() {
    const [, a, b, c, d] = body.rods.filter(({ from }) => !from.startsWith('foot')).map(({ is }) => is), drop = (hip, shin) => (hip[1] - shin[1] - shin[3] * shin[5]) / (hip[3] + shin[3]);
    return ease(Math.min(drop(a, b), drop(c, d)), .9, .98);
  }
  // Move the nets along with the legs. `pose` puts them where they are at a
  // moment of a movement which ends on both feet. On the `down` way it begins
  // there and may `rest` some seconds at last. Otherwise the cloth first comes
  // down to the floor and settles. In short steps, and in a worker if there is one, which
  // begins with the first poses. `beside` is what else there is to do meanwhile.
  function* followed(pose, duration, down, rest = 0, beside) {
    if (!nets.length) return beside && (yield* beside());
    long = duration;
    const { track, going } = yield* tracking(pose, duration, down, rest), whole = { ...track, poses: [], ways: [] };
    const sent = { body: { ...body.data(), seat: seat && { ...seat, at: undefined } }, nets: nets.map(({ data, below }) => ({ data, below: below.map(net => nets.indexOf(net)) })), track };
    const laid = yield* netCrew.ask(sent, function* (give) {
      for (const piece of going) {
        yield;
        if (!piece) continue;
        whole.poses.push(...piece.poses); whole.ways.push(...piece.ways);
        give(piece);
      }
    }, seat?.quick ? null : beside);
    shots = laid ?? (yield* fall(body.core, nets, whole));
    if (!seat?.quick) return;
    yield* cleared(pose);
    if (beside) yield* beside();
  }
  // Legs that swing go through the cloth between two looks at it. It is laid on them as they
  // are drawn once for every snapshot, so that all of that is as smooth as the way there.
  function* cleared(pose) {
    const level = state?.level() ?? 0;
    for (const [i, shot] of shots.entries()) {
      const t = i / (shots.length - 1) * long;
      pose(t);
      worn.quietly(() => {
        if (seat.at) box.put(seat.at(t));
        spread([shot, shot, 0]);
        drawn.begin();
        const { c, s } = frame();
        nets.forEach((net, k) => {
          const { nodes, count } = net, from = nodes.slice(), to = shot[k];
          net.settle(drawn);
          net.posed.fit(nodes, 4);
          net.clear(drawn, level);
          for (let n = 0; n < 4 * count; n += 4) {
            const x = nodes[n] - from[n], z = nodes[n + 2] - from[n + 2];
            to[n] += c * x + s * z; to[n + 1] += nodes[n + 1] - from[n + 1]; to[n + 2] += c * z - s * x;
          }
        });
      });
      yield;
    }
  }
  // Points along the bones of both hands, which push down what lies over a lap.
  const joints = seat ? ['l', 'r'].flatMap(s => [...[.4, .7].map(u => ['lowerarm_', 'hand_', u]), ['hand_', 'middle_01_', 0], ['hand_', 'middle_01_', .5], ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap(f => [[f + '_01_', f + '_02_', 0], [f + '_02_', f + '_03_', 0], [f + '_02_', f + '_03_', 1], [f + '_02_', f + '_03_', 1.8]])].map(([a, b, u]) => [bone(a + s), bone(b + s), u])).filter(([a, b]) => a && b) : [];
  const palmsNow = () => seat && Float32Array.from(joints.flatMap(([a, b, u]) => l.setFromMatrixPosition(a.matrixWorld).lerp(r.setFromMatrixPosition(b.matrixWorld), u).toArray()));
  // The poses of the way, as plain numbers: how it starts, and `going` on from there piece
  // by piece, with nothing in between where there is more to do for the next one.
  function* tracking(pose, duration, down, rest) {
    const count = Math.ceil(duration * RATE), step = duration / count, times = new Map();
    let fresh = [], last = -1;
    const l = new Vector3(), r = new Vector3(), up = new Vector3(), ahead = new Vector3();
    function read(straight, t) {
      l.setFromMatrixPosition(left.matrixWorld); r.setFromMatrixPosition(right.matrixWorld);
      const at = new Vector3().addVectors(l, r).multiplyScalar(.5);
      l.sub(r).normalize(); up.setFromMatrixPosition(bone('spine_02').matrixWorld).sub(at).normalize(); ahead.crossVectors(l, up).normalize();
      return { ...body.read(), hands: palmsNow(), parts: seat?.at?.(t), frame: frame(), hips: [at, l, up, ahead].flatMap(v => v.toArray()), upright: straight };
    }
    function* go(t, seconds, shot = -1) {
      if (!times.has(t)) {
        pose(t);
        yield null;
        human.root.updateMatrixWorld(true);
        for (const _ of body.measuring()) yield null;
        yield null;
        const straight = upright();
        times.set(t, times.size);
        fresh.push({ ...read(straight, t), nets: nets.map(net => net.hold(straight)) });
      }
      yield { poses: fresh, ways: [[last = times.get(t), seconds, shot]] };
      fresh = [];
    }
    state?.floor?.undo();
    pose(duration);
    yield;
    drapes.get(skeleton)?.lay();
    human.root.updateMatrixWorld(true);
    yield;
    body.begin();
    yield;
    const start = { pose: read(0, duration), nets: [] };
    yield;
    for (const net of nets) start.nets.push(yield* net.stand());
    yield;
    function* going() {
      if (down) for (let n = 0; n < .5 * RATE; n++) yield* go(duration, 1 / RATE);
      else {
        for (let n = count; n > 0; n -= 2) yield* go(Math.max(0, n - 2) * step, step);
        for (let n = 0; n < .7 * RATE; n++) yield* go(0, step);
      }
      yield { poses: [], ways: [[last, 0, down ? count : 0]] };
      for (let n = 1; n <= count; n++) { const i = down ? count - n : n; yield* go(i * step, step, i); }
      for (let n = 0; n < rest * RATE; n++) yield* go(0, 1 / RATE, n + 1 < rest * RATE ? -1 : 0);
    }
    return { track: { start, poses: [], ways: [], shots: count + 1, small: STEP, back: step / BACK }, going: going() };
  }
  const between = at => { const now = at * (shots.length - 1), i = Math.min(shots.length - 2, Math.floor(now)); return seat ? evenly(shots, i, now - i) : [shots[i], shots[i + 1], now - i]; };
  // The nets as they lie `at` some way along. The legs are posed for that moment.
  function spread([a, b, u]) {
    human.root.updateMatrixWorld(true);
    const at = frame();
    nets.forEach((net, k) => net.spread(at, a[k], b[k], u));
  }
  // The way from a point to the middle of the nearest leg.
  const links = ['l', 'r'].flatMap(s => [['thigh_', 'calf_'], ['calf_', 'foot_']].map(ends => ends.map(name => bone(name + s)))), along = new Vector3(), foot = new Vector3();
  function toLeg(point) {
    const way = new Vector3(Infinity, 0, 0);
    for (const [upper, lower] of links) {
      l.setFromMatrixPosition(upper.matrixWorld); along.setFromMatrixPosition(lower.matrixWorld).sub(l);
      foot.copy(l).addScaledVector(along, Math.min(1, Math.max(0, r.subVectors(point, l).dot(along) / along.lengthSq()))).sub(point);
      if (foot.lengthSq() < way.lengthSq()) way.copy(foot);
    }
    return way;
  }
  // How a hand among the cloth gets out of it, along `along` if that is given: out
  // of a skirt the short way, and from under a coat to its own side.
  const coated = nets.some(net => net !== skirt), wayOut = nets.length ? at => {
    spread(between(at));
    const { c, s } = frame(), sign = { left: 1, right: -1 }, own = side => new Vector3(sign[side] * c, 0, sign[side] * s);
    return Object.assign((points, side, along) => {
      const aside = along?.length() ? along : coated ? own(side) : undefined;
      return nets.map(net => net.wayOut(points, aside)).reduce((most, way) => way.lengthSq() > most.lengthSq() ? way : most);
    }, { own });
  } : null;
  // How a hand on the floor comes to lie on the cloth: away from the leg until none
  // falls over it, and up by what is under it.
  const bed = nets.length ? at => {
    spread(between(at));
    return points => {
      const centre = points.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(points.length), way = toLeg(centre).setY(0).normalize().negate();
      let far = 0, least = Infinity;
      for (let by = 0; by <= ASIDE && least > .03 * points.length; by += .005) {
        const over = nets.reduce((sum, net) => sum + net.falls(points, by * way.x, by * way.z), 0);
        if (over < least) { least = over; far = by; }
      }
      way.multiplyScalar(far);
      const there = points.map(q => q.clone().add(way));
      return way.setY(nets.reduce((sum, net) => sum + net.bed(there), 0));
    };
  } : null;

  // ---- Hands on the cloth

  // Before the cloth has fallen a hand on a thigh feels for the bare leg, or for
  // trousers, and stays as far from it as the nets are thick there. In its cut a
  // skirt stands between the legs like a tent.
  let felt = null;
  const [waist, kneel] = ['thigh_l', 'calf_l'].map(name => new Vector3().setFromMatrixPosition(joint.copy(skeleton.boneInverses[skeleton.bones.indexOf(bone(name))]).invert()).y);
  function under() {
    return human.lod[0].filter(mesh => mesh.isSkinnedMesh).map(mesh => {
      const net = nets.find(({ meshes }) => meshes.has(mesh)), { index, attributes, morphAttributes, morphTargetsRelative, userData: { fullIndex, fullPosition } } = mesh.geometry, whole = skirt && fullIndex && mesh.material.name === 'Human_skin';
      if (!net && !whole) return mesh;
      const geometry = Object.assign(new BufferGeometry(), { morphAttributes, morphTargetsRelative }), twin = new SkinnedMesh(geometry, mesh.material);
      Object.assign(geometry.attributes, attributes, whole && { position: fullPosition });
      if (whole) geometry.setIndex(fullIndex);
      else {
        const moves = net.moves(mesh), faces = [];
        for (let k = 0; k < index.count; k += 3) { const face = [0, 1, 2].map(e => index.getX(k + e)); if (!face.some(id => moves.has(id))) faces.push(...face); }
        geometry.setIndex(faces);
      }
      twin.bind(mesh.skeleton, mesh.bindMatrix);
      return Object.assign(twin, { userData: mesh.userData, morphTargetInfluences: mesh.morphTargetInfluences });
    });
  }
  const thickness = along => nets.reduce((sum, net) => sum + net.thickAt(net.belt - waist + along * (waist - kneel)), 0);
  const lap = nets.length ? {
    // What the hands will feel for, sorted in short steps.
    ready: () => sortedAhead(skeleton, 0, felt ??= under()),
    feel(along) {
      const thick = thickness(along), clothes = clothedBody(skeleton, 0, felt ??= under());
      return { ...clothes, thigh(...where) {
        const { level, axes, over, near } = clothes.thigh(...where);
        return Object.assign(p => over(p.x, p.y, p.z) - thick, { level, axes, over: (x, y, z) => over(x, y, z) - thick, near(...points) { const room = near(...points); return (g, enough) => room(g, enough + thick) - thick; } });
      } };
    },
    // The way up for the points of a hand. The nets lie on legs that are rounder
    // than the drawn ones.
    above(points, along) {
      const thick = thickness(along), up = new Vector3(), hits = [];
      body.begin();
      for (const { x, y, z } of points) {
        const met = body.against(x, y, z, thick, true);
        for (let h = 0; h < met.count; h++) if (met[h].leg) { hits.push([met[h].x, met[h].y, met[h].z, met[h].depth]); up.x += met[h].x; up.y += met[h].y; up.z += met[h].z; }
      }
      up.normalize();
      return up.multiplyScalar(Math.min(RISE, hits.reduce((most, [x, y, z, depth]) => { const cosine = x * up.x + y * up.y + z * up.z; return cosine > .5 ? Math.max(most, depth / cosine) : most; }, 0)));
    },
  } : undefined;

  yield;
  const skin = human.lod[0].find(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin'), shown = nets.length && skin?.geometry.index ? [...new Set(skin.geometry.index.array)] : null, palms = shown ? ['l', 'r'].map(s => {
    const own = RegExp(`^(hand|thumb|index|middle|ring|pinky)_.*${s}$`), { skinIndex } = skin.geometry.attributes, all = shown.filter(i => own.test(skeleton.bones[skinIndex.getX(i)].name));
    return all.filter((_, n) => !(n % Math.max(1, Math.floor(all.length / 260))));
  }) : [];
  // How thick a net is on the middle of a thigh. On a lap the ones over it stay so far off the leg.
  const flat = new Map(), pressedFlat = net => flat.get(net) ?? flat.set(net, net.thickAt(net.belt - waist + .5 * (waist - kneel))).get(net);
  // Cloth goes down with the hand that lies on it.
  function press() {
    for (const ids of palms) {
      const points = new Float32Array(3 * ids.length), centre = new Vector3();
      ids.forEach((id, n) => { centre.add(skin.getVertexPosition(id, p).applyMatrix4(skin.matrixWorld)); p.toArray(points, 3 * n); });
      centre.divideScalar(ids.length);
      // On to the leg, or down to the floor for one that is low.
      const to = toLeg(centre), low = 1 - ease(centre.y - floorY, ...LOW), near = (1 - low) * (1 - ease(to.length(), ...ON));
      for (const [share, way, most] of [[near, to.normalize(), .05], [low, DOWN, .03]]) if (share) {
        let above = .001;
        nets.toReversed().forEach((net, k, all) => { above += net.pressed({ points, centre, to: way, share, most, above, below: seat ? all.slice(k + 1).reduce((sum, inner) => sum + pressedFlat(inner), 0) : 0, legs: drawn }); });
      }
    }
  }

  // The sleeves are up, the arms in place: now the cloth goes over the legs, and
  // what is left goes to the floor. `at` is how far along the movement is, from 0 to 1.
  function lay(at, level = state?.level() ?? 0) {
    undo();
    if (human.level?.parts.motion === 'joints') return;
    if (state) state.floor = own;
    if (!worn) return;
    if (seat?.at) box.put(seat.at(at * long));
    worn.quietly(() => {
      if (dressed) drawn.begin();
      if (nets.length && shots.length) {
        const moment = between(at), [a, b] = moment;
        spread(moment);
        if (seat?.quick) {
          const last = shots.length - 1, now = at * last, i = Math.min(last - 1, Math.floor(now));
          nets.forEach((net, k) => net.hasten([-1, 0, 1, 2].map(n => shots[Math.min(last, Math.max(0, i + n))][k]), now - i, long / last));
        }
        for (const net of nets) {
          net.settle(drawn);
          net.posed.fit(net.nodes, 4);
          net.crumple();
          net.settle();
          net.posed.fit(net.nodes, 4);
          net.clear(drawn, level);
        }
        press();
        for (const net of nets) { net.posed.fit(net.nodes, 4); net.clear(drawn, level, true); }
        const sat = seat ? 1 - ease(at * long, ...SITS) : 0;
        nets.forEach((net, k) => net.wear(level, a[k], b[k], moment[2], sat));
      }
      short?.lay(level, (mesh, ids, move) => {
        const { position } = mesh.geometry.attributes, from = [];
        for (const id of ids) {
          for (let a = 0; a < 3; a++) from.push(position.array[3 * id + a]);
          p.fromArray(move, 3 * id).applyMatrix3(skinOf(mesh, id).invert());
          for (let a = 0; a < 3; a++) position.array[3 * id + a] += p.getComponent(a);
        }
        position.needsUpdate = true;
        kept.push({ position, ids, from });
      });
      for (const mesh of human.lod[level]) {
        // A knit as thin as tights stays on the skin that rests on the floor.
        if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached' || !/^Garment_(?!feet|legwear)/.test(mesh.material.name) || netted.has(mesh)) continue;
        const { position } = mesh.geometry.attributes, low = [];
        visitLowest(mesh, () => floorY + THICK, id => {
          mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
          if (p.y < floorY + THICK) low.push(id, p.y);
        });
        if (!low.length) continue;
        const ids = [], from = [];
        for (let n = 0; n < low.length; n += 2) {
          const id = low[n], deep = floorY + THICK - low[n + 1];
          ids.push(id);
          for (let a = 0; a < 3; a++) from.push(position.array[3 * id + a]);
          // Never quite on it, and nothing changes its order.
          const up = deep - THICK * deep / (deep + THICK);
          p.set(0, up, 0).applyMatrix3(skinOf(mesh, id).invert());
          for (let a = 0; a < 3; a++) position.array[3 * id + a] += p.getComponent(a);
        }
        position.needsUpdate = true;
        kept.push({ position, ids, from });
      }
    });
  }
  const own = { nets, laps: Boolean(short) && nets.every(net => net === skirt), lap, followed, wayOut, bed, lay, undo, dispose: undo };
  return own;
}
