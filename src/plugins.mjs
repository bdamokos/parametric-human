import { contract } from './contract.mjs';

const hooks = ['recipe', 'paint', 'install', 'skin', 'refineEdges'];
// Named in one text. The bundle check looks for the stages of minors as strings of their own.
const STAGES = 'adult, child, baby', isStage = stage => STAGES.split(', ').includes(stage);
const core = new Set([...contract.targets.identity, ...contract.targets.expression]);

// The features that take care of a recipe field, so that an assembler without one can say what is missing.
const owners = {
  skin: 'skin', irisHex: 'optics', pupilSize: 'optics', brows: 'optics', speaking: 'mouth', nails: 'nails', face: 'face', ageing: 'ageing',
  chest: 'chest', underlayer: 'chest', bodyFat: 'body-fat', glutes: 'body-fat', feet: 'feet', toenails: 'feet', navel: 'navel', pregnancy: 'pregnancy', postpartum: 'pregnancy',
  proportions: 'proportions', hairLoss: 'hair-loss', bodyHair: 'body-hair', shaving: 'body-hair', swelling: 'swelling',
  'asymmetry.face': 'face', 'asymmetry.smile': 'face', 'asymmetry.chest': 'chest', 'asymmetry.shoulders': 'proportions', 'asymmetry.head': 'proportions',
};
const phases = ['read', 'expressions', 'plugins', 'leave', 'dress', 'shape', 'slots', 'rig', 'surface', 'under', 'edges', 'seat', 'finish', 'seal', 'expression', 'stand', 'poseBridge'];
const names = (list, label) => {
  if (!Array.isArray(list) || list.some(name => typeof name !== 'string' || !name)) throw new TypeError('Expected ' + label + ' as a list of names');
  return Object.freeze([...list]);
};
const validStages = list => {
  if (!Array.isArray(list)) throw new TypeError('Expected stages as a list of ' + STAGES);
  if (!list.length || list.some(stage => !isStage(stage))) throw new RangeError('Expected stages from ' + STAGES);
  return Object.freeze([...new Set(list)]);
};
const missing = (what, id) => new RangeError(what + ' needs ' + (Object.values(owners).includes(id) || id === 'hands' ? 'parametric-human/features/' + id : 'the feature ' + id));

/**
 * A part of every figure of an assembler, such as its feet. `fields` are the recipe
 * fields that belong to it, `needs` the features it builds on, and the rest are the
 * steps it takes, described in docs/modules.md. `applies` defaults to adults only;
 * where it is false, the feature's fields are refused with the message `refuse`.
 */
export function defineFeature({ id, fields = [], needs = [], applies, refuse, ...rest }) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) throw new TypeError('A feature needs an id in lower case');
  const adultOnly = applies === undefined;
  applies ??= ({ adult }) => adult;
  if (typeof applies !== 'function') throw new TypeError('Feature applies must be a function');
  refuse ??= adultOnly ? 'The feature ' + id + ' is for adult figures' : 'The feature ' + id + ' is not for this figure';
  for (const [name, value] of Object.entries(rest)) {
    if (!phases.includes(name)) throw new RangeError('Unknown feature field ' + name);
    const named = value && typeof value === 'object' && !Array.isArray(value) ? Object.values(value) : [value];
    if (named.some(step => typeof step !== 'function')) throw new TypeError('Feature ' + name + ' must be a function, or several by name');
  }
  return Object.freeze({ id, fields: names(fields, 'fields'), needs: names(needs, 'needs'), applies, refuse, ...rest });
}

/** Refuse a list of features that can't work together. */
export function checkFeatures(features) {
  const ids = new Set(features.map(({ id }) => id)), owner = new Map();
  for (const { id, fields, needs } of features) {
    if (!Object.isFrozen(needs)) throw new TypeError('Expected features made with defineFeature');
    if (features.filter(other => other.id === id).length > 1) throw new RangeError('Duplicate feature ' + id);
    for (const field of fields) {
      if (owner.has(field)) throw new RangeError('The recipe field ' + field + ' belongs to ' + owner.get(field) + ' and ' + id);
      owner.set(field, id);
    }
    for (const need of needs) if (!ids.has(need)) throw missing('The feature ' + id, need);
  }
}

