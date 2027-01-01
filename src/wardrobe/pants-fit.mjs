import { MathUtils, Matrix4, Vector3 } from 'three';
import { RAMP } from '../body-fat/sitting.mjs';
import { seats } from '../shared/cloth.mjs';
import { made } from '../shared/pose-grid.mjs';
import { lapShapes, seatedExtras } from '../shared/seated.mjs';
import { shader } from '../shared/shade-again.mjs';
import { fitCuffs } from './pants-break.mjs';
import { turnedLegs } from './pants-turn.mjs';
import { evenBand, groinOf, kneeLine, onThigh, ROUND, roundHip, sideOf, thighFrames } from './pants-seat.mjs';

const { abs, max, min } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// Skin the listed vertices as seen from the pelvis and turn a new posed place
// back into the bind position that lands there. Only the bones they hang from
// are read.
export function poser(mesh, ids) {
  const { skeleton, geometry: { attributes: { position, skinIndex, skinWeight } } } = mesh, buffer = position.array;
  const bones = [], joints = new Uint16Array(4 * ids.length), weights = new Float64Array(4 * ids.length), blend = new Matrix4();
  ids.forEach((id, i) => {
    for (let j = 0; j < 4; j++) {
      const w = weights[4 * i + j] = skinWeight.getComponent(id, j), bone = skinIndex.getComponent(id, j);
      if (!w) continue;
      if (!bones.includes(bone)) bones.push(bone);
      joints[4 * i + j] = 12 * bones.indexOf(bone);
    }
  });
  const m = new Float64Array(12 * bones.length), s = new Float64Array(12);
  return {
    // From the live skeleton as the pelvis sees it, or from a blend of every
    // joint in the layout of m.
    pose(toPelvis, blends) {
      if (blends) bones.forEach((bone, k) => m.set(blends.subarray(12 * bone, 12 * bone + 12), 12 * k));
      else bones.forEach((bone, k) => {
        const { elements: e } = blend.multiplyMatrices(skeleton.bones[bone].matrixWorld, skeleton.boneInverses[bone])
          .premultiply(toPelvis).multiply(mesh.bindMatrix);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[12 * k + 3 * c + r] = e[4 * c + r];
      });
    },
    read(i, p) {
      s.fill(0);
      for (let j = 4 * i; j < 4 * i + 4; j++) {
        const w = weights[j], k = joints[j];
        if (w) for (let c = 0; c < 12; c++) s[c] += w * m[k + c];
      }
      const k = 3 * ids[i], x = buffer[k], y = buffer[k + 1], z = buffer[k + 2];
      p.set(s[0] * x + s[3] * y + s[6] * z + s[9], s[1] * x + s[4] * y + s[7] * z + s[10], s[2] * x + s[5] * y + s[8] * z + s[11]);
      return p;
    },
    // The direction in the cut that the vertex read last shows as `p` in the pose.
    back(p) {
      const [a, b, c, d, e, f, g, h, l] = s, { x, y, z } = p, A = e * l - f * h, B = f * g - d * l, C = d * h - e * g;
      return p.set(A * x + B * y + C * z, (h * c - b * l) * x + (a * l - g * c) * y + (g * b - a * h) * z, (b * f - e * c) * x + (d * c - a * f) * y + (a * e - d * b) * z).multiplyScalar(Math.sign(a * A + b * B + c * C)).normalize();
    },
    // Move the vertex read last by a posed offset.
    write(i, x, y, z, limit) {
      const [a, b, c, d, e, f, g, h, l] = s;
      const A = e * l - f * h, B = f * g - d * l, C = d * h - e * g, det = a * A + b * B + c * C;
      if (Math.abs(det) < .02) return;
      let u = (A * x + B * y + C * z) / det;
      let v = ((h * c - b * l) * x + (a * l - g * c) * y + (g * b - a * h) * z) / det;
      let w = ((b * f - e * c) * x + (d * c - a * f) * y + (a * e - d * b) * z) / det;
      // Bent far, a blend shrinks and asks for ever more. Ease that off rather than stop it dead.
      const most = Math.sqrt(u * u + v * v + w * w), cut = most > limit ? (limit + .2 * (1 - Math.exp((limit - most) / .2))) / most : 1;
      const k = 3 * ids[i];
      buffer[k] += cut * u; buffer[k + 1] += cut * v; buffer[k + 2] += cut * w;
    },
  };
}

