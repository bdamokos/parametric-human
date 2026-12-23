// Letters to sounds for a few languages, close enough for the lips when no
// speech engine is at hand. Each language is a list of patterns, tried in order
// at every place in a word, with the sounds they stand for.
const rules = text => text.trim().split('\n').flatMap(line => line.trim().split(/\s{2,}/)).map(entry => {
  const [pattern, sounds = ''] = entry.split(/\s→\s?/);
  return [new RegExp(pattern.trim(), 'uy'), sounds.trim()];
});
const words = text => new Map(text.trim().split(/\s*\n\s*|\s{2,}/).map(entry => entry.split(' ')));

function apply(list, word) {
  let out = '';
  for (let i = 0; i < word.length;) {
    let size = 0;
    for (const [pattern, sounds] of list) {
      pattern.lastIndex = i;
      const found = pattern.exec(word);
      if (!found?.[0]) continue;
      out += sounds;
      size = found[0].length;
      break;
    }
    i += size || 1;
  }
  return out;
}

const vowel = /[iyɨʉɯuɪʏʊeøɘɵɤoəɛœɜɝɚɞʌɔæɐaɶɑɒ]/gu;
// Put the stress on one vowel: the first, or the last that is not a schwa.
function accent(ipa, last) {
  const found = [...ipa.matchAll(vowel)].map(({ index, 0: sound }) => ({ index, sound }));
  const chosen = last ? found.findLast(({ sound }) => sound !== 'ə') ?? found.at(-1) : found[0];
  return chosen ? ipa.slice(0, chosen.index) + 'ˈ' + ipa.slice(chosen.index) : ipa;
}

const hungarian = rules(`
  ddzs → dʒː  dzs → dʒ  ccs → tʃː  cs → tʃ  ddz → dzː  dz → dz  ggy → ɟː  gy → ɟ  lly → jː  ly → j  nny → ɲː  ny → ɲ
  ssz → sː  sz → s  tty → cː  ty → c  zzs → ʒː  zs → ʒ  ts(?!z) → tʃː  tsz → tsː  tj → cː  dj → ɟː  nj → ɲː  lj → jː
  á → aː  é → eː  í → iː  ó → oː  ő → øː  ú → uː  ű → yː  a → ɒ  e → ɛ  i → i  o → o  ö → ø  u → u  ü → y  y → i
  bb → bː  cc → tsː  dd → dː  ff → fː  gg → ɡː  jj → jː  kk → kː  ll → lː  mm → mː  nn → nː  pp → pː  rr → rː  ss → ʃː  tt → tː  vv → vː  zz → zː
  b → b  c → ts  d → d  f → f  g → ɡ  h(?=[aáeéiíoóöőuúüű]) → h  h →   j → j  k → k  l → l  m → m  n(?=[kg](?!y)) → ŋ  n → n  p → p  q → k  r → r  s → ʃ  t → t  v|w → v  x → ks  z → z`);
const hungarianLight = new Set('a az egy és is hogy de ha meg se sem'.split(' '));

