// Cloth over a lap. A hanging garment is simulated once, on the wearer's own
// legs, at each corner of a grid of leg angles. A pose blends the corners
// around it, so it costs a weighted sum and depends on the pose alone.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { poseGrid } from './pose-grid.mjs';

const { smoothstep, clamp, lerp, degToRad } = MathUtils;
const X = new Vector3(1, 0, 0), DOWN = new Vector3(0, -1, 0);
const sides = ['l', 'r'];

// Joint positions in the pattern, before any pose.
function restOf({ skeleton, bones }) {
  const at = {};
  for (const name of ['pelvis', 'spine_01', ...sides.flatMap(s => ['thigh_', 'calf_', 'foot_'].map(n => n + s))]) {
    at[name] = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  }
  return at;
}

// The blend of each leg joint when both hips are raised and both knees bent,
// in the frame of the pelvis. It moves no bone of the figure.
function legFrames(rest) {
  const about = (q, from, to = from) => new Matrix4().compose(to, q, new Vector3(1, 1, 1))
    .multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
  return (raise, flex) => {
    const out = { pelvis: new Matrix4() };
    for (const s of sides) {
      const hip = rest['thigh_' + s], knee = rest['calf_' + s], ankle = rest['foot_' + s];
      const down = (a, b) => new Quaternion().setFromUnitVectors(b.clone().sub(a).normalize(), DOWN);
      const thigh = about(new Quaternion().setFromAxisAngle(X, -degToRad(raise)).multiply(down(hip, knee)), hip);
      const calf = about(new Quaternion().setFromAxisAngle(X, degToRad(flex - raise)).multiply(down(knee, ankle)), knee, knee.clone().applyMatrix4(thigh));
      Object.assign(out, { ['thigh_' + s]: thigh, ['calf_' + s]: calf });
    }
    return out;
  };
}

// The legs and the hips as tubes: how far the clothes beneath reach from each
// bone, by turn and by height. Cloth is pushed straight out of a tube, which
// is defined however deep it starts.
const turns = 48, step = .012;
function tubes(rest, points, weightsOf) {
  const made = [];
  const tube = (name, a, b, before, after, belongs) => {
    const axis = b.clone().sub(a), length = axis.length();
    axis.normalize();
    const side = new Vector3(1, 0, 0).addScaledVector(axis, -axis.x).normalize(), front = new Vector3().crossVectors(axis, side);
    const rows = Math.ceil((length + before + after) / step) + 1, reach = new Float64Array(rows * turns);
    const p = new Vector3();
    for (let i = 0; i < points.length / 3; i++) {
      if (!belongs(i)) continue;
      p.fromArray(points, 3 * i).sub(a);
      const t = Math.round((p.dot(axis) + before) / step);
      if (t < 0 || t >= rows) continue;
      const x = p.dot(side), z = p.dot(front), r = Math.hypot(x, z);
      const c = Math.round(Math.atan2(x, z) / (2 * Math.PI) * turns + turns) % turns;
      if (r > reach[t * turns + c]) reach[t * turns + c] = r;
    }
    // Fill the turns no stitch fell into, first around and then along.
    for (let t = 0; t < rows; t++) {
      const row = reach.slice(t * turns, (t + 1) * turns);
      if (row.filter(Boolean).length < 6) { reach.fill(0, t * turns, (t + 1) * turns); continue; }
      for (let c = 0; c < turns; c++) if (!row[c]) {
        let l = 1, r = 1;
        while (!row[(c - l + turns) % turns]) l++;
        while (!row[(c + r) % turns]) r++;
        reach[t * turns + c] = lerp(row[(c - l + turns) % turns], row[(c + r) % turns], l / (l + r));
      }
    }
    const full = [...Array(rows).keys()].filter(t => reach[t * turns]);
    if (!full.length) return;
    for (let t = 0; t < rows; t++) if (!reach[t * turns]) {
      const near = full.reduce((m, f) => Math.abs(f - t) < Math.abs(m - t) ? f : m);
      reach.copyWithin(t * turns, near * turns, (near + 1) * turns);
    }
    for (let pass = 0; pass < 2; pass++) {
      const old = reach.slice();
      for (let t = 0; t < rows; t++) for (let c = 0; c < turns; c++) {
        const at = (u, v) => old[clamp(u, 0, rows - 1) * turns + (v + turns) % turns];
        reach[t * turns + c] = .5 * at(t, c) + .125 * (at(t - 1, c) + at(t + 1, c) + at(t, c - 1) + at(t, c + 1));
      }
    }
    made.push({ name, origin: a.clone().addScaledVector(axis, -before), axis, side, front, rows, reach, long: (rows - 1) * step, most: Math.max(...reach) });
  };
  const middle = rest.thigh_l.clone().lerp(rest.thigh_r, .5);
  const top = middle.clone().setY(rest.spine_01.y + .3);
  tube('pelvis', top, middle, 0, .05, i => weightsOf(i, 'pelvis') > .35);
  for (const s of sides) {
    tube('thigh_' + s, rest['thigh_' + s], rest['calf_' + s], .02, 0, i => weightsOf(i, 'thigh_' + s) > .35);
    tube('calf_' + s, rest['calf_' + s], rest['foot_' + s], 0, .02, i => weightsOf(i, 'calf_' + s) > .35);
  }
  return made;
}

