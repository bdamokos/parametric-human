// What clothes on the floor lie on. The body is seven rods in flesh: across the
// hips, thighs, shins and feet. Round each, and over both of its ends, the posed
// skin, trousers and shoes give the radius.
import { Matrix4, Vector3 } from 'three';

const { abs, sqrt, min, max, floor, PI } = Math;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
// How near cloth lies when it hides the skin, and how far skin is drawn in to
// stay under it.
const NEAR = .013, IN = .05;

const LONG = 9, CAP = 3, ALONG = LONG + 2 * CAP + 1, ROUND = 16;
const RODS = [
  { from: 'thigh_r', to: 'thigh_l', reach: 1, of: /^(pelvis|spine_0[12])$/ },
  ...['l', 'r'].flatMap(s => [
    { leg: s, from: 'thigh_' + s, to: 'calf_' + s, reach: 1, of: RegExp(`^thigh(_half)?_${s}$`) },
    { leg: s, from: 'calf_' + s, to: 'foot_' + s, reach: 1, of: RegExp(`^calf(_half)?_${s}$`) },
    { from: 'foot_' + s, to: 'ball_' + s, reach: 1.35, of: RegExp(`^(foot|ball)_${s}$`) },
  ]),
];

// With `drawn` the clothes count as they lie in the pose, not as they were cut.
export function limbs(human, of = /^(Human_skin|Garment_feet)$/, drawn = false) {
  const { skeleton } = human, names = skeleton.bones.map(b => b.name), bone = name => skeleton.bones[names.indexOf(name)];
  const rodOf = Int8Array.from(names, name => RODS.findIndex(({ of }) => of.test(name)));
  const rods = RODS.map(rod => ({ ...rod, a: bone(rod.from), b: bone(rod.to), side: -1, radius: new Float32Array(ALONG * ROUND), before: new Float32Array(ALONG * ROUND), now: new Float32Array(ALONG * ROUND),
    // Origin, length and three axes at the last pose, this one, and the step before and at hand.
    was: new Float64Array(13), is: new Float64Array(13), last: new Float64Array(13), here: new Float64Array(13), carry: new Float64Array(12), far: 0, most: 0 }));
  for (const rod of rods) rod.above = rod.leg && rods.find(({ leg, to }) => leg && to === rod.from);
  const lids = { l: new Float32Array(ALONG * ROUND), r: new Float32Array(ALONG * ROUND) };
  const palette = new Float32Array(16 * names.length), joint = new Matrix4();
  // Points of the skin, as whole as it was before clothes hid it, and of the shoes.
  const skins = [];
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || !of.test(mesh.material.name)) continue;
    const { geometry, morphTargetInfluences: shares } = mesh, { skinIndex, skinWeight } = geometry.attributes, from = geometry.userData.fullPosition ?? geometry.attributes.position, targets = geometry.morphAttributes.position ?? [];
    const own = rods.map(() => []);
    for (let i = 0; i < from.count; i++) {
      let most = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
      const rod = rodOf[skinIndex.getComponent(i, most)];
      if (rod < 0) continue;
      const p = [0, 0, 0];
      targets.forEach((target, t) => { if (shares?.[t]) for (let a = 0; a < 3; a++) p[a] += shares[t] * (target.getComponent(i, a) - (geometry.morphTargetsRelative ? 0 : from.getComponent(i, a))); });
      own[rod].push([p, i, [0, 1, 2, 3].map(k => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)])]);
    }
    own.forEach((list, rod) => { if (list.length) skins.push({ mesh, rod: rods[rod], count: list.length, ids: list.map(([, i]) => i), spots: new Float32Array(2 * list.length), shaped: Float32Array.from(list.flatMap(([p]) => p)), p: Float32Array.from(list.flatMap(([p, i]) => p.map((v, a) => v + from.getComponent(i, a)))), joints: Uint16Array.from(list.flatMap(([, , j]) => j.map(([i]) => 16 * i))), weights: Float32Array.from(list.flatMap(([, , j]) => j.map(([, w]) => w))) }); });
  }
  const o = new Vector3(), e = new Vector3(), x = new Vector3(), z = new Vector3();
  function measure() {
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
    for (const { mesh, rod: { is, now, above }, count, ids, spots, shaped, p, joints, weights } of skins) {
      const { attributes: { position }, userData: { fullPosition = position } } = mesh.geometry, skin = mesh.material.name === 'Human_skin';
      // The skin swells round a bent knee.
      if (skin || drawn) { const { array } = skin ? fullPosition : position; for (let i = 0; i < count; i++) for (let k = 3 * ids[i], a = 0; a < 3; a++) p[3 * i + a] = array[k + a] + (skin ? shaped[3 * i + a] : 0); }
      skeleton.bones.forEach((b, i) => joint.multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix).toArray(palette, 16 * i));
      for (let i = 0; i < count; i++) {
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
    for (const rod of rods) { if (rod.above) lids[rod.leg].forEach((r, k) => { rod.above.now[k] ||= r; }); }
    for (const rod of rods) { fill(rod.now); rod.most = rod.now.reduce((m, r) => max(m, r), 0); }
  }
  // A cell without a vertex takes the mean of its neighbours. Where no skin is
  // at all, as between hip and trunk, there is nothing to lie on.
  const copy = new Float32Array(ALONG * ROUND);
  function fill(now) {
    for (let pass = 0; pass < 3; pass++) {
      copy.set(now);
      for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) {
        const k = s * ROUND + f;
        if (copy[k]) continue;
        let sum = 0, count = 0;
        for (const r of [copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND], s ? copy[k - ROUND] : 0, s < ALONG - 1 ? copy[k + ROUND] : 0]) if (r) { sum += r; count++; }
        if (count > 1) now[k] = sum / count;
      }
    }
  }
  // The skin of thighs and shins with cloth right over it, a little way in from
  // the hem. It is not drawn there, and shows wherever the cloth has left it.
  const lies = new Float32Array(ALONG * ROUND), legs = skins.filter(({ mesh, rod }) => rod.leg && mesh.material.name === 'Human_skin'), bared = legs.flatMap(({ ids }) => ids), top = legs.flatMap(({ ids, rod }) => ids.map(() => rod.from.startsWith('thigh')));
  function cover(p, last, marks, m, outside) {
    for (const { rod: { is, now, far, from }, count, spots } of legs) {
      lies.fill(0);
      for (let k = 0; k < last; k += 3) {
        const X = p[k] - is[0], Y = p[k + 1] - is[1], Z = p[k + 2] - is[2], t = clamp(X * is[4] + Y * is[5] + Z * is[6], 0, is[3]);
        if ((X - t * is[4]) ** 2 + (Y - t * is[5]) ** 2 + (Z - t * is[6]) ** 2 > (far + NEAR) ** 2) continue;
        const away = locate(is, X, Y, Z), s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f), a = spot.s - s, b = spot.f - f, c = s * ROUND + f % ROUND, d = s * ROUND + (f + 1) % ROUND;
        // Cloth caught in a bent knee covers nothing either.
        const skin = now[a < .5 ? c : c + ROUND];
        if (away > skin + NEAR || away < skin - .012) continue;
        // The cells get smaller towards the tip of a knee.
        const tip = max(0, CAP - spot.s, spot.s - CAP - LONG) / CAP, w = tip ? 1.7 / max(.15, Math.cos(tip * PI / 2)) : 1;
        lies[c] += w * (1 - a) * (1 - b); lies[d] += w * (1 - a) * b; lies[c + ROUND] += w * a * (1 - b); lies[d + ROUND] += w * a * b;
      }
      // A cell between two such cells has cloth over it as well.
      for (let k = 0; k < lies.length; k++) copy[k] = min(1, 1.6 * lies[k]);
      for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) {
        const k = s * ROUND + f, round = min(copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND]), along = s && s < ALONG - 1 ? min(copy[k - ROUND], copy[k + ROUND]) : 0;
        lies[k] = max(copy[k], round, along);
      }
      // Towards the edge of the cloth one can look in under it, so skin is drawn there.
      copy.set(lies);
      for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) lies[s * ROUND + f] = min(copy[s * ROUND + f], copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND], copy[max(0, s - 1) * ROUND + f], copy[min(ALONG - 1, s + 1) * ROUND + f]);
      for (let i = 0; i < count; i++, m++) {
        const S = spots[2 * i], F = spots[2 * i + 1], s = min(ALONG - 2, floor(S)), f = floor(F), a = S - s, b = F - f, c = s * ROUND + f % ROUND, d = s * ROUND + (f + 1) % ROUND;
        // The top of a thigh swells through the waist when it is raised. There it is
        // drawn in under the cloth, so that who looks in under the hem sees a whole
        // leg. Only next to the hip it is left out.
        const upper = from.startsWith('thigh') && S < CAP + 8;
        let deep = 0;
        if (upper) {
          const turn = F / ROUND * 2 * PI, x = Math.cos(turn), z = Math.sin(turn), reach = (1 - a) * ((1 - b) * now[c] + b * now[d]) + a * ((1 - b) * now[c + ROUND] + b * now[d + ROUND]), tip = max(0, CAP - S) / CAP * PI / 2, t = tip ? 0 : (S - CAP) / LONG * is[3];
          const [X, Y, Z] = [0, 1, 2].map(e => Math.cos(tip) * (x * is[7 + e] + z * is[10 + e]) - (tip ? Math.sin(tip) * is[4 + e] : 0));
          deep = outside(is[0] + t * is[4] + reach * X, is[1] + t * is[5] + reach * Y, is[2] + t * is[6] + reach * Z, X, Y, Z);
        }
        marks[m + bared.length] = min(deep, IN);
        marks[m] = deep > IN || upper && S < CAP + 2 ? 1 : upper && S < CAP + 7 ? 0 : (1 - a) * ((1 - b) * lies[c] + b * lies[d]) + a * ((1 - b) * lies[c + ROUND] + b * lies[d + ROUND]);
      }
    }
  }
  const mixed = (out, a, b, u) => { for (let k = 0; k < out.length; k++) out[k] = a[k] + (b[k] - a[k]) * u; };
  // The radius of the flesh in the direction of a point.
  function skin(is, radius, { x, y, z }) {
    locate(is, x - is[0], y - is[1], z - is[2]);
    const s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f) % ROUND, g = (f + 1) % ROUND, a = spot.s - s, b = spot.f - floor(spot.f), c = s * ROUND;
    return (1 - a) * ((1 - b) * radius[c + f] + b * radius[c + g]) + a * ((1 - b) * radius[c + ROUND + f] + b * radius[c + ROUND + g]);
  }
  // What of the body a point is in, or nearer to than `room`: how deep, and the
  // way out. In the pose at hand or, when it is `still`, in the last one. The
  // answers are good until the next question.
  const met = [];
  function against(x, y, z, room, still = false) {
    let hits = 0;
    for (const rod of rods) {
      const here = still ? rod.is : rod.here, X = x - here[0], Y = y - here[1], Z = z - here[2];
      const t = clamp(X * here[4] + Y * here[5] + Z * here[6], 0, here[3]), dx = X - t * here[4], dy = Y - t * here[5], dz = Z - t * here[6];
      if (dx * dx + dy * dy + dz * dz > ((still ? rod.most : rod.far) + room) ** 2) continue;
      const radius = still ? rod.now : rod.radius, r = locate(here, X, Y, Z), s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f) % ROUND, g = (f + 1) % ROUND, a = spot.s - s, b = spot.f - floor(spot.f), c = s * ROUND;
      const skin = (1 - a) * ((1 - b) * radius[c + f] + b * radius[c + g]) + a * ((1 - b) * radius[c + ROUND + f] + b * radius[c + ROUND + g]);
      const depth = skin + room + (spot.s < CAP || spot.s > CAP + LONG ? .005 : 0) - r;
      if (skin < .01 || depth <= 0) continue;
      const hit = met[hits++] ??= {};
      hit.x = spot.x; hit.y = spot.y; hit.z = spot.z; hit.depth = depth; hit.carry = rod.carry; hit.leg = rod.leg; hit.rod = rod;
    }
    // Cloth that a bent knee closes on is not held there, it slips out.
    for (let h = 0; h < hits; h++) {
      const a = met[h];
      a.shut = false;
      for (let g = 0; g < hits; g++) { const b = met[g]; if (b.leg && b.leg === a.leg && a.x * b.x + a.y * b.y + a.z * b.z < -.35) a.shut = true; }
    }
    met.count = hits;
    return met;
  }
  return { rods, cover, bared, top, skin, against,
    begin() { measure(); for (const rod of rods) { rod.was.set(rod.is); rod.here.set(rod.is); rod.before.set(rod.now); rod.far = rod.now.reduce((m, r) => max(m, r), 0); } },
    next() { for (const rod of rods) { rod.was.set(rod.is); rod.before.set(rod.now); } measure(); },
    // Part of the way from the last pose to this one, and how that carries what lies on it.
    move(u) {
      for (const rod of rods) {
        const { last, here, carry } = rod;
        last.set(here); mixed(here, rod.was, rod.is, u); mixed(rod.radius, rod.before, rod.now, u);
        e.fromArray(here, 4).normalize(); x.fromArray(here, 7).addScaledVector(e, -x.dot(e)).normalize(); z.crossVectors(x, e);
        e.toArray(here, 4); x.toArray(here, 7); z.toArray(here, 10);
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) carry[3 * a + b] = here[4 + a] * last[4 + b] + here[7 + a] * last[7 + b] + here[10 + a] * last[10 + b];
        for (let a = 0; a < 3; a++) carry[9 + a] = here[a] - carry[3 * a] * last[0] - carry[3 * a + 1] * last[1] - carry[3 * a + 2] * last[2];
        rod.far = rod.radius.reduce((m, r) => max(m, r), 0);
      }
    } };
}