// The bends of the hips and the knees, read from the bones as they stand, so
// a pose and a solver that moves the skeleton fold the cloth alike. Or from a blend of
// every joint in the frame of the pelvis, of somebody who leans forward by some degrees.
export function jointBends({ bones, boneInverses }, legs) {
  const id = name => bones.findIndex(b => b.name === name), pelvis = id('pelvis');
  const limbs = legs.map(({ side }) => ['thigh_', 'calf_', 'foot_'].map(name => bones[id(name + side)]));
  const toPelvis = new Matrix4(), rest = new Matrix4(), hip = new Vector3(), knee = new Vector3(), ankle = new Vector3(), down = new Vector3();
  let of = null;
  const at = (bone, p) => {
    if (!of) return p.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toPelvis);
    const i = bones.indexOf(bone), { x, y, z } = p.setFromMatrixPosition(rest.copy(boneInverses[i]).invert());
    return p.fromArray([12 * i, 12 * i + 1, 12 * i + 2].map(k => of[k] * x + of[k + 3] * y + of[k + 6] * z + of[k + 9]));
  };
  return (blends, lean = 0) => {
    of = blends;
    if (!of) toPelvis.multiplyMatrices(bones[pelvis].matrixWorld, boneInverses[pelvis]).invert();
    const angles = [], flex = [], ahead = [], open = [], aside = [], thighs = [];
    for (const [upper, lower, foot] of limbs) {
      at(foot, ankle).sub(at(lower, knee)).normalize();
      knee.sub(at(upper, hip)).normalize();
      const across = Math.sqrt(knee.x ** 2 + knee.y ** 2), wide = Math.abs(knee.x);
      // A thigh that opens to the side, as in a cross-legged seat, rises past
      // the hip without swinging over to the front. Level thighs that point a
      // little outwards have one angle, whether they come from below or above.
      angles.push(Math.atan2(knee.z, knee.y < 0 ? across : lerp(2 * wide - across, wide - knee.y, smoothstep(wide, .3, .45))));
      open.push(1 - smoothstep(wide, .4, .6));
      flex.push(Math.acos(clamp(knee.dot(ankle), -1, 1)) * MathUtils.RAD2DEG);
      aside.push(abs(knee.x));
      thighs.push(knee.clone());
      // The folds below are cut for thighs and shanks that point ahead. Crossed
      // over the other one, a leg keeps the cloth as its joints blend it.
      ahead.push(1 - max(smoothstep(abs(knee.x), .42, .58), smoothstep(abs(ankle.x), .75, .9)));
    }
    if (of) down.set(0, -Math.cos(lean * MathUtils.DEG2RAD), Math.sin(lean * MathUtils.DEG2RAD));
    else down.set(0, -1, 0).transformDirection(toPelvis);
    return { toPelvis, blends, angles, flex, ahead, open, aside, thighs, down };
  };
}

// Standing, the front of trousers falls from a full belly well clear of the thighs. On a lap it lies on
// them, so this much of it, by side and depth, is no height there.
function spareOf({ legs, drape, rise, over }, stitches) {
  const step = .012, rows = [[], []];
  for (const { x, d, z } of stitches) {
    const row = rows[x < 0 ? 1 : 0], r = Math.round(d / step);
    for (const k of [r - 1, r, r + 1]) if (k >= 0) row[k] = max(row[k] ?? 0, z - drape(x, rise - d));
  }
  const spare = legs.map((_, side) => Array.from(rows[side], (z = 0, k) => max(0, z - over(side, k * step) - .012)));
  for (let pass = 0; pass < 3; pass++) for (const row of spare) row.forEach((v, k, old) => { row[k] = .5 * v + .25 * ((old[k - 1] ?? v) + (old[k + 1] ?? v)); });
  return (side, d) => {
    const at = d / step, r = Math.floor(at), row = spare[side];
    return lerp(row[r] ?? 0, row[r + 1] ?? row[r] ?? 0, at - r);
  };
}

