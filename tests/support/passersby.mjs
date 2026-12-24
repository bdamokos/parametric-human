// People of a plan without a figure: outlines measured on the two bases in a
// blouse, jeans and trainers and in a shirt, trousers and derbies, and on the
// base of a seven-year-old in a sweatshirt.
import { riderOutline, withThings } from '../../src/solvers/outline.mjs';

const woman = {
  legLength: .824, stanceWidth: .21, stepWidth: .12, sex: 'female',
  outline: {
    trunk: { r: .137, z: .031, half: .091, low: 1.112, high: 1.527 }, hips: { r: .152, z: .014, half: .104, low: .722, high: 1.151 }, head: { r: .122, z: .019, half: .041, low: 1.499, high: 1.783 },
    arm: { x: .169, z: -.003, out: .076, back: -.018, upper: .265, r: .062, low: 1.109, high: 1.492 }, forearm: { out: .029, ahead: .051, lower: .259, r: .078, low: .734 },
    leg: { x: .105, z: -.006, length: .824, r: .124, shin: .128, low: .039, knee: .512, high: .92 }, foot: { r: .061, heel: -.062, toe: .205, high: .128 },
  },
};
const man = {
  legLength: .861, stanceWidth: .22, stepWidth: .12, sex: 'male',
  outline: {
    trunk: { r: .142, z: .032, half: .099, low: 1.123, high: 1.543 }, hips: { r: .162, z: .009, half: .065, low: .734, high: 1.16 }, head: { r: .114, z: .052, half: .001, low: 1.48, high: 1.771 },
    arm: { x: .188, z: .015, out: .082, back: -.018, upper: .27, r: .065, low: 1.098, high: 1.504 }, forearm: { out: .006, ahead: .052, lower: .264, r: .086, low: .721 },
    leg: { x: .11, z: -.011, length: .861, r: .135, shin: .113, low: .045, knee: .52, high: .942 }, foot: { r: .061, heel: -.088, toe: .233, high: .108 },
  },
};
const child = {
  legLength: .571, stanceWidth: .135, stepWidth: .084, profile: 'child', speed: 1.17, variability: 3, restlessness: 3, waits: ['clasp', 'belly', 'behind', 'hang'],
  outline: {
    trunk: { r: .107, z: -.007, half: .017, low: .769, high: 1.062 }, hips: { r: .12, z: -.013, half: .022, low: .491, high: .797 }, head: { r: .103, z: .021, half: .008, low: 1.014, high: 1.28 },
    arm: { x: .122, z: -.002, out: .047, back: -.013, upper: .191, r: .042, low: .749, high: 1.009 }, forearm: { out: .019, ahead: .035, lower: .176, r: .059, low: .501 },
    leg: { x: .068, z: -.004, length: .571, r: .071, shin: .064, low: .063, knee: .34, high: .625 }, foot: { r: .045, heel: -.053, toe: .167, high: .088 },
  },
};
const pair = (a, b) => [[a, b], [[-b[0], a[1], a[2]], [-a[0], b[1], b[2]]]];
const chair = { size: [.63, .96, 1.02], rims: { x: .3045, r: .2595 }, contacts: { seat: [0, .49, 0], feet: { left: [.089, .09, .424] } }, solid: [...pair([.235, 0, -.48], [.315, .61, .13]), [[-.2, .1, -.1], [.2, .47, .2]]] };

export const passersby = {
  woman, man, child,
  case: { ...woman, outline: withThings(woman.outline, { boxes: [[[-.2, 0, -.04], [.2, .62, .26]]], trail: .62 }) },
  // The bag stands before the feet and hangs beside the thigh.
  bag: { ...man, bag: { record: { size: [.3, .46, .19], loop: { height: .505 } }, hand: 'right', high: .2, out: .276 }, outline: withThings(man.outline, { boxes: [[[-.15, 0, -.095], [.15, .7, .095]]], loose: .353, wide: .435 }) },
  backpack: { ...man, outline: withThings(man.outline, { boxes: [[[-.15, .95, -.33], [.15, 1.42, -.1]]], on: 'chest' }) },
  pram: { ...woman, speed: 1.15, outline: withThings(woman.outline, { boxes: [...pair([.235, 0, .43], [.305, .3, .73]), [[-.25, .5, .5], [.25, 1.1, 1.25]]], grips: [.165, .3] }) },
  chair: { ...man, speed: 1.05, outline: riderOutline(chair) },
};
