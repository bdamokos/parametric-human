// Sleeves that are wider than the arm in them: the bag of a kimono, sewn shut below
// the hand, or a bell that opens towards the wrist. They hang from the seam at the
// shoulder and from the arm itself, and are laid again for every pose.
import { Quaternion, Vector3 } from 'three';
import { bodyRounds, patternPoint } from '../shared/body-rounds.mjs';
import { looseSheet, onSheet } from '../shared/loose-sheet.mjs';
import { clothDraft, hungCloth } from './hung-cloth.mjs';
import { posedPatch } from './posed-patch.mjs';

const { abs, cos, max, min, PI, sin } = Math;
const smooth = (x, a, b) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const SLANT = 1.3;

// The two rods of an arm in the pattern, and the way out of the crook of the shoulder.
function armOf(figure, side) {
  const sign = side === 'l' ? 1 : -1, shoulder = patternPoint(figure, 'upperarm_' + side), elbow = patternPoint(figure, 'lowerarm_' + side), wrist = patternPoint(figure, 'hand_' + side);
  const along = elbow.clone().sub(shoulder), upper = along.length();
  along.normalize();
  const out = new Vector3(0, 0, sign).cross(along).normalize();
  return { side, sign, shoulder, elbow, wrist, along, out, upper, lower: elbow.distanceTo(wrist) };
}

