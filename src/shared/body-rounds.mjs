// The clothed body as a few round shapes that loose cloth rests on: the trunk as a
// stack of ovals, the arms and the legs as tapered rods. They are measured on the
// clothes and move with the joints.
import { Matrix4, Vector3 } from 'three';

const { abs, max, min, sign, sqrt } = Math;
const lerp = (a, b, t) => a + (b - a) * t, clamp01 = t => min(1, max(0, t));
const trunkBones = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];

/** Where a joint is in the pattern. */
export function patternPoint({ skeleton, bones }, name) {
  return new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])]).invert());
}

// `meshes` is what the cloth lies on, as it was cut. `patch` of the loose cloth
// tells where the joints have taken each part.
export function bodyRounds(figure, meshes, patch) {
  const { skeleton, bones } = figure, index = name => skeleton.bones.indexOf(bones[name]);
  const joint = name => patternPoint(figure, name), arm = skeleton.bones.map(b => /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(b.name));
  const each = visit => {
    for (const { geometry: { attributes: { position, skinIndex, skinWeight } } } of meshes) for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let j = 0; j < 4; j++) if (arm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
      visit(position.getX(i), position.getY(i), position.getZ(i), share);
    }
  };
  // The ovals, from the hips up to the shoulders.
  const spine = trunkBones.map(joint), hip = joint('thigh_l'), shoulder = joint('upperarm_l');
  const low = hip.y - .10, high = shoulder.y - .02, step = .03, levels = Math.round((high - low) / step);
  const ovals = Array.from({ length: levels + 1 }, (_, n) => ({ y: low + n * step, wide: .06, front: -1, back: 1 }));
  each((x, y, z, share) => {
    if (share > .35 || y < low - step || y > high + step) return;
    const v = (y - low) / step;
    for (const n of [Math.floor(v), Math.floor(v) + 1]) if (ovals[n]) {
      ovals[n].wide = max(ovals[n].wide, abs(x)); ovals[n].front = max(ovals[n].front, z); ovals[n].back = min(ovals[n].back, z);
    }
  });
  for (const o of ovals) {
    let k = 0;
    while (k < 2 && o.y > spine[k + 1].y + .5 * (spine[k + 2].y - spine[k + 1].y)) k++;
    const a = o.y < spine[1].y ? 0 : k, b = min(3, a + 1), t = clamp01((o.y - spine[a].y) / (spine[b].y - spine[a].y));
    Object.assign(o, { mid: .5 * (o.front + o.back), deep: .5 * (o.front - o.back), a: index(trunkBones[a]), b: index(trunkBones[b]), t });
  }
  // One posed oval: middle, the way to the side, up and to the front.
  const O = new Float64Array(12 * ovals.length), one = [0, 0, 0], two = [0, 0, 0];
  const through = ({ a, b, t }, x, y, z, k) => {
    patch.follow(a, x, y, z, one);
    patch.follow(b, x, y, z, two);
    for (let c = 0; c < 3; c++) O[k + c] = lerp(one[c], two[c], t);
  };

  // A rod runs from one joint to the next. Its thickness is measured halfway along each end.
  const rods = [];
  function rod(name, to, end = 1, extra = 0) {
    const a = joint(name), b = joint(to), axis = b.clone().sub(a), long2 = axis.lengthSq(), p = new Vector3(), own = /arm|hand|_0/.test(name), sums = [[], []];
    b.copy(a).addScaledVector(axis, end);
    each((x, y, z, share) => {
      if (own !== share > .6 || x * a.x < 0) return;
      p.set(x, y, z).sub(a);
      const t = p.dot(axis) / long2;
      if (t < .1 || t > .9) return;
      sums[+(t > .5)].push(p.addScaledVector(axis, -t).length());
    });
    const [near, far] = sums.map(list => list.length ? list.sort((a, b) => a - b)[Math.floor(.8 * list.length)] : .04);
    const item = { bone: index(name), a, b, ra: near + .4 * (near - far) + extra, rb: max(.02, far + .4 * (far - near)) + extra };
    rods.push(item);
    return item;
  }
  const R = [];
  const posed = [0, 0, 0];
  return {
    ovals, rods, rod,
    update() {
      ovals.forEach((o, n) => {
        const k = 12 * n;
        through(o, 0, o.y, o.mid, k);
        through(o, 1, o.y, o.mid, k + 3);
        through(o, 0, o.y + 1, o.mid, k + 6);
        through(o, 0, o.y, o.mid + 1, k + 9);
        for (let c = 3; c < 12; c++) O[k + c] -= O[k + c % 3];
      });
      rods.forEach(({ bone, a, b }, n) => {
        patch.follow(bone, a.x, a.y, a.z, posed);
        const [x, y, z] = posed;
        patch.follow(bone, b.x, b.y, b.z, posed);
        R[n] = [x, y, z, posed[0] - x, posed[1] - y, posed[2] - z];
      });
    },
    posed: n => R[n],
    // Out of the trunk, sideways only, so that nothing is lifted by the slope of a chest.
    trunk(P, k, margin) {
      const x = P[k], y = P[k + 1], z = P[k + 2];
      let lo = 0, hi = ovals.length - 1;
      const over = n => { const o = 12 * n; return (x - O[o]) * O[o + 6] + (y - O[o + 1]) * O[o + 7] + (z - O[o + 2]) * O[o + 8]; };
      let below = over(lo), above = over(hi);
      if (below < 0 || above > .05) return;
      if (above >= 0) lo = hi - 1;
      else while (hi - lo > 1) { const m = lo + hi >> 1, d = over(m); if (d >= 0) { lo = m; below = d; } else { hi = m; above = d; } }
      hi = lo + 1;
      below = over(lo); above = over(hi);
      const t = clamp01(below / (below - above || 1)), a = 12 * lo, b = 12 * hi, A = ovals[lo], B = ovals[hi];
      const dx = x - lerp(O[a], O[b], t), dy = y - lerp(O[a + 1], O[b + 1], t), dz = z - lerp(O[a + 2], O[b + 2], t);
      const sx = lerp(O[a + 3], O[b + 3], t), sy = lerp(O[a + 4], O[b + 4], t), sz = lerp(O[a + 5], O[b + 5], t);
      const fx = lerp(O[a + 9], O[b + 9], t), fy = lerp(O[a + 10], O[b + 10], t), fz = lerp(O[a + 11], O[b + 11], t);
      const wide = lerp(A.wide, B.wide, t) + margin, deep = lerp(A.deep, B.deep, t) + margin;
      const u = (dx * sx + dy * sy + dz * sz) / wide, w = (dx * fx + dy * fy + dz * fz) / deep;
      // A trunk is squarer than an ellipse, above all across the shoulder blades.
      const f = (abs(u) ** 2.6 + abs(w) ** 2.6) ** (1 / 2.6);
      if (f >= 1) return;
      // Along the steepest way out.
      const gx = (abs(u) || 1e-9) ** 1.6 * sign(u) / wide, gz = (abs(w) || 1e-9) ** 1.6 * sign(w) / deep, g2 = gx * gx + gz * gz, out = (1 - f) * max(f, .2) ** 1.6 / g2;
      const du = min(out * abs(gx), wide * (1 - abs(u))) * sign(u), dw = min(out * abs(gz), deep * (1 - abs(w))) * sign(w);
      P[k] += du * sx + dw * fx; P[k + 1] += du * sy + dw * fy; P[k + 2] += du * sz + dw * fz;
    },
    // With `last`, where the points were a step ago, none of them slips through to the
    // other side, and the cloth holds on to the rod up to `grip` times its weight there.
    along(n, P, k, margin, last, grip = 0) {
      const [ax, ay, az, bx, by, bz] = R[n], { ra, rb } = rods[n], x = P[k] - ax, y = P[k + 1] - ay, z = P[k + 2] - az;
      const t = clamp01((x * bx + y * by + z * bz) / (bx * bx + by * by + bz * bz)), dx = x - t * bx, dy = y - t * by, dz = z - t * bz;
      const r = lerp(ra, rb, t) + margin, d2 = dx * dx + dy * dy + dz * dz;
      if (last) {
        const lx = last[k] - ax - t * bx, ly = last[k + 1] - ay - t * by, lz = last[k + 2] - az - t * bz, l = sqrt(lx * lx + ly * ly + lz * lz) || 1e-9;
        const nx = lx / l, ny = ly / l, nz = lz / l, out = dx * nx + dy * ny + dz * nz, w2 = d2 - out * out;
        if (w2 >= r * r) return;
        const push = sqrt(r * r - w2) - out;
        if (push <= 0) return;
        P[k] += push * nx; P[k + 1] += push * ny; P[k + 2] += push * nz;
        const mx = P[k] - last[k], my = P[k + 1] - last[k + 1], mz = P[k + 2] - last[k + 2], m = mx * nx + my * ny + mz * nz;
        const sx = mx - m * nx, sy = my - m * ny, sz = mz - m * nz, slid = sqrt(sx * sx + sy * sy + sz * sz);
        if (slid < 1e-9) return;
        const stay = min(1, grip * push / slid);
        P[k] -= stay * sx; P[k + 1] -= stay * sy; P[k + 2] -= stay * sz;
        return;
      }
      if (d2 >= r * r) return;
      const d = sqrt(d2) || 1e-9, s = (r - d) / d;
      P[k] += s * dx; P[k + 1] += s * dy; P[k + 2] += s * dz;
    },
  };
}
