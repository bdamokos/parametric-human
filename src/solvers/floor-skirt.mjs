// Skirts on the floor. Legs that open sideways, fold under or kneel leave the
// lap that seated skirts are solved for, so here the cloth itself is moved: a
// coarse net of the skirt, sewn to the waist, falls over the posed legs on to
// the floor. The drawn cloth rides on that net with its own pleats and hems.
import { BufferAttribute, Matrix4, Vector3 } from 'three';
import { asCut, motionPanels, wornLevels } from '../shared/cloth.mjs';
import { weightOf } from '../shared/gravity.mjs';
import { upload } from '../shared/upload.mjs';

const { abs, sqrt, min, max, exp, floor, ceil, PI } = Math;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x, ease = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The net: threads round the skirt, metres between its rows, and where it starts below the waist.
const AROUND = 96, ROW = .02, TOP = .066;
// Room between the skin and the net, and between the net and the floor, in metres.
const ROOM = .008, OVER = .004;
// The time of one small step, and how often the threads are pulled straight in it.
const STEP = 1 / 120, PULLS = 8, DRAG = 5;
// How near cloth lies when it hides the skin.
const NEAR = .013;
// How much of its hold on the waistband a thigh gives up.
const LETS = .85;
// Room between the cloth and a hand that passes, and how near cloth counts for it.
const AIR = .006, BESIDE = .14;
// How far the joints of a hand lie over the cloth that it presses down.
const UNDER = .016;
// The pull of the hands that arrange the skirt, in m/s², and friction.
const SWEEP = 14, LEG_GRIP = .1, FLOOR_GRIP = .35;

// ---- The net and how the drawn cloth hangs on it

// Each node is a plane fitted to the cloth round it, so the net runs through
// the middle of pleats and folds and still ends right at the hem.
function weave(cloth, rows, u, v) {
  const near = Array.from({ length: (rows + 1) * AROUND }, () => []);
  for (let n = 0; n < cloth.length; n++) for (let j = max(0, ceil(v[n] - 2)); j <= min(rows, v[n] + 2); j++) for (let i = ceil(u[n] - 2); i <= u[n] + 2; i++) {
    const x = u[n] - i, y = v[n] - j;
    near[j * AROUND + (i + AROUND) % AROUND].push([n, x, y, exp(-(x * x + y * y))]);
  }
  const start = new Uint32Array(near.length + 1), ids = [], weights = [];
  near.forEach((found, k) => {
    let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0;
    for (const [, x, y, w] of found) { a += w; b += w * x; c += w * y; d += w * x * x; e += w * x * y; f += w * y * y; }
    d += 1e-6 * a; f += 1e-6 * a;
    // First row of the inverse of the normal matrix: the value at the node itself.
    const p = d * f - e * e, q = c * e - b * f, r = b * e - c * d, det = a * p + b * q + c * r;
    for (const [n, x, y, w] of found) { ids.push(n); weights.push(w * (p + q * x + r * y) / det); }
    start[k + 1] = ids.length;
  });
  return { start, ids: Uint32Array.from(ids), weights: Float32Array.from(weights) };
}

function gather({ start, ids, weights }, from, out) {
  for (let k = 0; k + 1 < start.length; k++) {
    let x = 0, y = 0, z = 0;
    for (let m = start[k]; m < start[k + 1]; m++) {
      const w = weights[m], n = 3 * ids[m];
      x += w * from[n]; y += w * from[n + 1]; z += w * from[n + 2];
    }
    out[3 * k] = x; out[3 * k + 1] = y; out[3 * k + 2] = z;
  }
  return out;
}

// A smooth surface through the net, with a border so that no lookup has to turn
// round the back or stop at the hem. `out` and `down` are its directions.
const WIDE = AROUND + 3;
function surface(rows) {
  const size = WIDE * (rows + 3), p = new Float32Array(3 * size), out = new Float32Array(3 * size), down = new Float32Array(3 * size);
  function border(list) {
    for (let j = 1; j <= rows + 1; j++) {
      const from = 3 * j * WIDE;
      list.copyWithin(from, from + 3 * AROUND, from + 3 * AROUND + 3);
      list.copyWithin(from + 3 * AROUND + 3, from + 3, from + 9);
    }
  }
  return { p, out, down, fit(nodes, stride = 3) {
    for (let j = 0; j <= rows; j++) for (let i = 0; i < AROUND; i++) {
      const k = 3 * ((j + 1) * WIDE + i + 1), n = stride * (j * AROUND + i);
      p[k] = nodes[n]; p[k + 1] = nodes[n + 1]; p[k + 2] = nodes[n + 2];
    }
    border(p);
    const row = 3 * WIDE, last = (rows + 1) * row;
    for (let k = 0; k < row; k++) {
      p[k] = 2 * p[k + row] - p[k + 2 * row];
      p[last + row + k] = 2 * p[last + k] - p[last - row + k];
    }
    for (let j = 1; j <= rows + 1; j++) for (let i = 1; i <= AROUND; i++) {
      const k = 3 * (j * WIDE + i);
      const dx = p[k + row] - p[k - row], dy = p[k + row + 1] - p[k - row + 1], dz = p[k + row + 2] - p[k - row + 2];
      const ax = p[k + 3] - p[k - 3], ay = p[k + 4] - p[k - 2], az = p[k + 5] - p[k - 1];
      const x = dy * az - dz * ay, y = dz * ax - dx * az, z = dx * ay - dy * ax, r = 1 / (sqrt(x * x + y * y + z * z) + 1e-9), s = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
      out[k] = r * x; out[k + 1] = r * y; out[k + 2] = r * z;
      down[k] = s * dx; down[k + 1] = s * dy; down[k + 2] = s * dz;
    }
    border(out); border(down);
  } };
}

