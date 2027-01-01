// What clothes on the floor lie on. The body is seven rods in flesh: across the
// hips, thighs, shins and feet. Round each, and over both of its ends, the posed
// skin, trousers and shoes give the radius. What follows from that is in cloth-net.mjs.
import { Matrix4, Vector3 } from 'three';
import { ALONG, CAP, LONG, ROUND, bodyOf, locate, spot } from '../shared/cloth-net.mjs';
import { finish } from '../shared/pose-grid.mjs';

const { abs, max, min, floor } = Math;
// How many points are looked at in one short step.
const MANY = 1024;
const RODS = [
  { from: 'thigh_r', to: 'thigh_l', reach: 1, of: /^(pelvis|spine_0[12])$/ },
  ...['l', 'r'].flatMap(s => [
    { leg: s, from: 'thigh_' + s, to: 'calf_' + s, reach: 1, of: RegExp(`^thigh(_half)?_${s}$`) },
    { leg: s, from: 'calf_' + s, to: 'foot_' + s, reach: 1, of: RegExp(`^calf(_half)?_${s}$`) },
    { from: 'foot_' + s, to: 'ball_' + s, reach: 1.35, of: RegExp(`^(foot|ball)_${s}$`) },
  ]),
];

// With `drawn` the clothes count as they lie in the pose, not as they were cut. In short steps.
export function* limbs(human, of = /^(Human_skin|Garment_feet)$/, drawn = false, seat = null) {
  const { skeleton } = human, names = skeleton.bones.map(b => b.name), bone = name => skeleton.bones[names.indexOf(name)];
  const rodOf = Int8Array.from(names, name => RODS.findIndex(({ of }) => of.test(name)));
  const core = bodyOf(RODS.map(({ leg, from }) => ({ leg, from })), seat), { rods } = core;
  RODS.forEach(({ from, to, reach }, k) => Object.assign(rods[k], { reach, a: bone(from), b: bone(to), side: -1 }));
  // The thigh over each shin.
  RODS.forEach(({ leg, from }, k) => { rods[k].above = leg && rods[RODS.findIndex(rod => rod.leg && rod.to === from)]; });
  const lids = { l: new Float32Array(ALONG * ROUND), r: new Float32Array(ALONG * ROUND) };
  const palette = new Float32Array(16 * names.length), joint = new Matrix4();
  // Points of the skin, as whole as it was before clothes hid it, and of the shoes.
  const skins = [];
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || !of.test(mesh.material.name)) continue;
    const { geometry, morphTargetInfluences: shares } = mesh, { skinIndex, skinWeight } = geometry.attributes, from = geometry.userData.fullPosition ?? geometry.attributes.position, targets = geometry.morphAttributes.position ?? [];
    const own = rods.map(() => []);
    const sort = i => {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      const rod = rodOf[skinIndex.getComponent(i, most)];
      if (rod < 0) return;
      const p = [0, 0, 0];
      targets.forEach((target, t) => { if (shares?.[t]) for (let a = 0; a < 3; a++) p[a] += shares[t] * (target.getComponent(i, a) - (geometry.morphTargetsRelative ? 0 : from.getComponent(i, a))); });
      own[rod].push([p, i, [0, 1, 2, 3].map(k => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)])]);
    };
    for (let i = 0; i < from.count; i++) {
      if (i && i % MANY === 0) yield;
      sort(i);
    }
    for (const [rod, list] of own.entries()) if (list.length) {
      yield;
      skins.push({ mesh, rod: rods[rod], count: list.length, ids: list.map(([, i]) => i), spots: new Float32Array(2 * list.length), shaped: Float32Array.from(list.flatMap(([p]) => p)), p: Float32Array.from(list.flatMap(([p, i]) => p.map((v, a) => v + from.getComponent(i, a)))), joints: Uint16Array.from(list.flatMap(([, , j]) => j.map(([i]) => 16 * i))), weights: Float32Array.from(list.flatMap(([, , j]) => j.map(([, w]) => w))) });
    }
  }
  const o = new Vector3(), e = new Vector3(), x = new Vector3(), z = new Vector3();
  // The end of a rod, each ring where no skin is as thick as the one before.
  function closed(now) {
    for (let k = (CAP + LONG) * ROUND; k < now.length - ROUND; k++) now[k + ROUND] ||= now[k];
    return now;
  }
  // What the points of a skin from one to another give the rods.
  function round({ rod: { is, now, above }, spots, p, joints, weights }, from, to) {
    for (let i = from; i < to; i++) {
      const px = p[3 * i], py = p[3 * i + 1], pz = p[3 * i + 2];
      let X = -is[0], Y = -is[1], Z = -is[2];
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        const w = weights[k], m = joints[k];
        if (!w) continue;
        X += w * (palette[m] * px + palette[m + 4] * py + palette[m + 8] * pz + palette[m + 12]);
        Y += w * (palette[m + 1] * px + palette[m + 5] * py + palette[m + 9] * pz + palette[m + 13]);
        Z += w * (palette[m + 2] * px + palette[m + 6] * py + palette[m + 10] * pz + palette[m + 14]);
      }
      const r = locate(is, X, Y, Z);
      // The cells on both sides of it, unless it is right in one, so that nothing sticks out between them.
      for (let s = floor(spot.s + .3), S = min(ALONG - 1, floor(spot.s + .7)); s <= S; s++) for (let f = floor(spot.f + .3), F = floor(spot.f + .7); f <= F; f++) {
        const cell = s * ROUND + f % ROUND;
        if (r > now[cell]) now[cell] = r;
      }
      spots[2 * i] = spot.s; spots[2 * i + 1] = spot.f;
      // The kneecap sinks in between thigh and shin as the knee bends, and leaves the end of the
      // thigh to the skin of the shin. Cloth would catch in that hole on its way over the knee.
      if (!above || spot.s > CAP + 1.5) continue;
      const far = locate(above.is, X + is[0] - above.is[0], Y + is[1] - above.is[1], Z + is[2] - above.is[2]);
      if (spot.s < CAP + LONG + .5) continue;
      for (let s = floor(spot.s + .3), S = min(ALONG - 1, floor(spot.s + .7)); s <= S; s++) for (let f = floor(spot.f + .3), F = floor(spot.f + .7); f <= F; f++) lids[above.leg][s * ROUND + f % ROUND] = max(lids[above.leg][s * ROUND + f % ROUND], far);
    }
  }
  function* measuring() {
    lids.l.fill(0); lids.r.fill(0);
    for (const rod of rods) {
      const { is } = rod;
      o.setFromMatrixPosition(rod.a.matrixWorld); e.setFromMatrixPosition(rod.b.matrixWorld).sub(o);
      const length = e.length() * rod.reach;
      e.normalize();
      if (rod.side < 0) rod.side = [0, 1, 2].reduce((best, c) => abs(x.setFromMatrixColumn(rod.a.matrixWorld, c).normalize().dot(e)) < abs(z.setFromMatrixColumn(rod.a.matrixWorld, best).normalize().dot(e)) ? c : best, 0);
      x.setFromMatrixColumn(rod.a.matrixWorld, rod.side).addScaledVector(e, -x.dot(e)).normalize(); z.crossVectors(x, e);
      is.set([o.x, o.y, o.z, length, e.x, e.y, e.z, x.x, x.y, x.z, z.x, z.y, z.z]);
      rod.now.fill(0);
    }
    for (const skin of skins) {
      yield;
      const { mesh, count, ids, shaped, p } = skin, { attributes: { position }, userData: { fullPosition = position } } = mesh.geometry, bare = mesh.material.name === 'Human_skin';
      // The skin swells round a bent knee.
      if (bare || drawn) { const { array } = bare ? fullPosition : position; for (let i = 0; i < count; i++) for (let k = 3 * ids[i], a = 0; a < 3; a++) p[3 * i + a] = array[k + a] + (bare ? shaped[3 * i + a] : 0); }
      skeleton.bones.forEach((b, i) => joint.multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix).toArray(palette, 16 * i));
      for (let i = 0; i < count; i += MANY) { if (i) yield; round(skin, i, min(count, i + MANY)); }
    }
    // Where the end of the thigh itself is rounder than that skin, it is as round as there.
    for (const { leg, above } of rods) if (above) {
      const round = closed(above.now.slice());
      lids[leg].forEach((r, k) => { above.now[k] ||= min(r, round[k] || r); });
    }
    core.filled();
    for (const { above } of rods) if (above) closed(above.now);
  }
  const measure = () => finish(measuring());
  // The skin of thighs and shins, which cloth may hide.
  const legs = skins.filter(({ mesh, rod }) => rod.leg && mesh.material.name === 'Human_skin'), bared = legs.flatMap(({ ids }) => ids), top = legs.flatMap(({ ids, rod }) => ids.map(() => rod.from.startsWith('thigh')));
  core.skins.push(...legs);
  return { ...core, core, bared, top, measure, measuring, begin() { measure(); core.begin(); },
    // The same body as plain data.
    data: () => ({ rods: rods.map(({ leg, from }) => ({ leg, from })), skins: legs.map(({ rod, count }) => ({ rod: rods.indexOf(rod), count })) }) };
}
