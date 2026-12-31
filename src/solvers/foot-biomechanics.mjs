// Bare feet that give way: the arch sinks under weight and rises when the toes bend
// back, the pads of heel, ball and toes press flat and go out to the sides, and toes
// grip, lift and fan out. Optional, for adult feet. See docs/foot-biomechanics.md.
import { DynamicDrawUsage, Matrix4, Quaternion, Vector3 } from 'three';
import { SIDES, readBareFeet } from '../shared/bare-feet.mjs';
import { motionStates } from '../shared/cloth.mjs';
import { loadsOf } from '../shared/foot-load.mjs';
import { isAdult } from '../shared/grown.mjs';
import { baseGeometry, copyShape, dents, faces, mountGeometry, releaseShared, shapeChanged, shareGeometry } from '../shared/own-geometry.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';
import { footbeds, footMotion } from '../shared/sole-profile.mjs';
import { runs, upload } from '../shared/upload.mjs';
import { archOf, archUnder, bendFoot, carry, findPads, hangRound, learn, posedAs, pressFoot, pressedBy, restingOn, roundOff, smooth, toesOf, touching, wayBack } from './foot-shape.mjs';
import { readGround } from './ground.mjs';
import { X, Z, face, poseLeg, rigFor, rotation } from './locomotion-rig.mjs';

const { max, min, sqrt, atan2, PI } = Math, DEG = PI / 180;
const length = (x, y, z) => sqrt(x * x + y * y + z * z);
const inside = (value, low, high, name) => {
  if (!Number.isFinite(value) || value < low || value > high) throw new RangeError(`Expected ${name} from ${low} to ${high}`);
  return value;
};
const FIELDS = ['load', 'grip', 'spread', 'lift'];
function readState(given = {}, side) {
  if (given === null || typeof given !== 'object') throw new TypeError('Expected the state of foot ' + side + ' as an object');
  for (const name of Object.keys(given)) if (!FIELDS.includes(name)) throw new RangeError(`Unknown ${name} of foot ${side}. Use ${FIELDS.join(', ')}`);
  const { load, grip = 0, spread = 0, lift = 0 } = given, each = Array.isArray(lift) ? lift : Array(5).fill(lift);
  if (each.length !== 5) throw new RangeError('Expected lift as one angle or five, from the big toe out');
  return { load: load === undefined ? undefined : inside(load, 0, 3, side + '.load'), grip: inside(grip, 0, 1, side + '.grip'), spread: inside(spread, 0, 1, side + '.spread'), lift: each.map(angle => inside(angle, -20, 45, side + '.lift')) };
}

