import { contract } from './contract.mjs';

const hooks = ['recipe', 'paint', 'install', 'skin', 'refineEdges'];
const core = new Set([...contract.targets.identity, ...contract.targets.expression]);

export function definePlugin({ id, families = null, targets = {}, ...rest }) {
  if (typeof id !== 'string' || !id) throw new TypeError('A plugin needs an id');
  for (const [name, value] of Object.entries(rest)) {
    if (!hooks.includes(name)) throw new RangeError('Unknown plugin field ' + name);
    if (value !== undefined && typeof value !== 'function') throw new TypeError('Plugin ' + name + ' must be a function');
  }
  const { identity = [], signed = [], expression = [] } = targets;
  for (const name of [...identity, ...expression]) {
    if (core.has(name)) throw new RangeError('Target ' + name + ' belongs to the core');
  }
  if (signed.some(name => !identity.includes(name))) throw new RangeError('Signed targets must also be identity targets');
  return Object.freeze({ id, families, targets: Object.freeze({ identity, signed, expression }), ...rest });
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
    if (plugin.families && !plugin.families.includes(meta.family)) {
      throw new RangeError('Plugin ' + plugin.id + ' does not support family ' + meta.family);
    }
    if (plugin.refineEdges && (meta.kind !== 'body' || meta.stage !== 'adult')) throw new RangeError('Plugin ' + plugin.id + ' has refineEdges, which is for adult figures');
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