const french = rules(`
  ^est$ → ɛ  ^et$ → e  ^les$ → le  ^des$ → de  ^mes$ → me  ^ces$|^ses$ → se  ^tes$ → te  ^il$ → il  ^ils$ → il  ^elle → ɛl  ^femme → fam  ^monsieur$ → məsjø  ^avec$ → avɛk  ^plus$ → ply  ^qui$ → ki  ^six$ → sis  ^dix$ → dis  ^huit$ → ɥit  ^un$ → œ̃  ^eu → ø
  (?<=[^aeiouy])es$ →   (?<=..)e$ →   e$ → ə  (?<=..)er$ → e  ez$ → e  (?<=[td]i)on(?=s?$) → ɔ̃  ti(?=on|el) → sj
  eaux?$ → o  eau → o  aux?$ → o  au → o  [œo]eu(?=[rvl]|f$) → œ  [œo]eu → ø  œ → œ  æ → e  oin → wɛ̃  oi|oî → wa  oy(?=[aeiou]) → waj
  euil → œj  eil(?:le)? → ɛj  ail(?:le)? → aj  (?<=[vm]|tranqu)ill → il  ill → ij  ien(?!n) → jɛ̃
  (?:ain|ein|aim|in|im|yn|ym)(?![aeiouyéèêhnm]) → ɛ̃  (?:an|en|am|em)(?![aeiouyéèêhnm]) → ɑ̃  (?:on|om)(?![aeiouyéèêhnm]) → ɔ̃  (?:un|um)(?![aeiouyéèêhnm]) → œ̃
  ou(?=[aeiéè]) → w  o[uùû] → u  eu(?=[rlvf]) → œ  eu|eû → ø  ai$ → e  a[iî]|ei → ɛ  ay → ɛj  é → e  [èêë] → ɛ  et$ → ɛ  ex(?=[aeiouéè]) → ɛɡz
  e(?=(?:ch|ph|th|gn|[bcdfgptv][lr])[aeiouyéèê]) → ə  e(?=[^aeiouyéèêh][^aeiouyéèêh]|[clfr]$) → ɛ  e → ə  i(?=[aeoéèê]) → j  [iîïy] → i  u(?=[iaeoéè]) → ɥ  [uûü] → y  ô|o(?=t?$|s[aeiou]) → o  o → ɔ  [aàâ] → a
  ch → ʃ  ph → f  th → t  gn → ɲ  qu|q → k  gu(?=[eiéèêy]) → ɡ  ge(?=[aou]) → ʒ  g(?=[eiyéèê]) → ʒ  gg?(?!$) → ɡ  sc(?=[eiéè]) → s  c(?=[eiyéèê])|ç → s  cc?h?(?!$|s$|t$) → k  (?<=n)c$ →   c$ → k
  [dtpsxzg]+$ →   ss → s  (?<=[aeiouyéèê])s(?=[aeiouyéèê]) → z  s → s  bb? → b  dd? → d  ff? → f  j → ʒ  k → k  ll? → l  mm? → m  nn? → n  pp? → p  rr? → ʁ  tt? → t  v → v  w → w  x → ks  z → z`);

const english = rules(`
  ^wh(?=o) → h  ^wh → w  ^wr → ɹ  ^kn → n  ^gn → n  ^ps → s  ^x → z  ^y → j  ^one → wʌn
  tion → ʃən  sion → ʒən  cious|tious → ʃəs  ture$ → tʃɚ  ough(?=t) → ɔ  ough → oʊ  aught → ɔt  augh → æf  eigh → eɪ  igh → aɪ  ages$ → ɪdʒɪz  (?<=[aeiouy].*)age$ → ɪdʒ  tain(?=s?$) → tən  (?<=[aeiouy].*)ful$ → fəl
  (?<=[aeiouy][^aeiouy]+)ed(?<=[td]ed)$ → ɪd  (?<=[pkfsxh])ed$ → t  (?<=[aeiouy].*)ed$ → d  (?<=(?:[sxz]|ch|sh|ce|ge))es$ → ɪz  (?<=[aeiouy].*[^aeiouys])es$ → z  ing → ɪŋ  (?<=[aeiouy].*)ey$ → i  (?<=[aeiouy].*)y$ → i  y$ → aɪ  (?<=[aeiouy].*)le$ → əl
  a(?=[bcdfgkmnpstvz]e(?:s?$|d$)) → eɪ  e(?=[mnst]e$) → i  i(?=[bcdfgkmnpstvz]e(?:s?$|d$)) → aɪ  o(?=[bcdkmnpstz]e(?:s?$|d$)) → oʊ  u(?=[bcdkmnpst]e(?:s?$|d$)) → u  (?<=[aeiouy].*)e$ →   ^([^aeiouy]*)e$ → i
  air|are$ → ɛɹ  arr → æɹ  ar → ɑɹ  eer|ear → ɪɹ  ere$ → ɪɹ  (?<=[aeiouy].*)(?:er|or|ar)s?$ → ɚ  er|ir|ur → ɝ  ore|oor|our|oar|or → ɔɹ
  ai|ay → eɪ  au|aw → ɔ  all → ɔl  alk → ɔk  ea(?=d|th|v) → ɛ  ee|ea|ie(?!$) → i  ei → i  (?<=[fbmnh])ew → ju  ew|ue|ui → u  oo(?=k|d$) → ʊ  oo → u  oa|oe → oʊ  oi|oy → ɔɪ  ou → aʊ  ow$ → oʊ  ow → aʊ
  tch|ch → tʃ  sh → ʃ  ph → f  th → θ  ck → k  ng$ → ŋ  n(?=[kg]) → ŋ  qu → kw  gh →   mb$ → m  dge? → dʒ  sch → sk  sc(?=[eiy]) → s
  a(?=st|sk|ss|ff|[^aeiouy]{2}|[^aeiouy]$) → æ  ^a|a$ → ə  a → æ  e → ɛ  ^i|i(?=[^aeiou]) → ɪ  i → i  o(?=ld|lt|st$|$) → oʊ  o → ɑ  u(?=ll|sh$) → ʊ  u → ʌ  y → ɪ
  bb? → b  c(?=[eiy]) → s  cc? → k  d(?=ge) →   dd? → d  ff? → f  g(?=[eiy]) → dʒ  gg? → ɡ  h → h  j → dʒ  k → k  ll? → l  mm? → m  nn? → n  pp? → p  rr? → ɹ  (?<=[aeiouylrnmbdgv])s$ → z  (?<=[aeiou])s(?=[aeiou]) → z  ss? → s  tt? → t  vv? → v  w → w  x → ks  zz? → z`);
