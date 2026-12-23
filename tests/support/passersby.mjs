// People of a plan without a figure: outlines measured on the two bases in a
// blouse, jeans and trainers and in a shirt, trousers and derbies.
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
const pair = (a, b) => [[a, b], [[-b[0], a[1], a[2]], [-a[0], b[1], b[2]]]];
const chair = { size: [.63, .96, 1.02], rims: { x: .3045, r: .2595 }, contacts: { seat: [0, .49, 0], feet: { left: [.089, .09, .424] } }, solid: [...pair([.235, 0, -.48], [.315, .61, .13]), [[-.2, .1, -.1], [.2, .47, .2]]] };

export const passersby = {
  woman, man,
  case: { ...woman, outline: withThings(woman.outline, { boxes: [[[-.2, 0, -.04], [.2, .62, .26]]], trail: .62 }) },
  backpack: { ...man, outline: withThings(man.outline, { boxes: [[[-.15, .95, -.33], [.15, 1.42, -.1]]], on: 'chest' }) },
  pram: { ...woman, speed: 1.15, outline: withThings(woman.outline, { boxes: [...pair([.235, 0, .43], [.305, .3, .73]), [[-.25, .5, .5], [.25, 1.1, 1.25]]], grips: [.165, .3] }) },
  chair: { ...man, speed: 1.05, outline: riderOutline(chair) },
};
