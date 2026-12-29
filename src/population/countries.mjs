// Populations of 199 countries and territories, by ISO 3166 code: countries.BEL, countries.VNM.
// A module of its own, so that others don't load the table.
import data from './country-data.mjs';
import regionData from './region-data.mjs';
import { definePopulation } from './adults.mjs';

const side = row => {
  const part = (k, scale) => row.slice(8 * k, 8 * k + 8).map(v => v / scale);
  return { people: part(0, 1e4), stature: part(1, 1e3), bmi: part(2, 10), bmiSpread: part(3, 1e4), spread: row[32] / 1e3, children: [...row.slice(33).map(v => v / 1e3), 0, 0, 0, 0] };
};
const made = {};
export const countries = Object.freeze(Object.defineProperties({}, Object.fromEntries(Object.entries(data).map(([id, [name, european, female, male]]) =>
  [id, { enumerable: true, get: () => made[id] ??= definePopulation({
    id, name, year: regionData.year, source: regionData.source, structure: european ? 'european' : 'pooled', aids: id === 'USA' ? 'usa' : 'europe', female: side(female), male: side(male) }) }]))));
