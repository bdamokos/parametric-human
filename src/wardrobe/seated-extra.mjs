import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { gap, step, turns } from '../shared/lap-solver.mjs';
import { evened, quarter } from '../shared/seated.mjs';
import { shader } from '../shared/shade-again.mjs';

const { smoothstep, degToRad, lerp } = MathUtils;
const { abs, max, min } = Math;
const X = new Vector3(1, 0, 0), sides = ['l', 'r'];

// Knee over knee, in degrees in the frame of the pelvis: the thigh on top is
// raised, comes across and turns so that its shank hangs aside. The lower one is
// raised less by `below`. The flesh of a thigh turns by its `slack` less than the
// knee does. A leg that comes up further also comes further across, by `more` for
// each degree. A sitter with crossed legs leans back a little. The cloth of this one
// pose follows the legs of others: between two of them it would lie on neither.
export const crossed = { raise: 86, over: { inward: 36, turn: 24, flex: 75, slack: 3 }, under: { inward: 5, turn: 1, flex: 68, slack: -1.5 }, below: 31, more: { inward: .45, flex: .4, below: .15 }, lean: -16 };
// Trousers keep the thighs further from each other and turn with the flesh in them. A
// skirt that did would leave the hip bare at its band.
export const padded = { ...crossed, over: { ...crossed.over, slack: 16 }, under: { ...crossed.under, slack: -9 }, below: 39, more: { ...crossed.more, inward: .35 } };
// An ankle on the other knee: the thigh falls out and turns until its shank lies across.
export const across = { raise: 80, over: { inward: -27, turn: 88, flex: 117 }, under: { inward: 2, turn: 5, flex: 70 }, below: 24, lean: -20 };

// How far the lower leg is raised beneath one that is raised so far.
export const beneath = (raise, { raise: usual, below, more }) => raise - below - (raise - usual) * (more?.below ?? 0);

// A leg on top of the other one, or beneath it. `inside` is the way to the other side.
export function crossing(raise, top, inside, way = crossed) {
  const { inward, turn, flex, slack = 0 } = top ? way.over : way.under, { more = {} } = way, higher = raise - way.raise;
  const a = degToRad(top ? raise : beneath(raise, way)), b = degToRad(top ? inward + higher * (more.inward ?? 0) : inward);
  const y = new Vector3(-inside * Math.sin(b), Math.cos(a) * Math.cos(b), -Math.sin(a) * Math.cos(b)), x = X.clone().addScaledVector(y, -y.x).normalize().applyAxisAngle(y, -inside * degToRad(turn));
  return { swing: new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y))), flex: flex + higher * (more.flex ?? 0), slack: inside * degToRad(slack) };
}