// Pack the five bend regions once. Most points on the cloth never
// need a posed correction and the weights depend only on the draft.
function bendRegions(fit, spec, rim, stitches, belt, band) {
  const { legs, cap, rise, fork, hem, shorts, under } = fit, hip = legs[0].hip, { waist } = spec, depth = seatedExtras.lapDepth?.(spec);
  // How far down a lap reaches, on legs that are long enough.
  const reach = min(.445, cap - .06), near = .259 * reach / .445, far = reach - rise;
  const regions = [], spare = fit.sitter ? spareOf(fit, stitches) : () => 0;
  for (const { id, x, d, z, t, relief, lift: raised, aside, ahead, overlap, pleat, fold: seatedFold } of stitches) {
    // What is sewn on goes with the cloth beneath it, which lies here. On a lap that faces
    // up, it lies above it.
    const base = x - aside, front = z - ahead;
    const s = d - cap, side = x < 0 ? 1 : 0;
    // The opening of a short leg hangs over the thigh in one round line.
    const low = shorts ? .068 * smoothstep(d, hem - .16, hem - .04) : 0;
    const lap = smoothstep(front, .008 - low, .076 + .2 * low) * smoothstep(d, fit.band ?? .029, fit.band ? .102 : .085) * (shorts ? 1 : 1 - smoothstep(d, near, reach));
    const inner = shorts ? 0 : smoothstep(-z, .008, .091) * (1 - smoothstep(abs(s), .01, .25)) * min(.094, -.82 * z);
    const hike = fit.hike * smoothstep(-z, -.004, .064) * smoothstep(d - rise, .135, .245);
    const separate = shorts ? 0 : smoothstep(d, .244, .367) * (1 - smoothstep(s, 0, .130))
      * (1 - smoothstep(abs(x), .022, .095)) * clamp(x / .004, -1, 1) * .013;
    // Loose cloth under the thigh, down to where the seat ends. A short leg
    // hangs free round its opening.
    const slack = smoothstep(d, fork - .03, fork + .05) * (1 - smoothstep(s, -.17, -.05))
      * (shorts ? 1 - smoothstep(d, hem - .14, hem - .06) : 1);
    const press = slack && .88 * slack * max(0, under(side, d) - .006 - z);
    const keep = !seatedFold && depth && !drafts.see && depth * seatedExtras.laidFlat(t, d, spec, fit), fold = keep && seatedExtras.lapFold(side, t, d, fit, seatedExtras.mirrored(spec));
    const stitch = { t, x: base, d, z: front }, groin = groinOf(fit, waist, stitch), bend = sideOf(fit, waist, stitch);
    const even = band.get(id);
    if (!(lap || inner || separate || hike || press || fold || seatedFold || groin.share || bend.share || even)) continue;
    // The front of shorts runs straight from the top of a raised thigh to the other leg that hangs. It
    // lies on the thigh between them.
    const lone = shorts ? .012 * smoothstep(d, fork - .03, fork + .03) * smoothstep(front, .02, .05) * smoothstep(abs(base) - hip.x, -.09, -.055) * (1 - smoothstep(abs(base) - hip.x, -.015, .03)) : 0;
    const drop = d - waist, turn = smoothstep(drop, 0, shorts ? .169 : .238), u = clamp(drop / (reach - waist), 0, 1);
    // The front leaves the waistband here and slides forward along the thigh, faster and
    // faster, until it goes with it. What hangs from the belly must not pile up on the lap:
    // the cloth settles on the leg that it finds there.
    const start = rim.front + .014 - .026 * (base / hip.x) ** 2 - hip.z, slide = .62 * u + .38 * u * u;
    const rests = shorts ? lerp(.010, .015, smoothstep(d, hem - .09, hem - .03)) : .010, lies = min(front - pleat - fit.drape(base, rise - d) - spare(side, d), fit.tops[side](abs(base) - hip.x, lerp(start, far, slide)) + rests) + raised + pleat;
    regions.push({ id, side, x, base, across: lerp(smoothstep(base, -.078, .078), 1 - side, shorts ? smoothstep(d, fork - .01, fork + .06) : smoothstep(d, fork + .039, fork + .137)), z, raised, aside, lone, above: raised * (smoothstep(turn, 0, .35) - turn), start, slide, lies, d, turn, relief: relief * (1 - turn), overlap, flat: pleat * smoothstep(drop, .004, .045),
      lap, inner, hike, separate, press, seatedFold, groin, bend, even, ...(fold && { fold: fold.map(v => keep * v), limbs: seatedExtras.turnOf(d, fit) }) });
  }
  // The upper part of the waistband only goes along with the hips.
  const none = { share: 0 };
  for (const { id, x } of belt) if (band.has(id)) regions.push({ id, side: x < 0 ? 1 : 0, across: smoothstep(x, -.078, .078), even: band.get(id), lap: 0, inner: 0, hike: 0, separate: 0, press: 0, groin: none, bend: none });
  return regions;
}

