// What people lean on, push, sit in or drive, as plain records. No Three.js.
// The format: aid.schema.json and docs/aids.md.
import schema from './aid-schema.mjs';

const both = (a, b) => [[a, b], [[-b[0], a[1], a[2]], [-a[0], b[1], b[2]]]];
const sides = ([x, y, z], [u, v, w] = [x, y, z]) => ({ left: [x, y, z], right: [-u, v, w] });
const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

// The chassis that a carrycot or a child seat stands on.
const pram = {
  wheels: { fixed: { x: .27, z: -.24, r: .15 }, casters: { x: .2, z: .34, r: .1, trail: .045 }, rolling: .013 },
  solid: [...both([.235, 0, -.39], [.305, .3, -.09]), [[-.27, .12, -.27], [.27, .19, -.21]]],
  handles: { type: 'bar', x: .165, half: .24, y: 1.03, z: -.52, radius: .016, range: [.94, 1.1], fit: 'elbow' },
  lever: { x: .1, y: .162, z: -.245 },
};

export const aids = freeze({
  stick: {
    schema: 1, id: 'stick', label: 'Walking stick', mass: .35, com: [0, .55, 0], size: [.035, .9, .13],
    feet: { r: .0135, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .0125, length: .10 }, shaft: .0095, elbow: 27, beside: { out: .075, ahead: .13 }, patterns: ['with-weaker-leg'] },
    model: 'stick',
  },
  crutches: {
    schema: 1, id: 'crutches', label: 'Forearm crutches', mass: .6, com: [0, .65, -.01], size: [.1, 1.12, .2],
    feet: { r: .019, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .015, length: .115 }, shaft: .011, elbow: 28, cuff: { angle: 17, below: .038 }, beside: { out: .12, ahead: .13 },
      patterns: ['two-point', 'four-point', 'three-point', 'swing-to', 'swing-through'] },
    model: 'crutches',
  },
  axillary_crutches: {
    schema: 1, id: 'axillary_crutches', label: 'Axillary crutches', mass: .9, com: [0, .75, 0], size: [.05, 1.35, .2],
    feet: { r: .020, at: [[0, 0, 0]] },
    support: { hands: 1, grip: { radius: .016, length: .105 }, shaft: .0125, elbow: 28, pad: { below: .045 }, beside: { out: .15, ahead: .13 },
      patterns: ['three-point', 'swing-to', 'swing-through', 'two-point', 'four-point'] },
    model: 'axillary_crutches',
  },
  walker: {
    schema: 1, id: 'walker', label: 'Pickup walker', mass: 2.6, com: [0, .5, .1], size: [.6, .9, .46],
    feet: { r: .016, at: [[.285, 0, .33], [-.285, 0, .33], [.285, 0, -.10], [-.285, 0, -.10]] },
    support: { hands: 2, grip: { radius: .0165, length: .13, x: .245 }, shaft: .0127, elbow: 28, beside: { out: 0, ahead: .12 }, patterns: ['step-to'] },
    model: 'walker',
  },
  // Four wheels, a seat to rest on and brake levers under the grips.
  rollator: {
    schema: 1, id: 'rollator', label: 'Rollator', mass: 7, com: [0, .45, .02], size: [.6, .9, .73],
    wheels: { fixed: { x: .26, z: -.27, r: .1 }, casters: { x: .25, z: .24, r: .1, trail: .04 }, rolling: .014 },
    contacts: { seat: [0, .55, .1], back: [0, .8, .3] },
    solid: [...both([.22, 0, -.37], [.3, .5, .3]), [[-.2, .5, -.02], [.2, .62, .26]], [[-.24, .1, .16], [.24, .5, .3]]],
    handles: { type: 'grips', x: .235, y: .88, z: -.2, radius: .0165, range: [.72, 1.0], fit: 'wrist', elbow: 24, pace: .72, lean: .15, inside: true },
    seat: { width: .4, facing: 180 }, brake: 'levers', model: 'rollator',
  },
  pram: { schema: 1, id: 'pram', label: 'Pram', mass: 13, payload: 8, com: [0, .62, .02], size: [.6, 1.1, 1.0], ...pram, model: 'pram' },
  pushchair: {
    schema: 1, id: 'pushchair', label: 'Pushchair', mass: 12, com: [0, .52, 0], size: [.6, 1.08, .95], ...pram,
    contacts: { seat: [0, .5, .02], back: [0, .72, -.165], feet: sides([.07, .275, .26]) }, seat: { width: .32 }, model: 'pushchair',
  },
  wheelchair: {
    schema: 1, id: 'wheelchair', label: 'Manual wheelchair', mass: 17, com: [0, .45, -.03], size: [.63, .96, 1.02],
    wheels: { fixed: { x: .269, z: -.175, r: .305 }, casters: { x: .229, z: .182, r: .075, trail: .04 }, rolling: .015 },
    contacts: { seat: [0, .49, 0], back: [0, .64, -.22], hands: sides([.3045, .539, -.04]), feet: sides([.089, .09, .424]) },
    solid: [...both([.235, 0, -.48], [.315, .61, .13]), ...both([.185, .04, -.461], [.227, .29, -.23]), [[-.2, .1, -.1], [.2, .47, .2]]],
    seat: { width: .44, arms: { x: .254, y: .72, z: .08 } }, rims: { x: .3045, r: .2595, tube: .0105 },
    handles: { type: 'grips', x: .206, y: .941, z: -.344, radius: .0165, elbow: 40, pace: .9 }, lever: { x: .206, y: .252, z: -.295 }, model: 'wheelchair',
  },
  // The big wheels are in the middle, with swivelling ones ahead and behind. Top
  // speeds of the powered aids: docs/aids.md. Their masses, acceleration and
  // braking are assumptions.
  power_chair: {
    schema: 1, id: 'power_chair', label: 'Power wheelchair', mass: 140, com: [0, .35, -.08], size: [.65, 1.27, 1.16],
    wheels: { fixed: { x: .287, z: -.04, r: .1775 }, casters: { x: .272, z: .3, r: .076, trail: .04 }, rear: { x: .176, z: -.454, r: .076, trail: .04 }, rolling: .02 },
    contacts: { seat: [0, .525, 0], back: [0, .675, -.22], hands: sides([.263, .76, .119], [.263, .825, .247]), feet: sides([.082, .112, .465]) },
    solid: [[[-.325, 0, -.57], [.325, .42, .34]]],
    seat: { width: .46, arms: { x: .263, y: .76, z: .17, range: [.7, .86] } }, joystick: { at: [-.263, .7765, .247], height: .0485, radius: .012, tilt: 14 },
    drive: { speed: 1.79, acceleration: .8, braking: 1.2 }, model: 'power_chair',
  },
  scooter: {
    schema: 1, id: 'scooter', label: 'Four-wheel scooter', mass: 105, com: [0, .33, .05], size: [.66, 1.255, 1.27],
    wheels: { fixed: { x: .279, z: -.163, r: .14 }, steered: { x: .276, z: .69, r: .14 }, rolling: .02 },
    contacts: { seat: [0, .56, 0], back: [0, .72, -.226], hands: sides([.22, .848, .416]), feet: sides([.134, .12, .335]) },
    solid: [[[-.33, 0, -.41], [.33, .45, .14]], [[-.33, 0, .5], [.33, .5, .86]], [[-.25, 0, .14], [.25, .11, .5]]],
    seat: { width: .51, arms: { x: .285, y: .778, z: .22 } }, tiller: { at: [0, .346, .69], rake: 21.9, turn: 56, grips: { x: .22, y: .848, z: .416, radius: .017 },
      lever: { at: [.119, .803, .439], pad: [.0465, .0079, -.0201], turn: 12 } },
    drive: { speed: 3.58, acceleration: .8, braking: 1.2 }, model: 'scooter',
  },
  scooter_3w: {
    schema: 1, id: 'scooter_3w', label: 'Three-wheel scooter', mass: 52, com: [0, .3, .02], size: [.537, .895, 1.016],
    wheels: { fixed: { x: .2304, z: -.115, r: .1143 }, steered: { x: 0, z: .5734, r: .1016 }, rolling: .02 },
    contacts: { seat: [0, .525, 0], back: [0, .657, -.204], hands: sides([.196, .796, .364]), feet: sides([.148, .108, .335]) },
    solid: [[[-.268, 0, -.34], [.268, .42, .14]], [[-.12, 0, .43], [.12, .5, .675]], [[-.2, 0, .14], [.2, .1, .43]]],
    seat: { width: .432, arms: { x: .241, y: .716, z: .16 } }, tiller: { at: [0, .296, .553], rake: 16.4, turn: 71, grips: { x: .196, y: .796, z: .364, radius: .016 },
      lever: { at: [.10914, .75592, .38378], pad: [.04, .0068, -.0173], turn: 12 } },
    drive: { speed: 1.79, acceleration: .8, braking: 1.2 }, model: 'scooter',
  },
});

