import { Matrix4, Vector3 } from 'three';
import { smooth } from './contact-indent-field.mjs';

// Measure a band of mobile cheek below the orbit and arch, and above the jaw.
// The face follows the posed head, including when a parent rotates the figure.
export function cheekMobility(figure, field) {
  const { bones, skeleton } = figure;
  const left = bones?.eye_l, right = bones?.eye_r, mouth = bones?.tongue_04;
  if (!left || !right || !mouth) return null;
  const l = left.getWorldPosition(new Vector3()), r = right.getWorldPosition(new Vector3());
  const eyes = l.clone().lerp(r, .5), towardsEyes = eyes.clone().sub(mouth.getWorldPosition(new Vector3()));
  const side = l.sub(r), half = side.length() / 2;
  if (half < 1e-5) return null;
  side.normalize();
  const head = bones.head, headIndex = skeleton?.bones.indexOf(head) ?? -1;
  const up = headIndex < 0 ? towardsEyes.clone() : new Vector3(0, 1, 0).transformDirection(
    new Matrix4().multiplyMatrices(head.matrixWorld, skeleton.boneInverses[headIndex]),
  );
  up.addScaledVector(side, -up.dot(side)).normalize();
  const tall = towardsEyes.dot(up);
  if (tall < 1e-5) return null;
  const offset = field.point.clone().sub(eyes), axes = [offset, field.across, field.along, field.out];
  const [u0, ux, uy, uz] = axes.map(axis => axis.dot(side) / half);
  const [v0, vx, vy, vz] = axes.map(axis => -axis.dot(up) / tall);

  return (x, y, z) => {
    const wide = Math.abs(u0 + ux * x + uy * y + uz * z);
    const down = v0 + vx * x + vy * y + vz * z;
    const lateral = smooth(.75, 2.15, wide);
    // The arch descends laterally from the inferior orbital rim. The
    // mandibular angle brings the lower boundary up by the back of the jaw.
    const arch = .29 + .23 * lateral, jaw = 1.50 - .19 * lateral;
    return smooth(arch - .10, arch + .24, down) * (1 - smooth(jaw - .23, jaw + .10, down));
  };
}