// A bent knee draws the front of a long leg tight over the kneecap, and the
// slack goes to the hollow behind it. How far each stitch near the knee moves
// back for that, by the room that the cut leaves in front of the kneecap. The
// hollow closes on the folds of the standing leg, which would stick out as points.
function kneeRegions({ legs, cap, shorts, over, taut }, stitches) {
  if (shorts) return [];
  const near = stitches.filter(({ d }) => d > cap - .20 && d < cap + .25);
  taut.push(...legs.slice(taut.length).map(({ hip, knee }, side) => {
    let room = .048;
    for (const { x, d, z } of near) if (x < 0 === !!side && abs(d - cap + .015) < .012 && abs(abs(x) - abs(hip.x)) < .012 && z > 0) room = min(room, z - over(side, d) + knee.z - hip.z);
    return clamp(room + .002, 0, .045);
  }));
  return near.map(({ id, x, d, z, crumple }) => {
    const side = x < 0 ? 1 : 0, s = d - cap;
    return { k: 3 * id, side, x: -.8 * crumple[0], z: -.8 * crumple[1], back: taut[side] * smoothstep(s, -.07, .04) * (1 - clamp((s - .04) / .20, 0, 1)) * lerp(.4, 1, smoothstep(z, -.08, .05)) };
  }).filter(({ x, z, back }) => x || z || back);
}

// scripts/bake-lap-folds.mjs looks at the flat pattern behind each mesh, on trousers
// without the folds it makes.
export const drafts = { see: null };

// A bare heel swings out behind a close hem as the ankle points. The back
// of the jeans rides up the shin and the folded edge comes with it.
function freeHem({ skeleton, geometry }, legs) {
  const { position } = geometry.attributes, { bones, boneInverses } = skeleton;
  const rear = legs.map(({ side, ankle, lower, sign }) => {
    const calf = bones.findIndex(b => b.name === 'calf_' + side);
    const foot = bones.findIndex(b => b.name === 'foot_' + side);
    const hem = [], p = new Vector3(), local = lower.clone().invert();
    for (let i = 0; i < position.count; i++) {
      if (sign * position.getX(i) <= 0) continue;
      p.fromBufferAttribute(position, i).sub(ankle).applyQuaternion(local);
      const by = (1 - smoothstep(p.y, .025, .134)) * smoothstep(-p.z, -.016, .054);
      if (by) hem.push({ i, by });
    }
    return { calf, foot, hem, shift: new Vector3(0, .026, -.009).applyQuaternion(lower) };
  });
  const a = new Matrix4(), b = new Matrix4();
  return {
    ids: rear.flatMap(({ hem }) => hem.map(({ i }) => i)),
    apply() {
      let moved = false;
      for (const { calf, foot, hem, shift } of rear) {
        a.multiplyMatrices(bones[calf].matrixWorld, boneInverses[calf]).invert();
        b.multiplyMatrices(bones[foot].matrixWorld, boneInverses[foot]);
        const turn = smoothstep(a.multiply(b).elements[6], .35, .76);
        if (!turn) continue;
        moved = true;
        for (const { i, by } of hem) {
          position.setXYZ(i, position.getX(i) + turn * by * shift.x, position.getY(i) + turn * by * shift.y, position.getZ(i) + turn * by * shift.z);
        }
      }
      return moved;
    },
  };
}

// What makes the waistband of a sitter even again, by stitch.
function bandWays(mesh, { palette }, waist, stitches, belt) {
  const near = [...belt, ...stitches.filter(({ d }) => d < waist + .02)], skin = poser(mesh, near.map(({ id }) => id)), way = new Float64Array(3 * near.length), p = new Vector3(), { position } = mesh.geometry.attributes, out = new Map();
  skin.pose(null, palette);
  near.forEach(({ id }, i) => { skin.read(i, p); way.set([p.x - position.getX(id), p.y - position.getY(id), p.z - position.getZ(id)], 3 * i); });
  evenBand(near, way).forEach((by, i) => {
    const share = 1 - smoothstep(near[i].d, waist - .004, waist + .02);
    if (share * Math.hypot(...by) > .0004) out.set(near[i].id, by.map(v => share * v));
  });
  return out;
}

