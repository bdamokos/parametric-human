// Sleeves that are wider than the arm in them: the bag of a kimono, sewn shut below
// the hand, or a bell that opens towards the wrist. They hang from the seam at the
// shoulder and from the arm itself, and are laid again for every pose.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Quaternion, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment } from '../garment.mjs';
import { bodyRounds, patternPoint } from '../shared/body-rounds.mjs';
import { looseSheet, onSheet } from '../shared/loose-sheet.mjs';
import { posedPatch } from './posed-patch.mjs';

const { abs, cos, max, min, PI, sin } = Math;
const smooth = (x, a, b) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// The two rods of an arm in the pattern, and the way out of the crook of the shoulder.
function armOf(figure, side) {
  const sign = side === 'l' ? 1 : -1, shoulder = patternPoint(figure, 'upperarm_' + side), elbow = patternPoint(figure, 'lowerarm_' + side), wrist = patternPoint(figure, 'hand_' + side);
  const along = elbow.clone().sub(shoulder), upper = along.length();
  along.normalize();
  const out = new Vector3(0, 0, sign).cross(along).normalize();
  return { side, sign, shoulder, elbow, wrist, along, out, upper, lower: elbow.distanceTo(wrist) };
}

// Round the upper arm at the seam: how far out the cloth of the body reaches, and
// the stitch of it that a point there goes with.
function seamRing({ geometry, skeleton }, arm, down) {
  const { position, skinIndex, skinWeight } = geometry.attributes, ofArm = skeleton.bones.map(b => /^(upper|lower)arm|^clavicle/.test(b.name)), front = new Vector3().crossVectors(arm.along, arm.out).multiplyScalar(arm.sign), p = new Vector3(), near = [];
  const facing = Math.sign(front.z) || 1;
  front.multiplyScalar(facing);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(arm.shoulder);
    if (p.dot(arm.along) < down - .03 || p.dot(arm.along) > down + .03 || p.length() > .2) continue;
    // The side of the trunk is as near, below the arm.
    let share = 0;
    for (let j = 0; j < 4; j++) if (ofArm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
    if (share < .6) continue;
    near.push({ i, a: Math.atan2(p.dot(front), p.dot(arm.out)), r: Math.hypot(p.dot(front), p.dot(arm.out)), off: abs(p.dot(arm.along) - down) });
  }
  const at = angle => {
    let most = 0, sum = 0, best = null, least = Infinity;
    for (const v of near) {
      const d = abs(Math.atan2(sin(v.a - angle), cos(v.a - angle))), w = max(0, 1 - d / .45);
      most += w * v.r; sum += w;
      if (d + 8 * v.off < least) { least = d + 8 * v.off; best = v.i; }
    }
    const r = (sum ? most / sum : .06) + .002;
    return { id: best, p: arm.shoulder.clone().addScaledVector(arm.along, down).addScaledVector(arm.out, r * cos(angle)).addScaledVector(front, r * sin(angle)) };
  };
  at.mean = near.reduce((sum, v) => sum + v.r, 0) / (near.length || 1);
  return at;
}

/**
 * `cut`: `seam` how far down the upper arm the sleeve is set in, `reach` how much of
 * the way from there to the wrist it covers, `depth` from the fold along the arm to
 * the lower edge, `hole` and `mouth` the openings at the shoulder and the hand,
 * measured from the fold, `closed` that the inner edge is sewn shut below the
 * shoulder as well, and `bell` a sleeve without a lower edge that gets wider towards the hand.
 */