// A polynomial for atan2, good to a tenth of a degree and quick.
function angle(y, x) {
  const a = abs(x), b = abs(y), t = min(a, b) / (max(a, b) + 1e-30), q = t * t, r = ((-.0464964749 * q + .15931422) * q - .327622764) * q * t + t, s = b > a ? PI / 2 - r : r;
  return y < 0 ? (x < 0 ? s - PI : -s) : x < 0 ? PI - s : s;
}
// Where a point is on a rod: distance from it, the direction away from it, the
// cell along it and the one round it.
const spot = { s: 0, f: 0, x: 0, y: 0, z: 0 };
function locate(rod, X, Y, Z) {
  const t = X * rod[4] + Y * rod[5] + Z * rod[6], c = clamp(t, 0, rod[3]), x = X - c * rod[4], y = Y - c * rod[5], z = Z - c * rod[6], r = sqrt(x * x + y * y + z * z) + 1e-9;
  const over = t - c, side = over && sqrt(max(0, r * r - over * over));
  spot.s = CAP + LONG * c / rod[3] + (over ? CAP * angle(over, side) / (PI / 2) : 0);
  spot.f = (angle(X * rod[10] + Y * rod[11] + Z * rod[12], X * rod[7] + Y * rod[8] + Z * rod[9]) / (2 * PI) + 1) % 1 * ROUND;
  spot.x = x / r; spot.y = y / r; spot.z = z / r;
  return r;
}