// One drawn mesh of the skirt: where on the net each vertex lies, and how far off it.
const at = new Float64Array(12);
function rider(mesh, { cloth, fit }, rows, down, rest, scale) {
  const count = cloth.length, base = new Uint32Array(count), taps = new Float32Array(8 * count), offset = new Float32Array(3 * count), normals = new Float32Array(3 * count), own = new Float32Array(count);
  const ids = Uint32Array.from(cloth, ({ id }) => id), full = asCut(mesh) ?? mesh.geometry.attributes.position.array;
  // Place and axes of the surface under a vertex.
  function under({ p, out, down }, n) {
    const b = base[n], t = 8 * n;
    let x = 0, y = 0, z = 0;
    for (let r = 0, k = 3 * b; r < 4; r++, k += 3 * WIDE) {
      const v = taps[t + 4 + r], a = v * taps[t], c = v * taps[t + 1], d = v * taps[t + 2], e = v * taps[t + 3];
      x += a * p[k] + c * p[k + 3] + d * p[k + 6] + e * p[k + 9];
      y += a * p[k + 1] + c * p[k + 4] + d * p[k + 7] + e * p[k + 10];
      z += a * p[k + 2] + c * p[k + 5] + d * p[k + 8] + e * p[k + 11];
    }
    const k = 3 * (b + WIDE + 1), q = k + 3 * WIDE, fu = share[2 * n], fv = share[2 * n + 1], a = (1 - fu) * (1 - fv), c = fu * (1 - fv), d = (1 - fu) * fv, e = fu * fv;
    let nx = a * out[k] + c * out[k + 3] + d * out[q] + e * out[q + 3], ny = a * out[k + 1] + c * out[k + 4] + d * out[q + 1] + e * out[q + 4], nz = a * out[k + 2] + c * out[k + 5] + d * out[q + 2] + e * out[q + 5];
    let dx = a * down[k] + c * down[k + 3] + d * down[q] + e * down[q + 3], dy = a * down[k + 1] + c * down[k + 4] + d * down[q + 1] + e * down[q + 4], dz = a * down[k + 2] + c * down[k + 5] + d * down[q + 2] + e * down[q + 5];
    let r = 1 / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-9);
    nx *= r; ny *= r; nz *= r;
    const along = dx * nx + dy * ny + dz * nz;
    dx -= along * nx; dy -= along * ny; dz -= along * nz;
    r = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
    dx *= r; dy *= r; dz *= r;
    at[0] = x; at[1] = y; at[2] = z;
    at[3] = ny * dz - nz * dy; at[4] = nz * dx - nx * dz; at[5] = nx * dy - ny * dx;
    at[6] = dx; at[7] = dy; at[8] = dz; at[9] = nx; at[10] = ny; at[11] = nz;
  }
  const share = new Float32Array(2 * count), spline = (f, o) => { const g = 1 - f; taps[o] = g * g * g / 6; taps[o + 1] = (3 * f * f * f - 6 * f * f + 4) / 6; taps[o + 2] = (3 * g * g * g - 6 * g * g + 4) / 6; taps[o + 3] = f * f * f / 6; };
  // Normals of the cloth laid out in the frame that the pattern is drawn in.
  const flat = new Float32Array(full.length), light = new Float32Array(full.length), { index } = mesh.geometry;
  for (let i = 0; i < full.length; i += 3) { flat[i] = full[i]; flat[i + 1] = full[i + 1] - fit.belt; flat[i + 2] = full[i + 2] - fit.hip.z; }
  for (const { id, x, d, z } of cloth) { flat[3 * id] = x; flat[3 * id + 1] = -d; flat[3 * id + 2] = z; }
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    a.fromArray(flat, 3 * tri[0]); b.fromArray(flat, 3 * tri[1]).sub(a); c.fromArray(flat, 3 * tri[2]).sub(a); b.cross(c);
    for (const i of tri) { light[3 * i] += b.x; light[3 * i + 1] += b.y; light[3 * i + 2] += b.z; }
  }
  cloth.forEach((stitch, n) => {
    const u = net(stitch.a), v = down(stitch.a, stitch.d), i = min(AROUND - 1, floor(u)), j = min(rows - 1, floor(v));
    base[n] = j * WIDE + i;
    spline(u - i, 8 * n); spline(v - j, 8 * n + 4);
    share[2 * n] = u - i; share[2 * n + 1] = v - j;
    own[n] = ease(stitch.d, TOP, max(TOP + .03, fit.yoke - .012));
    under(rest, n);
    a.set(stitch.x - at[0], -stitch.d - at[1], stitch.z - at[2]);
    b.fromArray(light, 3 * stitch.id).normalize();
    for (let e = 0; e < 3; e++) {
      offset[3 * n + e] = scale * (a.x * at[3 + 3 * e] + a.y * at[4 + 3 * e] + a.z * at[5 + 3 * e]);
      normals[3 * n + e] = b.x * at[3 + 3 * e] + b.y * at[4 + 3 * e] + b.z * at[5 + 3 * e];
    }
  });
  for (let i = 0; i < light.length; i += 3) a.fromArray(light, i).normalize().toArray(light, i);
  return { mesh, light, ids, count, base, share, own, offset, normals, under, copy: {} };
}
// Angle round the skirt in threads, from the middle of the back.
const net = a => { const u = (a / (2 * PI) + .5) * AROUND % AROUND; return u < 0 ? u + AROUND : u; };

// ---- What the cloth lies on

// The body is seven rods in flesh: across the hips, thighs, shins and feet. Round
// each, and over both of its ends, the posed skin and the shoes give the radius.
const LONG = 9, CAP = 3, ALONG = LONG + 2 * CAP + 1, ROUND = 16;
const RODS = [
  { from: 'thigh_r', to: 'thigh_l', reach: 1, of: /^(pelvis|spine_0[12])$/ },
  ...['l', 'r'].flatMap(s => [
    { leg: s, from: 'thigh_' + s, to: 'calf_' + s, reach: 1, of: RegExp(`^thigh(_half)?_${s}$`) },
    { leg: s, from: 'calf_' + s, to: 'foot_' + s, reach: 1, of: RegExp(`^calf(_half)?_${s}$`) },
    { from: 'foot_' + s, to: 'ball_' + s, reach: 1.35, of: RegExp(`^(foot|ball)_${s}$`) },
  ]),
];