export function* wideSleeves({ figure, own, shells, under, material, dye, lining, cut }) {
  const { seam = .07, reach = 1, depth = .49, hole = .23, mouth = .23, closed, bell, columns = 13, facing = .035 } = cut;
  const across = bell ? 20 : 28, sides = [], meshes = [], { skeleton } = figure;
  for (const side of ['r', 'l']) {
    const arm = armOf(figure, side), width = reach * (arm.upper - seam + arm.lower), step = width / (columns - 1);
    const girth = i => 2 * (bell ? lerp(hole, depth, i / (columns - 1)) : depth), V = (i, j) => j / across * girth(i);
    const apart = (i, j, i2, j2) => Math.hypot((i2 - i) * step, (j2 - j) / across * (girth(i) + girth(i2)) / 2);
    const sheet = looseSheet({ columns, rows: across, apart, loop: true, press: .2, shear: .1, stiff: .22 });
    // Half of it lies in front of the arm, the other half behind.
    const fold = (i, j) => { const v = V(i, j), all = girth(i); return v > all / 2 ? v - all : v; };
    const held = [], join = [], ring = seamRing(shells[0], arm, seam), shell = shells[0];
    for (let j = 0; j < across; j++) {
      // Smooth over the shoulder, with what is too wide gathered under the arm.
      const v = fold(0, j), way = abs(v) / ring.mean, most = (bell ? 1 : .88) * PI, plain = min(.6 * most, hole / ring.mean);
      const angle = way < plain ? way : plain + (most - plain) * (1 - Math.exp((plain - way) / (most - plain)));
      if (abs(v) <= 1.001 * hole) held.push({ k: sheet.at(0, j), ...ring(Math.sign(v) * angle) });
      if (!bell && j && j < across / 2 && V(0, j) > mouth) join.push([3 * sheet.at(columns - 1, j), 3 * sheet.at(columns - 1, across - j)]);
      if (!bell && j && j < across / 2 && closed && V(0, j) > hole) join.push([3 * sheet.at(0, j), 3 * sheet.at(0, across - j)]);
    }
    sheet.pin(held.map(h => h.k));
    const slung = [];
    for (let i = 1; i < columns; i++) for (let j = 1; j < across; j++) slung.push([sheet.at(i, j), sheet.at(i, 0), abs(fold(i, j))]);
    sheet.sling(slung);
    // The two halves never pass through one another.
    const part = [];
    for (let i = 0; i < columns; i++) {
      const way = [0, 0, 0];
      for (let j = 1; j < across / 2; j++) part.push([3 * sheet.at(i, j), 3 * sheet.at(i, across - j), way, j * (across / 2 - j) > 1 && !(join.length && i === columns - 1) ? .008 : .002]);
    }
    sides.push({ arm, sheet, held, join, part, width, step, fold, round: ring.mean });
    yield;
  }
  const upper = side => skeleton.bones.indexOf(figure.bones['upperarm_' + side]), lower = side => skeleton.bones.indexOf(figure.bones['lowerarm_' + side]);

  // The same net carries a fine and a simple cloth. A facing is turned in at the
  // hand, and at the inner edge where that is open.
  for (const level of [0, 1]) {
    const cols = level ? 12 : 40, rows = level ? 28 : 84, positions = [], colors = [], uv = [], joints = [], weights = [], index = [], turned = [], laid = [];
    for (const s of sides) {
      const { arm, sheet, width, fold } = s, start = positions.length / 3, stitches = [], list = Array.from({ length: cols + 1 }, (_, i) => i / cols);
      // Rows close to the edges, where the facing ends.
      if (!level) list.splice(-1, 0, 1 - .012 / width);
      const tall = list.length;
      list.forEach(t => { for (let j = 0; j <= rows; j++) stitches.push([t * (columns - 1), j / rows * across]); });
      const vertex = (t, j, color) => {
        const s0 = seam + t * width, w = smooth(s0, arm.upper - .05, arm.upper + .05), i = t * (columns - 1);
        positions.push(0, 0, 0); colors.push(color.r, color.g, color.b);
        uv.push(s0 / .064, j / rows * 2 * (bell ? lerp(hole, depth, t) : depth) / .064);
        joints.push(upper(arm.side), lower(arm.side), 0, 0); weights.push(1 - w, w, 0, 0);
        return i;
      };
      list.forEach(t => { for (let j = 0; j <= rows; j++) vertex(t, j, dye); });
      const near = t => list.reduce((best, x, i) => abs(x - t) < abs(list[best] - t) ? i : best, 0);
      const quad = (a, b, c, d) => arm.sign < 0 ? index.push(a, b, c, a, c, d) : index.push(a, c, b, a, d, c);
      for (let i = 1; i < tall; i++) for (let j = 1; j <= rows; j++) {
        const a = start + (i - 1) * (rows + 1) + j - 1;
        quad(a, a + rows + 1, a + rows + 2, a + 1);
      }
      // `turn` the edge in: a second layer a little inside the first.
      const edges = [[tall - 1, t => 1 - t]];
      if (!bell && !closed) edges.push([0, t => t]);
      if (!level) for (const [edge, from] of edges) {
        // It has the stitches of the cloth it lies against, so that neither cuts through the other.
        const inward = (edge ? list.map(t => 1 - t).reverse() : list).filter(t => t < facing / width + .01);
        const backs = inward.map((t, n) => {
          const lift = n ? .0024 : .0008;
          const first = positions.length / 3;
          for (let j = 0; j <= rows; j++) {
            // It ends where the edge is sewn shut.
            const v = min(j, rows - j) / rows * 2 * depth, open = bell || !edge ? 1 : 1 - smooth(v, mouth, mouth + .02), at = from(t * open);
            vertex(at, j, lining);
            turned.push({ id: first + j, lift: lift * open, by: start + near(at) * (rows + 1) + j });
            stitches.push([at * (columns - 1), j / rows * across]);
          }
          return first;
        });
        const rim = start + edge * (rows + 1), flip = edge ? 1 : -1;
        for (const [n, b] of backs.entries()) for (let j = 1; j <= rows; j++) {
          const a = n ? backs[n - 1] : rim;
          if (flip > 0) quad(a + j - 1, b + j - 1, b + j, a + j); else quad(a + j - 1, a + j, b + j, b + j - 1);
        }
      }
      laid.push({ start, count: stitches.length, lay: onSheet(sheet, stitches, .55), side: s });
      yield;
    }
    const geometry = own(new BufferGeometry());
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(new Float32Array(positions.length), 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    geometry.setIndex(index);
    const mesh = bindGarment(figure, geometry, material, { lod: level });
    mesh.userData.sewn = true;
    const patch = posedPatch(mesh), whole = patch.around(Uint32Array.from({ length: positions.length / 3 }, (_, i) => i));
    meshes.push({ mesh, patch, laid, turned, whole, out: new Float64Array(positions.length) });
    yield;
  }

  // What they lie on: the arms, the trunk with its sash, and the thighs under a skirt.
  const [{ patch }] = meshes, rounds = bodyRounds(figure, under, patch), body = posedPatch(shells[0]);
  for (const s of sides) {
    const { side } = s.arm;
    s.rods = [rounds.rod('upperarm_' + side, 'lowerarm_' + side), rounds.rod('lowerarm_' + side, 'hand_' + side), rounds.rod('hand_' + side, 'middle_03_' + side)].map(r => rounds.rods.indexOf(r));
    for (const [n, r] of [[0, [.062, .052]], [1, [.050, .034]], [2, [.045, .030]]]) Object.assign(rounds.rods[s.rods[n]], { ra: n ? r[0] * s.round / .058 : s.round - .008, rb: r[1] * s.round / .058 });
    s.thigh = rounds.rods.indexOf(rounds.rod('thigh_' + side, 'calf_' + side, 1, .02));
  }

  // Start from a curtain that falls square off the forearm. Where that itself hangs
  // down, it trails behind and drops from there. Round a bent elbow the cloth is
  // pressed together at first and never stretched, so that no pull drags it through the arm.
  const turn = new Quaternion(), down = new Vector3(), drop = new Vector3(), back = new Vector3(), v = [0, 0, 0], a = new Vector3(), b = new Vector3(), c = new Vector3();
  function solve(s, gravity) {
    const { arm, sheet, held, join, part, step, rods, thigh, round } = s, P = sheet.points;
    const [u, l] = rods.map(n => rounds.posed(n)), up = new Vector3(u[3], u[4], u[5]).normalize(), low = new Vector3(l[3], l[4], l[5]).normalize();
    const square = (out, a) => { out.copy(gravity).addScaledVector(back, .3); return out.addScaledVector(a, -out.dot(a)).normalize(); };
    square(drop, low);
    for (let i = 0; i < columns; i++) {
      const at = seam + i * step, bend = smooth(at, arm.upper - .06, arm.upper + .06);
      a.lerpVectors(up, low, bend).normalize();
      const past = at - arm.upper;
      c.set(l[0], l[1], l[2]).addScaledVector(past < 0 ? up : low, past);
      square(down, a);
      // The front half stays in front of an arm held out, and at the inner side of one that hangs.
      b.crossVectors(a, down).multiplyScalar(-arm.sign);
      for (let n = i * (across / 2 - 1), k = n; k < n + across / 2 - 1; k++) b.toArray(part[k][2]);
      const r = lerp(round - .004, .046, i / (columns - 1)) + .006, quarter = PI / 2 * r;
      for (let j = 0; j < across; j++) {
        const w = s.fold(i, j), h = abs(w), t = min(1, h / quarter) * PI / 2, k = 3 * sheet.at(i, j), hang = max(0, h - quarter);
        const off = Math.sign(w || 1) * (r * sin(t) * (1 - .8 * smooth(hang, 0, .2))), lift = -r * cos(t);
        P[k] = c.x + off * b.x + lift * down.x + hang * drop.x; P[k + 1] = c.y + off * b.y + lift * down.y + hang * drop.y; P[k + 2] = c.z + off * b.z + lift * down.z + hang * drop.z;
      }
    }
    for (const { k, id, p } of held) {
      body.carry(id, p.x, p.y, p.z, v, 0);
      for (let e = 0; e < 3; e++) P[3 * k + e] = v[e];
    }
    const slip = lerp(.03, .24, smooth(-low.dot(gravity), .2, .9));
    const clear = (P, k, last) => {
      rounds.trunk(P, k, .010);
      rounds.along(thigh, P, k, .010);
      for (const n of rods) rounds.along(n, P, k, n === rods[0] ? .006 : .013, last, .8);
      // Where it lies on the forearm it stays, unless the hand is raised.
      const i = Math.floor(k / 3 / across), j = k / 3 - i * across, at = seam + i * step - arm.upper - slip;
      if (at < 0 || min(j, across - j) > 1) return;
      const less = at - (P[k] - l[0]) * low.x - (P[k + 1] - l[1]) * low.y - (P[k + 2] - l[2]) * low.z;
      if (less > 0) { P[k] += less * low.x; P[k + 1] += less * low.y; P[k + 2] += less * low.z; }
    };
    sheet.settle(gravity, { clear, join, part, steps: 70, sweeps: 4, fall: .032 });
  }
  // As the arms hang, or gravity as it would be for them where the pattern holds them out.
  function lay(gravities) {
    patch.refresh();
    body.refresh();
    rounds.update();
    const pelvis = skeleton.bones.indexOf(figure.bones.spine_02);
    patch.follow(pelvis, 0, 0, 0, v); back.set(...v);
    patch.follow(pelvis, 0, 0, -1, v); back.set(v[0] - back.x, v[1] - back.y, v[2] - back.z).normalize();
    sides.forEach((s, n) => solve(s, gravities[n]));
  }
  function show({ patch, laid, turned, whole, out, mesh }) {
    const { position } = mesh.geometry.attributes;
    for (const { start, count, lay } of laid) lay(out.subarray(3 * start, 3 * (start + count)));
    for (let i = 0; i < position.count; i++) patch.write(i, out[3 * i], out[3 * i + 1], out[3 * i + 2]);
    patch.shade(whole);
    if (turned.length) {
      const { normal } = mesh.geometry.attributes, n = [0, 0, 0];
      for (const { id, lift, by } of turned) {
        patch.rotate(by, normal.getX(by), normal.getY(by), normal.getZ(by), n, 0);
        const long = Math.hypot(...n) || 1, k = 3 * id;
        patch.write(id, out[k] - lift * n[0] / long, out[k + 1] - lift * n[1] / long, out[k + 2] - lift * n[2] / long);
      }
      patch.shade(whole);
    }
    position.needsUpdate = true;
  }
  const inverse = new Matrix4(), plumb = new Vector3();
  function weight({ mesh }) {
    inverse.copy(mesh.matrixWorld).invert();
    return plumb.set(0, -1, 0).transformDirection(inverse).clone();
  }
  // As it is cut: the shape beside a body that stands with its arms down.
  const hanging = sides.map(({ arm }) => new Vector3(0, -1, 0).applyQuaternion(turn.setFromUnitVectors(new Vector3(.22 * arm.sign, -.97, .08).normalize(), arm.along)));
  lay(hanging);
  for (const m of meshes) { show(m); m.base = { p: m.mesh.geometry.attributes.position.array.slice(), n: m.mesh.geometry.attributes.normal.array.slice() }; }
  const on = [false, false];
  let known = null;
  return {
    meshes: meshes.map(m => m.mesh), sides, rounds,
    hang(level) {
      const m = meshes[level], now = skeleton.bones.flatMap(b => b.matrixWorld.elements), g = weight(m);
      if (!known || known.some((x, i) => abs(x - now[i]) > 1e-7)) {
        lay([g, g]);
        known = now;
      }
      m.patch.refresh();
      show(m);
      on[level] = true;
    },
    release(level) {
      if (!on[level]) return;
      const { position, normal } = meshes[level].mesh.geometry.attributes;
      position.array.set(meshes[level].base.p);
      normal.array.set(meshes[level].base.n);
      position.needsUpdate = normal.needsUpdate = true;
      on[level] = false;
    },
  };
}