// What turns the points of one mesh into numbers for the graphics card.
function surface(mesh, tables, follow) {
  const source = mesh.geometry, geometry = shareGeometry(source), { position, normal } = source.attributes;
  geometry.groups = source.groups.map(group => ({ ...group }));
  geometry.drawRange = { ...source.drawRange };
  geometry.attributes.position = position.clone().setUsage(DynamicDrawUsage);
  geometry.attributes.normal = normal.clone().setUsage(DynamicDrawUsage);
  // The points of the tables one after another, those of one place on the skin under one number.
  const starts = [], all = tables.flatMap(table => { starts.push((starts.at(-1) ?? 0) + (tables[starts.length - 1]?.count ?? 0)); return [...table.ids]; });
  const slot = new Int32Array(position.count).fill(-1), place = new Int32Array(all.length), places = new Map(), first = [];
  tables.forEach((table, t) => table.ids.forEach((i, n) => {
    const key = t + ',' + [0, 1, 2].map(k => Math.round(1e3 * table.rest[3 * n + k])).join();
    if (!places.has(key)) { places.set(key, places.size); first.push(n); }
    slot[i] = starts[t] + n;
    place[slot[i]] = places.get(key);
  }));
  // The triangles of each table. None goes from one foot to the other.
  const { index } = source, faces = tables.map(() => []);
  for (let f = 0; f < index.count; f += 3) {
    const face = [0, 1, 2].map(k => slot[index.getX(f + k)]);
    if (face.every(at => at >= 0)) { const t = starts.findLastIndex(start => start <= face[0]); faces[t].push(...face.map(at => at - starts[t])); }
  }
  // The neighbours of each point, over the seams of the texture too.
  const ring = Array.from({ length: places.size }, () => new Map());
  faces.forEach((own, t) => own.forEach((n, c) => { for (const other of [1, 2]) { const b = place[starts[t] + own[c - c % 3 + (c + other) % 3]]; ring[place[starts[t] + n]].set(b, first[b]); } }));
  tables.forEach((table, t) => {
    if (table.nails) return;
    table.from = new Uint32Array(table.count + 1);
    table.near = [];
    for (let n = 0; n < table.count; n++) { table.near.push(...ring[place[starts[t] + n]].values()); table.from[n + 1] = table.near.length; }
    table.near = Uint32Array.from(table.near);
  });
  const at = (key, out = new Float64Array(3 * places.size)) => {
    out.fill(0);
    tables.forEach((table, t) => {
      const own = faces[t], start = starts[t], P = table[key];
      for (let f = 0; f < own.length; f += 3) {
        const i = 3 * own[f], j = 3 * own[f + 1], k = 3 * own[f + 2];
        const ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (let e = 0; e < 3; e++) { const o = 3 * place[start + own[f + e]]; out[o] += nx; out[o + 1] += ny; out[o + 2] += nz; }
      }
    });
    return out;
  };
  const before = at('rest'), after = before.slice(), folded = before.slice();
  // A sixth of the cross products round a point is the area it stands for, a third of each triangle.
  const members = new Int32Array(places.size);
  for (const p of place) members[p]++;
  tables.forEach((table, t) => { table.area = Float64Array.from({ length: 3 * table.count }, (_, o) => { const p = place[starts[t] + (o / 3 | 0)]; return before[3 * p + o % 3] / 6 / members[p]; }); });
  // The normals as drawn, with those of the shape of this person.
  const drawn = new Float64Array(3 * all.length);
  all.forEach((i, n) => { for (let k = 0; k < 3; k++) {
    drawn[3 * n + k] = normal.getComponent(i, k);
    source.morphAttributes.normal?.forEach((target, m) => { drawn[3 * n + k] += (mesh.morphTargetInfluences?.[m] ?? 0) * target.getComponent(i, k); });
  } });
  // Small gaps are closed, so that little is sent.
  const ranges = runs(all, 200);
  let key;
  const drawShape = (key, below) => {
    const { source } = layer;
    if (below) copyShape(geometry, source, below);
    const { position: to, normal: turned } = geometry.attributes, { position, normal } = source.attributes;
    if (key) at(key, after);
    // Triangles that bones fold against each other are not the ones of the bind pose.
    if (key && !tables[0].nails) { for (const table of tables) posedAs(table); at('posed', folded); }
    tables.forEach((table, t) => {
      const { sign: s, ids, moved, rest, share, even, t: ahead } = table, start = starts[t];
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n], o = 3 * n;
        let x = position.getX(i), y = position.getY(i), z = position.getZ(i);
        if (key) { x += s * (moved[o] - rest[o]) / 1e3; y += (moved[o + 1] - rest[o + 1]) / 1e3; z += (moved[o + 2] - rest[o + 2]) / 1e3; }
        to.setXYZ(i, x, y, z);
        x = normal.getX(i); y = normal.getY(i); z = normal.getZ(i);
        const q = 3 * place[start + n], a = key ? length(before[q], before[q + 1], before[q + 2]) : 0;
        let nx = after[q], ny = after[q + 1], nz = after[q + 2], b = length(nx, ny, nz);
        if (a && b) {
          const near = table.nails ? 0 : max(smooth(.34, .46, ahead[n]), share?.[n] ?? 0);
          if (near) {
            const back = wayBack(table, n, folded[q], folded[q + 1], folded[q + 2]), c = length(back[0], back[1], back[2]);
            if (c) {
              // Reflecting the right table reverses its triangle winding. Match
              // that winding before blending in the normal from the posed skin.
              const area = s * b / c;
              nx += near * (area * back[0] - nx);
              ny += near * (area * back[1] - ny);
              nz += near * (area * back[2] - nz);
              b = length(nx, ny, nz) || 1;
            }
          }
          // The table is mirrored on one side, which turns its triangles over. A pad that hangs round has lost the
          // flat faces that the difference would bring back.
          const d = 3 * (start + n), hx = drawn[d], hy = drawn[d + 1], hz = drawn[d + 2], long = length(hx, hy, hz), old = 1 - (even?.[n] ?? 0);
          const tx = old * hx + long * (nx / b - old * before[q] / a), ty = old * hy + s * long * (ny / b - old * before[q + 1] / a), tz = old * hz + s * long * (nz / b - old * before[q + 2] / a), size = length(tx, ty, tz) || 1;
          x += tx * long / size - hx;
          y += ty * long / size - hy;
          z += tz * long / size - hz;
        }
        turned.setXYZ(i, x, y, z);
      }
    });
    for (const attribute of [to, turned]) for (const list of [ranges, below ?? []]) upload(attribute, list);
  };
  const layer = mountGeometry(mesh, geometry, source, (active, below) => {
    drawShape(active ? key : undefined, below);
    if (mesh.geometry === geometry) follow(mesh);
    return [...ranges, ...below];
  });
  return {
    write(next) {
      key = next;
      drawShape(key);
      shapeChanged(geometry, ranges);
      follow(mesh);
    },
    dispose() {
      releaseShared(geometry, source);
      follow(mesh);
    },
  };
}

