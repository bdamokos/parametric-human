// Checks a value against JSON schemas in a folder, with the keywords that the
// glTF extension schemas use. Schemas of glTF itself that the folder lacks pass.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const kind = value => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

export function schemaFaults(folder, file, value) {
  const read = name => {
    const path = join(folder, name);
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
    if (name.startsWith('glTF')) return {};
    throw new Error('Missing schema ' + name);
  };
  const known = new Set(['title', 'description', 'default', '$schema', '$ref', 'type', 'enum', 'allOf', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'minLength', 'minimum', 'maximum']);
  const check = (schema, v, at) => {
    const unknown = Object.keys(schema).filter(key => !known.has(key)), faults = [];
    if (unknown.length) throw new Error('Unknown keyword ' + unknown + ' at ' + at);
    const { type, minItems = 0, maxItems = Infinity, minLength = 0, minimum = -Infinity, maximum = Infinity } = schema, own = kind(v), say = what => faults.push(at + ' ' + what);
    if (schema.$ref) faults.push(...check(read(schema.$ref), v, at));
    for (const part of schema.allOf ?? []) faults.push(...check(part, v, at));
    if (schema.oneOf && schema.oneOf.filter(part => !check(part, v, at).length).length !== 1) say('fits none or several of its forms');
    if (type && type !== own && !(type === 'integer' && Number.isInteger(v))) say('is not of type ' + type);
    if (schema.enum && !schema.enum.includes(v)) say('is ' + v);
    if (own === 'number' && !(v >= minimum && v <= maximum)) say('is out of range');
    if (own === 'string' && v.length < minLength) say('is empty');
    if (own === 'array') {
      if (v.length < minItems || v.length > maxItems) say('has ' + v.length + ' items');
      if (schema.items) v.forEach((item, i) => faults.push(...check(schema.items, item, at + '[' + i + ']')));
    }
    if (own === 'object') {
      for (const key of schema.required ?? []) if (!(key in v)) say('lacks ' + key);
      for (const [key, item] of Object.entries(v)) {
        const rule = schema.properties?.[key] ?? schema.additionalProperties;
        if (rule === false) say('has an unknown ' + key);
        else if (rule && typeof rule === 'object') faults.push(...check(rule, item, at + '.' + key));
      }
    }
    return faults;
  };
  return check(read(file), value, file.replace('.schema.json', ''));
}