const kind = v => Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;

// The first thing in a record that the schema does not allow, in words.
function fault(value, rule, path) {
  if (rule.$ref) {
    const { $ref, ...own } = rule;
    return fault(value, { ...schema.$defs[$ref.split('/').at(-1)], ...own }, path);
  }
  const say = should => `${path || 'the record'} should be ${should}${rule.description ? `, ${rule.description}` : ''}; it is ${JSON.stringify(value)}`;
  if ('const' in rule) return value === rule.const ? null : say(rule.const);
  if (rule.enum) return rule.enum.includes(value) ? null : say(rule.enum.join(' or '));
  if (rule.type && kind(value) !== rule.type) return say('a ' + rule.type);
  if (rule.type === 'number') {
    if (!Number.isFinite(value)) return say('a finite number');
    if (value <= rule.exclusiveMinimum) return say('above ' + rule.exclusiveMinimum);
    if (value > rule.maximum) return say('at most ' + rule.maximum);
    return value < rule.minimum ? say('at least ' + rule.minimum) : null;
  }
  if (rule.type === 'array') {
    if (value.length < rule.minItems || value.length > rule.maxItems) return say(rule.minItems === rule.maxItems ? `${rule.minItems} values` : `at least ${rule.minItems} long`);
    return value.map((v, i) => fault(v, rule.items, `${path}[${i}]`)).find(Boolean) ?? null;
  }
  const at = key => path ? path + '.' + key : key, given = key => value[key] !== undefined;
  const odd = rule.additionalProperties === false && Object.keys(value).find(key => given(key) && !rule.properties[key]);
  if (odd) return `${at(odd)} is not a field of the format. Expected ${Object.keys(rule.properties).join(', ')}${path ? '' : ', with anything of your own in `extensions`'}`;
  const missing = rule.required?.find(key => !given(key));
  if (missing) return `${at(missing)} is missing`;
  if (rule.anyOf && !rule.anyOf.some(r => r.required.every(given))) return 'it needs ' + rule.anyOf.map(r => r.required.join(' and ')).join(' or ');
  for (const [key, r] of Object.entries(rule.properties ?? {})) if (given(key)) {
    const found = fault(value[key], r, at(key));
    if (found) return found;
  }
  for (const [key, r] of Object.entries(rule.dependentSchemas ?? {})) if (given(key)) {
    const found = fault(value, r, path);
    if (found) return `${found}, and \`${key}\` needs it`;
  }
  return null;
}

// Records that are complete, and the ones above by what they became. A record of
// your own can change, so it is read anew every time.
const complete = new WeakMap();

// An aid by name, or your own record, checked and with its defaults filled in.
// `needs` are the abilities that the caller asks of it.
export function readAid(given, ...needs) {
  const aid = typeof given === 'string' ? aids[given] : given;
  if (!aid) throw RangeError(`Unknown aid ${given}. Expected a record or one of ${Object.keys(aids).join(', ')}`);
  let full = complete.get(aid);
  if (!full) {
    const found = fault(aid, schema, '');
    if (found) throw TypeError(`${aid.label ?? aid.id ?? 'This aid'}: ${found}`);
    const { wheels, handles } = aid;
    full = { com: [0, aid.size[1] / 2, 0], payload: 0, solid: [], ...aid };
    if (wheels) full.wheels = { rolling: .015, ...wheels };
    if (handles) full.handles = { elbow: 50, pace: 1, lean: 0, ...handles };
    complete.set(full, full);
    if (aids[aid.id] === aid) complete.set(aid, full);
  }
  const missing = needs.find(need => !aid[need]);
  if (missing) throw RangeError(`${aid.label} has no \`${missing}\`. Take an aid that has, or add it to the record`);
  return full;
}
