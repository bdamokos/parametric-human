// What `dentition` may be asked for, checked and completed.
import { SHADES } from './shades.mjs';

const NUMBERS = [1, 2, 3, 4].flatMap(tens => [1, 2, 3, 4, 5, 6, 7].map(k => 10 * tens + k));
const RANGES = { warmth: [-1, 1], crowding: [0, 1], gap: [0, 5], overbite: [-5, 4], overjet: [-6, 5], age: [18, 110] };
const SHIFTS = { out: [-4, 4], along: [-4, 4], erupt: [-4, 4], tip: [-30, 30], lean: [-30, 30] };
const MATERIALS = ['amalgam', 'composite'];
const KNOWN = [...Object.keys(RANGES), 'shade', 'seed', 'rotate', 'shift', 'missing', 'fillings', 'retainer'];

function within(value, [low, high], what) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Expected ' + what + ' as a number');
  if (value < low || value > high) throw new RangeError('Expected ' + what + ' from ' + low + ' to ' + high);
  return value;
}

function tooth(value, what) {
  const number = Number(value);
  if (!NUMBERS.includes(number)) throw new RangeError('Unknown tooth ' + value + ' in ' + what + '. Teeth have FDI numbers: 11 to 17, 21 to 27, 31 to 37 and 41 to 47');
  return number;
}

function plain(value, what) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected ' + what + ' as an object');
  return Object.entries(value);
}

function list(value, what) {
  if (!Array.isArray(value)) throw new TypeError('Expected ' + what + ' as a list');
  return value;
}

export function readDentition(options = {}) {
  for (const [name] of plain(options, 'the options of dentition')) if (!KNOWN.includes(name)) throw new RangeError('Unknown dentition option ' + name + ', not one of ' + KNOWN.join(', '));
  const { shade = null, seed = 1, retainer = null } = options, result = { shade, seed, retainer };
  if (shade !== null && !Object.hasOwn(SHADES, shade)) throw new RangeError('Unknown shade ' + shade + ', not one of ' + Object.keys(SHADES).join(', '));
  if (!Number.isInteger(seed) || seed < 0) throw new RangeError('Expected dentition.seed as a whole number from 0');
  if (retainer !== null && !['upper', 'lower', 'both'].includes(retainer)) throw new RangeError('Expected dentition.retainer as upper, lower or both');
  for (const [name, range] of Object.entries(RANGES)) result[name] = options[name] === undefined ? (name === 'age' ? null : 0) : within(options[name], range, 'dentition.' + name);
  result.rotate = Object.fromEntries(plain(options.rotate ?? {}, 'dentition.rotate').map(([key, value]) => [tooth(key, 'dentition.rotate'), within(value, [-90, 90], 'dentition.rotate[' + key + ']')]));
  result.shift = Object.fromEntries(plain(options.shift ?? {}, 'dentition.shift').map(([key, value]) => [tooth(key, 'dentition.shift'),
    Object.fromEntries(plain(value, 'dentition.shift[' + key + ']').map(([name, amount]) => {
      if (!Object.hasOwn(SHIFTS, name)) throw new RangeError('Unknown shift ' + name + ', not one of ' + Object.keys(SHIFTS).join(', '));
      return [name, within(amount, SHIFTS[name], 'dentition.shift[' + key + '].' + name)];
    }))]));
  result.missing = [...new Set(list(options.missing ?? [], 'dentition.missing').map(value => tooth(value, 'dentition.missing')))];
  result.fillings = list(options.fillings ?? [], 'dentition.fillings').map(entry => {
    const { tooth: number, material = 'composite', ...rest } = Object.fromEntries(plain(entry, 'a filling'));
    if (Object.keys(rest).length) throw new RangeError('Unknown field of a filling: ' + Object.keys(rest)[0]);
    if (!MATERIALS.includes(material)) throw new RangeError('Unknown filling material ' + material + ', not one of ' + MATERIALS.join(', '));
    const at = tooth(number, 'dentition.fillings');
    if (material === 'amalgam' && at % 10 < 4) throw new RangeError('Amalgam goes on the chewing face of a premolar or molar, not on tooth ' + at);
    return { tooth: at, material };
  });
  result.moved = Boolean(result.crowding || result.gap || result.overbite || result.overjet || Object.values(result.rotate).some(Boolean) || Object.values(result.shift).some(shift => Object.values(shift).some(Boolean)));
  result.toned = Boolean(shade || result.warmth || result.age !== null);
  return result;
}