// Cloth over the tubes and a seat, brought to rest under its own weight. The
// legs bend from standing with the cloth around them, so it stays outside
// them all the way. Then it falls onto the lap and the seat.
const bends = 48, falls = 72, gap = .006, cap = .055;
function weave({ cols, rows, pattern, free, parted, give, stiff }) {
  const span = (a, b) => Math.hypot(pattern[3 * a] - pattern[3 * b], pattern[3 * a + 1] - pattern[3 * b + 1], pattern[3 * a + 2] - pattern[3 * b + 2]);
  const ends = [], limits = [];
  // Each link has a range of length it leaves alone, and how firmly it holds
  // on to either end of it.
  const link = (a, b, least, most, squash, stretch) => {
    const w = free[a] + free[b];
    if (!w) return;
    ends.push(3 * a, 3 * b);
    limits.push(span(a, b) * least, span(a, b) * most, squash, stretch, free[a] / w, free[b] / w);
  };
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const at = (u, v) => u * cols + (v + cols) % cols, j = at(r, c), open = parted(j);
    if (!open) link(j, at(r, c + 1), 1, give, .5, 1);
    if (r < rows) {
      link(j, at(r + 1, c), 1, 1, .5, 1);
      if (!open && !parted(at(r + 1, c))) { link(j, at(r + 1, c + 1), 1, 1.04 * give, .1, .25); link(at(r, c + 1), at(r + 1, c), 1, 1.04 * give, .1, .25); }
    }
    if (r < rows - 1) link(j, at(r + 2, c), .97, 9, stiff, 0);
    if (!open && !parted(at(r, c + 1))) link(j, at(r, c + 2), .97, 9, stiff, 0);
  }
  return { ends: Int32Array.from(ends), limits: Float64Array.from(limits) };
}
function simulate({ pattern, free, skin, slide, wefts, links: { ends, limits } }, legs, frames, raise, flex, { gravity, seat }) {
  const count = pattern.length, size = count / 3, now = new Float64Array(count), old = new Float64Array(count), speed = new Float64Array(count);
  const home = new Float64Array(count), last = new Float64Array(count), names = ['pelvis', 'thigh_l', 'calf_l', 'thigh_r', 'calf_r'];
  function bend(t) {
    const set = frames(t * raise, t * flex);
    last.set(home);
    home.fill(0);
    // In front the hips take up cloth and the knees give it out again. Let it
    // run along the legs by as much, and the other way behind them.
    const over = t * degToRad(raise), under = t * degToRad(flex);
    names.forEach((name, n) => {
      const e = set[name].elements;
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const w = skin[5 * j + n];
        if (!w) continue;
        const x = pattern[i], y = pattern[i + 1] - over * slide[2 * j] + under * slide[2 * j + 1], z = pattern[i + 2];
        home[i] += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        home[i + 1] += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        home[i + 2] += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
    });
    return legs.map(leg => {
      const f = set[leg.name], turn = v => v.clone().transformDirection(f).toArray();
      return Float64Array.of(...leg.origin.clone().applyMatrix4(f).toArray(), ...turn(leg.axis), ...turn(leg.side), ...turn(leg.front));
    });
  }
  // The way out of the legs and the seat from a place, or nothing.
  const out = new Float64Array(3), touched = new Uint8Array(size);
  function clear(X, Y, Z, falling) {
    const x0 = X, y0 = Y, z0 = Z;
    for (let n = 0; n < legs.length; n++) {
      const q = colliders[n], { rows: long, reach, most, long: extent } = legs[n];
      const x = X - q[0], y = Y - q[1], z = Z - q[2], t = x * q[3] + y * q[4] + z * q[5];
      const past = t < 0 ? t : t > extent ? t - extent : 0;
      if (past >= cap || past <= -cap) continue;
      const u = x * q[6] + y * q[7] + z * q[8], v = x * q[9] + y * q[10] + z * q[11], r = Math.sqrt(u * u + v * v) + 1e-9;
      if (r > most + gap) continue;
      const row = clamp(t / step, 0, long - 1.001), turn = (Math.atan2(u, v) / (2 * Math.PI) + 1) * turns, c = turn | 0, f = turn - c, h = row | 0, m = row - h;
      const p = h * turns + c % turns, o = h * turns + (c + 1) % turns;
      const wall = gap + (1 - m) * ((1 - f) * reach[p] + f * reach[o]) + m * ((1 - f) * reach[p + turns] + f * reach[o + turns]);
      // Straight out of a tube, and away from the middle of its end.
      const share = Math.sqrt((past / cap) ** 2 + (r / wall) ** 2);
      if (share >= 1) continue;
      const push = 1 / share - 1, end = push * past;
      X += push * (u * q[6] + v * q[9]) + end * q[3];
      Y += push * (u * q[7] + v * q[10]) + end * q[4];
      Z += push * (u * q[8] + v * q[11]) + end * q[5];
    }
    if (seat && falling && Math.abs(X) < seat.wide) {
      const { up, height, edge, ahead } = seat;
      const inside = height - X * up[0] - Y * up[1] - Z * up[2], front = edge - X * ahead[0] - Y * ahead[1] - Z * ahead[2];
      if (inside > 0 && front > 0) {
        const way = front < inside && front < .05 ? ahead : up, push = Math.min(.02, way === up ? inside : front);
        X += push * way[0]; Y += push * way[1]; Z += push * way[2];
      }
    }
    out[0] = X - x0; out[1] = Y - y0; out[2] = Z - z0;
    return out[0] !== 0 || out[1] !== 0 || out[2] !== 0;
  }
  let colliders = bend(0);
  now.set(home);
  const dt = 1 / 90, g = 9.8 * dt * dt, steps = bends + falls;
  for (let k = 0; k < steps; k++) {
    const falling = k >= bends;
    if (!falling) {
      colliders = bend((k + 1) / bends);
      for (let i = 0; i < count; i++) now[i] += home[i] - last[i];
    }
    old.set(now);
    if (falling) for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j]) for (let a = 0; a < 3; a++) {
      now[i + a] += free[j] * (clamp(.94 * speed[i + a], -.02, .02) + g * gravity[a]);
    }
    for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j] < 1) for (let a = 0; a < 3; a++) now[i + a] += (free[j] ? .3 * (1 - free[j]) : 1) * (home[i + a] - now[i + a]);
    const passes = falling ? 6 : 4;
    for (let pass = 0; pass < passes; pass++) {
      for (let e = 0, l = 0; e < ends.length; e += 2, l += 6) {
        const a = ends[e], b = ends[e + 1];
        const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], length = Math.sqrt(x * x + y * y + z * z);
        const over = length > limits[l + 1] ? limits[l + 3] * (length - limits[l + 1]) : length < limits[l] ? limits[l + 2] * (length - limits[l]) : 0;
        if (!over) continue;
        const w = over / length, wa = w * limits[l + 4], wb = w * limits[l + 5];
        now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
        now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
      }
      if (pass % 2 === 0) continue;
      // A wide stitch may not straddle a leg either.
      for (let e = 0; e < wefts.length; e += 2) {
        const a = wefts[e], b = wefts[e + 1];
        if (!clear(.5 * (now[a] + now[b]), .5 * (now[a + 1] + now[b + 1]), .5 * (now[a + 2] + now[b + 2]), falling)) continue;
        for (let c = 0; c < 3; c++) { now[a + c] += out[c]; now[b + c] += out[c]; }
      }
      for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j] && clear(now[i], now[i + 1], now[i + 2], falling)) {
        const depth = Math.sqrt(out[0] ** 2 + out[1] ** 2 + out[2] ** 2) || 1e-9, nx = out[0] / depth, ny = out[1] / depth, nz = out[2] / depth;
        now[i] += out[0]; now[i + 1] += out[1]; now[i + 2] += out[2];
        touched[j] = 1;
        if (!falling) continue;
        // Friction holds what would slip by less than it can carry.
        const x = now[i] - old[i], y = now[i + 1] - old[i + 1], z = now[i + 2] - old[i + 2], along = x * nx + y * ny + z * nz;
        const u = x - along * nx, v = y - along * ny, w = z - along * nz, slip = Math.sqrt(u * u + v * v + w * w) || 1e-9, hold = Math.min(1, .5 * depth / slip);
        now[i] -= hold * u; now[i + 1] -= hold * v; now[i + 2] -= hold * w;
      }
    }
    for (let j = 0, i = 0; j < size; j++, i += 3) {
      const calm = touched[j] ? .5 : 1;
      for (let a = 0; a < 3; a++) speed[i + a] = calm * (now[i + a] - old[i + a]);
      touched[j] = 0;
    }
    if (globalThis.TRACE) { if (!k) TRACE.push({ raise, flex, steps: [] }); if ([0, 15, 30, bends - 1, bends + 20, steps - 1].includes(k)) TRACE.at(-1).steps.push({ k, now: now.slice(), colliders: colliders.map((q, n) => [q, legs[n]]) }); }
  }
  return now;
}

