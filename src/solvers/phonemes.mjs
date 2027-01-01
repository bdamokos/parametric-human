// What the mouth does for a sound of any language, read from its place, height
// and rounding in the International Phonetic Alphabet. Pure data and arithmetic.
const { max } = Math;

// Vowels: how open, how far back and how rounded, each from 0 to 1.
const vowels = {
  i: [0, 0, 0], y: [0, 0, 1], ɨ: [0, .5, 0], ʉ: [0, .5, 1], ɯ: [0, 1, 0], u: [0, 1, 1],
  ɪ: [.15, .2, 0], ʏ: [.15, .2, .8], ʊ: [.15, .8, .75],
  e: [.33, 0, 0], ø: [.33, 0, .9], ɘ: [.33, .5, 0], ɵ: [.33, .5, .8], ɤ: [.33, 1, 0], o: [.33, 1, .9],
  ə: [.4, .5, 0], ɚ: [.4, .5, .3], ɛ: [.6, .1, 0], œ: [.6, .1, .7], ɜ: [.5, .5, 0], ɝ: [.45, .5, .3], ɞ: [.6, .5, .6],
  ʌ: [.5, .8, 0], ɔ: [.62, 1, .7], æ: [.85, .1, 0], ɐ: [.8, .5, 0], a: [1, .3, 0], ɶ: [1, 0, .5], ɑ: [.7, 1, 0], ɒ: [.9, 1, .55],
};

// Consonants by the contact they need. `lips` is a closure or a bite, `tongue`
// a posture of the tongue and `teeth` how firmly the jaw brings them together.
// In t the jaw is nearly as `high` as in s, and in d a little lower (Mooshammer et al. 2007).
const places = {
  bilabial: { lips: 'seal' },
  labiodental: { lips: 'bite' },
  dental: { tongue: 'dental' },
  alveolar: { tongue: 'alveolar' },
  t: { tongue: 'alveolar', high: 1 },
  d: { tongue: 'alveolar', high: .5 },
  sibilant: { tongue: 'sibilant', teeth: 1 },
  postalveolar: { tongue: 'postalveolar', teeth: .8, round: .62 },
  alveolopalatal: { tongue: 'postalveolar', teeth: .8 },
  retroflex: { tongue: 'retroflex' },
  palatal: { tongue: 'palatal' },
  velar: { tongue: 'velar' },
  uvular: { tongue: 'velar', depth: .7 },
  free: {},
};
const consonants = {
  bilabial: 'p b m ɓ ʙ', labiodental: 'f v ɱ ⱱ', dental: 'θ ð', alveolar: 'n l r ɾ ɬ ɮ ɺ', t: 't', d: 'd ɗ',
  sibilant: 's z', postalveolar: 'ʃ ʒ', alveolopalatal: 'ɕ ʑ', retroflex: 'ʈ ɖ ɳ ɭ ɽ',
  palatal: 'c ɟ ɲ ç ʝ ʎ ʄ', velar: 'k ɡ ŋ x ɣ ɠ ʟ', uvular: 'q ɢ ɴ χ ʁ ʀ ʛ', free: 'h ɦ ʔ ħ ʕ ʜ ʢ',
};
const special = {
  j: { vowel: [.03, 0, 0], glide: true }, w: { vowel: [.02, 1, 1], glide: true }, ʍ: { vowel: [.02, 1, 1], glide: true },
  ɥ: { vowel: [.02, 0, 1], glide: true }, ɰ: { vowel: [.05, 1, 0], glide: true },
  ɹ: { tongue: 'retroflex', depth: .72, round: .45 }, ɻ: { tongue: 'retroflex', round: .4 },
  ʂ: { tongue: 'retroflex', teeth: .8, round: .3 }, ʐ: { tongue: 'retroflex', teeth: .8, round: .3 }, ʋ: { lips: 'bite', depth: .85 },
  ɫ: { tongue: 'alveolar', back: .5 }, ɸ: { lips: 'seal', depth: .72 }, β: { lips: 'seal', depth: .72 }, ɧ: { tongue: 'velar', depth: .6, round: .6 },
};
// Clicks hold the tongue in two places, draw air in and let go at the front
// within two film frames. `drop` is how far the jaw falls with the tongue and
// `aside` the pull on one corner of the mouth.
const click = { until: .6, release: .02 };
const clicks = {
  ʘ: { ...click, lips: 'seal', tongue: 'velar', press: 1 },
  ǀ: { ...click, tongue: 'click_dental', teeth: .5 },
  ǃ: { ...click, tongue: 'click', teeth: .5, drop: .3 },
  ǂ: { ...click, tongue: 'click', teeth: .5, drop: .06 },
  ǁ: { ...click, tongue: 'click', teeth: .5, aside: .6 },
};
// Sounds that hold their contact to the end. The others let go in a burst.
const continuant = new Set('m n ɲ ŋ ɳ ɴ ɱ l r ɭ ʎ ʟ ɫ f v ʋ θ ð s z ʃ ʒ ɕ ʑ ʂ ʐ ç ʝ x ɣ χ ʁ ɸ β ɹ ɻ ɬ ɮ ʀ ʙ ɧ'.split(' '));

