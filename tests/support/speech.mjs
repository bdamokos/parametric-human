// Sentences in several languages, spoken at any tempo with uneven timing.
import { parseIpa } from '../../src/solvers/phonemes.mjs';

export const sentences = {
  en: 'mˈeɪbi ðə bˈɪɡ blˈu bˈoʊt, bˈɑbɪŋ pˈæst fˈaɪv fˈɪʃɪŋ vˈɪlɪdʒɪz bɪfˈɔɹ bɹˈɛkfəst, mˈuvz əbˈʌv vˈɛɹi fjˈu pˈipəl.',
  hu: 'mˈɒmɒ, kˈeːpzɛld, vˈɛtːɛm ɛɟ fˈɛheːr, fˈoltoʃ bˈøɡreːt ɒ pˈijɒtson, eːʃ mˈɒjdnɛm lˈɛpocːɒnt ɒ pˈoltsroːl!',
  fr: 'ʒə vudʁˈɛ œ̃ bɔ̃ pətˈi vˈɛʁ də vˈɛ̃ blˈɑ̃ avɛk mɔ̃ fʁɔmˈaʒ, sil vu plˈɛ.',
  vi: 'kˈɔŋ͡m mˈɛw ɓˈɛw mˈa tʂˈɛw kˈəj kˈaw, hˈɔj tʰˈam tʂˈu tʂˈuət ɗˈi ɗˈəw vˈaŋ ɲˈa.',
};

// Nearly every sound needs the lips. No language is this unkind.
export const twister = 'pfˈapf bvˈimv pmˈupm fpˈɪfp mˈɑmɑmɑmɑ fˈivivif, ˈobviəs kˈʌmfɚt ˈɪmpfʊŋ.';

export const random = seed => () => {
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

// Timed sounds at about 12 a second, or `tempo` times as many.
export function utter(ipa, { tempo = 1, next = () => .5, start = 0 } = {}) {
  let t = start;
  return parseIpa(ipa).map(({ symbol, pause, long = 0, stress, word }) => {
    const length = (pause ? .25 : .083 * (1 + .6 * long) * (stress ? 1.2 : 1)) * (.55 + .9 * next()) / tempo, segment = { phoneme: pause ? ',' : symbol, stress, word, start: t, end: t + length };
    t += length;
    return segment;
  });
}