// How far the toes are bent back at the joint of the skeleton, in degrees.
const turnOf = (bone, inverse) => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(new Matrix4().multiplyMatrices(bone.matrixWorld, inverse)));
function bentBack(skeleton, foot, ball) {
  const [a, b] = [foot, ball].map(k => turnOf(skeleton.bones[k], skeleton.boneInverses[k])), { x, w } = a.invert().multiply(b);
  return -2 * atan2(w < 0 ? -x : x, Math.abs(w)) / DEG;
}

/**
 * Bring the bare feet of an adult to life. `ground` is a height in metres, a callback
 * `(x, z)` or an object with `height`, as for walking. Call `update()` after each pose.
 */
export function createFootBiomechanics(figure, { ground = 0, ...rest } = {}) {
  if (Object.keys(rest).length) throw new RangeError('Unknown ' + Object.keys(rest)[0] + ' in the options. Use ground');
  if (!isAdult(figure)) throw new RangeError('Foot biomechanics is for adult figures');
  const level = typeof ground === 'number';
  if (level && !Number.isFinite(ground)) throw new TypeError('Expected ground as a finite height');
  const heights = level ? null : readGround(ground);
  figure.root.updateMatrixWorld(true);
  dents.get(figure)?.lift();
  const { sides, floor } = readBareFeet(figure) ?? (() => { throw new RangeError('Foot biomechanics needs bare feet, without shoes or socks'); })();
  const { skeleton } = figure, meshes = new Map(), frames = { l: new Float64Array(36), r: new Float64Array(36) };
  for (const side of SIDES) {
    const foot = sides[side], [finest] = foot.tables;
    for (const table of foot.tables) {
      table.sign = foot.sign;
      if (!meshes.has(table.mesh)) meshes.set(table.mesh, []);
      meshes.get(table.mesh).push(table);
    }
    // The arch of this person, from the free height under its inner edge.
    let free = Infinity;
    for (let n = 0; n < finest.count; n++) if (Math.abs(finest.t[n] - .42) < .06 && finest.across[n] > .04 && finest.across[n] < .3) free = min(free, finest.rest[3 * n + 1]);
    for (const table of foot.tables) table.frame = frames[side];
    foot.arch = archOf(free);
    foot.bones = ['calf_', 'foot_', 'ball_'].map(name => skeleton.bones.findIndex(bone => bone.name === name + side));
    // The joint of the toes, in the space of the tables.
    const joint = new Matrix4().copy(skeleton.boneInverses[foot.bones[2]]).invert().elements;
    foot.ball = [1e3 * foot.sign * joint[12], 1e3 * (joint[13] - floor), 1e3 * joint[14]];
    foot.toes.forEach((toe, k) => {
      const own = [];
      for (let n = 0; n < finest.count; n++) if (finest.toe[5 * n + k] > .9 && finest.along[5 * n + k] > toe.reach - (k ? 14 : 22)) own.push([...finest.rest.subarray(3 * n, 3 * n + 3), finest.along[5 * n + k]]);
      own.sort((a, b) => a[1] - b[1]);
      toe.stands = own[0][1];
      // The underside and the tip are what a curled toe stands on.
      const soles = own.filter(p => p[1] < toe.stands + 9);
      toe.soles = soles.filter((_, i) => i % Math.ceil(soles.length / 36) === 0);
    });
  }
  for (const foot of Object.values(sides)) for (const table of foot.tables) { findPads(foot, table); learn(foot, table); }
  // Walks measure the soles once, as they are in stance.
  rigFor(skeleton);
  const follow = mesh => {
    const { geometry } = mesh, base = baseGeometry(geometry);
    for (const hook of figure.plugins?.values() ?? []) {
      hook.followFootFit?.(mesh, base.attributes.position, geometry === base ? undefined : geometry.attributes.position);
    }
  };
  const surfaces = [...meshes].map(([mesh, tables]) => surface(mesh, tables, follow));
  for (const foot of Object.values(sides)) for (const table of foot.tables) if (table.near) hangRound(table);
  dents.get(figure)?.press();
  const m = new Matrix4(), p = new Vector3();
  let last, lastBeds, request, report;
  // A pose is set down on the feet as modelled.
  const { setPose } = figure, posed = entry => {
    settle();
    return setPose(entry);
  };
  figure.setPose = posed;
  const refit = () => request && apply(request);
  footMotion.set(figure, refit);
  function settle() {
    if (!last) return;
    last = undefined;
    request = undefined;
    dents.get(figure)?.lift();
    for (const one of surfaces) one.write();
    dents.get(figure)?.press();
  }

  function measure() {
    figure.root.updateMatrixWorld(true);
    const unit = skeleton.getBoneByName('pelvis').getWorldScale(p).y;
    for (const side of SIDES) sides[side].bones.forEach((b, k) => {
      const e = m.multiplyMatrices(skeleton.bones[b].matrixWorld, skeleton.boneInverses[b]).elements, f = frames[side], o = 12 * k;
      for (let i = 0; i < 3; i++) {
        f[o + i] = sides[side].sign * e[i] / unit;
        f[o + 3 + i] = e[4 + i] / unit;
        f[o + 6 + i] = e[8 + i] / unit;
        f[o + 9 + i] = 1e3 * (e[4 + i] * floor + e[12 + i]) / unit;
      }
    });
    const under = level ? () => 1e3 * ground / unit : (x, z) => 1e3 * heights.height(x * unit / 1e3, z * unit / 1e3) / unit;
    return { floor: level ? Object.assign(under, { level: ground }) : under, unit };
  }
  function followShoes() {
    if (figure.disposed) return;
    const beds = footbeds.get(figure);
    if (beds?.entry === figure.entry) beds?.follow?.(beds);
  }

  function update(state = {}) {
    if (!surfaces.length) throw new Error('These feet are disposed');
    for (const side of Object.keys(state)) if (!SIDES.includes(side)) throw new RangeError('Expected feet l and r, not ' + side);
    const before = report;
    const next = apply(Object.fromEntries(SIDES.map(side => [side, readState(state[side], side)])));
    if (next !== before) followShoes();
    return next;
  }

  function apply(asked) {
    const { floor, unit } = measure(), contact = footbeds.get(figure);
    const beds = contact?.entry === figure.entry ? contact : undefined;
    const key = JSON.stringify([asked, [...frames.l, ...frames.r].map(v => Math.round(1e7 * v))]);
    if (level && key === last && beds === lastBeds) return report;
    last = key;
    lastBeds = beds;
    request = asked;
    const grounds = Object.fromEntries(SIDES.map(side => {
      const bed = beds?.[side === 'l' ? 'left' : 'right'];
      return [side, bed ? (x, z) => max(floor(x, z), 1e3 * bed.height(x * unit / 1e3, z * unit / 1e3) / unit) : floor];
    }));
    for (const { tables } of Object.values(sides)) for (const table of tables) carry(table);
    const resting = Object.fromEntries(SIDES.map(side => { const [finest] = sides[side].tables; return [side, restingOn(finest, finest.rest, grounds[side])]; })), touch = Object.fromEntries(SIDES.map(side => [side, touching(resting[side])]));
    const loads = loadsOf(skeleton, Object.fromEntries(SIDES.map(side => [side, max(...Object.values(touch[side]))])), figure.entry?.seat);
    report = {};
    for (const side of SIDES) {
      const under = grounds[side];
      const foot = sides[side], own = { ...asked[side], load: asked[side].load ?? loads[side] }, bent = bentBack(skeleton, foot.bones[1], foot.bones[2]);
      // The upper limits active extension. Move the toes and
      // nails together up to that limit, leaving push-off independent.
      const room = beds?.[side === 'l' ? 'left' : 'right']?.toeRoom;
      if (room) own.lift = own.lift.map((angle, k) => {
        const limit = atan2(room, foot.toes[k].reach) / DEG;
        return angle > 0 ? limit * Math.tanh(angle / limit) : angle;
      });
      const turns = toesOf(foot, own, frames[side], under), toes = bent + .5 * own.lift[0] + .1 * (own.lift[1] + own.lift[2] + own.lift[3] + own.lift[4]), by = archUnder({ ...own, toes }, foot.arch);
      for (const table of foot.tables) bendFoot(foot, table, by, turns, bent);
      const low = restingOn(foot.tables[0], foot.tables[0].moved, under), give = pressedBy(own.load, touching(low));
      for (const table of foot.tables) roundOff(table, give, bent);
      const wider = pressFoot(foot.tables, give, under, max(0, -min(...Object.values(low))));
      report[side] = { load: own.load, toes: bent, arch: by.weight + by.wind, pressed: { heel: give[0], ball: give[1], toe: give[2] }, wider: { heel: wider.heel, ball: wider.ball } };
    }
    dents.get(figure)?.lift();
    for (const one of surfaces) one.write('moved');
    dents.get(figure)?.press();
    // Hairs on the back of the foot stand on its skin.
    for (const hook of figure.plugins?.values() ?? []) hook.follow?.();
    return report;
  }
  return {
    update,
    dispose() {
      if (!surfaces.length) return;
      if (figure.setPose === posed) figure.setPose = setPose;
      if (footMotion.get(figure) === refit) footMotion.delete(figure);
      last = undefined;
      request = undefined;
      dents.get(figure)?.lift();
      for (const one of surfaces.splice(0)) one.dispose();
      dents.get(figure)?.press();
      if (!figure.disposed) faces.get(figure)?.();
      for (const hook of figure.plugins?.values() ?? []) hook.follow?.();
      followShoes();
    },
  };
}