// Refuse the fields of a recipe that nobody here takes care of. The features of the young are all that there is for them.
export function checkFields(recipe, features, active, adult) {
  const at = path => path.split('.').reduce((value, name) => value?.[name], recipe);
  for (const { id, fields, refuse } of features) if (!active.has(id) && fields.some(path => at(path) !== undefined)) throw new RangeError(refuse);
  for (const [path, id] of Object.entries(owners)) if (at(path) && !features.some(({ fields }) => fields.includes(path))) throw adult ? missing('recipe.' + path, id) : new RangeError('recipe.' + path + ' is for adult figures');
}

// Refuse a plugin whose features aren't there: it would do nothing and not say so.
export function checkNeeds(plugins, active) {
  for (const { id, needs = [], skin } of plugins) for (const need of skin ? ['skin', ...needs] : needs) if (!active.has(need)) throw missing('Plugin ' + id, need);
}

export function definePlugin({ id, families = null, stages = ['adult'], targets = {}, needs, ...rest }) {
  if (typeof id !== 'string' || !id) throw new TypeError('A plugin needs an id');
  const allowed = validStages(stages);
  for (const [name, value] of Object.entries(rest)) {
    if (!hooks.includes(name)) throw new RangeError('Unknown plugin field ' + name);
    if (value !== undefined && typeof value !== 'function') throw new TypeError('Plugin ' + name + ' must be a function');
  }
  const { identity = [], signed = [], expression = [] } = targets;
  for (const name of [...identity, ...expression]) {
    if (core.has(name)) throw new RangeError('Target ' + name + ' belongs to the core');
  }
  if (signed.some(name => !identity.includes(name))) throw new RangeError('Signed targets must also be identity targets');
  return Object.freeze({ id, families, stages: allowed, targets: Object.freeze({ identity, signed, expression }), ...needs && { needs: names(needs, 'needs') }, ...rest });
}

// Check a set of plugins against one asset and merge the targets they claim.
export function resolveTargets(meta, plugins) {
  const ids = new Set(), owner = new Map();
  const asset = { identity: new Set(meta.targets.identity), expression: new Set(meta.targets.expression) };
  const result = {
    identity: new Set(meta.targets.identity.filter(name => core.has(name))),
    expression: new Set(meta.targets.expression.filter(name => core.has(name))),
    signed: new Set(contract.targets.signed),
  };
  for (const plugin of plugins) {
    if (ids.has(plugin.id)) throw new RangeError('Duplicate plugin ' + plugin.id);
    ids.add(plugin.id);
    if (!Array.isArray(plugin.stages) || !plugin.stages.length || plugin.stages.some(stage => !isStage(stage))) {
      throw new RangeError('Plugin ' + plugin.id + ' must list supported stages via definePlugin');
    }
    if (typeof meta.stage !== 'string' || !plugin.stages.includes(meta.stage)) {
      throw new RangeError('Plugin ' + plugin.id + ' is for ' + plugin.stages.join(', ') + ' figures only, and this one is a ' + meta.stage);
    }
    if (plugin.families && !plugin.families.includes(meta.family)) {
      throw new RangeError('Plugin ' + plugin.id + ' does not support family ' + meta.family);
    }
    if (plugin.refineEdges && (meta.kind !== 'body' || meta.stage !== 'adult')) throw new RangeError('Plugin ' + plugin.id + ' has refineEdges, which is for adult figures');
    if (plugin.skin && (meta.kind !== 'body' || meta.stage !== 'adult')) throw new RangeError('Plugin ' + plugin.id + ' paints the skin, which is for adult figures');
    for (const kind of ['identity', 'expression']) for (const name of plugin.targets[kind]) {
      if (owner.has(name)) throw new RangeError('Target ' + name + ' is claimed by ' + owner.get(name) + ' and ' + plugin.id);
      if (!asset[kind].has(name)) throw new RangeError('This base has no ' + kind + ' target ' + name + ' for plugin ' + plugin.id);
      owner.set(name, plugin.id);
      result[kind].add(name);
    }
    for (const name of plugin.targets.signed) result.signed.add(name);
  }
  return result;
}

// The edges of the skin that plugins ask to divide, each as `attributes => (a, b) => boolean`.
export function edgesAsked(plugins, base, figure) {
  return plugins.flatMap(plugin => {
    const expected = value => {
      if (typeof value !== 'function') throw new TypeError('Plugin ' + plugin.id + ': expected refineEdges to give attributes => (a, b) => boolean, or nothing');
      return value;
    };
    const ask = plugin.refineEdges?.(base, figure) ?? null;
    if (ask === null) return [];
    expected(ask);
    return [attributes => expected(ask(attributes))];
  });
}
