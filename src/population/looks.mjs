// Rough shares of colouring in a group of people, so that a crowd in Lagos, Hanoi or
// Oslo is not dressed in the same skin and hair. Our own estimates, not a survey: enough for
// a believable group, no basis for a statement about anybody.
//
//   tones    shares of five skin tones, light to dark
//   fair     share of light-skinned people whose hair is lighter than dark brown
//   coiled   share of dark-skinned people with tightly curled hair
//   folded   share of people with dark, straight hair who have a fold over the inner corner of the eye
const groups = {
  northEurope: [[7, 3, 1, .6, .7], .75, .8, .03, 'DNK EST FIN GBR IRL ISL LTU LVA NOR SWE'],
  centralEurope: [[6, 4.5, 1.3, .6, .7], .55, .8, .03, 'AUT BEL BLR CHE CZE DEU FRA HUN LUX MDA NLD POL RUS SVK SVN UKR'],
  southEurope: [[3, 6.5, 2.4, .6, .5], .3, .7, .03, 'ALB AND ARM AZE BGR BIH CYP ESP GEO GRC HRV ISR ITA MKD MLT MNE PRT ROU SRB TUR'],
  westAsiaNorthAfrica: [[1.3, 5, 5, 1.6, .6], .12, .5, .04, 'AFG ARE BHR DZA EGY IRN IRQ JOR KWT LBN LBY MAR OMN PSE QAT SAU SYR TUN YEM'],
  centralAsia: [[2.5, 5.5, 3.5, .3, .1], .1, .2, .45, 'KAZ KGZ TJK TKM UZB'],
  eastAsia: [[4.5, 6, 1.8, .15, .1], .03, .5, .7, 'CHN JPN KOR MNG PRK TWN'],
  southEastAsia: [[1.2, 5, 5, 1.2, .2], .02, .15, .5, 'BRN IDN KHM LAO MMR MYS PHL SGP THA TLS VNM'],
  southAsia: [[.5, 2.6, 5, 4, 1], .03, .03, .08, 'BGD BTN IND LKA MDV NPL PAK'],
  latinAmerica: [[2, 4.8, 4.4, 1.6, .8], .15, .6, .12, 'ARG BOL BRA CHL COL CRI CUB DOM ECU GTM HND MEX NIC PAN PER PRI PRY SLV URY VEN'],
  caribbean: [[.6, .9, 2, 4, 3.6], .3, .85, .04, 'ATG BHS BLZ BMU BRB DMA GRD GUY HTI JAM KNA LCA SUR TTO VCT'],
  oceania: [[.4, 1.4, 4.6, 4.4, 1.4], .1, .5, .12, 'ASM COK FJI FSM KIR MHL NIU NRU PLW PNG PYF SLB TKL TON TUV VUT WSM'],
  newWorld: [[4.6, 3.6, 2.6, 1.3, 1.2], .4, .8, .12, 'AUS CAN GRL NZL USA'],
  africa: [[.2, .3, 1, 4.4, 6], .3, .95, .06, 'AGO BDI BEN BFA BWA CAF CIV CMR COD COG COM CPV DJI ERI ETH GAB GHA GIN GMB GNB GNQ KEN LBR LSO MDG MLI MOZ MRT MUS MWI NAM NER NGA RWA SDN SEN SLE SOM STP SWZ SYC TCD TGO TZA UGA ZAF ZMB ZWE'],
};
const look = ([tones, fair, coiled, folded]) => Object.freeze({ tones: Object.freeze(tones), fair, coiled, folded });
const europe = look([[5.4, 4.9, 1.7, .6, .6], .5, .8, .03]);
const made = {
  europe, eu: europe,
  world: look([[1.9, 3.8, 3.7, 2.3, 1.7], .25, .6, .29]),
  ...Object.fromEntries(Object.values(groups).flatMap(([tones, fair, coiled, folded, codes]) => {
    const own = look([tones, fair, coiled, folded]);
    return codes.split(' ').map(code => [code, own]);
  })),
};
export const lookOf = id => made[id] ?? made.world;

export function checkLook(look) {
  const share = v => v >= 0 && v <= 1, { tones, fair, coiled, folded } = { ...made.world, ...look };
  if (!(tones?.length === 5 && tones.every(v => v >= 0) && tones.some(Boolean))) throw new TypeError('Expected tones as five shares, light to dark');
  if (![fair, coiled, folded].every(share)) throw new RangeError('Expected fair, coiled and folded from 0 to 1');
  return { tones, fair, coiled, folded };
}

// What four numbers from 0 to 1 make of a look: { tone: 1 to 5, fair, coiled, folded, broad }.
// Where the fold is frequent, many without it have the same low nose, wide cheekbones and black hair.
const BROAD = 1.4;
export function drawLook({ tones, fair, coiled, folded }, u, v, w, z) {
  let tone = 0, left = u * tones.reduce((sum, share) => sum + share, 0);
  while (tone < 4 && (left -= tones[tone]) >= 0) tone++;
  while (!tones[tone]) tone--;
  const light = v < fair * [1, .45, 0, 0, 0][tone], curls = w < coiled * [.02, .03, .15, .85, 1][tone];
  const fold = folded * (light || curls ? .2 : 1);
  return {
    tone: tone + 1,
    ...light && { fair: true },
    ...curls && { coiled: true },
    ...z < fold && { folded: true },
    ...z < BROAD * fold && { broad: true },
  };
}
