// The lap of plain trousers and shorts. They are cut from the skin and would go with it into the
// crease between belly and thigh. On a sitter the front leaves the waistband and settles on the
// thighs, as sewn trousers do.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { drapeOver } from '../body-fat/apron.mjs';
import { clothedPositions } from '../garment.mjs';
import { DOWN, worldPoint } from '../math.mjs';
import { jointBends, poser } from './pants-fit.mjs';
import { groinOf, onThigh, thighFrames, thighTops } from './pants-seat.mjs';
import { armTest, has, hasCoat, waist } from './patterns.mjs';

const { abs, atan2, max, min } = Math, { clamp, lerp, smoothstep } = MathUtils;
const BAND = .03;

/**
 * For the cloth of `mesh`, cut from `body`: the vertices of the lap (`ids`) and `lay(raise)`, which
 * moves them for the pose of the skeleton, or for both hips raised and both knees bent by so many degrees with
 * `blends` of the joints.
 */
export function plainLap(figure, body, mesh, shorts, recipe) {
  const coated = hasCoat(recipe) && !has(recipe, 'jacket');
  const { position, index } = { ...mesh.geometry.attributes, index: mesh.geometry.index }, belt = waist(figure), cloth = position.array.slice();
  const legs = [['l', 1], ['r', -1]].map(([side, sign]) => {
    const hip = worldPoint(figure.bones['thigh_' + side]), knee = worldPoint(figure.bones['calf_' + side]);
    return { side, sign, hip, thigh: hip.distanceTo(knee), upper: new Quaternion().setFromUnitVectors(DOWN, knee.sub(hip).normalize()) };
  }), [{ hip, thigh }] = legs, rise = belt - hip.y, drape = drapeOver(figure.root);
  const points = clothedPositions(body), faces = (body.geometry.userData.fullIndex ?? body.geometry.index).array, arm = armTest(figure, body);
  const chart = sides => thighTops(points, faces, arm, legs, drape, sides), tops = chart(), sides = !coated && chart(true);
  const outside = thighTops(cloth, index.array, () => false, legs, drape);
  let fork = 0, hem = 0, front = 0;
  for (let k = 0; k < cloth.length; k += 3) {
    const d = belt - cloth[k + 1];
    hem = max(hem, d);
    if (abs(cloth[k]) < .005 && d < rise + .2) fork = max(fork, d);
  }
  // The coarse mesh has few points below the band, so look along the edges.
  index.array.forEach((a, k, { [k % 3 === 2 ? k - 2 : k + 1]: b }) => {
    const [t, u] = [a, b].map(i => belt - cloth[3 * i + 1] - BAND - .02), [x, z] = [0, 2].map(j => lerp(cloth[3 * a + j], cloth[3 * b + j], t / (t - u)));
    if (t * u < 0 && abs(x) < .05) front = max(front, z - hip.z);
  });
  // The deepest point of the seam between the legs lies this much below the end of the fly.
  fork -= .045;
  const cap = rise + thigh, reach = shorts ? hem : min(.445, cap - .06), near = .259 * reach / .445, far = min(.445, cap - .06) - rise, stitches = [];
  for (let id = 0; id < position.count; id++) {
    const x = cloth[3 * id], d = belt - cloth[3 * id + 1], z = cloth[3 * id + 2] - hip.z, side = x < 0 ? 1 : 0;
    if (d < BAND - .004 || d > max(reach, fork + .16)) continue;
    // Where it lies on the flat pattern of a leg, in quarter turns outwards from the front.
    const below = smoothstep(d, rise, fork), t = lerp(atan2(abs(x), z) * 3 / Math.PI - .5, atan2(abs(x) - hip.x, z) * 2 / Math.PI, below);
    // What the hem folds back inside stays under the cloth outside of it.
    const under = shorts ? clamp(z - drape(x, rise - d) - outside[side](abs(x) - hip.x, d - rise), -.007, 0) * smoothstep(d, hem - .05, hem - .03) * smoothstep(z, 0, .03) : 0, face = z - under;
    const low = shorts ? .068 * smoothstep(d, hem - .16, hem - .04) : 0;
    const lap = smoothstep(face, .008 - low, .076 + .2 * low) * smoothstep(d, BAND, .085) * (shorts ? 1 - smoothstep(-t, 0, .55) * smoothstep(d, hem - .22, hem - .06) : 1 - smoothstep(d, near, reach));
    const stitch = { t, x, d, z: face }, groin = groinOf({ fork, behind: .138 }, BAND, stitch);
    if (!(lap || groin.share)) continue;
    const end = min(.445, cap - .06), u = clamp((d - BAND) / (end - BAND), 0, 1), slide = .62 * u + .38 * u * u, start = front + .012 - .026 * (x / hip.x) ** 2;
    const lies = min(face - drape(x, rise - d), tops[side](abs(x) - hip.x, lerp(start, far, slide)) + (shorts ? .013 : .010)) + under;
    // The hips are wider than the thigh that this part of the cloth comes to lie on. The skirt
    // of a coat hangs over it from that width.
    const out = abs(x) - hip.x, wide = coated ? out : sides[side](lies, lerp(start, far, slide)) + .013;
    stitches.push({ id, x, base: Math.sign(x) * (hip.x + min(out, wide)), lap, groin, start, slide, lies, turn: smoothstep(d - BAND, 0, shorts ? .169 : .238),
      across: lerp(smoothstep(x, -.078, .078), 1 - side, smoothstep(d, fork + .039, fork + .137)) });
  }
  const ids = stitches.map(({ id }) => id), skin = poser(mesh, ids), bends = jointBends(mesh.skeleton, legs), frames = thighFrames(mesh.skeleton, legs);
  const p = new Vector3(), was = new Vector3(), place = new Vector3();
  return {
    ids,
    lay(raise, blends, flex) {
      // A coat learns the lap here. With the knees bent as far as this somebody squats, and has none, as below.
      const lapped = coated ? 1 - smoothstep(flex, 112, 135) : 1;
      let lift = [raise, raise].map(a => smoothstep(a, 35, 83) * lapped), toPelvis = null;
      if (!blends) {
        const { angles, ahead, open, ...now } = bends();
        // The lap is a sitter's. A single raised thigh, or thighs that open wide in a deep squat, keep
        // the cloth as the joints blend it.
        const degrees = angles.map(a => a * MathUtils.RAD2DEG);
        lift = degrees.map((a, i) => smoothstep(min(ahead[i], open[i]), .6, 1) * smoothstep(a, 35, 83) * smoothstep(degrees[1 - i], 15, 45));
        ({ toPelvis } = now);
      }
      if (!max(...lift)) return;
      skin.pose(toPelvis, blends);
      const [m, n] = frames(toPelvis, blends);
      stitches.forEach((point, i) => {
        const { across } = point, by = lerp(lift[1], lift[0], across), lap = by * point.lap, groin = by * point.groin.share;
        if (!(lap || groin)) return;
        skin.read(i, p);
        was.copy(p);
        const top = hip.y + rise - BAND - .009;
        if (lap) {
          place.set(0, 0, 0);
          if (across) onThigh(m, legs[0].hip, point, far, across, place);
          if (across < 1) onThigh(n, legs[1].hip, point, far, 1 - across, place);
          p.set(lerp(p.x, place.x, lap * point.turn), lerp(p.y, lerp(top, place.y, point.turn), lap), lerp(p.z, lerp(hip.z + point.start, place.z, point.turn), lap));
        }
        if (groin) {
          const { along, up, down, out } = point.groin;
          p.lerp(place.set(.5 * point.x, lerp(top, hip.y + .5 * (up * (m[7] + n[7]) - along * (m[4] + n[4])), down), hip.z + lerp(point.start, .5 * (up * (m[8] + n[8]) - along * (m[5] + n[5])), down) + out), groin);
        }
        skin.write(i, p.x - was.x, p.y - was.y, p.z - was.z, .26);
      });
    },
  };
}