const table = new Map();
for (const [symbol, vowel] of Object.entries(vowels)) table.set(symbol, { vowel });
for (const [place, list] of Object.entries(consonants)) for (const symbol of list.split(' ')) table.set(symbol, places[place]);
for (const [symbol, sound] of Object.entries({ ...special, ...clicks })) table.set(symbol, sound);
// `until`: the share of a sound after which its contact lets go. .9 and .72 are
// set by hand, close to what recordings of BEAT show for p, b and m.
for (const [symbol, sound] of table) table.set(symbol, Object.freeze({ ...sound, symbol, until: sound.until ?? (continuant.has(symbol) ? .9 : .72), ...continuant.has(symbol) && { continuant: true } }));

const alias = { g: 'ɡ', ʧ: 'tʃ', ʤ: 'dʒ', ʦ: 'ts', ʣ: 'dz', ʨ: 'tɕ', ʥ: 'dʑ', ɼ: 'r', 'ᵻ': 'ɪ', ᵿ: 'ʊ', ᵊ: 'ə', ɩ: 'ɪ', ɷ: 'ʊ', ƫ: 't', 'ɿ': 'z', 'ʅ': 'ʐ' };
const tie = /[͜͡]/, silent = /^[|‖.,;:!?…"“”«»()\[\]/\-–—‿_^$~#+*0-9˥˦˧˨˩↗↘ꜜꜛ↓↑]$/u;
const pause = Object.freeze({ symbol: 'sil', pause: true });
const pairs = list => Object.fromEntries(list.trim().split(/\s+/).map(entry => entry.split('=')));

// The two notations that aligners and speech engines use beside IPA.
const arpabet = pairs(`AA=ɑ AE=æ AH=ʌ AH0=ə AX=ə AXR=ɚ AO=ɔ AW=aʊ AY=aɪ B=b CH=tʃ D=d DH=ð DX=ɾ EH=ɛ ER=ɝ EY=eɪ F=f G=ɡ HH=h IH=ɪ IX=ɨ IY=i
  JH=dʒ K=k L=l M=m N=n NG=ŋ OW=oʊ OY=ɔɪ P=p R=ɹ S=s SH=ʃ T=t TH=θ UH=ʊ UW=u UX=ʉ V=v W=w WH=ʍ Y=j Z=z ZH=ʒ`);
const sampa = pairs(`{=æ }=ʉ @=ə 1=ɨ 2=ø 3=ɜ 4=ɾ 5=ɫ 6=ɐ 7=ɤ 8=ɵ 9=œ &=ɶ A=ɑ B=β C=ç D=ð E=ɛ F=ɱ G=ɣ H=ɥ I=ɪ J=ɲ K=ɬ L=ʎ M=ɯ N=ŋ O=ɔ P=ʋ Q=ɒ R=ʁ S=ʃ T=θ
  U=ʊ V=ʌ W=ʍ X=χ Y=ʏ Z=ʒ ?=ʔ "=ˈ %=ˌ :=ː ~=̃ @\`=ɚ B\\=ʙ G\\=ɢ H\\=ʜ J\\=ɟ K\\=ɮ M\\=ɰ N\\=ɴ R\\=ʀ h\\=ɦ j\\=ʝ l\\=ɺ p\\=ɸ r\\=ɹ r\\\`=ɻ s\\=ɕ v\\=ʋ z\\=ʑ
  d\`=ɖ l\`=ɭ n\`=ɳ r\`=ɽ s\`=ʂ t\`=ʈ z\`=ʐ _w=ʷ _j=ʲ _d=̪ _h=ʰ _=͡ '=ʲ`);
const symbols = Object.keys(sampa).sort((a, b) => b.length - a.length);

export function toIpa(text, notation = 'ipa') {
  if (notation === 'ipa') return text;
  if (notation === 'x-sampa') {
    let out = '';
    for (let i = 0; i < text.length;) {
      const key = symbols.find(name => text.startsWith(name, i)) ?? text[i];
      out += sampa[key] ?? key;
      i += key.length;
    }
    return out;
  }
  if (notation !== 'arpabet') throw new RangeError('Unknown notation ' + notation);
  return text.trim().split(/\s+/).map(name => {
    const [, letters, stress] = /^([A-Za-z]+)([012]?)$/.exec(name) ?? [], upper = letters?.toUpperCase();
    if (/^(?:SIL|SP|SPN|PAU)$/.test(upper)) return ',';
    if (!Object.hasOwn(arpabet, upper)) throw new RangeError('Unknown phoneme ' + name);
    return (stress === '1' ? 'ˈ' : stress === '2' ? 'ˌ' : '') + (arpabet[upper + stress] ?? arpabet[upper]);
  }).join('');
}

// How a sound looks once its marks are read: ʷ rounds, ʲ lifts the tongue
// towards the palate, k͡p closes the lips over a velar contact.
function mark(sound, sign) {
  if (sign === 'ʷ' || sign === '̹') return { ...sound, round: .9 };
  if (sign === 'ʲ') return { ...sound, lift: .6 };
  if (sign === '̪' && sound.tongue === 'alveolar') return { ...sound, tongue: 'dental' };
  if (sign === 'ʼ') return { ...sound, until: max(.85, sound.until) };
  if (sign === 'ː') return { ...sound, long: 1 };
  if (sign === 'ˑ') return { ...sound, long: .5 };
  if (sign === '˞') return { ...sound, tongue: 'retroflex', depth: .5, coda: true };
  return sound;
}

// A sound for each viseme that speech tools commonly name.
export const visemes = { sil: ',', PP: 'm', FF: 'f', TH: 'θ', DD: 'd', kk: 'k', CH: 'ʃ', SS: 's', nn: 'n', RR: 'ɹ', aa: 'a', E: 'ɛ', I: 'i', O: 'o', U: 'u' };

// Split IPA into sounds. Stress marks go to the next vowel, spaces split words
// and punctuation gives a pause. Affricates come out as stop and fricative.
export function parseIpa(text) {
  if (typeof text !== 'string') throw new TypeError('Expected phonemes as a string');
  const out = [];
  let stress = 0, word = 0, tied = false, open = false;
  for (const raw of text.normalize('NFD').replaceAll('c\u0327', 'ç')) for (const sign of alias[raw] ?? raw) {
    const last = out.at(-1);
    if (sign === 'ˈ' || sign === "'" || sign === 'ˌ') stress = sign === 'ˌ' ? 1 : 2;
    else if (tie.test(sign)) tied = true;
    else if (/\s/.test(sign)) {
      if (open) word++;
      open = false;
    } else if (table.has(sign)) {
      const sound = { ...table.get(sign), text: sign, word };
      open = true;
      if (tied && last && !last.pause && sound.release) out[out.length - 1] = { ...sound, text: last.text + '͡' + sign };
      else if (tied && last && !last.pause && (last.lips || sound.lips) && last.tongue !== sound.tongue) {
        Object.assign(last, sound, { ...last.lips && { lips: last.lips }, tongue: last.tongue ?? sound.tongue, symbol: last.symbol + '͡' + sound.symbol, text: last.text + '͡' + sound.text });
      } else out.push(sound);
      if (sound.vowel && !sound.glide && stress) {
        out.at(-1).stress = stress;
        stress = 0;
      }
      tied = false;
    } else if (/^[.,;:!?…—–|‖]$/u.test(sign)) {
      if (open) word++;
      if (!last?.pause) out.push({ ...pause, word, final: /[.!?…‖]/u.test(sign) });
      else if (/[.!?…‖]/u.test(sign)) last.final = true;
      open = false;
    } else if (silent.test(sign)) continue;
    else if (last && !last.pause && /\p{M}|\p{Lm}|\p{Sk}/u.test(sign)) Object.assign(last, mark(last, sign), { text: last.text + sign });
    else if (!/\p{M}|\p{Lm}|\p{Sk}/u.test(sign)) throw new RangeError('Unknown phoneme ' + sign + ' in ' + text);
  }
  return out;
}
