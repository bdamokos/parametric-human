// Scars of the vaccines against tuberculosis (BCG) and smallpox, by the country
// where somebody grew up and the year of birth.
import { createRandom } from './math.mjs';

// `born` is the first and the last year of birth that a programme for everybody
// reached, `share` the part of them who got the vaccine, for all years or by year
// of birth with straight lines between. `given` is the age, at birth if missing.
// `stamp` is the share given with a stamp of nine needles, from a year on. `side`
// is the arm where it is not the left one. `until` is the last year of birth with a
// routine smallpox vaccination, the year before the country stopped. Rows without
// a share are countries that nobody counted. Countries without a row have no data.
//
// BCG: policies from Zwerling et al. 2011, PLoS Med 8:e1001012, and Lancione et al.
// 2022, BMJ Glob Health 7:e007462. Shares from 1980 on are the WHO/UNICEF estimates
// of 2026 for one-year-olds, to about a tenth. Children born before the first count
// of their programme get the share of that count. By country:
// - Sweden and Finland stopped in 1975 and 2006, with 95 and 98 % (Finnish Ministry of Social Affairs and Health, 2006).
// - The United Kingdom vaccinated at school from 1953 to 2005 (UKHSA, Green Book, chapter 32).
// - Japan has used the stamp since 1967 (Yamamoto and Yamamoto 2007, Jpn J Infect Dis 60:331), South Africa
//   from 1973 to 2000 (Jeena et al. 2001, Bull World Health Organ 79:337), and Korea for 64.5 % of the
//   children under seven in 2006 (Lee et al. 2012, Tuberc Respir Dis 72:374).
// Smallpox: end and coverage from Taube et al. 2023, Lancet Infect Dis 23:454, without the values that
// it takes over from neighbours. France stopped by the law of 2 July 1979.
const TABLE = {
  ARG: { bcg: { born: [1980], share: [[1980, .62], [1986, .99], [2017, .97], [2023, .69], [2025, .81]] }, smallpox: { until: 1977, share: .62 } },
  AUS: { smallpox: { until: 1978, share: .3 } },
  AUT: { bcg: { born: [1952, 1989], share: .9 }, smallpox: { until: 1976 } },
  BEL: { bcg: { share: 0 } },
  BGR: { bcg: { born: [1951], share: [[1980, .99], [2025, .86]] } },
  BRA: { bcg: { born: [1968], share: [[1980, .56], [1995, .99], [2018, .98], [2021, .69], [2022, .88], [2025, .97]], side: 'right' }, smallpox: { until: 1974, share: .84 } },
  CAN: { smallpox: { until: 1971 } },
  CHN: { bcg: { born: [1983], share: [[1983, .34], [1984, .59], [1988, .98], [1995, .79], [2025, .99]] }, smallpox: { until: 1977, share: .89 } },
  COD: { bcg: { born: [1980], share: [[1980, .57], [1990, .65], [1991, .21], [1994, .46], [1998, .25], [2009, .83], [2025, .77]] }, smallpox: { until: 1979, share: .85 } },
  COL: { bcg: { born: [1960], share: [[1980, .45], [1983, .79], [1986, .7], [1988, .99], [1999, .8], [2003, .97], [2025, .94]] }, smallpox: { until: 1971 } },
  CZE: { bcg: { born: [1953, 2009], share: .98 } },
  DEU: { smallpox: { until: 1977 } },
  DNK: { smallpox: { until: 1976, share: .92 } },
  EGY: { bcg: { born: [1980], share: [[1980, .5], [1984, .53], [1985, .8], [1993, .95], [2017, .86], [2025, .99]] }, smallpox: { until: 1982 } },
  EST: { bcg: { born: [1993], share: [[1993, .98], [2025, .88]] }, smallpox: { until: 1978 } },
  ETH: { bcg: { born: [1981], share: [[1981, .05], [1986, .13], [1990, .64], [1991, .29], [1992, .26], [1994, .65], [2025, .79]], side: 'right' }, smallpox: { until: 1976 } },
  FIN: { bcg: { born: [1941, 2005], share: [[1980, .9], [2005, .98]] } },
  FRA: { smallpox: { until: 1978, share: [[1962, .9], [1969, .65]] } },
  GBR: { bcg: { born: [1940, 1992], given: 13, share: .75 }, smallpox: { until: 1970, share: .6 } },
  HRV: { bcg: { born: [1948], share: [[1992, .92], [2025, .96]] }, smallpox: { until: 1977 } },
  HUN: { bcg: { born: [1953], share: .99 } },
  IDN: { bcg: { born: [1980], share: [[1980, .61], [1996, .87], [2025, .85]], side: 'right' } },
  IND: { bcg: { born: [1978], share: [[1981, .04], [1986, .09], [1989, .28], [1990, .66], [1995, .81], [2025, .91]] } },
  IRL: { bcg: { born: [1983, 2012], share: [[1983, .75], [2003, .9], [2004, .3], [2012, .42]] } },
  IRN: { bcg: { born: [1980], share: [[1980, .07], [1984, .1], [1985, .79], [1987, .56], [1988, .88], [1992, .99], [2025, .96]] } },
  ITA: { bcg: { share: 0 }, smallpox: { until: 1975, share: [[1954, .89], [1961, .83]] } },
  JPN: { bcg: { born: [1967], share: [[1981, .85], [2025, .98]], stamp: [[1967, 1]] }, smallpox: { until: 1975 } },
  KEN: { bcg: { born: [1984], share: [[1984, .76], [1994, .97], [2025, .88]] } },
  KOR: { bcg: { born: [1981], share: [[1981, .42], [1986, .47], [1994, .93], [2000, .73], [2006, .98], [2025, .97]], stamp: [[2000, .645]] }, smallpox: { until: 1978 } },
  LTU: { bcg: { born: [1992], share: .94 }, smallpox: { until: 1978 } },
  LVA: { bcg: { born: [1992], share: [[1992, .93], [2025, .99]] }, smallpox: { until: 1978 } },
  MEX: { bcg: { born: [1951], share: [[1980, .48], [1985, .16], [1992, .94], [2016, .99], [2020, .28], [2021, .99], [2025, .88]] }, smallpox: { until: 1976 } },
  NGA: { bcg: { born: [1991], share: [[1991, .6], [1997, .29], [1998, .49], [2002, .38], [2009, .76], [2012, .51], [2025, .68]] } },
  NLD: { bcg: { share: 0 }, smallpox: { until: 1973 } },
  NOR: { smallpox: { until: 1975 } },
  PAK: { bcg: { born: [1978], share: [[1980, .06], [1982, .12], [1984, .55], [1989, .8], [1996, .59], [2025, .96]] } },
  PER: { bcg: { born: [1945], share: [[1980, .57], [1986, .54], [1996, .99], [2025, .87]] }, smallpox: { until: 1973, share: [[1957, .89], [1964, .96]] } },
  PHL: { bcg: { born: [1980], share: [[1980, .56], [1989, .96], [2025, .8]] } },
  POL: { bcg: { born: [1955], share: .93 } },
  PRT: { bcg: { born: [1981, 2015], share: [[1981, .74], [2015, .98]] } },
  ROU: { bcg: { born: [1986], share: [[1986, .93], [2025, .85]] } },
  RUS: { bcg: { born: [1992], share: [[1992, .86], [2025, .96]] }, smallpox: { until: 1978 } },
  SAU: { bcg: { born: [1968], share: [[1980, .33], [1984, .88], [1989, .96], [2018, .98], [2019, .52], [2020, .95], [2025, .97]] } },
  SRB: { bcg: { born: [1992], share: [[1992, .97], [1999, .82], [2006, .99], [2025, .98]] }, smallpox: { until: 1977 } },
  SVK: { bcg: { born: [1953, 2011], share: .98 } },
  SWE: { bcg: { born: [1950, 1974], share: .95 }, smallpox: { until: 1975, share: .98 } },
  TUR: { bcg: { born: [1952], share: [[1981, .42], [1988, .97], [2025, .93]] } },
  UKR: { bcg: { born: [1992], share: [[1992, .93], [2013, .95], [2014, .39], [2015, .39], [2018, .9], [2022, .71], [2025, .92]] }, smallpox: { until: 1978 } },
  USA: { bcg: { share: 0 }, smallpox: { until: 1971, share: .95 } },
  VNM: { bcg: { born: [1983], share: [[1983, .04], [1984, .48], [1987, .59], [1989, .94], [2025, .96]] } },
  ZAF: { bcg: { born: [1973], share: [[1983, .71], [1990, .57], [1992, .66], [1993, .95], [1997, .97], [2021, .86], [2025, .66]], stamp: [[1973, 1], [2000, 0]] } },
};