const englishWords = words(`
  a ə  an ən  the ðə  and ənd  or ɔɹ  of əv  to tə  from fɹəm  for fɚ  in ɪn  is ɪz  as əz  was wəz  are ɑɹ  were wɝ  been bɪn  be bi  me mi  we wi  he hi  she ʃi
  you jˈu  your jɔɹ  they ðeɪ  their ðɛɹ  there ðˈɛɹ  them ðəm  this ðˈɪs  that ðˈæt  these ðˈiz  those ðˈoʊz  then ðˈɛn  than ðən  with wɪð  other ˈʌðɚ  mother mˈʌðɚ  father fˈɑðɚ  brother bɹˈʌðɚ
  i aɪ  my maɪ  by baɪ  have hæv  has hæz  had hæd  do dˈu  does dˈʌz  done dˈʌn  don't dˈoʊnt  can't kˈænt  won't wˈoʊnt  i'm aɪm  it's ɪts  one wˈʌn  two tˈu  once wˈʌns  who hˈu  what wˈʌt  where wˈɛɹ  how hˈaʊ  now nˈaʊ
  some sˈʌm  come kˈʌm  love lˈʌv  above əbˈʌv  move mˈuv  moves mˈuvz  very vˈɛɹi  many mˈɛni  any ˈɛni  people pˈipəl  good ɡˈʊd  could kʊd  would wʊd  should ʃʊd  put pˈʊt  said sˈɛd  say sˈeɪ  says sˈɛz
  hello hɛlˈoʊ  world wˈɝld  word wˈɝd  work wˈɝk  water wˈɔtɚ  live lˈɪv  give ɡˈɪv  eye ˈaɪ  eyes ˈaɪz  blue blˈu  before bɪfˈɔɹ  about əbˈaʊt  because bɪkˈʌz  again əɡˈɛn  through θɹˈu  though ðˈoʊ  enough ɪnˈʌf
  great ɡɹˈeɪt  breakfast bɹˈɛkfəst  woman wˈʊmən  women wˈɪmɪn  friend fɹˈɛnd  thank θˈæŋk  please plˈiz  welcome wˈɛlkəm  over ˈoʊvɚ  only ˈoʊnli  no nˈoʊ  so sˈoʊ  go ɡˈoʊ  maybe mˈeɪbi  something sˈʌmθɪŋ  head hˈɛd  heart hˈɑɹt`);

