import { steps } from './steps.mjs';

// The ways in which sewn clothes can follow the joints, by name.
export const motions = {
  // On the joints alone.
  joints: () => ({ pose() {} }),
  steps,
};