// The seam round the arm runs like an armhole: high on the outer side, where the
// shoulder stands out furthest, and `low` under the arm. `at(angle)` tells how far out
// the cloth of the body reaches there, and the stitch of it that the point goes with.
function seamRing({ geometry, skeleton }, arm, low) {
  const { position, skinIndex, skinWeight } = geometry.attributes, ofArm = skeleton.bones.map(b => /^(upper|lower)arm|^clavicle/.test(b.name)), front = new Vector3().crossVectors(arm.along, arm.out).multiplyScalar(arm.sign), p = new Vector3(), near = [];
  const facing = Math.sign(front.z) || 1;
  front.multiplyScalar(facing);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(arm.shoulder);
    const down = p.dot(arm.along);
    if (down < -.01 || down > low + .03 || p.length() > .2) continue;
    // The side of the trunk is as near, below the arm.
    let share = 0;
    for (let j = 0; j < 4; j++) if (ofArm[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
    if (share < .6) continue;
    near.push({ i, a: Math.atan2(p.dot(front), p.dot(arm.out)), r: Math.hypot(p.dot(front), p.dot(arm.out)), down });
  }
  let high = .02, widest = 0;
  for (let down = .02; down < low; down += .005) {
    const round = near.filter(v => abs(v.a) < .3 && abs(v.down - down) < .008), r = round.reduce((sum, v) => sum + v.r, 0) / round.length;
    if (r > widest + .0005) { widest = r; high = down; }
  }
  const at = angle => {
    const down = lerp(low, high, smooth(cos(angle), -.4, .8));
    let most = 0, sum = 0, best = null, least = Infinity;
    for (const v of near) {
      const d = abs(Math.atan2(sin(v.a - angle), cos(v.a - angle))), off = abs(v.down - down), w = max(0, 1 - d / .3) * max(0, 1 - off / .018);
      most += w * v.r; sum += w;
      if (d + 8 * off < least) { least = d + 8 * off; best = v.i; }
    }
    const r = (sum ? most / sum : .06) + .003;
    return { id: best, down, r, p: arm.shoulder.clone().addScaledVector(arm.along, down).addScaledVector(arm.out, r * cos(angle)).addScaledVector(front, r * sin(angle)) };
  };
  const last = near.filter(v => v.down > low - .03);
  at.mean = last.reduce((sum, v) => sum + v.r, 0) / (last.length || 1);
  return at;
}

/**
 * `cut`: `seam` how far down the arm the sleeve is set in on the inner side, `reach` how much of
 * the way from there to the wrist it covers, `depth` from the fold along the arm to
 * the lower edge, `hole` and `mouth` the openings at the shoulder and the hand,
 * measured from the fold, `closed` that the inner edge is sewn shut below the
 * shoulder as well, `bell` a sleeve without a lower edge that gets wider towards the hand,
 * and `edging` lines of another colour, `{ dye, lines: [[from, to]] }` in metres off the hand.
 */
export function* wideSleeves({ figure, own, shells, under, material, dye, lining, cut }) {
  const { seam = .07, reach = 1, depth = .49, hole = .23, mouth = .23, closed, bell, columns = 15, facing = .035, edging } = cut;
  const across = bell ? 20 : 28, sides = [], drafts = [], { skeleton } = figure;
  for (const side of ['r', 'l']) {
    const arm = armOf(figure, side), width = reach * (arm.upper - seam + arm.lower), ring = seamRing(shells[0], arm, seam);
    const girth = i => 2 * (bell ? lerp(hole, depth, i / (columns - 1)) : depth), V = (i, j) => j / across * girth(i);
    // Half of it lies in front of the arm, the other half behind.
    const fold = (i, j) => { const v = V(i, j), all = girth(i); return v > all / 2 ? v - all : v; };
    // Smooth over the shoulder, with what is too wide gathered under the arm.
    const round = v => {
      const way = abs(v) / ring.mean, most = (bell ? 1 : .88) * PI, plain = min(.6 * most, hole / ring.mean);
      return Math.sign(v) * (way < plain ? way : plain + (most - plain) * (1 - Math.exp((plain - way) / (most - plain))));
    };
    const starts = Array.from({ length: across }, (_, j) => ring(round(fold(0, j))));
    // From the joint of the shoulder down the arm.
    const far = Float64Array.from({ length: columns * across }, (_, k) => lerp(starts[k % across].down, seam + width, Math.floor(k / across) / (columns - 1)));
    const along = (i, j) => far[i * across + (j + across) % across];
    const apart = (i, j, i2, j2) => Math.hypot((along(i2, j) - along(i, j) + along(i2, j2) - along(i, j2)) / 2, (j2 - j) / across * (girth(i) + girth(i2)) / 2);
    const sheet = looseSheet({ columns, rows: across, apart, loop: true, press: .03, shear: .03, stiff: .05 });
    const held = [], join = [];
    for (let j = 0; j < across; j++) {
      if (abs(fold(0, j)) <= 1.001 * hole) held.push({ k: sheet.at(0, j), ...starts[j] });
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
      for (let j = 1; j < across / 2; j++) part.push([3 * sheet.at(i, j), 3 * sheet.at(i, across - j), [0, 0, 0], j * (across / 2 - j) > 1 && !(join.length && i === columns - 1 && V(i, j) > mouth) ? .008 : .002]);
    }
    sides.push({ arm, sheet, held, join, part, width, far, fold, round: ring.mean, outer: min(ring.mean, ring(0).r), next: [] });
    yield;
  }
  const upper = side => skeleton.bones.indexOf(figure.bones['upperarm_' + side]), lower = side => skeleton.bones.indexOf(figure.bones['lowerarm_' + side]);

  // The same net carries a fine and a simple cloth. A facing is turned in at the
  // hand, and at the inner edge where that is open.
  for (const level of [0, 1]) {
    const cols = level ? 12 : bell ? 28 : 40, rows = level ? 28 : bell ? 60 : 84, draft = clothDraft(), { index, turned, laid } = draft;
    for (const s of sides) {
      const { arm, sheet, width, fold } = s, start = draft.count, stitches = [], list = Array.from({ length: cols + 1 }, (_, i) => i / cols);
      // More of them round the elbow, and close to the edges, where the facing ends.
      list.push(...(level ? [-.02, .02] : [-.045, -.032, -.019, -.006, .006, .019, .032, .045]).map(at => (arm.upper - seam + at) / width));
      if (!level) list.splice(-1, 0, 1 - .012 / width);
      const lines = edging?.lines ?? [];
      if (!level) list.push(...lines.flatMap(([from, to]) => [from - .0008, from, to, to + .0008].map(x => 1 - x / width)));
      list.sort((a, b) => a - b);
      const gold = t => !level && lines.some(([from, to]) => (1 - t) * width > from - 1e-6 && (1 - t) * width < to + 1e-6);
      const tall = list.length;
      list.forEach(t => { for (let j = 0; j <= rows; j++) stitches.push([t * (columns - 1), j / rows * across]); });
      const vertex = (t, j, color) => {
        const s0 = seam + t * width, w = smooth(s0, arm.upper - .05, arm.upper + .05);
        draft.vertex(color, s0 / .064, j / rows * 2 * (bell ? lerp(hole, depth, t) : depth) / .064, [[upper(arm.side), 1 - w], [lower(arm.side), w]]);
      };
      list.forEach(t => { for (let j = 0; j <= rows; j++) vertex(t, j, gold(t) ? edging.dye : dye); });
      const near = t => list.reduce((best, x, i) => abs(x - t) < abs(list[best] - t) ? i : best, 0);
      const quad = (a, b, c, d) => arm.sign < 0 ? index.push(a, b, c, a, c, d) : index.push(a, c, b, a, d, c);
      for (let i = 1; i < tall; i++) for (let j = 1; j <= rows; j++) {
        const a = start + (i - 1) * (rows + 1) + j - 1;
        quad(a, a + rows + 1, a + rows + 2, a + 1);
      }
      // `turn` the edge in: a second layer a little inside the first. The inner edge is
      // faced with the cloth itself.
      const edges = [[tall - 1, t => 1 - t]];
      if (!bell && !closed) edges.push([0, t => t]);
      if (!level) for (const [edge, from] of edges) {
        // It has the stitches of the cloth it lies against, so that neither cuts through the other.
        const inward = (edge ? list.map(t => 1 - t).reverse() : list).filter(t => t < facing / width + .01);
        // It ends where the edge is sewn shut.
        const js = Array.from({ length: rows + 1 }, (_, j) => j).filter(j => bell || !edge || min(j, rows - j) / rows * 2 * depth < mouth - .010);
        const backs = inward.map((t, n) => {
          const first = draft.count, at = from(t);
          for (const j of js) {
            vertex(at, j, edge ? lining : dye);
            turned.push({ id: draft.count - 1, lift: n ? .0024 : .0008, by: start + near(at) * (rows + 1) + j });
            stitches.push([at * (columns - 1), j / rows * across]);
          }
          return n => first + n;
        });
        const rim = n => start + edge * (rows + 1) + js[n], flip = edge ? 1 : -1;
        for (const [n, b] of backs.entries()) for (let k = 1; k < js.length; k++) {
          if (js[k] - js[k - 1] > 1) continue;
          const a = n ? backs[n - 1] : rim;
          if (flip > 0) quad(a(k - 1), b(k - 1), b(k), a(k)); else quad(a(k - 1), a(k), b(k), b(k - 1));
        }
      }
      laid.push({ start, lay: onSheet(sheet, stitches, .55) });
      s.next[level] = { start, at: Uint32Array.from(stitches, ([u, v]) => sheet.at(Math.round(u), Math.round(v))) };
      yield;
    }
    drafts.push(draft);
    yield;
  }

  // What they lie on: the arms, the trunk with its sash, and the thighs under a skirt.
  const body = posedPatch(shells[0]), rounds = bodyRounds(figure, under, body);
  for (const s of sides) {
    const { side } = s.arm;
    s.rods = [rounds.rod('upperarm_' + side, 'lowerarm_' + side), rounds.rod('lowerarm_' + side, 'hand_' + side), rounds.rod('hand_' + side, 'middle_03_' + side)].map(r => rounds.rods.indexOf(r));
    for (const [n, r] of [[0, [.062, .056]], [1, [.050, .034]], [2, [.045, .030]]]) Object.assign(rounds.rods[s.rods[n]], { ra: n ? r[0] * s.round / .058 : s.outer - .003, rb: r[1] * s.round / .058 });
    const thigh = rounds.rods.indexOf(rounds.rod('thigh_' + side, 'calf_' + side, 1, .02));
    s.near = rounds.nearby(columns * across, .010, [[thigh, .010], [s.rods[0], .012, .8, .011], [s.rods[1], .013, .8, .006], [s.rods[2], .013, .8]]);
  }

  // Start from a curtain that falls square off the forearm. Where that itself hangs
  // down, it trails behind and drops from there. Round a bent elbow the cloth is
  // pressed together at first and never stretched, so that no pull drags it through the arm.
  const turn = new Quaternion(), down = new Vector3(), drop = new Vector3(), back = new Vector3(), aside = new Vector3(), v = [0, 0, 0], a = new Vector3(), b = new Vector3(), c = new Vector3();
  function solve(s, gravity) {
    const { arm, sheet, held, join, part, far, rods, near, outer } = s, P = sheet.points;
    for (const [, , way] of part) way.fill(0);
    const [u, l] = rods.map(n => rounds.posed(n)), up = new Vector3(u[3], u[4], u[5]).normalize(), low = new Vector3(l[3], l[4], l[5]).normalize();
    // All along the arm the bag hangs the way it does from the forearm, so that it goes round
    // the same side of a bent elbow: the outer one, where the forearm stands upright.
    aside.copy(back).multiplyScalar(.3).addScaledVector(up, .25).addScaledVector(low, -.25);
    const square = (out, way, a) => { out.copy(way).add(aside); return out.addScaledVector(a, -out.dot(a)).normalize(); };
    square(drop, gravity, low);
    const straight = up.dot(low), behind = smooth(up.dot(back), .1, .5), hangs = 1 - smooth(-low.dot(gravity), .3, .7), bent = smooth(-straight, -lerp(.65, .92, behind), -lerp(.5, .6, behind)) * hangs;
    // It turns a sharper corner at the elbow under a forearm that is raised.
    const around = lerp(.04, .06, hangs);
    // How much the cloth is held at the arm, from a slight bend on.
    const tight = max(bent, smooth(-straight, -.85, -.7) * hangs * (1 - behind));
    // Along a straight arm that hangs, the cloth slants down from it: it gives that way
    // without stretching. A bent one would come through it, at the elbow or near the shoulder.
    drop.addScaledVector(low, SLANT * smooth(low.dot(gravity), .5, .95) * smooth(straight, lerp(.75, .9, behind), lerp(.9, .98, behind))).normalize();
    // The seam turns with the arm, and so does the cloth next to it round a bent one.
    body.carry(held[0].id, held[0].p.x, held[0].p.y, held[0].p.z, v, 0);
    c.set(v[0] - u[0], v[1] - u[1], v[2] - u[2]);
    square(down, drop, up);
    const twist = Math.atan2(-c.dot(b.crossVectors(up, down)), -c.dot(down));
    for (let i = 0; i < columns; i++) {
      const at = far[i * across + across / 2], bend = smooth(at, arm.upper - around, arm.upper + around);
      a.lerpVectors(up, low, bend).normalize();
      const past = at - arm.upper;
      c.set(l[0], l[1], l[2]).addScaledVector(past < 0 ? up : low, past);
      square(down, drop, a);
      const early = bent * (1 - smooth(i, 0, 4));
      if (early) down.applyQuaternion(turn.setFromAxisAngle(a, early * twist));
      // The front half stays in front of an arm held out, and at the inner side of one that hangs.
      b.crossVectors(a, down).multiplyScalar(-arm.sign);
      // The two halves close below the arm, as far as they get away from it.
      const r = lerp(outer - .001, .046, i / (columns - 1)) + .006, quarter = PI / 2 * r, away = Math.sqrt(max(0, 1 - drop.dot(a) ** 2));
      for (let j = 0; j < across; j++) {
        const w = s.fold(i, j), h = abs(w), t = min(1, h / quarter) * PI / 2, k = 3 * sheet.at(i, j), hang = max(0, h - quarter) * (1 - early);
        const off = Math.sign(w || 1) * (r * sin(t) * (1 - .8 * smooth(hang * away, 0, .2))), lift = -r * cos(t), on = far[i * across + j] - at;
        P[k] = c.x + on * a.x + off * b.x + lift * down.x + hang * drop.x; P[k + 1] = c.y + on * a.y + off * b.y + lift * down.y + hang * drop.y; P[k + 2] = c.z + on * a.z + off * b.z + lift * down.z + hang * drop.z;
      }
    }
    for (const { k, id, p } of held) {
      body.carry(id, p.x, p.y, p.z, v, 0);
      for (let e = 0; e < 3; e++) P[3 * k + e] = v[e];
    }
    // Along a bent arm the cloth keeps close to where it starts, or its weight would draw the
    // wide meshes of the net off the elbow. Where it is turned most, at the seam
    // and behind the back, it gives way, or the arm would come through the folds.
    const start = tight && P.slice(), firm = new Float64Array(columns * across);
    if (tight) for (let k = 0; k < P.length; k += 3) firm[k / 3] = (.3 + .6 * smooth(Math.floor(k / 3 / across), 1, 5) * (1 - behind)) * tight * (1 - smooth(rounds.off(rods, P, k), .07, .11));
    const slip = lerp(.03, .24, smooth(-low.dot(gravity), .2, .9));
    const clear = (P, k, last) => {
      near.clear(P, k, last);
      const f = firm[k / 3];
      if (f) for (let e = 0; e < 3; e++) P[k + e] += f * (start[k + e] - P[k + e]);
      // Where it lies on the forearm it stays, unless the hand is raised.
      const i = Math.floor(k / 3 / across), j = k / 3 - i * across, at = far[k / 3] - arm.upper - slip;
      if (at < 0 || min(j, across - j) > 1) return;
      const less = at - (P[k] - l[0]) * low.x - (P[k + 1] - l[1]) * low.y - (P[k + 2] - l[2]) * low.z;
      if (less > 0) { P[k] += less * low.x; P[k + 1] += less * low.y; P[k + 2] += less * low.z; }
    };
    near.begin(P);
    if (tight) {
      // Far enough off the arm that the finer cloth between two points clears it as well. A
      // thigh beside the arm does not count: it would push the cloth through the arm.
      for (let n = 0; n < 4; n++) for (let k = 0; k < P.length; k += 3) if (firm[k / 3]) { rounds.trunk(start, k, .010); rounds.along(rods[2], start, k, .013); near.touch(start, k, k / 3, .014); }
      near.begin(P);
    }
    // The two halves stay on their sides of the cloth as it lies now: beside one another
    // where the bag hangs, one on the other where it rests on a thigh.
    const half = across / 2, mid = new Float64Array(3 * columns * (half + 1)), M = (i, j) => 3 * (i * (half + 1) + j);
    const sides = () => {
      for (let i = 0; i < columns; i++) for (let j = 0; j <= half; j++) for (let e = 0, m = M(i, j), k = 3 * sheet.at(i, j), l = 3 * sheet.at(i, across - j); e < 3; e++) mid[m + e] = .5 * (P[k + e] + P[l + e]);
      for (let i = 0, n = 0; i < columns; i++) for (let j = 1; j < half; j++, n++) {
        const o = M(min(columns - 1, i + 1), j), q = M(max(0, i - 1), j), r = M(i, j + 1), t = M(i, j - 1), way = part[n][2];
        const ax = mid[o] - mid[q], ay = mid[o + 1] - mid[q + 1], az = mid[o + 2] - mid[q + 2], bx = mid[r] - mid[t], by = mid[r + 1] - mid[t + 1], bz = mid[r + 2] - mid[t + 2];
        const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, long = -arm.sign * Math.sqrt(x * x + y * y + z * z);
        if (long) { way[0] = x / long; way[1] = y / long; way[2] = z / long; }
      }
    };
    sheet.settle(gravity, { clear, join, part, before: sides, often: 2, steps: 12, sweeps: 2, fall: .038 });
  }
  // The net cuts the corner of a bent elbow, and its stitches go round it, those of the
  // simple cloth with more room.
  function touch(P, level) {
    for (const { sheet, near, next } of sides) {
      const { start, at } = next[level];
      for (let n = 0; n < at.length; n++) if (sheet.free[at[n]]) near.touch(P, 3 * (start + n), at[n], .012 * level);
    }
  }
  // As the arms hang, or gravity as it would be for them where the pattern holds them out.
  function lay(gravities) {
    body.refresh();
    rounds.update();
    const pelvis = skeleton.bones.indexOf(figure.bones.spine_02);
    body.follow(pelvis, 0, 0, 0, v); back.set(...v);
    body.follow(pelvis, 0, 0, -1, v); back.set(v[0] - back.x, v[1] - back.y, v[2] - back.z).normalize();
    sides.forEach((s, n) => solve(s, gravities[n]));
  }
  // As it is cut: the shape beside a body that stands with its arms down.
  const hanging = sides.map(({ arm }) => new Vector3(0, -1, 0).applyQuaternion(turn.setFromUnitVectors(new Vector3(.22 * arm.sign, -.97, .08).normalize(), arm.along)));
  return yield* hungCloth({ figure, own, material, drafts, touch, settle: g => lay(g ? [g, g] : hanging) });
}
