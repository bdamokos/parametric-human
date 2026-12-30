// The form of babies, children and teenagers, where it differs from `adultForm`.
import { adultForm } from '../families.mjs';
import { settleCalm } from './calm.mjs';

// The hair of a child grows further down at the forehead and temples, in one round line.
const front = Object.freeze([[0, .40], [.44, .38], [.68, .30], [.88, .18]]), hairline = Object.freeze([...front, [1.01, .07]]);

// Their eyes are open wide, and their lips round and flat.
const young = {
  ...adultForm, clippedLine: front, faceScaled: true, lids: Object.freeze({ gap: 0, upper: [1.35, 1.75], lower: [.85, .85] }), eyeEnds: Object.freeze({ tilt: 0, open: [0, 0], depth: [0, 0], temple: 0, root: Infinity }), lidsFolded: false, lipsLobed: false, lobesRound: false, laughFolds: false,
  teethSpaced: true, eyesClear: true, clothesFitted: true, settle: settleCalm, skin: Object.freeze({ ...adultForm.skin, flatLips: true, eyeTone: 1, scalp: 0 }),
};

export const childForm = Object.freeze({ ...young, hairline });
// Teenagers have the grown line. The locks and the fine hairs of the brow are laid
// out for it, and a lower one would show the backing under them as a dark band.
export const teenForm = Object.freeze(young);
// The lids of a baby are as pale as its cheeks, over a smaller eye, with short, fine lashes.
export const babyForm = Object.freeze({
  ...childForm, lidsScaled: true, lashes: Object.freeze({ share: .62, color: 0x5a4030 }),
  skin: Object.freeze({ ...young.skin, eyeTone: .1, hollow: .35, down: .77 }),
});