// Vietnamese as spoken in Hanoi: onset, nucleus and coda. After a rounded vowel
// the lips close over a final velar.
const onsets = { ngh: 'ŋ', ng: 'ŋ', nh: 'ɲ', gh: 'ɣ', gi: 'z', ch: 'tɕ', tr: 'tɕ', kh: 'x', ph: 'f', th: 'tʰ', qu: 'kw', đ: 'ɗ', d: 'z', b: 'ɓ', c: 'k', k: 'k', g: 'ɣ', h: 'h', l: 'l', m: 'm', n: 'n', p: 'p', r: 'z', s: 's', t: 't', v: 'v', x: 's' };
const nuclei = { iê: 'iə', yê: 'iə', ia: 'iə', ya: 'iə', uô: 'uə', ua: 'uə', ươ: 'ɯə', ưa: 'ɯə', oo: 'ɔ', ôô: 'o', a: 'a', ă: 'a', â: 'ə', e: 'ɛ', ê: 'e', i: 'i', y: 'i', o: 'ɔ', ô: 'o', ơ: 'ɤ', u: 'u', ư: 'ɯ' };
const codas = { ch: 'k', nh: 'ŋ', ng: 'ŋ', c: 'k', m: 'm', n: 'n', p: 'p', t: 't', i: 'j', y: 'j', o: 'w', u: 'w' };
function vietnamese(word) {
  const plain = word.normalize('NFD').replace(/[\u0300\u0301\u0303\u0309\u0323]/g, '').normalize('NFC');
  const found = /^(ngh|ng|nh|gh|gi(?=[aăâeêoôơuư])|ch|tr|kh|ph|th|qu|[đdbckghlmnprstvx])?([ou](?=a(?!$)|ă|â|e|ê|y|ơ))?(oo|ôô|iê|yê|ia|ya|uô|ua|ươ|ưa|[aăâeêioôơuưy])(ch|nh|ng|[cmnptiyou])?$/u.exec(plain)
    ?? /^(ngh|ng|nh|gh|ch|tr|kh|ph|th|qu|[đdbckghlmnprstvx])?([ou])([aeêy])()$/u.exec(plain);
  if (!found) return null;
  const [, onset, glide, nucleus, coda] = found, core = nuclei[nucleus];
  const close = /[uoɔ]$/.test(core) && { c: 'k͡p', ng: 'ŋ͡m' }[coda];
  return (onset ? onsets[onset] : '') + (glide ? 'w' : '') + core + (close || (coda ? codas[coda] : ''));
}

const languages = {
  en: word => englishWords.get(word) ?? accent(apply(english, word.replaceAll("'", ''))),
  hu: word => hungarianLight.has(word) ? apply(hungarian, word) : accent(apply(hungarian, word)),
  fr: word => accent(apply(french, word), true),
  vi: word => vietnamese(word),
};
export const SPELLED_LANGUAGES = Object.freeze(Object.keys(languages));
// What the rules can read. Other letters lose their accent, as in "señor".
const letters = { en: /[a-z']/, hu: /[a-z'áéíóöőúüű]/, fr: /[a-z'àâæçèéêëîïôöœùûü]/, vi: /./ };
function readWord(word, code) {
  const own = letters[code], known = [...word].map(sign => own.test(sign) ? sign : sign.normalize('NFD').replace(/\p{M}/gu, '')).join('');
  const sounds = [...known].every(sign => own.test(sign)) ? languages[code](known) : null;
  if (sounds === null) throw new RangeError(`Cannot read “${word}” as "${code}". Respell it, or give the text as IPA`);
  return sounds;
}

// IPA of a text, with its punctuation. Numbers and signs have to be spelled out.
export function spell(text, language) {
  const code = language?.slice(0, 2).toLowerCase();
  if (!Object.hasOwn(languages, code)) throw new RangeError('Spelling is known for ' + SPELLED_LANGUAGES.join(', ') + '. Give other languages as IPA');
  // French elides: l’ami is one word.
  const clean = text.replace(/[\p{Cf}„‚‘‹›¿¡]/gu, '').normalize('NFKC').toLowerCase().replace(/’/g, "'").replace(/[‐‑]/g, '-');
  // Marks of layout are not spoken. Everything else that is no letter is.
  const sign = /\S*[^\p{L}\p{M}\s'.,;:!?…"“”«»()[\]–—\-/|_*#~]\S*/u.exec(clean);
  if (sign) throw new RangeError(`Write numbers and signs as words: “${sign[0]}”`);
  const out = clean.replace(/[\p{L}\p{M}']+/gu, word => {
    if (code === 'fr' && word.includes("'")) return word.split("'").map((part, i, all) => i < all.length - 1 ? apply(french, part + "'") : readWord(part, code)).join('');
    return readWord(word, code);
  });
  // French stresses the end of a group of words, not each of them.
  return code === 'fr' ? out.replace(/ˈ(?=[^.,;:!?…]*ˈ)/g, '') : out;
}
