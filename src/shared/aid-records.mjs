// What the records of aids are made with and read by. No Three.js.
// The format: aid.schema.json and docs/aids.md.
import schema from './aid-schema.mjs';

export const both = (a, b) => [[a, b], [[-b[0], a[1], a[2]], [-a[0], b[1], b[2]]]];
export const sides = ([x, y, z], [u, v, w] = [x, y, z]) => ({ left: [x, y, z], right: [-u, v, w] });
export const freeze = o => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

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

// Reads an aid by its name in a table of `aids`, or your own record, checked and
// with its defaults filled in. `needs` are the abilities that the caller asks of it.
export const readerOf = aids => (given, ...needs) => {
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
};
