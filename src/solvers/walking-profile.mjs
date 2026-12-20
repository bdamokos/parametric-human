// Adult level walking. Shape parameters use dimensionless speed, geometry
// uses metres. Keep these timing and amplitude choices out of the IK.
export const naturalSpeed = length => Math.sqrt(.22 * 9.81 * length);

export function walkingProfile(length, speed, profile = 'adult') {
  if (profile !== 'adult' && profile !== 'older_adult') throw RangeError('Unknown walking profile');
  const ratio = speed / naturalSpeed(length);
  const pace = Math.min(1.4, Math.max(.35, ratio));
  const stepScale = Math.min(1.14, Math.max(.52, Math.sqrt(ratio)));
  const pushScale = Math.min(1, stepScale);
  const adult = {
    // Share of a step on each side of the double-support midpoint.
    transfer: .11,
    stepLength: .78 * length * stepScale,
    stepScale,
    // Short steps delay heel rise and need less push at toe-off.
    pushExponent: 3.2 / stepScale ** 1.65,
    pace,
    // Peak angles in degrees. The ankle value is the absolute foot
    // inclination to the floor, not the angle relative to the tibia.
    heelStrike: 13 + 6 * pace,
    toeOff: (33 + 17 * pace) * pushScale,
    loading: 16.5 + 11 * (pace - 1),
    preSwing: 32.5 + 9 * (pace - 1),
    swing: 60 + 9 * (pace - 1),
    obliquity: 3.4 + 1.8 * (pace - 1),
    pelvis: 2 + 3 * pace,
    thorax: 2 + 2 * pace,
    shoulder: 5 + 10 * pace,
  };
  if (profile === 'adult') return adult;
  // Fukuchi comfortable overground trials. Retain the requested speed
  // and stature scaling. The older cohort had a smaller foot angle at
  // toe-off and a little more knee flexion at both peaks.
  return {
    ...adult,
    loading: adult.loading + 1.5,
    preSwing: adult.preSwing - 1.4,
    swing: adult.swing + 2,
    toeOff: adult.toeOff - 2 * pushScale,
    obliquity: .90 * adult.obliquity,
    pelvis: .88 * adult.pelvis,
  };
}
