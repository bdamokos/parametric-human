// Put a figure on a real chair the way its measurements were taken: flesh
// pressed flat, trunk erect, shins upright and soles on the floor.
import { Vector3 } from 'three';
import { SEAT, seatLevel } from './measure.mjs';

const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value });

// Returns a pose for setPose, the height of the eyes above the floor, and the
// gap under the soles when the chair is too high for the legs. `height` is the
// height of the hard seat above the floor, with or without shoes. The figure
// keeps the pose.
export function sitOnChair(figure, height, { joints = {} } = {}) {
  if (!(height > .2 && height < .8)) throw new RangeError('Expected a chair height from 0.2 to 0.8 m');
  const at = name => figure.bones[name].getWorldPosition(new Vector3());
  const set = entry => {
    figure.setPose(entry);
    figure.root.updateMatrixWorld(true);
  };
  // Standing tells how high the ankles are, in these shoes.
  set({ surfaceY: 0 });
  const ankle = at('foot_l').y;
  // The survey's own posture tells how high the hips are above the seat.
  const legs = raise => ({ ...joints, ...both('hip', { raise }), ...both('knee', { flex: raise }) });
  set({ seat: true, surfaceY: 0, joints: legs(90) });
  const hips = height + at('thigh_l').y - seatLevel(figure) - SEAT.hip, thigh = at('thigh_l').distanceTo(at('calf_l'));
  let raise = 90, pose = { seat: true, surfaceY: height, joints: legs(raise) }, gap;
  for (let pass = 0; pass < 6; pass++) {
    set(pose);
    // The pose rests the lowest skin or cloth on the seat, so correct for that.
    const surfaceY = pose.surfaceY + hips - at('thigh_l').y;
    gap = at('foot_l').y + hips - at('thigh_l').y - ankle;
    raise = Math.min(Math.max(raise - Math.asin(Math.min(Math.max(gap / thigh, -.5), .5)) * 180 / Math.PI, 55), 115);
    pose = { seat: true, surfaceY, joints: legs(raise) };
  }
  set(pose);
  pose.surfaceY += hips - at('thigh_l').y;
  set(pose);
  return { pose, eyeHeight: at('eye_l').y, gap: Math.max(0, at('foot_l').y - ankle) };
}