const at = (share, year) => {
  if (!Array.isArray(share)) return share;
  const next = share.findIndex(([y]) => y >= year);
  if (next < 1) return share.at(next)[1];
  const [[a, from], [b, to]] = [share[next - 1], share[next]];
  return from + (to - from) * (year - a) / (b - a);
};
const latest = (steps, year) => steps?.findLast(([from]) => year >= from)?.[1] ?? 0;

// How many of the vaccinated show a scar years later. BCG leaves one on 91 % of infants after a year
// (Jensen et al. 2021, Heliyon 7:e05757) and on 76 % of adults (Villanueva et al. 2023, Heliyon 9:e15241).
// For smallpox it is our estimate: 67 % of all adults of the right age had one in Guinea-Bissau
// (Rieckmann et al. 2017, Open Forum Infect Dis 4:ofx130).
const STAYS = .8;
// WHO asked every country to stop in 1980.
const LAST = 1980;

/** Countries that the table has at least one share for, by ISO 3166 code. */
export const vaccineCountries = Object.freeze(Object.keys(TABLE).filter(id => TABLE[id].bcg || TABLE[id].smallpox.share));

/**
 * Share of the people born in a year who carry each scar at an age, by the
 * country where they grew up. `null` where there is no data.
 */
export function vaccineScarRates({ country, born, age = 90 }) {
  if (!/^[A-Z]{3}$/.test(country)) throw new RangeError('Expected country as an ISO 3166 code of three letters, such as BEL, not ' + country);
  if (!Number.isFinite(born)) throw new RangeError('Expected born as a year');
  const { bcg, smallpox } = TABLE[country] ?? {}, year = Math.floor(born), rates = { bcg_scar: null, bcg_multipuncture_scar: null, smallpox_scar: null };
  if (bcg) {
    const [from, to = Infinity] = bcg.born ?? [-Infinity], none = !bcg.share || year > to || age < (bcg.given ?? .5);
    if (none || year >= from) {
      const all = none ? 0 : STAYS * at(bcg.share, year), stamp = latest(bcg.stamp, year);
      Object.assign(rates, { bcg_scar: all * (1 - stamp), bcg_multipuncture_scar: all * stamp });
    }
  }
  if (year > (smallpox?.until ?? LAST)) rates.smallpox_scar = 0;
  else if (smallpox?.share) rates.smallpox_scar = STAYS * at(smallpox.share, year);
  return rates;
}