// The slack below the thighs of somebody on a chair lies flat on it and goes
// down over its front edge. Tells whether any of it moved.
function flatten(mesh, ids) {
  const skin = poser(mesh, ids), world = new Matrix4(), p = new Vector3();
  return () => {
    const seat = seats.get(mesh.skeleton);
    if (!seat) return false;
    const { at, forward, depth, width } = seat;
    let moved = false;
    skin.pose(world);
    for (let i = 0; i < ids.length; i++) {
      skin.read(i, p);
      const x = p.x - at.x, z = p.z - at.z, ahead = x * forward.x + z * forward.z;
      const by = at.y + .0002 - 2 * max(0, ahead - depth) - p.y;
      if (by <= 0 || ahead < -depth || abs(x * forward.z - z * forward.x) > width) continue;
      skin.write(i, 0, by, 0, .1);
      moved = true;
    }
    return moved;
  };
}

// The same for plain trousers and shorts, over what lays them first.
export function flatSeat(mesh, under) {
  const { geometry, skeleton } = mesh, { position, normal } = geometry.attributes, [hip, knee] = ['thigh_l', 'calf_l'].map(name => new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)]).invert()));
  const ids = Array.from({ length: position.count }, (_, i) => i).filter(i => position.getZ(i) < hip.z + .03 && position.getY(i) < hip.y + .05 && position.getY(i) > knee.y - .1);
  const flats = flatten(mesh, ids), kept = [position, normal].map(({ array }) => new Float32Array(array.length));
  let active = false, shade;
  function release() {
    if (active) [position, normal].forEach((attribute, k) => { attribute.array.set(kept[k]); attribute.needsUpdate = true; });
    active = false;
  }
  function lay() {
    if (!seats.has(skeleton)) return;
    [position, normal].forEach(({ array }, k) => kept[k].set(array));
    if (!(active = flats())) return;
    position.needsUpdate = true;
    (shade ??= shader(geometry, ids))();
  }
  return {
    update() { release(); under.update(); },
    sit() { release(); under.sit?.(); },
    * afterPose(state) {
      release();
      const raised = yield* made(under.afterPose(state));
      lay();
      return raised;
    },
  };
}

