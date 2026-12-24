// Rough shares of colouring and origin in a group of people, so that a crowd in Lagos,
// Hanoi or Oslo is not dressed in the same skin, hair and face. Our own estimates, not a
// survey: enough for a believable group, no basis for a statement about anybody.

// What is usual among people whose families come from one part of the world:
//
//   tones    shares of five skin tones, light to dark
//   fair     share of light-skinned people whose hair is lighter than dark brown
//   coiled   share of dark-skinned people with tightly curled hair
//   folded   share of people with dark, straight hair who have a fold over the inner corner of the eye
//   black    even people with light skin have near-black hair and dark eyes
const regions = {
  northEurope: { tones: [7, 3, .3, 0, 0], fair: .75, coiled: 0, folded: .03 },
  centralEurope: { tones: [6, 4.5, .5, 0, 0], fair: .55, coiled: 0, folded: .03 },
  southEurope: { tones: [3, 6.5, 2, .05, 0], fair: .3, coiled: 0, folded: .03 },
  westAsiaNorthAfrica: { tones: [1.3, 5, 5, .8, .1], fair: .12, coiled: .4, folded: .04 },
  centralAsia: { tones: [2.5, 5.5, 3.5, .1, 0], fair: .1, coiled: 0, folded: .45, black: true },
  eastAsia: { tones: [4.5, 6, 1.8, .1, 0], fair: 0, coiled: 0, folded: .7, black: true },
  southEastAsia: { tones: [1.2, 5, 5, 1, .05], fair: 0, coiled: .05, folded: .5, black: true },
  southAsia: { tones: [.5, 2.6, 5, 4, .8], fair: .01, coiled: .03, folded: .06, black: true },
  latinAmerica: { tones: [2, 4.8, 4.4, 1.2, .2], fair: .15, coiled: .3, folded: .12 },
  oceania: { tones: [.1, 1, 4.6, 4.4, 1.4], fair: 0, coiled: .5, folded: .1, black: true },
  africa: { tones: [.002, .03, .9, 4.5, 6], fair: 0, coiled: .95, folded: .04, black: true },
};
export const REGIONS = Object.freeze(Object.keys(regions));
export const hasBlackHair = origin => !!regions[origin]?.black;

