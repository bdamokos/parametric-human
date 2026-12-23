// Adult level walking. Shape parameters use dimensionless speed, geometry
// uses metres. Keep these timing and amplitude choices out of the IK.
export const naturalSpeed = (length, profile) => Math.sqrt((profile === 'child' ? .245 : .22) * 9.81 * length);

// Children walk a little faster than adults for their legs, with longer steps.
// Leg length stands for age: [leg, step / leg] at comfortable pace for ages
// 5-6, 7-8, 9-10 and 11-13, from Voss et al. (2020), table 2.
const childSteps = [[.503, .984], [.583, .943], [.663, .905], [.752, .878]];
function childStep(length) {
  const k = Math.max(1, childSteps.findIndex(([leg], i) => leg >= length || i === childSteps.length - 1));
  const [[a, low], [b, high]] = [childSteps[k - 1], childSteps[k]];
  return low + (high - low) * Math.min(1, Math.max(0, (length - a) / (b - a)));
}

export function walkingProfile(length, speed, profile = 'adult') {
  if (!['adult', 'older_adult', 'child'].includes(profile)) throw RangeError('Unknown walking profile');
  const ratio = speed / naturalSpeed(length, profile);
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
  if (profile === 'child') return { ...adult, stepLength: childStep(length) * length * stepScale };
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