/**
 * Roll the feet of a posed figure up onto the ball, `{ l, r }` in degrees, with the toes flat
 * on the floor. With both heels up the body rises, with one that knee bends.
 */
export function raiseHeels(figure, { l = 0, r = 0 } = {}) {
  if (!isAdult(figure)) throw new RangeError('Raising heels with foot biomechanics is for adult figures');
  inside(l, 0, 60, 'l');
  inside(r, 0, 60, 'r');
  if (!l && !r) return;
  figure.root.updateMatrixWorld(true);
  const rig = rigFor(figure.skeleton), scale = figure.root.parent?.getWorldScale(new Vector3()).y ?? 1, heading = ({ b, q }) => {
    const ahead = Z.clone().applyQuaternion(b.getWorldQuaternion(new Quaternion()).multiply(q.clone().invert()));
    return atan2(-ahead.x, ahead.z);
  };
  const body = heading(rig.pelvis), legs = [['left', l], ['right', r]].map(([side, angle]) => {
    const leg = rig[side], pitch = -angle * DEG, yaw = heading(leg.foot), sole = bend => leg.sole ? leg.sole(pitch, bend).height : leg.ball.y - rolled.y, rolled = leg.ball.clone().applyQuaternion(rotation(X, -pitch));
    // A ball that gives way stays flat under the joint of the toes, and is pressed by all the weight.
    const up = footMotion.has(figure) ? leg.ball.y - rolled.y - .002 * leg.ball.z / .12 * Math.sin(min(1, angle / 35) * PI / 2) : sole(-pitch) - (leg.sole ? leg.height : 0);
    const rise = new Vector3(0, up, leg.ball.z - rolled.z);
    return { leg, pitch, toeBend: -pitch, yaw, rise, ankle: leg.foot.b.getWorldPosition(new Vector3()).add(rise.clone().applyQuaternion(face(yaw))) };
  });
  // The body goes up with the lower heel, and ahead until it is over both balls.
  const [a, b] = legs, move = new Vector3(0, min(a.rise.y, b.rise.y), (a.rise.z + b.rise.z) / 2 * min(1, 2 * min(l, r) / (l + r))).applyQuaternion(face(body));
  figure.root.position.addScaledVector(move, 1 / scale);
  figure.root.updateMatrixWorld(true);
  for (const { leg, pitch, toeBend, yaw, ankle } of legs) {
    const hip = leg.hip.b.getWorldPosition(new Vector3());
    poseLeg(leg, { hip, ankle, pitch, toeBend, yaw }, body);
  }
  figure.root.updateMatrixWorld(true);
  const cloth = motionStates.get(figure);
  if (cloth) cloth.quietly(() => cloth.follow(cloth.level()));
  figure.followJoints?.();
}