// A sleeve around both legs as they are crossed, as wide as the cloth or as
// the legs need, from the waist down to the hem.
export function wrapped({ set, tubes, out, rest, hip, knee, rows, cols, pattern }) {
  const at = name => rest[name].clone().applyMatrix4(set[name]), middle = (a, b) => a.clone().add(b).multiplyScalar(.5);
  const joints = sides.map(s => [at('thigh_' + s), at('calf_' + s), rest['foot_' + s].clone().applyMatrix4(set['calf_' + s])]), line = [0, 1, 2].map(k => middle(joints[0][k], joints[1][k]));
  const span = [hip.distanceTo(knee), knee.distanceTo(rest.foot_l)];
  // How far down the legs a height of the pattern is, and the round bend at the knees.
  const place = down => down < span[0] ? line[0].clone().lerp(line[1], down / span[0]) : line[1].clone().lerp(line[2], (down - span[0]) / span[1]);
  const centre = down => [-.09, -.045, 0, .045, .09].reduce((sum, d) => sum.addScaledVector(place(down + d), .2), new Vector3());
  const discs = tubes.filter(({ name }) => /^(thigh|calf)_[lr]$/.test(name)).flatMap(tube => Array.from({ length: Math.ceil(tube.long / .01) + 1 }, (_, k) => {
    const t = Math.min(tube.long, .01 * k), row = Math.min(tube.rows - 1, Math.round(t / step)) * turns;
    return { p: tube.origin.clone().addScaledVector(tube.axis, t).applyMatrix4(set[tube.name]), r: Math.max(...tube.reach.subarray(row, row + turns)) + gap };
  }));
  const p = new Vector3(), way = new Vector3();
  for (let r = 0; r <= rows; r++) {
    const height = pattern.subarray(3 * r * cols, 3 * (r + 1) * cols), down = hip.y - height.filter((_, k) => k % 3 === 1).reduce((sum, y) => sum + y / cols, 0), share = smoothstep(down, -.04, .1);
    if (!share) continue;
    const c = centre(down), axis = centre(down + .02).sub(centre(down - .02)).normalize(), side = X.clone().addScaledVector(axis, -axis.x).normalize(), front = axis.clone().cross(side);
    const near = discs.flatMap(({ p: q, r }) => { way.copy(q).sub(c); const off = Math.abs(way.dot(axis)); return off < .03 ? [[way.dot(side), way.dot(front), r]] : []; }).concat([[0, 0, .06]]);
    // The hull of what lies across, by the way it faces, and how far out it is by turn.
    const faces = Array.from({ length: 72 }, (_, k) => { const a = k * Math.PI / 36, u = Math.sin(a), v = Math.cos(a); return [u, v, Math.max(...near.map(([x, y, r]) => u * x + v * y + r))]; });
    const ring = Array.from({ length: cols }, (_, k) => { const x = height[3 * k], z = height[3 * k + 2] - hip.z, l = Math.hypot(x, z); return [x / l, z / l]; });
    const reach = more => ring.map(([a, b]) => Math.min(...faces.map(([u, v, far]) => { const cos = a * u + b * v; return cos > .05 ? (far + more) / cos : Infinity; })));
    const round = far => far.reduce((sum, d, k) => { const n = (k + 1) % cols; return sum + Math.hypot(d * ring[k][0] - far[n] * ring[n][0], d * ring[k][1] - far[n] * ring[n][1]); }, 0);
    const cloth = height.reduce((sum, _, k) => k % 3 ? sum : sum + Math.hypot(...[0, 1, 2].map(a => height[k + a] - height[(k + 3) % (3 * cols) + a])), 0);
    const far = reach(Math.max(0, (cloth - round(reach(0))) / (2 * Math.PI)));
    for (let k = 0; k < cols; k++) {
      const i = 3 * (r * cols + k);
      p.copy(c).addScaledVector(side, far[k] * ring[k][0]).addScaledVector(front, far[k] * ring[k][1]);
      for (const [a, v] of [p.x, p.y, p.z].entries()) out[i + a] = lerp(out[i + a], v, share);
    }
  }
  return out;
}

// A thigh that crosses over the other one takes its buttock along in the blend,
// and leaves it hanging in the air. A sitter's weight stays on both. Draw the
// cloth below that hip down to where the other one rests.
export function seatOf(mesh, legs, poser) {
  const { position } = mesh.geometry.attributes, { hip } = legs[0], ids = [];
  for (let i = 0; i < position.count; i++) if (Math.hypot(abs(position.getX(i)) - abs(hip.x), position.getY(i) - hip.y, position.getZ(i) - hip.z) < .38) ids.push(i);
  const skin = poser(mesh, ids), shade = shader(mesh.geometry, ids), places = new Float64Array(3 * ids.length), hips = legs.map(leg => leg.hip), p = new Vector3();
  // The deepest cloth under a hip. Let the search fall away smoothly at the
  // edge so that a stitch crossing it cannot move the whole seat in a step.
  function depth(hip, down, reach) {
    let most = 0;
    for (let i = 0; i < places.length; i += 3) {
      p.fromArray(places, i).sub(hip);
      const h = p.dot(down);
      if (h > most) {
        const beyond = max(0, p.addScaledVector(down, -h).length() - reach);
        most = max(most, h - 15 * beyond * beyond);
      }
    }
    return most;
  }
  return {
    shade,
    settle({ toPelvis, blends, angles, aside, thighs, down }) {
      const upper = +(aside[1] > aside[0]), sits = smoothstep(aside[upper], .25, .4) * smoothstep(min(...angles), .4, .8) * smoothstep(-down.y, .6, .8);
      if (!sits) return false;
      skin.pose(toPelvis, blends);
      ids.forEach((_, i) => { skin.read(i, p); p.toArray(places, 3 * i); });
      // The load can be further along the planted thigh. On the raised
      // side measure only the hollow directly under the joint.
      const hip = hips[upper], other = hips[1 - upper], has = depth(hip, down, .073);
      const wants = depth(other, down, .12) + other.dot(down) - hip.dot(down);
      const load = sits * smoothstep(wants - has, .008, .035);
      if (!(has > .01 && load)) return false;
      const along = thighs[upper].projectOnPlane(down).normalize();
      ids.forEach((_, i) => {
        p.fromArray(places, 3 * i).sub(hip);
        const h = p.dot(down);
        if (h <= 0) return;
        // Press a patch to one plane, leaving a little relief between layers.
        // Release it along the thigh, sooner across it. A deeper seat must
        // not draw the opposite buttock or the middle of the thigh down too.
        const forward = max(0, p.dot(along));
        const radius = p.addScaledVector(down, -h).addScaledVector(along, -.36 * forward).length();
        const alongSeat = 1 - smoothstep(forward, .09, .16);
        const share = .96 * load * (wants - h) * smoothstep(h / has, 0, .66) * (1 - smoothstep(radius, .033, .144)) * alongSeat;
        if (!share) return;
        skin.read(i, p);
        skin.write(i, share * down.x, share * down.y, share * down.z, .26);
      });
      return true;
    },
  };
}