// Two in 2,341 BCG scars of adults had grown to a keloid after a year (Villanueva et al. 2023). By skin
// tone they differ as keloids do in general, see marks.mjs.
const keloid = tone => .00085 * (tone > 4 ? 2.4 : tone > 2 ? 1.1 : .4);

/** The vaccination scars of one person as `skin.marks`. `hash` makes them repeatable. */
export function vaccineScars({ country, born, age, tone = 3 }, hash) {
  const next = createRandom(hash), rates = vaccineScarRates({ country, born, age }), marks = [], u = next(), v = next(), over = next() < keloid(tone);
  const spread = Array.from({ length: 5 }, next), about = (middle, wide, x) => Math.round(middle + wide * (2 * x - 1)), side = TABLE[country]?.bcg?.side ?? 'left', seed = Math.floor(1e6 * next());
  const single = u < rates.bcg_scar, stamp = !single && u < rates.bcg_scar + rates.bcg_multipuncture_scar;
  // Where the deltoid ends. Smallpox lies higher, so that both have room.
  if (single) marks.push({ id: over ? 'keloid' : 'bcg_scar', at: 'upper_arm', side, size: over ? about(14, 4, spread[0]) : about(9, 1.5, spread[0]), shift: [about(0, 5, spread[1]), about(4, 6, spread[2])], turn: about(0, 40, spread[3]), seed });
  if (stamp) marks.push({ id: 'bcg_multipuncture_scar', at: 'upper_arm', side, size: about(33, 1.5, spread[0]), shift: [about(0, 6, spread[1]), about(-4, 5, spread[2])], turn: about(0, 8, spread[3]), seed });
  if (v < rates.smallpox_scar) marks.push({ id: 'smallpox_scar', at: 'upper_arm', side: 'left', size: about(12, 3, spread[4]), shift: [about(2, 6, spread[3]), about(30, 5, spread[0])], turn: about(0, 170, spread[1]), seed: seed + 1 });
  return marks;
}