const knots = { raise: [20, 45, 70, 90, 115], flex: [20, 55, 88, 120], lean: [0, 40] };

export function seatedCloth(figure, arg, under) { const r = seatedCloth0(figure, arg, under); (globalThis.SEATED ??= []).push({ arg, r }); return r; }
function seatedCloth0(figure, { cols, rows, pattern, free, parted = () => false, give = 1, stiff = .3 }, under) {
  const rest = restOf(figure), frames = legFrames(rest), legs = tubes(rest, under.points, under.weightsOf), size = pattern.length / 3;
  const hip = rest.thigh_l, knee = rest.calf_l;
  // Hand the cloth over from the pelvis to the thighs and on to the shins,
  // and from the left leg to the right across the lap.
  const skin = Array.from({ length: size }, (_, j) => {
    const x = pattern[3 * j], y = pattern[3 * j + 1], left = smoothstep(x, -hip.x, hip.x);
    const thigh = smoothstep(hip.y - y, -.07, .10), shin = smoothstep(knee.y - y, -.10, .10);
    return [1 - thigh, ...[left, 1 - left].flatMap(w => [w * thigh * (1 - shin), w * thigh * shin])];
  }).flat();
  const slide = Float64Array.from({ length: 2 * size }, (_, k) => {
    const j = 3 * (k >> 1), y = pattern[j + 1], z = pattern[j + 2] - hip.z;
    return k % 2 ? clamp(z, -.05, .07) * smoothstep(knee.y - y, -.08, .08) : clamp(z, -.12, .13) * smoothstep(hip.y - y, -.07, .07);
  });
  const wefts = Int32Array.from([...Array(size).keys()].flatMap(j => {
    const next = (j + 1) % cols ? j + 1 : j + 1 - cols;
    return free[j] && !parted(j) && Math.hypot(...[0, 1, 2].map(a => pattern[3 * next + a] - pattern[3 * j + a])) > .02 ? [3 * j, 3 * next] : [];
  }));
  const cloth = { pattern, free, skin, slide, wefts, links: weave({ cols, rows, pattern, free, parted, give, stiff }) };
  let spent = 0;
  const p = new Vector3(), blend = new Matrix4(), names = ['pelvis', 'thigh_l', 'calf_l', 'thigh_r', 'calf_r'];
  const mixed = (j, set) => {
    blend.elements.fill(0);
    names.forEach((name, n) => { for (let k = 0; k < 16; k++) blend.elements[k] += skin[5 * j + n] * set[name].elements[k]; });
    return blend;
  };
  const grid = poseGrid([knots.raise, knots.flex, knots.lean], ([raise, flex, lean]) => {
    const out = new Float32Array(pattern.length);
    if (raise === knots.raise[0]) return out;
    const before = performance.now(), set = frames(raise, flex), tilt = degToRad(lean);
    const down = [0, -Math.cos(tilt), Math.sin(tilt)], up = down.map(v => -v), ahead = [0, up[2] ? -up[2] : 0, up[1]];
    // Whoever has both thighs near level sits on something.
    const elevation = raise - lean;
    let seat = null;
    if (Math.abs(elevation - 90) < 32 && flex > 40) {
      let height = Infinity;
      const q = new Vector3(), calf = rest.calf_l.clone().applyMatrix4(set.thigh_l);
      for (const leg of legs) if (/pelvis|thigh/.test(leg.name)) for (let t = 0; t < leg.rows; t++) for (let c = 0; c < turns; c++) {
        const a = 2 * Math.PI * c / turns, r = leg.reach[t * turns + c];
        q.copy(leg.origin).addScaledVector(leg.axis, t * step).addScaledVector(leg.side, r * Math.sin(a)).addScaledVector(leg.front, r * Math.cos(a)).applyMatrix4(set[leg.name]);
        if (q.z < calf.z - .05) height = Math.min(height, q.x * up[0] + q.y * up[1] + q.z * up[2]);
      }
      seat = { up, ahead, height: height - .003, edge: calf.x * ahead[0] + calf.y * ahead[1] + calf.z * ahead[2] - .09, wide: .27 };
    }
    const shape = simulate(cloth, legs, frames, raise, flex, { gravity: down, seat });
    for (let j = 0; j < size; j++) p.fromArray(shape, 3 * j).applyMatrix4(mixed(j, set).invert()).sub(new Vector3().fromArray(pattern, 3 * j)).toArray(out, 3 * j);
    spent += performance.now() - before;
    return out;
  });
  // The angles of the live skeleton, whichever solver moved it.
  const { skeleton, bones } = figure, turn = new Quaternion(), dir = new Vector3(), next = new Vector3(), inverse = new Matrix4(), live = {};
  const left = new Float32Array(pattern.length), right = new Float32Array(pattern.length);
  const place = name => skeleton.bones.indexOf(bones[name]);
  function pose(out) {
    inverse.copy(figure.root.matrixWorld).invert();
    for (const name of names) live[name] = (live[name] ?? new Matrix4()).multiplyMatrices(inverse, bones[name].matrixWorld).multiply(skeleton.boneInverses[place(name)]);
    const toPelvis = live.pelvis.clone().invert();
    const down = DOWN.clone().transformDirection(inverse).transformDirection(toPelvis), lean = MathUtils.radToDeg(Math.atan2(down.z, -down.y));
    const at = n => next.setFromMatrixPosition(bones[n].matrixWorld).applyMatrix4(inverse).applyMatrix4(toPelvis).clone();
    const angles = sides.map(s => {
      const h = at('thigh_' + s), k = at('calf_' + s), f = at('foot_' + s);
      const thigh = k.clone().sub(h).normalize(), shin = f.sub(k).normalize();
      return { raise: MathUtils.radToDeg(Math.atan2(thigh.z, -thigh.y)), flex: MathUtils.radToDeg(thigh.angleTo(shin)) };
    });
    if (Math.max(...angles.map(a => a.raise)) <= knots.raise[0]) return false;
    angles.forEach(({ raise, flex }, i) => grid.blend([raise, flex, lean], i ? right : left));
    for (let j = 0; j < size; j++) {
      const w = smoothstep(pattern[3 * j], -hip.x, hip.x);
      for (let a = 0; a < 3; a++) p.setComponent(a, pattern[3 * j + a] + lerp(right[3 * j + a], left[3 * j + a], w));
      p.applyMatrix4(mixed(j, live)).toArray(out, 3 * j);
    }
    return true;
  }
  return { pose, legs, get spent() { return spent; }, get solved() { return grid.solved; } };
}