// Who lives where: the shares of the skin tones, and where their families come from.
const groups = [
  [[7, 3, 1, .6, .7], { northEurope: 88, centralEurope: 4, westAsiaNorthAfrica: 3, southAsia: 2, africa: 2, eastAsia: 1 }, 'DNK EST FIN GBR IRL ISL LTU LVA NOR SWE'],
  [[6, 4.5, 1.3, .6, .7], { centralEurope: 87, westAsiaNorthAfrica: 4, southEurope: 4, africa: 2, southAsia: 1, eastAsia: 1, latinAmerica: 1 }, 'AUT BEL BLR CHE CZE DEU FRA HUN LUX MDA NLD POL RUS SVK SVN UKR'],
  [[3, 6.5, 2.4, .6, .5], { southEurope: 90, westAsiaNorthAfrica: 3, centralEurope: 2, africa: 2, southAsia: 1, eastAsia: 1, latinAmerica: 1 }, 'ALB AND ARM AZE BGR BIH CYP ESP GEO GRC HRV ISR ITA MKD MLT MNE PRT ROU SRB TUR'],
  [[1.3, 5, 5, 1.6, .6], { westAsiaNorthAfrica: 90, southAsia: 5, africa: 5 }, 'AFG ARE BHR DZA EGY IRN IRQ JOR KWT LBN LBY MAR OMN PSE QAT SAU SYR TUN YEM'],
  [[2.5, 5.5, 3.5, .3, .1], { centralAsia: 86, centralEurope: 10, westAsiaNorthAfrica: 4 }, 'KAZ KGZ TJK TKM UZB'],
  [[4.5, 6, 1.8, .15, .1], { eastAsia: 97, southEastAsia: 2, centralEurope: .5, africa: .5 }, 'CHN JPN KOR MNG PRK TWN'],
  [[1.2, 5, 5, 1.2, .2], { southEastAsia: 88, eastAsia: 8, southAsia: 4 }, 'BRN IDN KHM LAO MMR MYS PHL SGP THA TLS VNM'],
  [[.5, 2.6, 5, 4, 1], { southAsia: 98, westAsiaNorthAfrica: 1, eastAsia: 1 }, 'BGD BTN IND LKA MDV NPL PAK'],
  [[2, 4.8, 4.4, 1.6, .8], { latinAmerica: 76, southEurope: 12, africa: 9, westAsiaNorthAfrica: 2, eastAsia: 1 }, 'ARG BOL BRA CHL COL CRI CUB DOM ECU GTM HND MEX NIC PAN PER PRI PRY SLV URY VEN'],
  [[.6, .9, 2, 4, 3.6], { africa: 70, latinAmerica: 12, southAsia: 10, centralEurope: 8 }, 'ATG BHS BLZ BMU BRB DMA GRD GUY HTI JAM KNA LCA SUR TTO VCT'],
  [[.4, 1.4, 4.6, 4.4, 1.4], { oceania: 90, southAsia: 7, centralEurope: 3 }, 'ASM COK FJI FSM KIR MHL NIU NRU PLW PNG PYF SLB TKL TON TUV VUT WSM'],
  [[4.6, 3.6, 2.6, 1.3, 1.2], { centralEurope: 40, latinAmerica: 15, northEurope: 12, africa: 11, southEurope: 7, eastAsia: 6, southAsia: 4, southEastAsia: 3, westAsiaNorthAfrica: 2 }, 'AUS CAN GRL NZL USA'],
  [[.2, .3, 1, 4.4, 6], { africa: 96, centralEurope: 2, southAsia: 1, westAsiaNorthAfrica: 1 }, 'AGO BDI BEN BFA BWA CAF CIV CMR COD COG COM CPV DJI ERI ETH GAB GHA GIN GMB GNB GNQ KEN LBR LSO MDG MLI MOZ MRT MUS MWI NAM NER NGA RWA SDN SEN SLE SOM STP SWZ SYC TCD TGO TZA UGA ZAF ZMB ZWE'],
];
const look = (tones, origins) => Object.freeze({ tones: Object.freeze(tones), origins: Object.freeze(origins) });
const europe = look([5.4, 4.9, 1.7, .6, .6], { centralEurope: 55, southEurope: 28, northEurope: 9, westAsiaNorthAfrica: 3, africa: 2, southAsia: 1, eastAsia: 1, latinAmerica: 1 });
const made = {
  europe, eu: europe,
  world: look([1.9, 3.8, 3.7, 2.3, 1.7], { southAsia: 25, eastAsia: 20, africa: 16, latinAmerica: 8, southEastAsia: 9, westAsiaNorthAfrica: 8, centralEurope: 8, southEurope: 3, northEurope: 2, centralAsia: 1, oceania: .2 }),
  ...Object.fromEntries(groups.flatMap(([tones, origins, codes]) => {
    const own = look(tones, origins);
    return codes.split(' ').map(code => [code, own]);
  })),
};
export const lookOf = id => made[id] ?? made.world;

export function checkLook(look) {
  const { tones, origins, ...shares } = { ...made.world, ...look }, positive = list => list.every(v => v >= 0) && list.some(Boolean);
  if (!(tones?.length === 5 && positive(tones))) throw new TypeError('Expected tones as five shares, light to dark');
  for (const name in origins) if (!regions[name]) throw new RangeError('Unknown origin ' + name + '. Use ' + REGIONS.join(', '));
  if (!positive(Object.values(origins ?? {}))) throw new TypeError('Expected origins as shares of regions, such as { southAsia: 3, africa: 1 }');
  const own = Object.fromEntries(['fair', 'coiled', 'folded'].filter(name => shares[name] !== undefined).map(name => [name, shares[name]]));
  if (!Object.values(own).every(v => v >= 0 && v <= 1)) throw new RangeError('Expected fair, coiled and folded from 0 to 1');
  return { tones, origins, ...own };
}

// The entry of `list` that a number from 0 to 1 falls on, and how far into it.
function dealt(list, u) {
  let left = u * list.reduce((sum, share) => sum + share, 0), k = 0;
  while (k < list.length - 1 && left >= list[k]) left -= list[k++];
  while (!list[k]) k--;
  return [k, Math.min(left / list[k], 1)];
}

// What four numbers from 0 to 1 make of a look: { tone: 1 to 5, origin, fair, coiled, folded }.
// People of one tone come from the regions where it is frequent.
export function drawLook({ tones, origins, ...own }, u, v, w, z) {
  const [tone, rest] = dealt(tones, u), names = Object.keys(origins), of = names.map(name => origins[name] * regions[name].tones[tone]);
  const origin = names[dealt(of.some(Boolean) ? of : Object.values(origins), rest)[0]], { fair, coiled, folded } = { ...regions[origin], ...own };
  const light = v < fair * [1, .45, 0, 0, 0][tone], curls = w < coiled * [.02, .03, .15, .85, 1][tone];
  return {
    tone: tone + 1, origin,
    ...light && { fair: true },
    ...curls && { coiled: true },
    ...z < folded * (light || curls ? .2 : 1) && { folded: true },
  };
}
