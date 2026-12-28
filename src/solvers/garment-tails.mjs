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
  const { free, softness, length } = data;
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
    const { gravity, acceleration, turn } = frame;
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
    const walk = smoothstep(Math.abs(frame.stride), .035, .28), onLeft = lies('l', frame), onRight = lies('r', frame);
    if (support && Math.min(onLeft, onRight) < 1) support.sample();
    // Pattern-space normals and distance to the seam are shared by the
    // shell, turned edges, pockets and fasteners. Only the free end moves.
    for (let i = 0; i < free.length; i += 4) {
      const k = free[i], side = free[i + 2], face = free[i + 3];
      const hangs = 1 - lerp(onRight, onLeft, smoothstep(side, -.5, .5)), t = softness * (.22 + .78 * hangs) * free[i + 1];
      const dx = x + spin * face, dz = z - spin * side - .025 * step * side;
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
      if (walk && hangs) {
        const front = Math.max(0, face), lead = smoothstep(frame.stride * side, -.12, .12);
        const fold = walk * hangs * front * lead * t;
        positions[k + 1] += .019 * fold;
        positions[k + 2] += .028 * fold;
      }
      if (support && hangs) support.lift(positions, k, hangs);
    }
  };
}
