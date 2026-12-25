// The ten zones of the body that sweat and flush each in their own measure, and the regions of a flush.
export const ZONES = Object.freeze(['forehead', 'face', 'neck', 'chest', 'abdomen', 'upper_back', 'lower_back', 'underarms', 'arms', 'legs']);

/** The zones that each region of a flush covers. */
export const FLUSH_REGIONS = Object.freeze({
  face: ['forehead', 'face'], neck: ['neck'], chest: ['chest'], torso: ['abdomen', 'upper_back', 'lower_back', 'underarms'], arms: ['arms'], legs: ['legs'],
});
