// Clothes that reach the floor lie on it. Skirts and the tails of coats are nets
// that fall over the legs, from standing on, and are worn as they were then. A
// hand that lies on them presses them down. What of a trouser hem would hang below
// the floor comes up on to it, pressed as thin as cloth is, in the order in which
// it hung. The cut comes back before the next pose.
import { BufferGeometry, Matrix3, Matrix4, SkinnedMesh, Vector3 } from 'three';
import { drapes, motionPanels, motionStates, wornLevels } from '../shared/cloth.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { clothedBody } from '../shared/seat-contact.mjs';
import { createFloorCoats, createShortTails } from './floor-coat.mjs';
import { BETWEEN, ROOM, ease, seatBox } from './floor-net.mjs';
import { limbs } from './floor-rods.mjs';
import { createFloorSkirt } from './floor-skirt.mjs';

// The height within which cloth lies on the floor, in metres, and how often the
// nets are looked at, in a second. The seconds in which they come back to their cut.
const THICK = .006, RATE = 20, BACK = .4;
// The time of one small step of the nets.
const STEP = 1 / 120;
// How far from a leg a hand still lies on it, in metres, and how far it goes up at most to do so.
const ON = [.2, .26], RISE = .05, ASIDE = .12;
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

// `seat` is a box that the cloth rests on as well.
export function createFloorCloth(human, floorY, seat = null) {
  const { skeleton } = human, state = motionStates.get(human), worn = wornLevels.get(skeleton), panels = worn ? motionPanels(human).filter(({ mesh }) => mesh.isSkinnedMesh) : [], bone = name => skeleton.getBoneByName(name);
  const skirted = panels.some(({ kind }) => kind === 'skirt'), dressed = skirted || panels.some(({ kind }) => kind === 'tails');
  // What nets lie on: the skin and the shoes, and trousers. Between two moments and
  // under the hands they have to lie on what is drawn.
  const flesh = skirted ? /^(Human_skin|Garment_feet)$/ : /^(Human_skin|Garment_bottom|Garment_feet)$/, body = dressed ? limbs(human, flesh) : null, drawn = dressed ? limbs(human, flesh, true) : null;
  if (body && seat) body.seat = drawn.seat = seatBox(seat);
  const skirt = skirted ? createFloorSkirt(human, body, floorY, panels.some(({ kind, data }) => kind === 'tails' && !data.open)) : null, nets = dressed ? [...skirt ? [skirt] : [], ...createFloorCoats(human, body, floorY, skirt ? [skirt] : [])] : [], short = dressed ? worn.quietly(() => createShortTails(human, drawn, skinOf)) : null;
  const netted = new Set(nets.flatMap(({ meshes }) => [...meshes]));
  let kept = [], shots = [];
  function undo() {
    if (state?.floor === own) state.floor = null;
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
  // down to the floor and settles.
  function follow(pose, duration, down, rest = 0) {
    if (!nets.length) return;
    const count = Math.ceil(duration * RATE), step = duration / count;
    function go(t, seconds) {
      pose(t);
      human.root.updateMatrixWorld(true);
      body.next();
      const straight = upright(), steps = Math.max(1, Math.round(seconds / STEP));
      for (const net of nets) net.aim(straight);
      for (let n = 1; n <= steps; n++) {
        body.move(n / steps);
        for (const net of nets) net.step(seconds / steps, n / steps, n === 1);
      }
      for (const net of nets) net.fold();
    }
    const take = () => { const at = frame(); return nets.map(net => net.take(at)); };
    state?.floor?.undo();
    pose(duration);
    drapes.get(skeleton)?.lay();
    human.root.updateMatrixWorld(true);
    body.begin();
    for (const net of nets) net.begin();
    const stood = take();
    shots = Array(count + 1);
    if (down) for (let n = 0; n < .5 * RATE; n++) go(duration, 1 / RATE);
    if (!down) {
      for (let n = count; n > 0; n -= 2) go(Math.max(0, n - 2) * step, step);
      for (let n = 0; n < .7 * RATE; n++) go(0, step);
    }
    for (let n = 0; n <= count; n++) {
      const i = down ? count - n : n;
      if (n) go(i * step, step);
      shots[i] = take();
    }
    for (let n = 0; n < rest * RATE; n++) go(0, 1 / RATE);
    if (rest) shots[0] = take();
    nets.forEach((net, k) => net.slip(shots.map(shot => shot[k])));
    // Who stands has the cloth as it hangs in any other pose, and gets it back smoothly.
    for (let i = count; i > 0 && (count - i) * step < BACK; i--) shots[i] = nets.map((net, k) => net.mix(stood[k], shots[i][k], ease((count - i) * step / BACK, 0, 1)));
  }
  const between = at => { const now = at * (shots.length - 1), i = Math.min(shots.length - 2, Math.floor(now)); return [shots[i], shots[i + 1], now - i]; };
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

  const skin = human.lod[0].find(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin'), palms = nets.length && skin?.geometry.index ? ['l', 'r'].map(s => {
    const own = RegExp(`^(hand|thumb|index|middle|ring|pinky)_.*${s}$`), { index, attributes: { skinIndex } } = skin.geometry, all = [...new Set(index.array)].filter(i => own.test(skeleton.bones[skinIndex.getX(i)].name));
    return all.filter((_, n) => !(n % Math.max(1, Math.floor(all.length / 260))));
  }) : [];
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
        for (const net of [...nets].reverse()) above += net.pressed({ points, centre, to: way, share, most, above, legs: drawn });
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
    worn.quietly(() => {
      if (dressed) drawn.begin();
      if (nets.length && shots.length) {
        const moment = between(at), [a, b] = moment;
        spread(moment);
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
        nets.forEach((net, k) => net.wear(level, a[k], b[k], moment[2]));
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
        if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached' || !/^Garment_(?!feet)/.test(mesh.material.name) || netted.has(mesh)) continue;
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
  const own = { nets, lap, follow, wayOut, bed, lay, undo, dispose: undo };
  return own;
}