// Linear blends pull the fly through the waistband when sitting and
// shorten the inside of a bent knee. Keep the standing draft immutable
// and reshape just those turns, including their topstitching.
export function bendFit(mesh, fit, spec, rim, stitches, hem, belt = []) {
  const { legs, rise, cap } = fit, hip = legs[0].hip, { waist } = spec, far = min(.445, cap - .06) - rise;
  drafts.see?.(mesh, stitches, fit, belt);
  const regions = bendRegions(fit, spec, rim, stitches, belt, bandWays(mesh, fit, waist, stitches, belt));
  const support = fit.band ? regions.flatMap((r, i) => r.seatedFold?.support ? [i] : []) : [];
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  const rest = position.array.slice(), normals = normal.array.slice();
  const cuffs = fit.stack && fitCuffs(position, fit, hem);
  const loose = !fit.stack && spec.style === 'denim' ? freeHem(mesh, legs) : null;
  const caps = kneeRegions(fit, stitches);
  const cuffIds = cuffs ? cuffs.flatMap(cuff => cuff.vertices) : loose?.ids ?? [], bends = regions.map(({ id }) => id);
  // Somebody with buttocks of their own sits on a level seat. Worked out below, once the lap folds.
  const pressed = fit.sitter && new Float32Array(position.array.length), pressing = [];
  const legIds = [...new Set([...cuffIds, ...caps.map(({ k }) => k / 3)])], turning = [...legIds, ...bends];
  const shadeCuffs = cuffs ? shader(geometry, cuffIds) : null, shadeLegs = caps.length ? shader(geometry, legIds) : null;
  let shadeAll = shader(geometry, turning);
  const skin = poser(mesh, bends), bendsOf = jointBends(mesh.skeleton, legs), framesOf = thighFrames(mesh.skeleton, legs), p = new Vector3(), start = new Vector3(), moved = new Vector3(), place = new Vector3(), ahead = new Vector3(), above = new Vector3();
  const seat = seatedExtras.seatOf?.(mesh, legs, poser), drawn = [], below = stitches.filter(({ d, z }) => z < .03 && d > waist + .06 && d < cap + .1).map(({ id }) => id), flats = flatten(mesh, below);
  const turnBack = turnedLegs(mesh, fit, stitches, ids => poser(mesh, ids));
  let shadeFlat;
  let active = false, settled = false, flat = false, raised = 0, turned;
  function update() {
    if (!active) return;
    position.array.set(rest);
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
  }
  function tighten(flex) {
    const pull = flex.map(a => smoothstep(a, 8, 62)), close = flex.map(a => smoothstep(a, 25, 90));
    for (const { k, side, x, z, back } of caps) {
      position.array[k] += close[side] * x;
      position.array[k + 2] += close[side] * z - pull[side] * back;
    }
    return caps.length && max(...pull) > 0;
  }
  // On a sitter and on somebody who climbs a stair, the front of a long leg lies on the kneecap
  // and falls from there, and behind the knee the cloth goes into the hollow.
  function draw(seats) {
    for (const { k, side, x, y, z } of drawn) {
      const by = seats[side];
      position.array[k] += by * x; position.array[k + 1] += by * y; position.array[k + 2] += by * z;
    }
  }
  const onKnee = (raise, flex) => max(smoothstep(raise, 34, 54), smoothstep(flex, 66, 100)) * smoothstep(flex, 40, 74);
  function bendAll({ toPelvis, blends, angles, flex, ahead, open, ...contact }) {
    const lift = angles.map((a, i) => min(ahead[i], open[i]) * smoothstep(a, 35 * MathUtils.DEG2RAD, 83 * MathUtils.DEG2RAD));
    const bend = flex.map((a, i) => ahead[i] * smoothstep(a, 46, 103));
    const knees = angles.map((a, i) => onKnee(min(ahead[i], open[i]) * a * MathUtils.RAD2DEG, flex[i]));
    const heavy = angles.map(a => pressed ? smoothstep(a * MathUtils.RAD2DEG, ...RAMP) : 0);
    const folds = max(...lift, ...bend, ...knees, ...heavy) > 0;
    if (folds) {
      active = position.needsUpdate = true;
      if (drawn.length) draw(knees.map((a, i) => ahead[i] * a));
      skin.pose(toPelvis, blends);
      fold(angles, flex, lift, bend, knees, framesOf(toPelvis, blends));
      press(heavy);
    }
    settled = seat?.settle({ toPelvis, blends, angles, ...contact });
    flat = !blends && folds && flats();
    if (settled || flat) active = position.needsUpdate = true;
    raised = min(...lift);
    return folds;
  }
  // Lays the cloth for the pose and tells how far both thighs are raised to a lap, from 0 to 1.
  function* afterPose() {
    update();
    if (cuffs) for (const cuff of cuffs) {
      active = true;
      yield* cuff.apply(0);
      position.needsUpdate = true;
      yield;
    }
    const bends = bendsOf(), turns = turnBack(bends.toPelvis), taut = tighten(bends.flex), lifted = loose?.apply();
    if (taut || lifted || turns) active = position.needsUpdate = true;
    const folds = bendAll(bends);
    yield;
    if (flat) (shadeFlat ??= shader(geometry, [...new Set([...turning, ...pressing, ...below])]))();
    else if (folds) shadeAll();
    else if (taut || lifted) shadeLegs();
    else shadeCuffs?.();
    if (settled) seat.shade();
    turned = turns && bends.toPelvis;
    return raised;
  }
  // For a look at what lies on the seat, without the breaks at the feet and the
  // shading.
  function sit() {
    update();
    const bends = bendsOf(), turns = turnBack(bends.toPelvis);
    if (tighten(bends.flex) || turns) active = position.needsUpdate = true;
    bendAll(bends);
  }
  // The cut of these trousers for both legs raised and bent alike, with the
  // blend of every joint. The live cloth stays as it is. Loose cloth is drawn down to the
  // seat a long way below the hip of a crossed leg, and what lies on it has to know. With
  // an ankle on the other knee, it stands off legs that are each bent in their own way.
  lapShapes.set(mesh, (raise, knee, blends, lean) => {
    const live = position.array.slice(), was = [active, settled, flat, raised], a = raise * MathUtils.DEG2RAD, legs = seat && spec.ease > .03 && bendsOf(blends, lean);
    position.array.set(rest);
    if (legs && max(legs.thighs[0].x, -legs.thighs[1].x) > .25) {
      tighten(legs.flex);
      bendAll(legs);
    } else {
      tighten([knee, knee]);
      const knees = Array(2).fill(onKnee(raise, knee));
      if (drawn.length) draw(knees);
      skin.pose(null, blends);
      fold([a, a], [knee, knee], Array(2).fill(smoothstep(raise, 35, 83)), Array(2).fill(smoothstep(knee, 46, 103)), knees, framesOf(null, blends));
      press(Array(2).fill(smoothstep(raise, ...RAMP)));
      if (legs) seat.settle(legs);
    }
    const shape = position.array.slice();
    position.array.set(live);
    [active, settled, flat, raised] = was;
    return shape;
  });
  function press([left, right]) {
    for (const i of pressing) {
      const by = lerp(right, left, smoothstep(rest[3 * i], -.018, .018));
      for (let k = 3 * i; k < 3 * i + 3; k++) position.array[k] += by * pressed[k];
    }
  }
  if (fit.knees && caps.length) {
    const near = stitches.filter(({ d, t }) => d > cap - .2 && d < cap + .25 && Math.cos(t * Math.PI / 2) > .1), shape = lapShapes.get(mesh)(90, 90, fit.palette), live = position.array.slice();
    const knees = poser(mesh, near.map(({ id }) => id)), line = new Vector3();
    position.array.set(shape);
    knees.pose(null, fit.palette);
    near.forEach(({ id, x, t, relief }, i) => {
      const side = x < 0 ? 1 : 0, { knee, top } = fit.knees[side];
      knees.read(i, p).sub(knee);
      kneeLine(p.y, p.z, line);
      const out = (side ? -1 : 1) * p.x, below = line.x - ROUND, front = smoothstep(Math.cos(t * Math.PI / 2), .1, .75), turn = min(line.x, ROUND) / .06;
      // The thigh and the kneecap hold the cloth up. From where the kneecap reaches furthest forward
      // it falls in one line, which comes back to the leg as it hangs.
      let lies = top(out, line.x);
      if (turn > 1) {
        let edge = 0;
        for (let at = .06; at < ROUND; at += .006) edge = max(edge, top(out, at) * Math.sin(at / .06));
        lies = max(lies, lerp(edge / Math.sin(turn), line.y, clamp(below / .24, 0, 1)) * smoothstep(turn, 1, 1.2));
      }
      const by = min(0, max(-.035, lies + .009 + relief - line.y)) * front * smoothstep(line.x, -.19, -.10) * (1 - smoothstep(below, .15, .24));
      if (!by) return;
      const k = 3 * id, was = [0, 1, 2].map(c => position.array[k + c]), round = clamp(line.x / .06, 0, Math.PI / 2);
      knees.write(i, 0, by * Math.cos(round), by * Math.sin(round), .05);
      const [mx, my, mz] = was.map((v, c) => position.array[k + c] - v);
      drawn.push({ k, side, x: mx, y: my, z: mz });
    });
    position.array.set(live);
  }
  if (pressed) {
    const shape = lapShapes.get(mesh)(90, 90, fit.sitter.palette);
    // A braid goes with the trousers it is sewn to.
    fit.underside ??= fit.sitter.under(geometry, shape);
    pressed.set(fit.sitter.press(geometry.attributes, shape, fit.underside, .006));
    for (let i = 0; i < position.count; i++) if (pressed[3 * i] || pressed[3 * i + 1] || pressed[3 * i + 2]) pressing.push(i);
    shadeAll = shader(geometry, [...new Set([...turning, ...pressing])]);
  }
  function fold(angles, flex, lift, bend, knees, thighs) {
    // The folds behind the knee are all there before the shank of a sitter hangs straight down.
    // Stiff denim makes none in a walk.
    const creased = bend.map((b, i) => max(spec.style === 'denim' ? 0 : b, knees[i]));
    const bisect = angles.map((angle, i) => angle - .5 * flex[i] * MathUtils.DEG2RAD);
    const seated = lift[0] * lift[1], [m, n] = thighs;
    ahead.set(0, -m[4] - n[4], -m[5] - n[5]).multiplyScalar(.5);
    above.set(0, m[7] + n[7], m[8] + n[8]).multiplyScalar(.5);
    // Carry the underside of a long seated cut on the plane through
    // the lowest point of its seat, measured in the posed skeleton.
    let plane = Infinity;
    if (seated) for (const i of support) {
      skin.read(i, p);
      plane = min(plane, p.y + seated * regions[i].press * Math.sin(angles[regions[i].side]));
    }
    for (let i = 0; i < regions.length; i++) {
      const point = regions[i], { side, across } = point, raise = lerp(lift[1], lift[0], across);
      const lap = raise * point.lap, separate = raise * point.separate;
      const inner = bend[side] * (1 - .35 * raise) * point.inner, hike = bend[side] * point.hike;
      const press = seated * point.press;
      const folded = point.fold && seatedExtras.calledUp(raise, creased[side], point.d, fit);
      const groin = raise * point.groin.share, turned = raise * point.bend.share;
      if (!(lap || inner || separate || hike || press || folded || point.seatedFold || groin || turned || raise && point.even)) continue;
      skin.read(i, p);
      start.copy(p);
      if (point.even) { const [x, y, z] = point.even; p.x += raise * x; p.y += raise * y; p.z += raise * z; }
      if (lap) {
        // Let the lap turn forward immediately below the belt. The
        // shortened front rises in a shallow arc to the top of the thigh.
        const { overlap, flat, turn, relief } = point;
        // The pleats open first, or the shortened front would crush them.
        const open = smoothstep(raise, 0, .4), left = open * flat;
        place.set(0, 0, 0);
        if (across) onThigh(thighs[0], legs[0].hip, point, far, across, place);
        if (across < 1) onThigh(thighs[1], legs[1].hip, point, far, 1 - across, place);
        p.x = lerp(p.x - lap * point.aside, place.x, lap * turn) - max(lap, flat && open) * overlap;
        p.z = lerp(p.z - left, lerp(hip.z + point.start, place.z, turn) + relief - left * (1 - turn), lap);
        p.y = lerp(p.y, lerp(hip.y + rise - waist - .009, place.y, turn) + point.above, lap);
        if (point.lone) {
          const lone = point.lone * max(0, lift[side] - lift[1 - side]);
          p.y += lone * thighs[side][7]; p.z += lone * thighs[side][8];
        }
      }
      if (turned) p.lerp(roundHip(thighs[side], legs[side].hip, point, place), turned);
      if (groin) {
        const { along, up, down, out } = point.groin;
        p.x = lerp(p.x, .5 * point.x, groin);
        p.y = lerp(p.y, hip.y + lerp(rise - waist - .009, along * ahead.y + up * above.y, down) + .4 * point.raised, groin);
        p.z = lerp(p.z, hip.z + lerp(point.start, along * ahead.z + up * above.z, down) + out + point.raised, groin);
      }
      if (inner) {
        // Keep the hollow open as the two panels fold together. Move
        // off the knee along the bisector of the thigh and shin normals.
        p.y -= inner * Math.sin(bisect[side]);
        p.z -= inner * Math.cos(bisect[side]);
      }
      if (hike) {
        // As the calf closes against the hamstring it pushes the back
        // of a short leg up along the thigh. The front hangs free.
        p.y += hike * Math.cos(angles[side]);
        p.z -= hike * Math.sin(angles[side]);
      }
      if (press) {
        // The weight of a sitter flattens it between the thigh and the seat.
        p.y += press * Math.sin(angles[side]);
        p.z += press * Math.cos(angles[side]);
      }
      if (point.seatedFold) {
        const { seat, hipFold, kneeFold, out, front } = point.seatedFold;
        if (seat && seated) p.y -= seated * seat * clamp(p.y - plane - .003, 0, .080);
        const knee = kneeFold * bend[side], thigh = hipFold * raise;
        p.x += out * (knee + thigh);
        p.y += front * (knee * Math.sin(bisect[side]) + thigh * Math.sin(angles[side]));
        p.z += front * (knee * Math.cos(bisect[side]) + thigh * Math.cos(angles[side]));
      }
      p.x += separate;
      if (folded) {
        const { fold: [x, y, z], limbs: [thigh, shin] } = point;
        p.addScaledVector(seatedExtras.carry(moved, x, y, z, thigh * lerp(angles[1], angles[0], across) - shin * flex[side] * MathUtils.DEG2RAD), folded);
      }
      skin.write(i, p.x - start.x, p.y - start.y, p.z - start.z, .26);
    }
  }
  // Last of all, when nothing moves the cloth any more.
  const light = () => { if (turned) turnBack.shade(turned); };
  return { update, afterPose, sit, light, rest, cuffs };
}