// How far the folds of a skirt stand up from its net under a coat, how far a sitter reaches
// behind the hips, and how far around the middle of a lap the skirt on it goes.
const relief = .014, behind = .17, widest = .32;
// The tubes of crossed legs with the skirt on them, for a coat that lies on both: a list of
// them, in the order in which the coat comes to lie on them. A skirt spans the room between
// the legs, and is one more tube from the hips to the middle of the knees. With an ankle on
// the other knee a tunic lies close to its legs instead, and makes them thicker: that takes
// the legs as they are when straight.
export function covered(tubes, set, cloth, rest, straight) {
  if (straight) return thickened(tubes, set, cloth, straight);
  const p = new Vector3(), origin = rest.thigh_l.clone().lerp(rest.thigh_r, .5);
  const at = sides.map(s => rest['calf_' + s].clone().applyMatrix4(set['thigh_' + s])), axis = at[0].lerp(at[1], .5).sub(origin), long = axis.length() + behind, rows = Math.ceil(long / step) + 1;
  axis.normalize();
  origin.addScaledVector(axis, -behind);
  const side = X.clone().addScaledVector(axis, -axis.x).normalize(), front = new Vector3().crossVectors(axis, side), reach = new Float64Array(rows * turns);
  for (let i = 0; i < cloth.length; i += 3) {
    const t = Math.round(p.fromArray(cloth, i).sub(origin).dot(axis) / step), u = p.dot(side), v = p.dot(front);
    if (t < 0 || t >= rows) continue;
    const at = t * turns + Math.round(quarter(u, v) * turns / 4) % turns;
    reach[at] = max(reach[at], min(widest, Math.hypot(u, v) + relief));
  }
  return [evened(reach, rows, 6) ? [...tubes, { name: 'lap', lid: null, origin, axis, side, front, rows, reach, caps: [.03, .03], long: (rows - 1) * step, most: max(...reach) }] : tubes];
}

// How far a tunic may lift a coat off the legs, how much slimmer the hips and thighs are
// where the coat first hangs down beside them, and in how many steps they fill it.
const lift = .012, slimmer = .04, steps = 6;
// The pelvis and the thighs made thicker by the tunic that lies near them. Laid on all that
// at once, the hem of a coat rolls up on it and stays so.
function thickened(tubes, set, cloth, straight) {
  const p = new Vector3(), limb = /^(pelvis|thigh)/;
  const thick = tubes.map(tube => {
    const { name, rows } = tube;
    if (!limb.test(name)) return tube;
    const o = tube.origin.clone().applyMatrix4(set[name]), [side, axis, front] = [tube.side, tube.axis, tube.front].map(d => d.clone().transformDirection(set[name]));
    const about = (k, by) => k - k % turns + (k + by + turns) % turns;
    let extra = new Float64Array(tube.reach.length);
    for (let i = 0; i < cloth.length; i += 3) {
      const t = Math.round(p.fromArray(cloth, i).sub(o).dot(axis) / step), u = p.dot(side), v = p.dot(front);
      if (t < 0 || t >= rows) continue;
      const at = t * turns + Math.round(quarter(u, v) * turns / 4) % turns, more = Math.hypot(u, v) + .006 - tube.reach[at];
      // What is further off belongs to the other leg.
      if (more < .07) extra[at] = max(extra[at], more);
    }
    for (let pass = 0; pass < 3; pass++) extra = extra.map((most, k) => max(most, ...[k - turns, k + turns, about(k, 1), about(k, -1)].map(n => .85 * (extra[n] ?? 0))));
    const least = straight.find(tube => tube.name === name).reach;
    // A tunic gathered in the crease of the hip belongs to neither limb.
    const reach = tube.reach.map((r, k) => max(r, min(r + extra[k], (k - k % turns) / turns > rows / 2 && Math.cos(2 * Math.PI * (k % turns) / turns) > .3 ? Infinity : least[k] + lift)));
    return { ...tube, reach, most: max(...reach) };
  });
  return Array.from({ length: steps + 1 }, (_, step) => thick.map((tube, i) => {
    if (step === steps || !limb.test(tube.name)) return tube;
    return { ...tube, reach: tube.reach.map((r, k) => { const bare = tubes[i].reach[k], thin = max(min(bare, .06), bare - slimmer); return lerp(thin, r, step / steps); }) };
  }));
}
