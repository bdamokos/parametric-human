// One leg over the other on a seat: knee over knee, or an ankle on the other
// knee. The lower foot stays flat on the floor, and the upper leg comes down
// until its clothes lie on those below. Lengths in metres for legs of 0.86 m,
// scaled to the figure, angles in degrees, in the frame of the figure's root.
// How flesh gives and how far a hip turns: docs/sitting.md.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { nearest, readPoints, found, surfaceOf } from '../shared/worn-surface.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x)), degrees = 180 / Math.PI;
const Y = new Vector3(0, 1, 0), v = (...a) => new Vector3(...a);
export const CROSSED = ['knee_over_knee', 'ankle_over_knee'];

// Legs flatten where they meet. Drawn skin does not, so it goes this far into the
// clothes of the other one, and what shows of it looks pressed together.
// A calf is softer than what is round a knee.
export const GIVE = .004, CALF = .012;

// The controls of a leg whose thigh and shank point these ways. A sole that
// lies flat has `foot` = its normal, any other foot is given by its own angles.
export function legControls(name, sign, thigh, shank, foot = Y) {
  const cos = clamp(thigh.dot(shank), -1, 1), sin = Math.sqrt(1 - cos * cos), y = thigh.clone().negate();
  const z = thigh.clone().multiplyScalar(cos).sub(shank).divideScalar(Math.max(sin, 1e-6)), x = y.clone().cross(z);
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)), e = new Euler().setFromQuaternion(turn, 'ZXY'), flex = Math.acos(cos);
  // A thigh that points above the level goes on past ninety degrees, instead of round the back.
  const over = Math.abs(e.z) > Math.PI / 2, round = x => x - Math.sign(x) * Math.PI;
  if (over) e.set(-Math.PI - e.x, round(e.y), round(e.z), 'ZXY');
  const up = foot.isVector3 && foot.clone().applyQuaternion(turn.multiply(new Quaternion().setFromEuler(new Euler(flex, 0, 0))).invert());
  return {
    ['hip_' + name]: { raise: -e.x * degrees, abduct: sign * e.z * degrees, twist: sign * e.y * degrees },
    ['knee_' + name]: { flex: flex * degrees },
    ['ankle_' + name]: !up ? foot : { flex: Math.atan2(up.z, up.y) * degrees, invert: sign * Math.asin(clamp(up.x, -1, 1)) * degrees },
  };
}