export function limbs(human, of = /^(Human_skin|Garment_feet)$/) {
  const { skeleton } = human, names = skeleton.bones.map(b => b.name), bone = name => skeleton.bones[names.indexOf(name)];
  const rodOf = Int8Array.from(names, name => RODS.findIndex(({ of }) => of.test(name)));
  const rods = RODS.map(rod => ({ ...rod, a: bone(rod.from), b: bone(rod.to), side: -1, radius: new Float32Array(ALONG * ROUND), before: new Float32Array(ALONG * ROUND), now: new Float32Array(ALONG * ROUND),
    // Origin, length and three axes at the last pose, this one, and the step before and at hand.
    was: new Float64Array(13), is: new Float64Array(13), last: new Float64Array(13), here: new Float64Array(13), carry: new Float64Array(12), far: 0 }));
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
      const p = [from.getX(i), from.getY(i), from.getZ(i)];
      targets.forEach((target, t) => { if (shares?.[t]) for (let a = 0; a < 3; a++) p[a] += shares[t] * (target.getComponent(i, a) - (geometry.morphTargetsRelative ? 0 : from.getComponent(i, a))); });
      own[rod].push([p, i, [0, 1, 2, 3].map(k => [skinIndex.getComponent(i, k), skinWeight.getComponent(i, k)])]);
    }
    own.forEach((list, rod) => { if (list.length) skins.push({ mesh, rod: rods[rod], count: list.length, ids: list.map(([, i]) => i), spots: new Float32Array(2 * list.length), p: Float32Array.from(list.flatMap(([p]) => p)), joints: Uint16Array.from(list.flatMap(([, , j]) => j.map(([i]) => 16 * i))), weights: Float32Array.from(list.flatMap(([, , j]) => j.map(([, w]) => w))) }); });
  }
  const o = new Vector3(), e = new Vector3(), x = new Vector3(), z = new Vector3();
  function measure() {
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
    for (const { mesh, rod: { is, now }, count, spots, p, joints, weights } of skins) {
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
      }
    }
    for (const rod of rods) fill(rod.now);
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
  const lies = new Float32Array(ALONG * ROUND), legs = skins.filter(({ mesh, rod }) => rod.leg && mesh.material.name === 'Human_skin'), bared = legs.flatMap(({ ids }) => ids);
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
        // The top of a thigh swells through the waist when it is raised, and stays hidden there.
        let out = false;
        if (from.startsWith('thigh') && S < CAP + 8) {
          const turn = F / ROUND * 2 * PI, x = Math.cos(turn), z = Math.sin(turn), reach = (1 - a) * ((1 - b) * now[c] + b * now[d]) + a * ((1 - b) * now[c + ROUND] + b * now[d + ROUND]), tip = max(0, CAP - S) / CAP * PI / 2, r = Math.cos(tip) * reach, t = tip ? -Math.sin(tip) * reach : (S - CAP) / LONG * is[3];
          out = outside(is[5] > .3, is[0] + t * is[4] + r * (x * is[7] + z * is[10]), is[1] + t * is[5] + r * (x * is[8] + z * is[11]), is[2] + t * is[6] + r * (x * is[9] + z * is[12]));
        }
        marks[m] = out ? 1 : (1 - a) * ((1 - b) * lies[c] + b * lies[d]) + a * ((1 - b) * lies[c + ROUND] + b * lies[d + ROUND]);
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
  return { rods, cover, bared, skin,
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

// ---- The skirt

export function createFloorSkirt(human, floorY) {
  const { skeleton } = human, worn = wornLevels.get(skeleton), scale = skeleton.getBoneByName('pelvis').getWorldScale(new Vector3()).y, panels = motionPanels(human).filter(({ kind, mesh }) => kind === 'skirt' && mesh.isSkinnedMesh);
  if (!panels.length || !worn) return null;
  const levelOf = ({ mesh }) => human.lod.findIndex(list => list.includes(mesh)), main = panels.find(p => levelOf(p) === 0) ?? panels[0];
  const { cloth, fit, flare = 0 } = main.data, narrow = 1 - ease(flare, .02, .09), length = fit.length, rows = ceil((length - TOP) / ROW), count = (rows + 1) * AROUND, high = (length - TOP) / rows;
  // The last row follows the hem, which on a wrap dress is cut in a curve.
  const hem = new Float32Array(AROUND);
  for (const { a, d } of cloth) for (let i = floor(net(a)) - 1; i < floor(net(a)) + 3; i++) hem[(i + AROUND) % AROUND] = max(hem[(i + AROUND) % AROUND], d);
  const down = (a, d) => { const u = net(a), i = floor(u), f = u - i; return clamp((d - TOP) / (hem[i % AROUND] * (1 - f) + hem[(i + 1) % AROUND] * f - TOP), 0, 1) * rows; };
  const u = Float32Array.from(cloth, ({ a }) => net(a)), v = Float32Array.from(cloth, ({ a, d }) => down(a, d));
  const map = weave(cloth, rows, u, v), rest = gather(map, Float32Array.from(cloth.flatMap(({ x, d, z }) => [x, -d, z])), new Float32Array(3 * count));
  const plain = surface(rows), posed = surface(rows);
  plain.fit(rest);
  const riders = worn.quietly(() => panels.map(p => ({ level: levelOf(p), ...rider(p.mesh, p.data, rows, down, plain, scale) })));

  // A waistband belongs to the pelvis. A thigh that comes up right to it takes
  // hardly any of it along, or the band would fold over itself in front of the hip.
  const thighs = Uint8Array.from(skeleton.bones, ({ name }) => /^thigh/.test(name)), hips = skeleton.bones.findIndex(({ name }) => name === 'pelvis');
  const lets = d => 1 - LETS * (1 - ease(d, .10, .14));
  // What of a mesh is waistband, with how much a thigh may still move it.
  for (const rider of riders) {
    const { position, skinIndex, skinWeight } = rider.mesh.geometry.attributes, full = worn.quietly(() => asCut(rider.mesh) ?? position.array), depth = new Map(panels.find(p => p.mesh === rider.mesh).data.cloth.map(({ id, d }) => [id, d]));
    rider.band = [];
    rider.full = Float32Array.from(full);
    for (let id = 0; id < position.count; id++) {
      const by = lets(depth.get(id) ?? fit.belt - full[3 * id + 1]);
      if (by < 1 && [0, 1, 2, 3].some(k => thighs[skinIndex.getComponent(id, k)] && skinWeight.getComponent(id, k))) rider.band.push([id, by]);
    }
  }

  // How deep folds and pleats go inwards at a node, and how much cloth they hold.
  const deep = new Float32Array(count), proud = new Float32Array(count), spare = new Float32Array(count);
  {
    const { offset } = riders.find(r => r.mesh === main.mesh), sum = new Float32Array(count), n = new Float32Array(count);
    cloth.forEach((_, k) => {
      const node = min(rows, floor(v[k] + .5)) * AROUND + floor(u[k] + .5) % AROUND, o = offset[3 * k + 2];
      deep[node] = max(deep[node], -o); proud[node] = max(proud[node], o); sum[node] += o * o; n[node]++;
    });
    for (let k = 0; k < count; k++) spare[k] = 1.14 + .12 * narrow + min(.42, 24 * max(0, sqrt(sum[k] / max(1, n[k])) - .003));
  }
  // Crossed legs need this much hem. A wide skirt that has a little less gets it.
  {
    let round = 0;
    for (let k = rows * AROUND, i = 0; i < AROUND; i++) { const a = 3 * (k + i), b = 3 * (k + (i + 1) % AROUND); round += sqrt((rest[a] - rest[b]) ** 2 + (rest[a + 1] - rest[b + 1]) ** 2 + (rest[a + 2] - rest[b + 2]) ** 2); }
    const need = min(1.4, (.18 + 2.2 * (fit.thigh + fit.shin) + 14 * max(0, fit.leg - .176)) / round) * (1 - narrow);
    for (let k = 0; k < count; k++) spare[k] = max(spare[k], 1 + (need - 1) * ease(floor(k / AROUND) / rows, .1, .9));
  }
  const held = min(rows - 2, max(1, floor((fit.yoke - .015 - TOP) / high)));

  // In the fold between trunk and thigh the waist holds the cloth, not the leg.
  const free = Float32Array.from({ length: rows + 1 }, (_, j) => .08 + .92 * ease(TOP + j * high, fit.yoke, fit.yoke + .15));

  // Threads: round and down they hardly stretch, and down the skirt they do not
  // bunch, so what is too long falls into folds. The bias gives, and two nodes
  // away the cloth only resists being creased.
  const ends = [], sizes = [], pull = [], push = [];
  // The cut is measured on a figure of ordinary height, the threads on this one.
  const far = (a, b) => scale * sqrt((rest[3 * a] - rest[3 * b]) ** 2 + (rest[3 * a + 1] - rest[3 * b + 1]) ** 2 + (rest[3 * a + 2] - rest[3 * b + 2]) ** 2);
  const thread = (a, b, give, least, tight, loose) => { const r = far(a, b); ends.push(a, b); sizes.push(r * give, r * least); pull.push(tight); push.push(loose); };
  for (let j = 0; j <= rows; j++) for (let i = 0; i < AROUND; i++) {
    const k = j * AROUND + i, on = (di, dj) => (j + dj) * AROUND + (i + di) % AROUND;
    if (j >= held) {
      thread(k, on(1, 0), (spare[k] + spare[on(1, 0)]) / 2, .9, .95, .12);
      thread(k, on(2, 0), 9, .35, 0, .12);
    }
    if (j < rows) {
      thread(k, on(1, 1), 1.05, .8, .25, .06); thread(on(1, 0), on(0, 1), 1.05, .8, .25, .06);
      thread(k, on(0, 1), 1, .985, .95, .9);
    }
    if (j < rows - 1) thread(k, on(0, 2), 9, .35, 0, .20 - .08 * narrow);
  }
  const E = Uint32Array.from(ends, k => 3 * k), S = Float32Array.from(sizes), tight = Float32Array.from(pull), loose = Float32Array.from(push), threads = tight.length;

  const p = new Float64Array(3 * count), old = new Float64Array(3 * count), speed = new Float64Array(3 * count), pin = new Float64Array(3 * held * AROUND + 3 * AROUND), from = pin.slice(), press = new Float32Array(count), touch = new Uint8Array(count);
  const sewn = (held + 1) * AROUND, body = limbs(human), points = new Float32Array(3 * cloth.length), whole = new Float32Array(3 * count);

  // The skin matrix of a vertex, with `by` as the share its thighs keep.
  function weigh(sum, { skinIndex, skinWeight }, id, by) {
    let spare = 0;
    sum.fill(0);
    for (let k = 0; k < 4; k++) {
      const i = skinIndex.getComponent(id, k);
      let w = skinWeight.getComponent(id, k);
      if (thighs[i]) { spare += w * (1 - by); w *= by; }
      if (w) for (let e = 0; e < 16; e++) sum[e] += w * palette[i].elements[e];
    }
    if (spare) for (let e = 0; e < 16; e++) sum[e] += spare * palette[hips].elements[e];
  }

  // The nodes as the drawn cloth stands now, or as its cut hangs on the joints.
  const place = new Vector3(), palette = skeleton.bones.map(() => new Matrix4()), blend = new Matrix4(), back = new Matrix4();
  function readPalette(mesh) { skeleton.bones.forEach((bone, i) => palette[i].multiplyMatrices(bone.matrixWorld, mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix)); }
  function skinned(array, upTo) {
    const { mesh } = main;
    readPalette(mesh);
    cloth.forEach(({ id, d }, n) => {
      if (d > upTo) return;
      weigh(blend.elements, mesh.geometry.attributes, id, lets(d));
      place.fromArray(array, 3 * id).applyMatrix4(blend).toArray(points, 3 * n);
    });
    return gather(map, points, whole);
  }
  const cut = worn.quietly(() => Float32Array.from(asCut(main.mesh) ?? main.mesh.geometry.attributes.position.array)), sewnTo = TOP + (held + 3) * high;
  const sew = () => worn.quietly(() => skinned(cut, upright ? Infinity : sewnTo));

  // On straight legs the cloth goes back to its cut, flare and all, so that a
  // movement can begin and end with the skirt as it hangs in any other pose.
  const hung = new Float32Array(3 * count);
  let upright = 0;
  function stand() {
    const [, a, b, c, d] = body.rods.map(({ is }) => is).filter((_, i) => i % 3 || !i), drop = (hip, shin) => (hip[1] - shin[1] - shin[3] * shin[5]) / (hip[3] + shin[3]);
    upright = ease(min(drop(a, b), drop(c, d)), .9, .98);
  }

  const weight = weightOf(human);
  function step(dt, u) {
    const stay = exp(-DRAG * dt);
    body.move(u);
    for (let k = 0; k < 3 * sewn; k++) p[k] = from[k] + (pin[k] - from[k]) * u;
    for (let k = 3 * sewn; k < 3 * count; k += 3) {
      old[k] = p[k]; old[k + 1] = p[k + 1]; old[k + 2] = p[k + 2];
      p[k] += dt * (speed[k] *= stay); p[k + 1] += dt * (speed[k + 1] = speed[k + 1] * stay - weight * dt); p[k + 2] += dt * (speed[k + 2] *= stay);
    }
    sweep(dt);
    const home = 1 - exp(-6 * upright * dt);
    if (home) for (let k = 3 * sewn; k < 3 * count; k++) p[k] += home * (hung[k] - p[k]);
    touch.fill(0);
    for (let n = 0; n < PULLS; n++) {
      straighten(n % 2);
      if (n % 2 || n === PULLS - 1) contact();
    }
    for (let k = 3 * sewn; k < 3 * count; k++) speed[k] = clamp((p[k] - old[k]) / dt, -3, 3);
    for (let k = 0; k < count; k++) press[k] += (touch[k] - press[k]) * .12;
  }

  // Who sits down on the floor sweeps the back of the skirt under the seat. The
  // hem is then free to come forward, and is drawn over the knees.
  const shins = body.rods.filter(({ from }) => from.startsWith('calf'));
  let tall = 0;
  function sweep(dt) {
    const { here } = body.rods[0], [x, , z, wide, ex, , ez] = here, mx = x + wide * ex / 2, mz = z + wide * ez / 2, high = (here[1] + wide * here[5] / 2 - floorY) / tall;
    const seat = 1 - ease(high, .2, .4), lap = 1 - ease(high, .36, .56), r = sqrt(ex * ex + ez * ez) || 1, fx = -ez / r, fz = ex / r;
    if (!lap) return;
    // Each thread of the front goes towards its place between the knees. A little
    // past them the hem hangs by itself.
    for (let i = 0; i < AROUND; i++) {
      const u = clamp(.5 - .75 * Math.sin(2 * PI * i / AROUND), 0, 1), [l, r] = shins, X = l.here[0] * u + r.here[0] * (1 - u) - mx, Z = l.here[2] * u + r.here[2] * (1 - u) - mz, far = sqrt(X * X + Z * Z) + 1e-6;
      way[3 * i] = X / far; way[3 * i + 1] = Z / far; way[3 * i + 2] = far + .09; peak[i] = l.here[1] * u + r.here[1] * (1 - u) + .09;
    }
    for (let n = sewn; n < count; n++) {
      const k = 3 * n, i = n % AROUND, x = p[k] - mx, z = p[k + 2] - mz, front = -cosine[i];
      const back = seat * min(1, max(0, 8 * (.12 - x * fx - z * fz))) * min(1, max(0, 20 * (here[1] - .03 - p[k + 1])));
      const over = front < 0 ? 0 : lap * min(1, 3 * front) * min(1, max(0, 12 * (way[3 * i + 2] - x * way[3 * i] - z * way[3 * i + 1]))) * (n / count) ** 2;
      const pull = SWEEP * max(back, over) * dt * dt;
      if (back > over) { p[k] += pull * fx; p[k + 2] += pull * fz; }
      else {
        p[k] += pull * way[3 * i]; p[k + 2] += pull * way[3 * i + 1];
        // Over a knee that is higher than the hips, not into the thigh.
        p[k + 1] += 1.3 * pull * clamp(8 * (peak[i] - p[k + 1]), 0, 1) * ease(peak[i] - here[1], .1, .2);
      }
    }
  }
  const way = new Float32Array(3 * AROUND), peak = new Float32Array(AROUND);
  const cosine = Float32Array.from({ length: AROUND }, (_, i) => Math.cos(2 * PI * i / AROUND));

  function straighten(back) {
    for (let m = 0; m < threads; m++) {
      const t = back ? threads - 1 - m : m, a = E[2 * t], b = E[2 * t + 1], fixed = 3 * sewn, wa = a < fixed ? 0 : 1, wb = b < fixed ? 0 : 1;
      if (!(wa + wb)) continue;
      const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r2 = x * x + y * y + z * z, most = S[2 * t], least = S[2 * t + 1];
      if (r2 <= most * most && r2 >= least * least) continue;
      const r = sqrt(r2) + 1e-9, g = (r > most ? tight[t] * (r - most) : loose[t] * (r - least)) / (r * (wa + wb));
      p[a] += wa * g * x; p[a + 1] += wa * g * y; p[a + 2] += wa * g * z;
      p[b] -= wb * g * x; p[b + 1] -= wb * g * y; p[b + 2] -= wb * g * z;
    }
    // Nothing gets further from the waist than its thread is long.
    for (let k = sewn; k < count; k++) {
      const a = 3 * (held * AROUND + k % AROUND), b = 3 * k, most = 1.015 * scale * high * (floor(k / AROUND) - held), x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r = sqrt(x * x + y * y + z * z);
      if (r > most) { const g = most / r; p[b] = p[a] + g * x; p[b + 1] = p[a + 1] + g * y; p[b + 2] = p[a + 2] + g * z; }
    }
  }

  const met = [];
  function contact() {
    for (let n = sewn; n < count; n++) {
      const k = 3 * n, room = ROOM + .25 * deep[n];
      let hits = 0;
      for (const rod of body.rods) {
        const { here, radius, far, carry } = rod, X = p[k] - here[0], Y = p[k + 1] - here[1], Z = p[k + 2] - here[2];
        const t = clamp(X * here[4] + Y * here[5] + Z * here[6], 0, here[3]), dx = X - t * here[4], dy = Y - t * here[5], dz = Z - t * here[6];
        if (dx * dx + dy * dy + dz * dz > (far + room) ** 2) continue;
        const r = locate(here, X, Y, Z), s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f) % ROUND, g = (f + 1) % ROUND, a = spot.s - s, b = spot.f - floor(spot.f), c = s * ROUND;
        const skin = (1 - a) * ((1 - b) * radius[c + f] + b * radius[c + g]) + a * ((1 - b) * radius[c + ROUND + f] + b * radius[c + ROUND + g]);
        const depth = skin + room + (spot.s < CAP || spot.s > CAP + LONG ? .005 : 0) - r;
        if (skin < .01 || depth <= 0) continue;
        const hit = met[hits++] ??= {};
        hit.x = spot.x; hit.y = spot.y; hit.z = spot.z; hit.out = min(depth, .03) * free[floor(n / AROUND)]; hit.carry = carry; hit.leg = rod.leg;
      }
      if (hits) touch[n] = 1;
      for (let h = 0; h < hits; h++) {
        const { x, y, z, out, carry } = met[h];
        // Cloth that a bent knee closes on is not held there, it slips out.
        let shut = false;
        for (let g = 0; g < hits; g++) if (met[g].leg && met[g].leg === met[h].leg && met[g].x * x + met[g].y * y + met[g].z * z < -.35) shut = true;
        // Nor does a seat push aside what it sits on.
        if (shut || y < -.3 && p[k + 1] < floorY + .05) continue;
        p[k] += out * x; p[k + 1] += out * y; p[k + 2] += out * z;
        rub(k, x, y, z, LEG_GRIP * out, carry);
      }
      const under = floorY + OVER + .15 * deep[n] - p[k + 1];
      if (under > 0) {
        p[k + 1] += under;
        touch[n] = 1;
        rub(k, 0, 1, 0, FLOOR_GRIP * under, null);
      }
    }
  }
  // Cloth that lies on something goes with it until it is pulled hard enough.
  function rub(k, x, y, z, grip, carry) {
    let a = old[k], b = old[k + 1], c = old[k + 2];
    if (carry) [a, b, c] = [carry[0] * a + carry[1] * b + carry[2] * c + carry[9], carry[3] * a + carry[4] * b + carry[5] * c + carry[10], carry[6] * a + carry[7] * b + carry[8] * c + carry[11]];
    a = p[k] - a; b = p[k + 1] - b; c = p[k + 2] - c;
    const n = a * x + b * y + c * z;
    a -= n * x; b -= n * y; c -= n * z;
    const slid = sqrt(a * a + b * b + c * c), hold = slid > grip ? grip / slid : 1;
    p[k] -= hold * a; p[k + 1] -= hold * b; p[k + 2] -= hold * c;
  }

  // Skin that the skirt hides as it is cut and may have to show now: thighs and
  // shins, down to the shoes. What lies under other clothes stays hidden.
  const skins = human.lod.map(list => {
    const mesh = list.find(m => m.isSkinnedMesh && m.material.name === 'Human_skin'), { fullIndex, fullPosition } = mesh?.geometry.userData ?? {};
    if (!fullIndex) return null;
    let shoes = -Infinity;
    for (const m of list) if (m.material.name === 'Garment_feet') { const { position } = m.geometry.attributes; for (let i = 0; i < position.count; i++) shoes = max(shoes, position.getY(i)); }
    return { mesh, shoes, fullIndex, fullPosition };
  });
  // Which of the points that the snapshots know about goes with a vertex. The
  // simple mesh asks the nearest one of the full mesh.
  function placed({ count }) {
    const places = new Int32Array(count).fill(-1);
    body.bared.forEach((id, m) => { places[id] = m; });
    return places;
  }
  function nearest(position) {
    const { fullPosition: full } = skins[0], places = new Int32Array(position.count).fill(-1);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (y > fit.belt) continue;
      let least = .0009;
      body.bared.forEach((id, m) => { const d = (full.getX(id) - x) ** 2 + (full.getY(id) - y) ** 2 + (full.getZ(id) - z) ** 2; if (d < least) { least = d; places[i] = m; } });
    }
    return places;
  }
  function readSkins() {
    for (const [level, skin] of skins.entries()) {
      if (!skin || skin.faces) continue;
      const { mesh: { geometry }, shoes, fullIndex, fullPosition } = skin, { position } = geometry.attributes, places = level ? nearest(fullPosition) : placed(fullPosition);
      const mine = i => places[i] >= 0 && fullPosition.getY(i) > shoes + .004 && fullPosition.getY(i) < fit.belt - fit.rise + .1;
      const faces = [], others = [], source = geometry.index.array, drawn = new Set();
      const key = (list, k) => list[k] + ',' + list[k + 1] + ',' + list[k + 2];
      for (let k = 0; k < source.length; k += 3) (mine(source[k]) && mine(source[k + 1]) && mine(source[k + 2]) ? [] : others).push(source[k], source[k + 1], source[k + 2]);
      for (let k = 0; k < others.length; k += 3) drawn.add(key(others, k));
      for (let k = 0; k < fullIndex.count; k += 3) {
        const face = [fullIndex.getX(k), fullIndex.getX(k + 1), fullIndex.getX(k + 2)];
        if (face.every(mine) && !drawn.has(key(face, 0))) faces.push(...face);
      }
      // Where the skin was cut it was also drawn in under the hem.
      const inset = [...new Set(faces)].filter(i => [0, 1, 2].some(a => abs(position.array[3 * i + a] - fullPosition.array[3 * i + a]) > 1e-5));
      Object.assign(skin, { faces: Uint32Array.from(faces), others: Uint32Array.from(others), places, inset, last: null });
    }
  }
  function bare(skin, marks) {
    const { mesh: { geometry }, faces, others, places, inset, fullPosition } = skin;
    bared.push({ geometry, index: geometry.index, inset, at: inset.flatMap(i => Array.from(geometry.attributes.position.array.subarray(3 * i, 3 * i + 3))) });
    const { position } = geometry.attributes;
    for (const i of inset) for (let a = 0; a < 3; a++) position.array[3 * i + a] = fullPosition.array[3 * i + a];
    if (inset.length) upload(position, inset.map(i => [3 * i, 3]));
    if (!skin.last || marks.some((m, k) => m !== skin.marks[k])) {
      const shown = new Uint32Array(others.length + faces.length);
      let n = others.length;
      shown.set(others);
      for (let k = 0; k < faces.length; k += 3) if (!(marks[places[faces[k]]] && marks[places[faces[k + 1]]] && marks[places[faces[k + 2]]])) { shown[n++] = faces[k]; shown[n++] = faces[k + 1]; shown[n++] = faces[k + 2]; }
      skin.last = new BufferAttribute(shown.slice(0, n), 1);
      skin.marks = marks.slice();
    }
    geometry.setIndex(skin.last);
  }

  // The frame of a snapshot: under the hips, on the floor, turned with them.
  const [left, right] = ['thigh_l', 'thigh_r'].map(name => skeleton.getBoneByName(name)), l = new Vector3(), r = new Vector3();
  function frame() {
    l.setFromMatrixPosition(left.matrixWorld); r.setFromMatrixPosition(right.matrixWorld);
    const x = l.x - r.x, z = l.z - r.z, d = sqrt(x * x + z * z) || 1;
    return { x: (l.x + r.x) / 2, z: (l.z + r.z) / 2, c: x / d, s: z / d };
  }

  // A hand on the lap lies where the skin is, so the cloth under it is pressed to the skin.
  const fingers = ['l', 'r'].map(s => ['hand', 'index_01', 'pinky_01', 'middle_02', 'index_03', 'ring_03', 'thumb_02'].map(name => skeleton.getBoneByName(name + '_' + s)).filter(Boolean));
  // Cloth that hangs free over a leg goes down on it with the hand.
  const thighsOf = ['l', 'r'].map(s => ['thigh_', 'calf_'].map(name => skeleton.getBoneByName(name + s))), along = new Vector3(), foot = new Vector3();
  function pressDown(spots) {
    const down = spots.map(spot => {
      let best = null;
      for (const [hip, knee] of thighsOf) {
        l.setFromMatrixPosition(hip.matrixWorld); along.setFromMatrixPosition(knee.matrixWorld).sub(l);
        foot.copy(l).addScaledVector(along, clamp(r.subVectors(spot, l).dot(along) / along.lengthSq(), 0, 1)).sub(spot);
        const far = foot.length();
        if (!best || far < best.far) best = { far, to: foot.clone().divideScalar(far || 1), share: 1 - ease(far, .13, .17) };
      }
      return best;
    });
    for (let n = sewn; n < count; n++) {
      const k = 4 * n;
      let most = 0, to;
      spots.forEach((spot, i) => {
        const { share, to: way } = down[i], x = nodes[k] - spot.x, y = nodes[k + 1] - spot.y, z = nodes[k + 2] - spot.z, high = -(x * way.x + y * way.y + z * way.z);
        if (!share || high < -UNDER || high > .1) return;
        const by = share * (high + UNDER) * (1 - ease(sqrt(max(0, x * x + y * y + z * z - high * high)), .035, .085)) * (1 - ease(high, .06, .1));
        if (by > most) { most = by; to = way; }
      });
      if (most) { nodes[k] += most * to.x; nodes[k + 1] = max(floorY + OVER, nodes[k + 1] + most * to.y); nodes[k + 2] += most * to.z; }
    }
  }
  function yieldTo() {
    for (const hand of fingers) if (hand.length) pressDown(hand.map(bone => new Vector3().setFromMatrixPosition(bone.matrixWorld)));
    posed.fit(nodes, 4);
    for (const hand of fingers) {
      const spots = hand.map(bone => new Vector3().setFromMatrixPosition(bone.matrixWorld)), [wrist] = spots;
      if (!wrist) continue;
      for (let n = sewn; n < count; n++) {
        const k = 4 * n, x = nodes[k], y = nodes[k + 1], z = nodes[k + 2];
        if ((x - wrist.x) ** 2 + (y - wrist.y) ** 2 + (z - wrist.z) ** 2 > .07) continue;
        let near = Infinity;
        for (const s of spots) near = min(near, (x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2);
        const deep = .6 * ROOM * nodes[k + 3] * (1 - ease(sqrt(near), .03, .07));
        if (deep < 1e-5) continue;
        const o = 3 * ((floor(n / AROUND) + 1) * WIDE + n % AROUND + 1);
        for (let a = 0; a < 3; a++) nodes[k + a] -= deep * posed.out[o + a];
      }
    }
  }

  // Where the net is folded tighter than its nodes can follow, it is smoothed a
  // little and pleats lie flat, or they would stick out through each other.
  const tightness = new Float32Array(count), before = new Float32Array(4 * count);
  function crumple() {
    const { out } = posed, row = 3 * WIDE;
    before.set(nodes);
    for (let j = held + 1; j <= rows; j++) for (let i = 0; i < AROUND; i++) {
      const o = 3 * ((j + 1) * WIDE + i + 1), n = j * AROUND + i, k = 4 * n, low = j < rows;
      let least = 1;
      for (const q of [o - 3, o + 3, o - row, low ? o + row : o]) least = min(least, out[o] * out[q] + out[o + 1] * out[q + 1] + out[o + 2] * out[q + 2]);
      const fold = tightness[n] = ease(1 - least, .25, .9), l = 4 * (j * AROUND + (i + AROUND - 1) % AROUND), r = 4 * (j * AROUND + (i + 1) % AROUND), a = k - 4 * AROUND, b = low ? k + 4 * AROUND : k;
      if (fold && low) for (let e = 0; e < 3; e++) nodes[k + e] += .6 * fold * ((before[l + e] + before[r + e] + before[a + e] + before[b + e]) / 4 - before[k + e]);
    }
  }

  // The net at `u` of the way from one snapshot to the next.
  function spread(a, b, u) {
    human.root.updateMatrixWorld(true);
    const { x, z, c, s } = frame();
    for (let k = 0; k < 4 * count; k += 4) {
      const X = a[k] + (b[k] - a[k]) * u, Z = a[k + 2] + (b[k + 2] - a[k + 2]) * u;
      nodes[k] = x + c * X - s * Z; nodes[k + 1] = floorY + a[k + 1] + (b[k + 1] - a[k + 1]) * u; nodes[k + 2] = z + s * X + c * Z; nodes[k + 3] = a[k + 3] + (b[k + 3] - a[k + 3]) * u;
    }
    posed.fit(nodes, 4);
  }

  let kept = [];
  function undo() {
    if (!kept.length) return;
    worn.quietly(() => { for (const { position, normal, copy } of kept) { position.array.set(copy.P); normal.array.set(copy.N); position.needsUpdate = normal.needsUpdate = true; } });
    for (const { geometry, index, inset, at } of bared.splice(0)) {
      const { position } = geometry.attributes;
      inset.forEach((i, n) => { for (let a = 0; a < 3; a++) position.array[3 * i + a] = at[3 * n + a]; });
      if (inset.length) upload(position, inset.map(i => [3 * i, 3]));
      geometry.setIndex(index);
    }
    kept = [];
  }
  const bared = [], marks = new Uint8Array(body.bared.length), nodes = new Float32Array(4 * count);

  // Whether a point is out through the upper part of the skirt as the net lies
  // now. With a raised thigh that part is folded, and hides all that is near it.
  const upper = min(count, AROUND * ceil(.24 / ROW));
  function outside(raised, x, y, z) {
    let near = raised ? .0144 : .0064, node = -1;
    for (let n = 0; n < upper; n++) {
      const dx = x - p[3 * n], dy = y - p[3 * n + 1], dz = z - p[3 * n + 2], r = dx * dx + dy * dy + dz * dz;
      if (r < near) { near = r; node = n; }
    }
    if (node < AROUND || raised) return node >= 0;
    const o = 3 * ((floor(node / AROUND) + 1) * WIDE + node % AROUND + 1), { out } = posed;
    return (x - p[3 * node]) * out[o] + (y - p[3 * node + 1]) * out[o + 1] + (z - p[3 * node + 2]) * out[o + 2] > -.004;
  }

  return {
    begin() {
      human.root.updateMatrixWorld(true);
      body.begin();
      tall = body.rods.reduce((sum, { leg, is }) => leg ? sum + is[3] / 2 : sum, 0);
      worn.quietly(readSkins);
      const now = worn.quietly(() => skinned(main.mesh.geometry.attributes.position.array, Infinity));
      p.set(now); old.set(now); speed.fill(0); press.fill(0);
      pin.set(sew().subarray(0, pin.length)); from.set(pin);
    },
    follow(seconds) {
      human.root.updateMatrixWorld(true);
      body.next();
      stand();
      const now = sew();
      from.set(pin); pin.set(now.subarray(0, pin.length));
      if (upright) hung.set(now);
      const steps = max(1, Math.round(seconds / STEP));
      for (let n = 1; n <= steps; n++) step(seconds / steps, n / steps);
    },
    take() {
      const { x, z, c, s } = frame(), shot = new Float32Array(4 * count + marks.length);
      for (let n = 0; n < count; n++) {
        const X = p[3 * n] - x, Z = p[3 * n + 2] - z;
        shot[4 * n] = c * X + s * Z; shot[4 * n + 1] = p[3 * n + 1] - floorY; shot[4 * n + 2] = c * Z - s * X; shot[4 * n + 3] = press[n];
      }
      posed.fit(p);
      body.cover(p, 3 * AROUND * (rows - 2), shot, 4 * count, outside);
      return shot;
    },
    // A snapshot between two others. Only what is hidden in both stays hidden.
    mix(a, b, u) {
      const by = ease(u, 0, 1);
      return a.map((v, k) => k < 4 * count ? v + (b[k] - v) * by : min(v, b[k]));
    },
    wear(a, b = a, u = 0, level = 0) {
      undo();
      spread(a, b, u);
      yieldTo();
      crumple();
      posed.fit(nodes, 4);
      worn.quietly(() => { for (const rider of riders) if (rider.level === level) put(rider);
        // Between two moments only what the cloth hides in both of them is hidden.
        for (let k = 0; k < marks.length; k++) marks[k] = min(a[4 * count + k], b[4 * count + k]) > .5 ? 1 : 0;
        if (skins[level]?.faces) bare(skins[level], marks);
      });
    },
    // The way out for what has come through the cloth, for the deepest of some
    // points. Only what has cloth right beside it can be in there.
    spread,
    wayOut(points) {
      const way = new Vector3();
      let least = AIR;
      for (const q of points) {
        let near = BESIDE ** 2, node = -1;
        for (let n = 0; n < count; n++) {
          const x = q.x - nodes[4 * n], y = q.y - nodes[4 * n + 1], z = q.z - nodes[4 * n + 2], r = x * x + y * y + z * z;
          if (r < near) { near = r; node = n; }
        }
        if (node < 0) continue;
        const o = 3 * ((floor(node / AROUND) + 1) * WIDE + node % AROUND + 1), { out } = posed;
        const off = (q.x - nodes[4 * node]) * out[o] + (q.y - nodes[4 * node + 1]) * out[o + 1] + (q.z - nodes[4 * node + 2]) * out[o + 2] - proud[node];
        if (off < least && near - (off + proud[node]) ** 2 < .0006) { least = off; way.set(out[o], out[o + 1], out[o + 2]).multiplyScalar(AIR - off); }
      }
      return way;
    },
    undo, meshes: new Set(riders.map(rider => rider.mesh)),
    // For tests: the net in the room.
    get net() { return { p, rows, around: AROUND, held, rest }; },
  };

  // Write a mesh on the posed net, back through its own joints.
  function put({ mesh, ids, count, base, share, own, offset, normals, under, copy, band, full, light }) {
    const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, P = position.array, N = normal.array, J = skinIndex.array, W = skinWeight.array;
    copy.P ??= P.slice(); copy.N ??= N.slice();
    copy.P.set(P); copy.N.set(N);
    kept.push({ position, normal, copy });
    readPalette(mesh);
    // The band hangs as it is cut, whatever a lap has made of it.
    P.set(full); N.set(light);
    for (const [id, by] of band) {
      weigh(blend.elements, mesh.geometry.attributes, id, 1);
      back.copy(blend).invert();
      weigh(blend.elements, mesh.geometry.attributes, id, by);
      place.fromArray(P, 3 * id).applyMatrix4(blend).applyMatrix4(back).toArray(P, 3 * id);
      place.fromArray(N, 3 * id).transformDirection(blend).transformDirection(back).toArray(N, 3 * id);
    }
    const bones = palette.map(m => m.elements), low = floorY + .0045;
    for (let n = 0; n < count; n++) {
      const part = own[n];
      if (!part) continue;
      under(posed, n);
      const i = floor(base[n] / WIDE), h = 4 * (i * AROUND + base[n] % WIDE), g = share[2 * n] > .5 ? 4 * (i * AROUND + (base[n] % WIDE + 1) % AROUND) : h, q = min(4 * AROUND * rows, 4 * AROUND * (i + 1)) - 4 * AROUND * i;
      const lies = max(nodes[h + 3], nodes[g + 3], nodes[h + q + 3], nodes[g + q + 3]);
      const crushed = max(tightness[h / 4], tightness[g / 4], tightness[(h + q) / 4], tightness[(g + q) / 4]);
      // Where cloth lies on something its folds are pressed flat.
      const o = 3 * n, a = offset[o] * (1 - .8 * crushed), d = offset[o + 1] * (1 - .8 * crushed), e = offset[o + 2] * (1 - .85 * crushed) * (offset[o + 2] < 0 ? 1 - .8 * lies : 1 - .5 * lies);
      const x = at[0] + a * at[3] + d * at[6] + e * at[9], z = at[2] + a * at[5] + d * at[8] + e * at[11];
      let y = at[1] + a * at[4] + d * at[7] + e * at[10];
      if (y < low) { const deep = low - y; y = low - .0035 * deep / (deep + .0035); }
      // They then no longer shade it as they do where it hangs.
      const flat = max(.85 * crushed, .5 * lies), na = normals[o] * (1 - flat), nd = normals[o + 1] * (1 - flat), ne = normals[o + 2] + flat * ((normals[o + 2] < 0 ? -1 : 1) - normals[o + 2]);
      const X = na * at[3] + nd * at[6] + ne * at[9], Y = na * at[4] + nd * at[7] + ne * at[10], Z = na * at[5] + nd * at[8] + ne * at[11];
      let m0 = 0, m1 = 0, m2 = 0, m4 = 0, m5 = 0, m6 = 0, m8 = 0, m9 = 0, ma = 0, mc = 0, md = 0, me = 0;
      const id = ids[n];
      for (let k = 4 * id; k < 4 * id + 4; k++) {
        const w = W[k];
        if (!w) continue;
        const m = bones[J[k]];
        m0 += w * m[0]; m1 += w * m[1]; m2 += w * m[2]; m4 += w * m[4]; m5 += w * m[5]; m6 += w * m[6];
        m8 += w * m[8]; m9 += w * m[9]; ma += w * m[10]; mc += w * m[12]; md += w * m[13]; me += w * m[14];
      }
      const c0 = m5 * ma - m6 * m9, c1 = m6 * m8 - m4 * ma, c2 = m4 * m9 - m5 * m8;
      let det = m0 * c0 + m1 * c1 + m2 * c2;
      // Two legs far apart can cancel each other out.
      if (abs(det) < 1e-5) det = det < 0 ? -1e-5 : 1e-5;
      const c3 = m2 * m9 - m1 * ma, c4 = m0 * ma - m2 * m8, c5 = m1 * m8 - m0 * m9, c6 = m1 * m6 - m2 * m5, c7 = m2 * m4 - m0 * m6, c8 = m0 * m5 - m1 * m4;
      const qx = x - mc, qy = y - md, qz = z - me, k = 3 * id, f = part / det, keep = 1 - part;
      P[k] = keep * P[k] + f * (c0 * qx + c1 * qy + c2 * qz);
      P[k + 1] = keep * P[k + 1] + f * (c3 * qx + c4 * qy + c5 * qz);
      P[k + 2] = keep * P[k + 2] + f * (c6 * qx + c7 * qy + c8 * qz);
      const sign = det < 0 ? -1 : 1;
      let nx = sign * (c0 * X + c1 * Y + c2 * Z), ny = sign * (c3 * X + c4 * Y + c5 * Z), nz = sign * (c6 * X + c7 * Y + c8 * Z);
      const s = part / (sqrt(nx * nx + ny * ny + nz * nz) + 1e-12);
      N[k] = keep * N[k] + s * nx; N[k + 1] = keep * N[k + 1] + s * ny; N[k + 2] = keep * N[k + 2] + s * nz;
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}