// What idle toes do: how much each lifts in degrees, and how far they curl.
const HABITS = [{ lift: [17, 2, 0, 0, 0] }, { lift: [11, 13, 13, 12, 10] }, { lift: [0, 4, 6, 8, 8] }, { grip: .4 }, { grip: .25, spread: .15 }, { lift: [6, 3, 2, 1, 1], spread: .35 }];

/**
 * Small movements of the toes of someone who stands, at any second in any order. Returns
 * `{ l, r }` with `grip`, `spread` and `lift` for `update`. `restlessness` 1 is one movement
 * of each foot in about 12 seconds.
 */
export function sampleToes(t, { seed = 0, restlessness = 1 } = {}) {
  if (!Number.isFinite(t)) throw new TypeError('Expected finite seconds');
  inside(restlessness, 0, 4, 'restlessness');
  return Object.fromEntries(SIDES.map((side, s) => {
    const out = { grip: 0, spread: 0, lift: [0, 0, 0, 0, 0] };
    if (!restlessness) return [side, out];
    const key = keyOf(seed, 71 + s), period = 12 / restlessness, k = Math.floor(t / period), of = slot => draw(key, k, slot);
    const rise = .28 + .3 * of(1), hold = min(period - .9 - 2 * rise, .15 + 1.6 * of(2) ** 2), all = 2.2 * rise + hold, from = (period - all) * of(3), u = t - k * period - from;
    const share = smooth(0, rise, u) * (1 - smooth(rise + hold, all, u)) * (.55 + .45 * of(4)), { lift, grip = 0, spread = 0 } = HABITS[Math.floor(of(5) * HABITS.length)];
    // Now and then the toes go twice.
    const twice = of(6) < .3 ? 1 - .7 * smooth(.35, .5, u / all) * (1 - smooth(.5, .65, u / all)) : 1;
    return [side, { grip: grip * share * twice, spread: spread * share, lift: out.lift.map((_, i) => (lift?.[i] ?? 0) * share * twice) }];
  }));
}