// The middle joint of two links between two points, on the side of `pole`.
export function joint(from, to, a, b, pole) {
  const axis = to.clone().sub(from), d = clamp(axis.length(), Math.abs(a - b) + 1e-6, a + b - 1e-6), along = (a * a - b * b + d * d) / (2 * d);
  axis.normalize();
  const out = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
  return from.clone().addScaledVector(axis, along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
}

// The drawn legs of a posed figure, as they are clothed: how far the points of
// one part of a leg are from the surface of the other leg at least. Negative
// where they go into it.
export function legsOf(human) {
  const meshes = [];
  human.root.traverse(mesh => {
    const { name = '' } = mesh.material ?? {};
    if (mesh.isSkinnedMesh && mesh.visible && mesh.userData.contact !== false && !mesh.userData.hangs && (name === 'Human_skin' || name.startsWith('Garment_'))) meshes.push(mesh);
  });
  const all = meshes.map(mesh => {
    const { geometry, skeleton: { bones } } = mesh, { skinIndex, skinWeight, position } = geometry.attributes, count = position.count;
    const joints = new Uint16Array(4 * count), weights = new Float32Array(4 * count), parts = new Map();
    const kind = bones.map(({ name }) => /^(thigh|calf|foot|ball|toe)/.exec(name) && name.replace(/_half/, '').replace(/^(ball|toe).*(_[lr])$/, 'foot$2'));
    const of = new Array(count);
    for (let i = 0; i < count; i++) {
      const share = new Map();
      for (let k = 0; k < 4; k++) {
        const b = joints[4 * i + k] = skinIndex.getComponent(i, k), w = weights[4 * i + k] = skinWeight.getComponent(i, k);
        if (kind[b]) share.set(kind[b], (share.get(kind[b]) ?? 0) + w);
      }
      const [best, most] = [...share].reduce((a, b) => b[1] > a[1] ? b : a, [null, .5]);
      if (best && most > .5) of[i] = best;
    }
    of.forEach((part, i) => part && (parts.has(part) ? parts.get(part) : parts.set(part, []).get(part)).push(i));
    // Skin under clothes has lost its faces, but not its points.
    const index = (geometry.userData.fullIndex ?? geometry.index)?.array ?? Uint32Array.from({ length: count }, (_, i) => i), faces = { l: [], r: [] };
    for (let i = 0; i < index.length; i += 3) {
      const side = of[index[i]]?.at(-1);
      if (side && of[index[i + 1]]?.at(-1) === side && of[index[i + 2]]?.at(-1) === side) faces[side].push(index[i], index[i + 1], index[i + 2]);
    }
    return { reader: { mesh, geometry, count, joints, weights, bones, points: new Float64Array(3 * count) }, parts, faces: { l: Uint32Array.from(faces.l), r: Uint32Array.from(faces.r) } };
  });
  // Loose cloth of the upper leg gives way, so its skin and its shoe come to rest
  // on what the lower leg wears. The hem of a top in the lap does not count.
  const reaches = ({ parts }) => parts.has('calf_l') && parts.has('thigh_l'), skin = ({ reader: { mesh } }) => mesh.material.name === 'Human_skin', shoe = ({ reader: { mesh } }) => mesh.material.name === 'Garment_feet';
  const covered = all.some(r => !skin(r) && reaches(r)), upper = all.filter(r => skin(r) || shoe(r)), lower = all.filter(r => shoe(r) || reaches(r) && skin(r) !== covered);
  // Every few millimetres of a fine mesh is enough.
  for (const { parts } of upper) for (const [part, list] of parts) parts.set(part, list.filter((_, k) => k % Math.ceil(list.length / 1200) === 0));
  const still = new Matrix4();
  return {
    // `under` is the side of the other leg. Of a thigh only the end at the knee
    // counts: further up both are soft and press each other flat.
    gaps(names, under, reach = .05) {
      for (const { reader } of new Set([...upper, ...lower])) readPoints(reader, still);
      const surfaces = lower.filter(({ faces }) => faces[under].length).map(({ reader, faces }) => surfaceOf(reader.points, faces[under]));
      const at = name => human.bones[name].getWorldPosition(v()), over = under === 'l' ? 'r' : 'l', hip = at('thigh_' + over), line = at('calf_' + over).sub(hip), p = v();
      return names.map(name => {
        let least = reach, where = null, normalY = 0;
        for (const { reader: { points }, parts } of upper) for (const i of parts.get(name + '_' + over) ?? []) {
          p.fromArray(points, 3 * i);
          if (name === 'thigh' && p.clone().sub(hip).dot(line) < .78 * line.lengthSq()) continue;
          for (const surface of surfaces) if (nearest(surface, p.x, p.y, p.z, Math.max(least + .002, .07)) && found.gap < least) {
            least = found.gap;
            where = p.clone();
            normalY = found.ny;
          }
        }
        return { gap: least, at: where, normalY };
      });
    },
    // How low the skin or the shoe of a part comes.
    low(name) {
      let y = Infinity;
      for (const { reader, parts } of upper) if (parts.has(name)) { readPoints(reader, still); for (const i of parts.get(name)) y = Math.min(y, reader.points[3 * i + 1]); }
      return y;
    },
  };
}

// `measured` comes from measureLegs. `vary(channel, mean, spread, low, high)` draws what
// differs from person to person. `front` is how far a deep seat comes out below the knees.
export function crossLegs(human, { way, over, measured: { thigh, shank }, scale, vary, front = -Infinity }) {
  const under = over === 'left' ? 'right' : 'left', o = over[0], u = under[0], su = under === 'left' ? 1 : -1, so = -su, knees = way === 'knee_over_knee';
  // With age and with weight the hip turns out less, and the knee stays higher.
  const { age = 30, build, morphs = {} } = human.recipe, limber = clamp(1 - Math.max(0, age - 40) / 55 - .35 * Math.max(0, morphs.weight ?? (['soft', 'broad'].includes(build) ? .6 : 0)), .2, 1);
  const ahead = vary(41, knees ? .06 : .12, .05, -.03, .2), turn = su * vary(42, knees ? 2 : 7, 3, -4, 12) / degrees;
  // What the contact settles: how far the upper joint is above the lower knee,
  // how far it is past it, how far the upper shank hangs out to the side, and how
  // much further down the lower foot goes until its sole lies on the floor.
  const state = { down: 0, rise: (knees ? .15 : .12) * scale, out: 16, beyond: (knees ? .06 : .04) * scale };
  const swing = vary(43, 15, 5, 5, 26), along = vary(44, .88, .02, .84, .92);
  const point = vary(45, knees ? 24 : 10, 6, knees ? 12 : 2, 36), slope = 17 * (1 - limber) + vary(46, 0, 2, -3, 3);
  return {
    under, over, state,
    // The angles of both legs for hips at { l, r }, which are as high over the ankles
    // of feet on the floor.
    legs(hips) {
      const hip = hips[u], drop = hip.y + state.down, heel = clamp(drop - shank - .36 * thigh, 0, .04 * scale), tall = drop - heel;
      const reach = Math.sqrt(Math.max(.2, 1 - ((tall - shank) / thigh) ** 2)) * thigh;
      const foot = v(hip.x * (knees ? .2 : 1.05), hip.y - tall, hip.z + reach + ahead * shank), heading = v(Math.sin(turn), 0, Math.cos(turn));
      foot.z = Math.min(foot.z, hip.z + Math.sqrt(Math.max(.01, (.995 * (thigh + shank)) ** 2 - tall * tall - (foot.x - hip.x) ** 2)));
      const knee = joint(hip, foot, thigh, shank, heading), way = (a, b) => b.clone().sub(a).normalize();
      const out = legControls(u, su, way(hip, knee), way(knee, foot));
      out['ankle_' + u].flex += Math.asin(heel / (.15 * scale)) * degrees;
      const from = hips[o];
      let top, down;
      if (knees) {
        top = v(knee.x + su * state.beyond, knee.y + state.rise, 0);
        top.z = from.z + Math.sqrt(Math.max(.01, thigh * thigh - (top.x - from.x) ** 2 - (top.y - from.y) ** 2));
        // The heel hangs clear of the seat.
        const free = Math.asin(clamp((front + .09 * scale - top.z) / shank, 0, .7)) * degrees;
        down = v(su * Math.tan(state.out / degrees), -1, Math.tan(Math.max(swing, free) / degrees)).normalize();
      } else {
        const heel = hip.clone().lerp(knee, along).add(v(su * state.beyond, state.rise, 0)), high = shank * Math.sin(slope / degrees);
        // The knee falls out to the side as far as the hip lets it.
        let low = 0, far = 115 / degrees;
        for (let i = 0; i < 24; i++) {
          const angle = (low + far) / 2;
          top = joint(from, heel, thigh, shank, v(so * Math.sin(angle), Math.cos(angle), 0));
          if (top.y - heel.y > high) low = angle; else far = angle;
        }
        down = way(top, heel);
      }
      return Object.assign(out, legControls(o, so, way(from, top), down, { flex: point, invert: knees ? 4 : -4 }));
    },
    // Put the sole of the lower leg on the floor and lower the upper leg on to
    // the other one. `show` poses the figure with the present state.
    settle(show) {
      show();
      const legs = legsOf(human);
      // The ankle settles vertically. Project the allowed give onto the thigh
      // surface normal so a sloping side cannot let the ankle sink too far.
      const verticalGive = ({ gap, normalY }) => gap + GIVE * Math.max(0, normalY);
      for (let pass = 0; pass < 8; pass++) {
        const [a, b] = legs.gaps(knees ? ['thigh', 'calf'] : ['calf', 'foot'], u);
        const sole = legs.low('foot_' + u), low = Number.isFinite(sole) ? sole : 0, fall = knees ? GIVE + a.gap : Math.min(verticalGive(a), verticalGive(b)), aside = knees ? b.gap + CALF : 0;
        if (Math.abs(low) < 5e-4 && Math.abs(fall) < .0015 && (!knees || Math.abs(aside) < .002 || state.out <= 8 && aside > 0)) break;
        state.down = clamp(state.down + low, -.04 * scale, .04 * scale);
        state.rise -= clamp(fall, -.04, .03);
        if (knees) {
          state.out = clamp(state.out - clamp(.6 * aside / (.16 * scale) * degrees, -8, 8), 8, 24);
          state.beyond = clamp(state.beyond - .5 * aside, .045 * scale, .1 * scale);
        }
        show();
      }
    },
  };
}
