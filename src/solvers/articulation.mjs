// Speech shapes of the mouth: lips and jaw as expression weights, the tongue as
// named places of contact. Pure data and arithmetic, with no scene.
const shape = (morphs, tongue = {}) => Object.freeze({
  morphs: Object.freeze(Object.fromEntries(Object.entries(morphs).map(([name, value]) => [name === 'jaw_open' ? name : 'expr_' + name, value]))),
  tongue: Object.freeze(tongue),
});

// Names of the 15 visemes that audio-driven lip-sync tools commonly emit.
export const VISEMES = Object.freeze({
  sil: shape({}),
  PP: shape({ lip_seal: 1, lip_press: .35, lip_roll: .8, jaw_open: .05 }),
  FF: shape({ lip_tuck: 1, upper_lip_raise_l: .35, upper_lip_raise_r: .35 }),
  TH: shape({ jaw_open: .17, lip_part: .3, lower_lip_depress: .34, upper_lip_raise_l: .14, upper_lip_raise_r: .14 }, { dental: 1 }),
  DD: shape({ jaw_open: .06, lip_part: .4, lower_lip_depress: .3 }, { alveolar: 1 }),
  kk: shape({ jaw_open: .18, lip_part: .35, lower_lip_depress: .1 }, { velar: 1 }),
  CH: shape({ lip_funnel: .7 }, { postalveolar: 1 }),
  SS: shape({ lip_stretch: .16, upper_lip_raise_l: .16, upper_lip_raise_r: .16, lower_lip_depress: .5 }, { sibilant: 1 }),
  nn: shape({ jaw_open: .07, lip_part: .35, lower_lip_depress: .22 }, { alveolar: 1 }),
  RR: shape({ jaw_open: .08, lip_funnel: .34, lip_pucker: .2 }, { retroflex: .72 }),
  aa: shape({ jaw_open: .42, lip_part: .2 }, { low: 1 }),
  E: shape({ jaw_open: .22, lip_stretch: .25, lip_part: .2, lower_lip_depress: .15 }, { palatal: .45 }),
  I: shape({ jaw_open: .03, lip_stretch: 1, smile_social_l: .14, smile_social_r: .14, lip_part: .3, lower_lip_depress: .36 }, { palatal: 1 }),
  O: shape({ jaw_open: .3, lip_seal: .16, lip_funnel: .3, lip_pucker: .72 }, { back: .8 }),
  U: shape({ jaw_open: .08, lip_pucker: 1, lip_funnel: .06 }, { back: 1 }),
});

function add(into, from, share) {
  for (const [name, value] of Object.entries(from)) into[name] = (into[name] ?? 0) + share * value;
}

// Blend visemes, optionally over an expression. Returns the `morphs` and
// `tongue` of a pose. Weights that sum to less than one leave the rest of the
// way to the resting mouth, or to the expression.
export function articulate(weights = {}, expression = {}) {
  const morphs = {}, tongue = {};
  let total = 0;
  for (const [name, weight] of Object.entries(weights)) {
    if (!Object.hasOwn(VISEMES, name)) throw new RangeError('Unknown viseme ' + name);
    if (!(weight >= 0 && weight <= 1)) throw new RangeError('Expected ' + name + ' from 0 to 1');
    total += weight;
  }
  const scale = total > 1 ? 1 / total : 1, spoken = Math.min(1, total);
  // Speech takes over the opening of the mouth. The rest of the face stays.
  for (const [name, value] of Object.entries(expression)) {
    morphs[name] = value * (/^(jaw_open|expr_(jaw|lip|lower_lip|cheek)_)/.test(name) ? 1 - .85 * spoken : 1 - (/smile/.test(name) ? .35 * spoken : 0));
  }
  for (const [name, weight] of Object.entries(weights)) {
    add(morphs, VISEMES[name].morphs, weight * scale);
    add(tongue, VISEMES[name].tongue, weight * scale);
  }
  // A smile has already drawn the lips thin.
  if (morphs.expr_lip_roll) morphs.expr_lip_roll *= 1 - .8 * Math.min(1, ['smile', 'expr_smile_duchenne', 'expr_smile_social_l'].reduce((sum, name) => sum + (morphs[name] ?? 0), 0));
  for (const group of [morphs, tongue]) for (const name in group) group[name] = Math.min(1, Math.max(0, group[name]));
  return { morphs, tongue };
}
