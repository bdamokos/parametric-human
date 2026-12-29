// How tall the young are, by age, sex and region. Metres and years.
import { statures } from '../children/stature-data.mjs';
import survey from '../children/survey-data.mjs';

export const statureRegions = Object.freeze(Object.keys(statures));
// Up to `oldest` one base stands for both sexes. Above it the bases are those of one sex.
export const youngest = 2.5, oldest = 13.5, grownUp = 18;

const own = (table, name) => Object.hasOwn(table, name);
const between = (x, knots, value) => {
  let i = 1;
  while (i < knots.length - 1 && x > knots[i]) i++;
  const [a, b] = [knots[i - 1], knots[i]], t = (x - a) / (b - a);
  return value(a) * (1 - t) + value(b) * t;
};
// The survey's youngest group runs from 2 to 3.5 years, the others half a year
// either side.
const middle = { 2.75: 2, 4: 4, 7: 7, 10: 10, 13: 13 }, groups = [2.75, 4, 7, 10, 13];
// Past 13.5 the survey is that of one sex.
export function surveyed(age, k, sex) {
  if (age <= oldest) return between(age, groups, at => survey.dimensions[middle[at]].stature[k]);
  const at = years => (years > 13 && survey.dimensions[years + '_' + sex] || survey.dimensions[13]).stature[k];
  return between(Math.min(age, 17), [13, 15, 17], at);
}

export function checkAge(age, from = youngest) {
  if (!(age >= from && age < grownUp)) throw new RangeError('Expected an age from ' + from + ' to under ' + grownUp);
}

// Mean stature in metres today. Leave out the sex for the mean of both. The
// source starts at five years. Younger children keep their survey share of a
// five-year-old's stature.
export function childStature(age, { sex, region = 'western' } = {}) {
  checkAge(age);
  if (!own(statures, region)) throw new RangeError('Unknown region ' + region + '. Expected ' + statureRegions.join(', '));
  if (sex !== undefined && !['boys', 'girls'].includes(sex)) throw new RangeError("Expected sex as 'boys' or 'girls'");
  const mean = at => (sex ? [sex] : ['boys', 'girls']).reduce((sum, key, _, { length }) => sum + statures[region][key][at] / length, 0);
  if (age < 5) return mean(5) * surveyed(age, 0) / surveyed(5, 0);
  const child = years => between(years, [5, 7, 10, 13], mean);
  if (age <= oldest) return child(age);
  // Up to 14 lead over from the line through the years before.
  if (age < 14) return between(age, [oldest, 14], at => at === 14 ? mean(14) : child(at));
  return between(age, [14, 15, 16, 17, 18], mean);
}

// Countries by the regions of the stature data. Whole continents and anything
// else fall back to the names below.
const countries = Object.fromEntries(Object.entries({
  western: 'AND AUT BEL CHE CYP DEU DNK ESP FIN FRA GBR GRC GRL IRL ISL ISR ITA LUX MLT NLD NOR PRT SWE AUS CAN NZL USA',
  eastern_europe: 'ALB BIH BGR BLR CZE EST HRV HUN LTU LVA MDA MKD MNE POL ROU RUS SRB SVK SVN UKR',
  middle_east_north_africa: 'ARE ARM AZE BHR DZA EGY GEO IRN IRQ JOR KAZ KGZ KWT LBN LBY MAR MNG OMN PSE QAT SAU SYR TJK TKM TUN TUR UZB YEM',
  east_asia: 'CHN IDN KHM LAO LKA MDV MMR MYS PHL PRK THA TLS TWN VNM',
  asia_pacific: 'BRN JPN KOR SGP',
  latin_america: 'ARG ATG BHS BLZ BMU BOL BRA BRB CHL COL CRI CUB DMA DOM ECU GRD GTM GUY HND HTI JAM KNA LCA MEX NIC PAN PER PRI PRY SLV SUR TTO URY VCT VEN',
  oceania: 'ASM COK FJI FSM KIR MHL NIU NRU PLW PNG PYF SLB TKL TON TUV VUT WSM',
  south_asia: 'AFG BGD BTN IND NPL PAK',
  sub_saharan_africa: 'AGO BDI BEN BFA BWA CAF CIV CMR COD COG COM CPV DJI ERI ETH GAB GHA GIN GMB GNB GNQ KEN LBR LSO MDG MLI MOZ MRT MUS MWI NAM NER NGA RWA SDN SEN SLE SOM STP SWZ SYC TCD TGO TZA UGA ZAF ZMB ZWE',
}).flatMap(([region, codes]) => codes.split(' ').map(code => [code, region])));
export const childRegion = population => own(statures, population) ? population
  : countries[population] ?? ({ europe: 'western', eu: 'western' }[population] ?? 'world');
