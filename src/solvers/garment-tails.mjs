import { MathUtils, Vector3 } from 'three';
import { lapOnset } from '../shared/seated.mjs';
import { airSpring, furrows, ripple, swung } from './garment-air.mjs';
import { skirtSupport } from './garment-layers.mjs';

const { clamp, lerp, smoothstep } = MathUtils;

// Critically damped response of a short, lined panel. Integrate in closed
// form so quick turns have the same follow-through at different frame rates.
function lag(rate) {
  let x = 0, speed = 0;
  return ({ dt, settle }, target) => {
    if (settle) {
      speed = 0;
      return x = target;
    }
    const e = Math.exp(-rate * dt), offset = x - target;
    const step = (speed + rate * offset) * dt;
    speed = (speed - rate * step) * e;
    return x = target + (offset + step) * e;
  };
}

export function tailMotion(figure, mesh, data, moving) {
  const { free, raised, softness, belt, flare, length } = data;
  const support = skirtSupport(figure, mesh, data);
  const positions = mesh.geometry.attributes.position.array;
  for (let i = 0; i < free.length; i += 4) moving[free[i] / 3] = 1;
  // Cloth that lies on a raised thigh is held there, and hardly swings.
  const hip = new Vector3(), knee = new Vector3(), { bones } = figure;
  const lies = (side, { toPattern }) => {
    hip.setFromMatrixPosition(bones['thigh_' + side].matrixWorld).applyMatrix4(toPattern);
    knee.setFromMatrixPosition(bones['calf_' + side].matrixWorld).applyMatrix4(toPattern).sub(hip);
    return smoothstep(MathUtils.radToDeg(Math.atan2(knee.z, -knee.y)), ...lapOnset);
  };
  const rate = 25 - 9 * softness;
  const drift = lag(rate), swing = lag(rate * .91), twist = lag(rate * 1.14), stride = lag(rate), blown = airSpring(Math.sqrt(9.81 / Math.max(.25, length)) * 1.25, .42), lift = new Vector3();
  return frame => {
    const { gravity, acceleration, turn, gravityRatio = 1, gravityShift = 0, microgravity, alternateGravity } = frame;
    const x = drift(frame, clamp(.002 * (gravity.x - acceleration.x), -.014, .014));
    const z = swing(frame, clamp(.002 * (gravity.z - acceleration.z), -.015, .015));
    const spin = twist(frame, clamp(-.004 * turn, -.017, .017));
    const step = clamp(frame.stride - stride(frame, frame.stride), -.32, .32);
    const { air } = frame;
    if (air) {
      // The hem swings as far as weight and stiffness let it.
      const push = Math.hypot(air.x, air.z), far = .58 * length * swung(push * (1 - .4 * frame.wet));
      lift.set(air.x, 0, air.z).multiplyScalar(far / (push || 1));
    }
    const gust = air && blown(frame, lift);
    if (frame.hidden) return;
    const far = air ? gust.length() : 0, taut = far / (.58 * length), wave = air ? Math.min(.026, .0024 * frame.wind) * (1 - .7 * frame.wet) : 0;
    const walk = smoothstep(Math.abs(frame.stride), .035, .28), onLeft = microgravity ? 0 : lies('l', frame), onRight = microgravity ? 0 : lies('r', frame);
    if (support && Math.min(onLeft, onRight, frame.laid) < 1) support.sample();
    // The pattern kicks out at the hem to hang over a skirt at Earth gravity.
    const kicks = alternateGravity ? flare.size * smoothstep(gravityShift, 0, .35) : 0;
    // Pattern-space normals and distance to the seam are shared by the
    // shell, turned edges, pockets and fasteners. Only the free end moves.
    for (let i = 0; i < free.length; i += 4) {
      const k = free[i], side = free[i + 2], face = free[i + 3];
      const hangs = 1 - lerp(onRight, onLeft, smoothstep(side, -.5, .5)), t = softness * (.22 + .78 * hangs) * free[i + 1];
      const kick = kicks && kicks * smoothstep(belt - positions[k + 1], flare.from, flare.to);
      const pull = alternateGravity ? Math.sqrt(free[i + 1]) : 1;
      const dx = pull * x + spin * face, dz = pull * z - spin * side - .025 * step * side;
      // Let the trailing edge billow. Arrest the inward swing over a thigh.
      const outward = Math.max(0, -side * dx - face * dz - .002);
      positions[k] += t * (dx + side * outward);
      positions[k + 1] += t * (2 * (dx * dx + dz * dz) + .014 * Math.max(0, step * side * face));
      positions[k + 2] += t * (dz + face * outward);
      if (far > 1e-5) {
        // The wind presses the side it meets on the body and lifts the lee side
        // off it. Cloth along the sides trails downwind.
        const lee = (side * gust.x + face * gust.z) / far, off = smoothstep(lee, -.25, .75), hold = t * free[i + 1] ** -.3;
        const flap = hold * off * (wave * ripple(frame.beat, length * Math.sqrt(free[i + 1]), side + face) + .036 * taut * furrows(Math.atan2(side, face), frame.beat, free[i + 1]));
        // Over a skirt it has room to go in, down to where the skirt lies.
        const press = hold * smoothstep(-lee, .1, .8) * taut * (support ? .035 : .004);
        const x = hold * off * gust.x + flap * side - press * side, z = hold * off * gust.z + flap * face - press * face;
        positions[k] += x;
        positions[k + 1] += .5 * (hold * off * far) ** 2 / length;
        positions[k + 2] += z;
      }
      if (kick) {
        positions[k] -= side * kick;
        positions[k + 2] -= .65 * face * kick;
      }
      if (gravityRatio !== 1) {
        // With less tension the free cloth follows its cut out from the hips.
        const loose = 1 - gravityRatio, lift = loose * t;
        const corner = 1 - .45 * smoothstep(face, .35, .9);
        // Weightless, the hem rounds off instead of ending on a flare.
        const s2 = free[i + 1], round = microgravity ? (3 - 2 * Math.sqrt(s2)) * (1 - .55 * s2) : 1;
        const bloom = Math.max(0, loose) * t * round * corner * (microgravity ? .033 : .029);
        positions[k] += side * bloom;
        positions[k + 1] += lift * (microgravity ? .028 : .018);
        positions[k + 2] += face * bloom;
      }
      if (walk && hangs) {
        const front = Math.max(0, face), lead = smoothstep(frame.stride * side, -.12, .12);
        const fold = walk * hangs * front * lead * t;
        positions[k + 1] += .019 * fold;
        positions[k + 2] += .028 * fold;
      }
      // A thigh that comes up in front does not hold the back of the coat.
      const over = support && Math.max(hangs, (1 - frame.laid) * smoothstep(-face, -.1, .5));
      if (over) support.lift(positions, k, over, microgravity, raised[i / 4]);
    }
  };
}
