# People and body dimensions

Ask for a group of adults and get people whose stature, build, seated height, widths and reach go together as they do in measured populations. Each one can become a figure with those dimensions.

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';
import { assembleHuman } from 'parametric-human';

const people = samplePeople({ count: 4, age: [65, 90], percentiles: { thumbTipReach: [5, 95] }, seed: 3 });
const figures = people.map(person => {
  const base = bases[person.sex]; // the loaded female and male base
  const { recipe } = fitPerson(base, person, { recipe: appearanceOf(person) });
  return assembleHuman(base, recipe);
});
```

These four people have the statures and builds of Europeans of that age. Their reach is a model: nobody over 58 was measured for it. It loses 3 to 4% between 58 and 90, as sitting height and shoulders do in the surveys that include old people. If your design depends on the reach of old people, leave room for that or check it with a survey of them.

A person is plain data: `{ id, sex, age, dimensions, walker, look, aid }`, in metres, kilograms and years. [`presentation` and `hormone`](#sex-and-gender) are optional. The sampler needs no base and no Three.js, so it also runs in a worker or a spreadsheet export.

A page for adults alone takes the same functions from `parametric-human/population/adults`, which loads nothing of children and babies.

> **Read this before you design with the numbers.** Stature and body mass index are measured in the population you name. The way the other dimensions follow from them is measured in the United States: in Army personnel (ANSUR II) and in civilians (NHANES). A European or Vietnamese group therefore has its own height and weight, with American proportions for that height and weight. People over 58 are a model that joins several surveys. For a safety limit, or for wheelchair users, children, pregnancy and disability, use a survey of those people.

## Choosing people

`samplePeople(options)` returns an array. The same options and seed give the same people everywhere. A person depends only on the options, the seed and the place in the group, so a larger `count` adds people and changes nobody.

| Option | Default | Meaning |
| --- | --- | --- |
| `population` | `'europe'` | `'europe'`, `'eu'`, `'world'`, a country, or [your own table](#adding-a-population) |
| `count`, `seed` | 1, 1 | How many people, and which ones |
| `women` | as they come | Share of women, or give `sex: 'female'` or `'male'` |
| `age` | `[18, 95]` | A band or one age. Inside a band the ages follow the population |
| `children` | 0 | Share of [children](children.md#a-mixed-crowd) among them, for street scenes. All other options are for adults |
| `pregnancy` | `false` | `true` for the usual share of women from 18 to 44, a share of them, or `{ share, includeMale }`. Adds `pregnancy` in weeks. The dimensions are those from before it |
| `percentiles` | | `{ thumbTipReach: [5, 95] }`, counted within the group you ask for |
| `percentilesOf` | the group | Another reference, for example `{ age: [18, 90] }` |
| `limits` | | `{ stature: [1.5, 1.9] }` |
| `given` | | `{ stature: 1.7, bmi: 24 }`, the same for everybody |
| `look` | the population’s | [Shares of skin tones and hair](#hair-skin-and-faces) |
| `presentation` | the usual one of the body | [How they dress and wear their hair](#sex-and-gender): one value for all, or shares |
| `aids` | the population’s | [Who has a stick, a wheelchair or a pram](#aids-and-prams). `false` for nobody |
| `accept` | | `person => boolean`, for any other rule |

Limits choose people as filtering a large crowd would. That crowd has as many women as men, and ages as the population has them. So the tallest 5% are men and rather young, and there are more women than men above 80. Set `women`, `sex` or `age` when your group is different: 20 women and 20 men with `women: .5`.

A narrow group costs no more than a wide one. People spread evenly over sex, age and the limited dimensions: 40 of them cover a range better than 40 independent draws. A limit that nobody meets throws a `RangeError`.

```js
import { countries } from 'parametric-human/population/countries';
import { percentile, percentileOf, typicalPerson } from 'parametric-human/population';

percentile('sittingHeight', 95, { population: countries.NLD, sex: 'male' }); // 1.001
percentileOf('poplitealHeight', .4, { population: countries.VNM });          // share of adults below 40 cm
typicalPerson({ sex: 'female', age: 72, given: { stature: 1.55, bmi: 29 } });  // expected dimensions
```

`countries` holds 199 countries and territories by ISO code.

## Sex and gender

Three fields describe a person, and each is set by itself:

| Field | Values | Decides |
| --- | --- | --- |
| `sex` | `'female'`, `'male'` | Which body, and which survey its dimensions, face, walk and skin come from |
| `presentation` | `'feminine'`, `'masculine'`, `'neutral'` | How somebody dresses and wears their hair: hairstyle, clothes and their cut, frames of glasses, bag, fingernails and toenails, and how often they shave their body |
| `hormone` | `'estrogen'`, `'testosterone'` | Which course [ageing](ageing.md#hormones) takes in the face, its lines and the hair, whether facial hair grows, and how much [body hair](#body-hair-and-shaving) |

Without the last two, a female body has a feminine presentation and ages with estrogen, and a male body has a masculine one and ages with testosterone.

```js
const [person] = samplePeople({ sex: 'male', age: 34, seed: 5 });          // or 'female'
const other = person.sex === 'male' ? 'feminine' : 'masculine';
const look = appearanceOf({ ...person, presentation: other });
const { recipe } = fitPerson(bases[person.sex], person, { recipe: look }); // the same body and face
assembleHuman(bases[person.sex], recipe);

appearanceOf({ ...person, presentation: other, hormone: person.sex === 'male' ? 'estrogen' : 'testosterone' });
```

- **The same person** with another presentation keeps their dimensions, face, skin, eyes, hair colour and ageing.
- **Cut.** Where the presentation is not the usual one of the body, clothes come with [`cut`](wardrobe.md): `'fitted'` for feminine and `'straight'` for masculine.
- **Neutral** draws from the feminine and the masculine lists alike.
- **Beards and shaved heads** never go with a feminine presentation. On a female body they come with testosterone, as often as men of that age have them. On a male body estrogen leaves out the beard.
- **Body hair** grows by the hormone, with the amounts of men or of women in the [table below](#body-hair-and-shaving). Shaving goes by the presentation, and somebody with testosterone and no beard shaves the face. This is our simplification: hair that has grown for years thins only in part when the hormone changes.

A group takes one presentation or shares, of which only the ratio counts. The people in it stay the same whichever you choose:

```js
samplePeople({ count: 40, presentation: { feminine: .5, neutral: .2, masculine: .3 } });
samplePeople({ count: 40, presentation: 'neutral' });
```

Which clothes and hairstyles stand in the feminine and the masculine list is our choice, not the result of a survey.

## Dimensions

The definitions are those of ANSUR II ([Natick TR-11/017](https://apps.dtic.mil/sti/citations/ADA548497)): bare or lightly dressed skin, erect posture, a flat hard seat. Add clothing and shoes yourself.

| Group | Names |
| --- | --- |
| Whole body | `stature`, `eyeHeight`, `weight`, `bmi`, `span` |
| Sitting, above the seat | `sittingHeight`, `eyeHeightSitting`, `elbowRestHeight`, `thighClearance`, `overheadReachSitting`, `abdominalDepthSitting` |
| Sitting, legs | `poplitealHeight`, `kneeHeightSitting`, `buttockKneeLength`, `buttockPoplitealLength` |
| Reach and arms | `thumbTipReach`, `shoulderElbowLength`, `forearmHandLength`, `handLength`, `handBreadth`, `wristHeight` |
| Widths | `biacromialBreadth`, `bideltoidBreadth`, `elbowToElbowBreadth`, `hipBreadth`, `hipBreadthSitting`, `waistBreadth`, `chestDepth`, `waistDepth` |
| Heights | `acromialHeight`, `trochanterionHeight`, `crotchHeight` |
| Around the body | `neckCircumference`, `chestCircumference`, `waistCircumference`, `hipCircumference`, `upperArmCircumference`, `thighCircumference`, `calfCircumference`, `headCircumference` |
| Head and feet | `headLength`, `headBreadth`, `footLength`, `footBreadth` |

## How they walk

`person.walker` holds what a walking solver needs to know about somebody. From 50 years up it is `{ age, speed, strength }`:

- `speed`: the usual walking speed on the flat, in m/s,
- `strength`: the greatest torque of the knee extensors, in N·m per kilogram of body weight, at 60° per second.

Both follow from age, sex, stature and build, and vary between people as they do in life: strong people tend to walk faster. The survey tested people from 50 up, so younger people carry only their age. The values are those of US adults who could take the tests, measured from 1999 to 2002. People who cannot walk alone or were recovering from surgery are not among them, so a real group is a little slower and weaker. Set your own values on the record when you know them.

## Aids and prams

Some people walk with a stick or a rollator, use a wheelchair or push a pram. They carry `person.aid`, for example `{ type: 'stick' }` or `{ type: 'wheelchair', pushed: true }` when somebody else pushes the chair. Everyone else has no `aid`.

**The bodies of people in wheelchairs are those of people without one.** No open survey of wheelchair users went into the model. Reach, seated height and seat width differ between the two groups, so use a survey of wheelchair users to size a space for them.

The types are `stick`, `crutches`, `rollator`, `wheelchair`, `power_chair`, `scooter`, `pram` and `trolley`, listed in `AIDS`. Slow walkers are the likelier ones to have an aid, as they are in life. People in a wheelchair have no walking speed or strength either. The people and their bodies stay the same whichever aids you choose.

```js
import { aidShares, aidTables } from 'parametric-human/population';

samplePeople({ count: 200, aids: false });                                  // nobody
samplePeople({ count: 200, aids: { rollator: .2, wheelchair: .1 } });       // only these, at these rates
samplePeople({ count: 200, aids: { ...aidTables.europe, crutches: .005 } }); // the usual ones and more
people[0].aid = { type: 'rollator' };                                       // or decide yourself
aidShares({ sex: 'female', age: 82 });                                      // the shares behind the draw
```

A share is a number, a list at the ages 20, 30, … 90, or `{ female, male }` with either. `aids: 'usa'` picks the American table, and the `aids` field of [a population of your own](#adding-a-population) sets its default. `pushed` is the share of manual wheelchairs that somebody else pushes.

| Women and men with each aid, % | 50 | 60 | 70 | 80 | 90 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stick, Europe | 0.8 / 0.7 | 2.1 / 1.7 | 4.9 / 3.9 | 8.9 / 6.8 | 13.9 / 10.9 |
| Rollator, Europe | 0.1 / 0.1 | 0.4 / 0.3 | 1.1 / 0.8 | 2.9 / 2.2 | 6.9 / 5.3 |
| Wheelchair, Europe | 0.4 / 0.4 | 0.6 / 0.5 | 0.9 / 0.7 | 1.8 / 1.5 | 4.4 / 3.5 |
| Any of them, United States | 3.3 / 2.8 | 6.6 / 5.4 | 13.7 / 10.9 | 28.1 / 22.1 | 54.5 / 43.4 |

- **Europe** has the numbers of users that the French survey counted in 2022, at 25 to 59 and from 60 up. How use rises within these bands, and differs between women and men, follows the American surveys. All countries but the United States use this table until you give another.
- **Who is counted:** people living at home, whether or not they go out much. Residents of care homes are missing, so a hospital or a care home needs its own rates.
- **Several aids** count once: the chair before the rollator before the stick.
- **Prams** follow each country’s births: the share of women and men with a child under three, of whom one in six has the pram along. That share is our estimate. It gives 1% of European adults, between the 0.5% with a stroller at bus stops in Utah and the 1.7% pushing anything on sidewalks in Manhattan.

## Bodies with these dimensions

`fitPerson(base, person, options)` measures the figure in three postures, as the survey team would, and changes its [segment proportions](#segment-proportions) until the measurements agree. It returns

- `recipe`: a small JSON object for `assembleHuman`,
- `measured`: every dimension of the finished figure,
- `residuals`: `measured` minus the person,
- `beyond`: the dimensions that miss by more than twice the survey’s tolerance.

`dimensions` may hold only what you know, such as `{ stature: 1.62, thumbTipReach: .7 }`. The rest stays as the base has it. The first person on each base takes about 3 seconds, the others half a second. Call `prepareFit(base)` ahead of time to move the wait. Recipes can be stored and used without the fitter.

Real flesh spreads on a seat and the skin of a figure does not, so one body cannot have both a person’s standing and seated hip width. `posture: 'sitting'` puts the seated widths first, `'standing'` the standing ones. The default, `'any'`, lands between them.

Name the dimensions your design depends on in `first`, for example `fitPerson(base, person, { first: ['thumbTipReach', 'hipBreadthSitting'] })`. They come within 2 mm also for people far from the average, and the other dimensions give way.

`measureHuman(figure)` measures any assembled figure, with or without the sampler.

### On a chair

The seated dimensions start from the seat, and `poplitealHeight` from the floor without shoes. Eyes are `chair + eyeHeightSitting` above the floor, with or without shoes. A chair fits somebody when its height is their `poplitealHeight` plus the thickness of their soles.

```js
import { sitOnChair } from 'parametric-human/population/bodies';

const { pose, eyeHeight, gap } = sitOnChair(figures[0], .45); // height of the hard seat above the floor
```

It seats the figure the way the survey did: erect, flesh pressed flat, shins upright and soles on the floor. `eyeHeight` is above the floor. `gap` is how far the feet hang when the chair is too high. Eyes come out within 2 mm of the measurements. The skin and clothes of a figure keep their shape, so they enter the seat by a few centimetres.

### How close they come

The yardstick is the difference that ANSUR II allowed between two trained observers measuring the same person. The table shows 200 European adults aged 18 to 95, in millimetres, with the default posture.

| Dimension | Survey tolerance | Mean difference | Median distance | 95% within |
| --- | ---: | ---: | ---: | ---: |
| stature | 6 | 0 | 2 | 7 |
| sittingHeight | 6 | 5 | 4 | 14 |
| eyeHeightSitting | 8 | -1 | 4 | 11 |
| elbowRestHeight | 10 | -17 | 17 | 29 |
| thighClearance | 3 | 6 | 6 | 19 |
| poplitealHeight | 6 | 5 | 6 | 15 |
| kneeHeightSitting | 2 | -3 | 4 | 12 |
| buttockKneeLength | 6 | -3 | 4 | 16 |
| buttockPoplitealLength | 7 | 6 | 8 | 23 |
| hipBreadthSitting | 6 | -9 | 12 | 26 |
| hipBreadth | 6 | 23 | 23 | 45 |
| bideltoidBreadth | 8 | -2 | 4 | 9 |
| biacromialBreadth | 8 | 13 | 13 | 46 |
| elbowToElbowBreadth | 17 | -6 | 17 | 50 |
| abdominalDepthSitting | 10 | 2 | 8 | 25 |
| thumbTipReach | 20 | -18 | 18 | 41 |
| overheadReachSitting | 20 | 0 | 20 | 57 |
| forearmHandLength | 4 | 15 | 15 | 23 |
| shoulderElbowLength | 6 | 13 | 13 | 29 |
| span | 10 | -6 | 12 | 38 |
| acromialHeight | 7 | -1 | 7 | 19 |
| crotchHeight | 10 | -14 | 15 | 35 |
| chestCircumference | 14 | 2 | 6 | 15 |
| waistCircumference | 12 | -3 | 4 | 13 |
| hipCircumference | 12 | -1 | 8 | 19 |
| thighCircumference | 6 | -5 | 8 | 25 |
| footLength | 3 | 0 | 0 | 1 |
| handLength | 3 | -6 | 6 | 11 |
| headCircumference | 3 | 0 | 0 | 1 |

Half of the people are within 0.5 of their body mass index and 95% within 1.4.

Reproduce it, with all dimensions, with `HUMAN_BASES=build node scripts/anthropometry/report.mjs`.

What stays out of reach:

- **Hip width** is 23 mm too wide standing in the default posture. With `posture: 'sitting'` the seated width is within 3 mm for half of the people.
- **Thumb-tip reach** runs 18 mm short on average, and more for the longest reaches. Put it in `first` when it matters.
- **Very heavy people** (body mass index above 38) lose up to 6 cm of waist or hip circumference.
- **Worn on top.** On short, stout people a belt can cut into the belly when they sit. A scarf, a neckerchief or the straps of a backpack can dip into a jacket when they turn the head or raise an arm.
- **Posture.** Everyone stands as straight as their [age](ageing.md) allows, as people do when they are measured. Nobody slumps.
- **Seats.** The posed skin does not flatten. [`sitOnChair`](#on-a-chair) sinks the figure 32 mm into a hard seat, as far as flesh gives way.

## Hair, skin and faces

`appearanceOf(person, { seed, outfits })` returns the recipe fields for a face, hair, brows, facial hair, [body hair](#body-hair-and-shaving), colouring, [fingernails](hands.md#nails), everyday clothes and accessories. They suit the age and the [sex, presentation and hormone](#sex-and-gender). Clothes and hairstyles are our choices. Within one group from `samplePeople` they are dealt in turn, so up to 13 women or 13 men with one presentation all wear different outfits. It also draws [`ageing`](ageing.md#individuals), how somebody differs from others of their age, and `fitPerson` adds the `age` itself.

Colouring starts from `person.look`, for example `{ tone: 2, fair: true }`. The sampler draws it from the shares of the population:

| Field | Meaning |
| --- | --- |
| `tones` | Shares of five skin tones from light to dark, such as `[5.4, 4.9, 1.7, .6, .6]` for Europe. Only their ratio counts |
| `fair` | Share of light-skinned people with hair lighter than dark brown, often with light eyes |
| `coiled` | Share of dark-skinned people with tightly curled hair |
| `folded` | Share of people with straight dark hair who have a fold over the inner corner of the eye. Studies count it in 40 to 90% of East Asian groups and 2 to 5% elsewhere ([Shin et al. 2017](https://doi.org/10.1371/journal.pone.0187690)). For every ten of them, four more people share their near-black hair, dark eyes and `broad` face |

```js
import { definePopulation } from 'parametric-human/population';

samplePeople({ count: 40, look: { tones: [1, 1, 1, 1, 1] } });
samplePeople({ count: 40, piercings: true, tattoos: true });    // as often as surveys found them, off by default
samplePeople({ count: 40, dyedHair: true });                    // some with highlights, balayage, roots or a bright colour
definePopulation({ ...countries.BEL, look: { tones: [4, 4, 2, 1, 1], fair: .5 } });
```

The shares are our own rough estimates for thirteen parts of the world, so that a group looks at home where it is set. Every population is mixed. They say nothing about any person and are no basis for research. Set your own when you know the group. A field you leave out takes the share of the whole world.

Beards, glasses and bags are as common as people were counted with them, and painted nails as common as we think. Bags and nails follow the presentation, beards the hormone:

| | Share | From |
| --- | --- | --- |
| Men with facial hair | 61% at 21, 66% at 30, 52% at 50, 35% from 68 | The mean of [YouGov, Great Britain 2023](https://yougov.com/en-gb/articles/47434-most-british-men-now-have-facial-hair) (984 men) and [Ifop for O'Barbershop, France, 17–19 October 2016](https://www.ifop.com/wp-content/uploads/2018/03/3559-1-annexe_file.pdf) (2,000 women and men) |
| Styles among them | 29–45% stubble, 36–44% short beard, 9–12% full beard, 6–8% goatee, 2–13% moustache | The same surveys by age. The split into short and full beards is our estimate |
| Glasses worn in the street | 19% at 25, 25% at 37, 32% at 52, 55% from 66 | Owners by age and the 58% of them who wear glasses all day, from [Allensbach, Germany 2024](https://www.zva.de/wp-content/uploads/ZVA-Brillenstudie-2024.pdf). How that part changes with age is our estimate |
| Bag on a strap | 33% of women, 19% of men, backpacks more often when young | 3,060 people counted in Philadelphia by [Wolf and Badler (2015)](https://doi.org/10.1162/PRES_a_00230). We hang every third handbag across the body and leave out those in the hand |
| Polish or gel on the fingernails | 34% of women at 25, 20% from 70, 1% of men | Our estimate, as surveys ask who uses polish and not who has it on |

### Body hair and shaving

`appearanceOf` gives every adult `bodyHair` from 0 to 1 for each area and, for most, `shaving` with the days since the last shave. Nobody under 18 gets either. One factor per person drives all areas together, and each area has a part of its own.

| | Share or amount | From |
| --- | --- | --- |
| Men without hair on the chest | 10% at 18 to 24, 6% at 17 to 71 | 3,896 soldiers in [Danforth and Trotter 1922](https://zenodo.org/records/1423453), 1,400 white men in [Setty 1965](https://pmc.ncbi.nlm.nih.gov/articles/PMC2610947/), as [summarised here](https://en.wikipedia.org/wiki/Chest_hair) |
| Women with terminal hair on the face, chest, belly and upper back | 26%, 17%, 35% and 3% | McKnight 1964, in [Yildiz et al. 2010](https://doi.org/10.1093/humupd/dmp024). Few leave the hair on their face, which is our estimate |
| Look | Less with `folded` or `broad`, more with tone 2 or 3, less with `fair` | Terminal hair on the trunk of 25% of fair and 51% of dark-haired students (Danforth and Trotter). Scores of women in eight countries ([Bizuneh et al. 2025](https://doi.org/10.1093/ejendo/lvaf030)) and in Korea ([Kim et al. 2011](https://doi.org/10.1093/humrep/deq303)). Black and white women in one US city score alike ([DeUgarte et al. 2006](https://doi.org/10.1210/jc.2004-2301)). The sizes, and all of it in men, are our estimates |
| Age | Chest and back of men fill in until 35 and 45. Underarms and legs thin from about 50, more in women | One man in six and half of the women past 60 have lost most of the hair under their arms (Melick and Taft 1959, J Clin Endocrinol Metab 19:1597). Women lose hair on the trunk between 20 and 45 ([Zhao et al. 2011](https://doi.org/10.1016/j.fertnstert.2011.06.040)). The curves are our estimates |
| Men whose beard does not close | Many until 26, and more with `folded` or `broad` | Our estimate. They get a `density` and `patchy` |
| White hairs | Head, face, arms, legs and trunk, underarms last | Chest and underarms keep their colour longest ([Poonia and Bhalla 2024](https://doi.org/10.4103/idoj.idoj_807_23)). The pace is our estimate, as we found no count |
| Women who shave | Legs 86% until 40 and 76% at 55, underarms 90% and 84% | 678 women in Britain ([Toerien et al. 2005](https://doi.org/10.1007/s11199-005-2682-5)), and five European countries in 2024 ([YouGov for Galaxus](https://www.galaxus.de/en/page/galaxus-survey-which-european-country-is-most-bothered-by-body-hair-33134)). The shares by age are our estimate |
| Men who shave below the neck | Legs 8% at 45, underarms 20% and chest 13% at 40 | Legs from the same YouGov survey. The rest is our estimate |
| Days since the last shave | Face 0 to 2, underarms 0 to 3, legs 0 to 20 | 59% of US men who shave do so daily ([Mintel](https://www.mintel.com/press-centre/razors-down-41-of-us-men-dont-shave-daily-with-one-quarter-agreeing-beards-are-fashionable)). British women shave underarms three times a week and legs twice a month ([BABTAC 2015](https://www.cosmeticsbusiness.com/average-uk-woman-shaves-her-legs-just-twice-a-month-110870)) |
| Ingrown hairs after shaving the face | 45% of men with coiled hair, 3% of others | 45 to 83% of Black recruits and soldiers in the US Army who had to shave ([Ogunbiyi 2019](https://doi.org/10.2147/CCID.S149250)). The 3% is our estimate |
| Missed hairs, sore skin, small cuts | 7%, 5% and 3.5% of shaved areas | Our estimate |

The shaving surveys cover Western Europe and the United States, and all populations take their shares. To give a sampled person unshaved legs, or none of this, change the recipe:

```js
const [visitor] = samplePeople({ sex: 'female', count: 1 }), { shaving, ...unshaved } = appearanceOf(visitor);
const { bodyHair, ...smooth } = unshaved;
```

### Form of the body and feet

`appearanceOf` also draws where an adult carries fat, the form of the buttocks and the feet, as `bodyFat`, `glutes`, `feet`, `toenails` and `skin.cellulite`. Fields that would change nothing are left out. `fitPerson` measures the figure with its `bodyFat` and `glutes`, so waist and hips still agree with the person. Children get none of these fields.

| | Drawn as | From |
| --- | --- | --- |
| `bodyFat.distribution` | On average -.33 in women of 25 and -.02 at 65, -.07 in men of 25 and .47 at 65, and .02 more for each point of body mass index above 26. Standard deviation .35 | Ratio of belly to hip fat of 3,327 adults ([Imboden et al. 2017](https://doi.org/10.1371/journal.pone.0175110)). The scale from that ratio to this field, the part of body mass and the spread are our estimates |
| `loose_arms`, `neck`, `belly_fold` | Loose arms and neck from about 58 on or above a body mass index of 32, the fold from 33 on. Fewer than 1 in 100 have all three from a large loss of weight | Our estimate |
| `glutes` | `fullness`, `lift` and `width` round the base with a standard deviation of .35. The seat sinks with weight and is wider in women with fat on the hips. [Age](ageing.md) lowers it by itself | Our estimate |
| `feet.arch` | Round the base, standard deviation .4 | Our estimate |
| `feet.toes` | The second toe is longest in 40% (`greek`) | [Habib et al. 2026](https://doi.org/10.12688/f1000research.180137.3), 2,636 feet. The split of the rest into 45% `egyptian` and 15% `roman` is our estimate |
| `feet.bunion` | 26.3% of women and 8.5% of men, 36% and 16% over 65. Most are mild, and 70% have one on both feet | [Nix et al. 2010](https://doi.org/10.1186/1757-1146-3-21), 76 surveys. How strong they are and on which feet is our estimate |
| `feet.swelling` | 1% of slim people of 50, 12% at 85, more often in heavy people | Our estimate |
| `toenails` | Short and plain. Polish on 36% of women at 30 and 20% from 75, and by the [presentation](#sex-and-gender) as on fingers | Our estimate |
| `skin.cellulite` | 85% of women, most of them mildly, and 2 to 8% of men, more with body mass | 80 to 90% of women ([Friedmann et al. 2017](https://doi.org/10.2147/CCID.S95830)). The share of men and the strength are our estimates |

### Vaccination scars

The vaccines against tuberculosis (BCG) and smallpox leave a scar on the upper arm, and whether somebody has one depends on where and when they grew up. People sampled from a [country](#choosing-people) carry `grewUpIn`, its ISO 3166 code, and `appearanceOf` draws their scars by the year they were born. Skin tone and looks never decide who has one. For somebody who moved, set the country of their childhood:

```js
const [guest] = samplePeople({ population: countries.BEL, age: 62 });
appearanceOf({ ...guest, grewUpIn: 'BRA' }, { year: 2026 }).skin.marks;
```

`year` is the year in which the person has their `age`, 2026 by default. [`childRecipe`](children.md) takes the same two values. Groups such as `'europe'` name no country, so their people have no such scars unless you set `grewUpIn`.

```js
import { vaccineCountries, vaccineScarRates } from 'parametric-human/population/bodies';

vaccineScarRates({ country: 'GBR', born: 1964 }); // { bcg_scar: .6, bcg_multipuncture_scar: 0, smallpox_scar: .48 }
vaccineScarRates({ country: 'USA', born: 1980 }); // all 0
vaccineScarRates({ country: 'JPN', born: 1960 }); // null for each: nobody counted them
```

`null` means that we found no count, and nobody gets that scar. `vaccineCountries` lists the 48 countries with at least one share. Nobody born after a country stopped vaccinating against smallpox has its scar. The [marks](skin.md#marks-and-conditions) are `bcg_scar`, `bcg_multipuncture_scar` from the stamp of Japan, Korea and, until 2000, South Africa, and `smallpox_scar`. Rarely a BCG scar has grown to a keloid.

| | From |
| --- | --- |
| Who was offered BCG, and when | [Zwerling et al. 2011](https://doi.org/10.1371/journal.pmed.1001012), [Lancione et al. 2022](https://doi.org/10.1136/bmjgh-2021-007462) |
| Share of children with BCG since 1980 | [WHO/UNICEF estimates](https://ourworldindata.org/grapher/bcg-immunization-coverage-for-tb-among-1-year-olds), rounded. Children born before the first count get its share |
| Smallpox vaccination: last year and share | [Taube et al. 2023](https://doi.org/10.1016/S1473-3099(22)00664-8), only where a country was counted itself |
| Share of the vaccinated who keep a scar | 80% for both. BCG leaves one on 91% of infants after a year ([Jensen et al. 2021](https://doi.org/10.1016/j.heliyon.2020.e05757)) and 76% of adults ([Villanueva et al. 2023](https://doi.org/10.1016/j.heliyon.2023.e15241)). For smallpox it is our estimate |

The colours of hair, beard and brows are those of youth, and [age](ageing.md) turns them grey: the beard about eight years before the head, the brows a few years after it. Brows get thinner from 45 on, with estrogen more than with testosterone. These are our estimates.

`face` in a recipe holds up to 54 traits from -1 to 1. Zero is the face of the base, and most adults lie between the ends. The cheekbones and jaw of each base are within 2 mm of the average width in the [NIOSH face survey](#where-the-numbers-come-from): 135 and 110 mm for women, 143 and 120 mm for men. For sampled people, the averages and spreads of women and men follow the same survey: men have longer faces, wider jaws and wider mouths. Cheeks, jaw and neck widen with body mass, as measured in the same people. Three looks move some averages. People with tightly curled dark hair get about half of the difference that [Virdi et al. 2019](https://doi.org/10.1186/s40902-019-0191-7) measured between Kenyans and white North Americans: a wider and shorter nose, fuller lips and longer eyes. A `broad` face has a lower root and bridge of the nose with wider wings, wider cheekbones, and eyes that lie further apart and less deep, as measured in Chinese, Vietnamese and Thai adults ([Le et al. 2002](https://doi.org/10.1007/s00266-001-0033-7), [Jayaratne et al. 2014](https://doi.org/10.1177/0194599814523550)) and other Asian groups ([Farkas et al. 2005](https://doi.org/10.1097/01.scs.0000171847.58031.9e)). The amounts are our estimate. People with `folded` eyes get [folds and lids of their own](#eyes-and-lids). Everybody keeps the full spread, so the groups overlap widely.The traits:

| Part | Traits |
| --- | --- |
| Nose | `nose_width`, `nose_length`, `nose_bridge`, `nose_projection`, `nose_tilt`, `nose_side` |
| Kind of nose | `nose_tip` narrow or round, `nose_wings`, `nostrils`, `nose_hump`, `nose_root` low or high between the eyes, `nose_breadth` of the bridge |
| Jaw and chin | `jaw_width`, `jaw_angle`, `chin_width`, `chin_height`, `chin_projection`, `chin_side` |
| Weight | `chin_fat` under the chin, `jowls` along the jaw, `cheek_fold` over the corner of the mouth |
| Cheeks | `cheekbones`, `cheeks` |
| Mouth | `lips`, `mouth_width`, `mouth_tilt`, `mouth_corners`, `mouth_projection` |
| Kind of lips | `lip_balance` thin or full upper lip, `lip_bow` flat or peaked, `lip_seam` straight or curved |
| Brow and eyes | `brow_ridge`, `brow_height`, `brow_tilt`, `eye_distance`, `eye_tilt`, `eye_opening`, `eye_width`, `eye_depth` |
| Lids | `lid_crease` from none to high, `lid_hood` over the crease, `inner_fold` over the inner corner |
| Hair of the brows | `brow_thickness`, `brow_arch`, `brow_gap`, `brow_slant` with the outer ends low or high |
| Ears | `ear_size`, `ear_angle` close to the head or standing out, `ear_lobe` |
| Forehead | `forehead_slope`, `forehead_width` |
| Skull | `skull_width`, `skull_length`, `skull_fullness` |

```js
assembleHuman(base, { face: { nose_length: .6, jaw_width: -.4, lips: .3 } });
```

Brows, lashes, lids and eyewear follow the face, and the row of teeth is as wide as the mouth. The range is set by eye, up to 9 mm at the chin and 2 to 6 mm elsewhere. The skull gets up to 16 mm wider over the ears and 26 mm longer at the back, or as much narrower and shorter, and its rear corners up to 13 mm fuller or flatter. The ears stay in place, so `fitPerson` gives each head its own length, breadth and circumference.

`appearanceOf` also gives everyone a slight expression at rest. Most look calm or friendly, with a hint of a smile, raised brows or open eyes. Some draw their brows together, narrow their eyes or press their lips. These are weights of up to .22 in `morphs`, and a played expression goes on top of them. `skin.lips` sets how red the lips are.

### Eyes and lids

![Nine pairs of adult eyes: almond, round, hooded, without a crease, with a low crease, upturned, downturned, deep set and prominent](media/eyes.webp)

`eyes` in `face` names a shape, or several with their strengths from 0 to 1, which add up. A trait beside it wins. `contract.face.eyes` lists the traits behind each name. The names are for adults.

```js
assembleHuman(base, { face: { eyes: 'almond' } });
assembleHuman(base, { face: { eyes: { single_lid: 1, upturned: .4 }, inner_fold: .6, nose_root: -.5 } });
```

| Name | The eye |
| --- | --- |
| `almond` | Long and narrow, outer corners slightly up |
| `round` | Short and wide open |
| `hooded` | Skin hangs over the crease, more towards the temple |
| `single_lid` | A smooth, fuller upper lid without a crease |
| `low_crease` | A crease close to the lashes |
| `upturned`, `downturned` | Outer corners about 6° higher or lower than usual |
| `deep_set` | Far back under a stronger brow, with a high crease |
| `prominent` | Far forward under a flatter brow, with more of the lid in view |

The skin of an adult upper lid folds where the traits say, and unfolds as the lid closes:

- `lid_crease` runs from a high crease at 1 over a low one at -.5 to none at -1. The lower the crease, the more the upper lashes point down.
- `lid_hood` above 0 is the hood of a healthy lid. The lid that sinks with [age](ageing.md) and the one that [hangs](optics.md#eyes-that-differ) come on top.
- `inner_fold` draws skin of the upper lid down in front of the inner corner. It covers 1 mm at .3, 2 mm at .6 and 4 mm at 1, where the pink of the corner is hidden. Below 0 more of the corner shows.
- `nose_root` at -1 puts the root of the nose 16 to 18 mm in front of the middle of the eyes.

At level `crowd` the lids keep the outline of the base, while tilt, depth and distance of the eyes and the root of the nose still show.

Women's eyes are 31 mm long, 9 mm open and tilted by 2° on the base, and men's 30 mm, 8 mm and 3°. Adults were measured at 25 to 33 mm, 8.5 to 11.5 mm and 5 to 7° in [Nigeria](https://doi.org/10.1159/000339800), [Australia](https://doi.org/10.1007/s10792-023-02669-3) and [Malaysia](https://doi.org/10.4103/1947-2714.101984).

Sampled people get each of these traits by itself, so that people from one place do not share one eye:

| | Share without a crease | From |
| --- | --- | --- |
| With `folded` eyes | 23% of women, 47% of men | [Lu et al. 2017](https://doi.org/10.1038/s41598-017-14829-4) counted lids without a crease on 19% of Chinese women and 41% of Chinese men in Malaysia. We share them out between people with and without the fold |
| With a `broad` face alone | 10% of women, 28% of men | The same study |
| Everybody else | 1% | Our estimate. The study found none among Malays |

Inner folds run from a trace to a full one, and most lie between. How high the other creases lie, and how much hood there is, is our estimate.

### Uneven sides

Nobody is the same on both sides. `asymmetry` in a recipe sets how a figure differs, and `appearanceOf` gives every person a small amount of it:

| Field | Range | Positive | Drawn for a person from |
| --- | --- | --- | --- |
| `face` | 0 to 2 | One is typical for an adult, two is striking | Grows with age, a little more in men ([Verhoeven 2024](https://doi.org/10.1016/j.jcms.2024.04.003)) |
| `seed` | any number | Picks the pattern: which eye, ear, cheek, nostril, brow, upper lid and side of the jaw sits higher, wider or further forward | |
| `shoulders` | -1 to 1 | The left one is higher, by 25 mm at 1 | Differences of 100 standing students ([IntechOpen 55921](https://www.intechopen.com/chapters/55921)): 4 ± 11 mm for women, -1 ± 13 mm for men |
| `head` | -1 to 1 | Rests tilted to the left, by 3° at 1 | Our estimate |
| `smile` | -1 to 1 | Pulls to the left | Our estimate |
| `stance` | -1 to 1 | Prefers the left leg. Pass it on as `habit` to [`createIdleLife`](life.md) | Our estimate |

```js
import { createIdleLife, measureLegs } from 'parametric-human/solvers';

const human = assembleHuman(base, { asymmetry: { seed: 7, face: 1, shoulders: -.3, smile: .4, stance: .5 } });
const idle = createIdleLife({ seed: 7, legs: measureLegs(human.skeleton), habit: human.recipe.asymmetry.stance });
```

The shoulders are part of the body, so clothes, straps and reaching hands follow. Legs stay equally long. Traits ending in `_side` or `_tilt` move one part on purpose: `nose_side`, `chin_side`, `mouth_tilt` and `brow_tilt`. `hair: { id: 'side_part', mirror: true }` combs a hairstyle to the other side.

The two halves of a sampled face lie about 0.5 mm apart on average when one is mirrored onto the other. Scans of 600 people gave 0.7 mm, with the noise of the scan included.

## Where the numbers come from

| What | Source | People | Terms |
| --- | --- | --- | --- |
| Stature by birth cohort, country and sex | NCD Risk Factor Collaboration, [eLife 5:e13410](https://doi.org/10.7554/eLife.13410) (2016) | 1,472 measured studies | CC BY 4.0 |
| Body mass index by age, country and sex, 2024 | NCD Risk Factor Collaboration, Nature 653:510–518 (2026) | Measured studies worldwide | CC BY 4.0 |
| Length and width of the face, jaw, nose and mouth, distance between the pupils | [NIOSH survey of respirator users](https://nap.nationalacademies.org/resource/11815/Anthrotech_report.pdf), 2003 | 1,453 women and 2,544 men in the United States | Published tables of a US government survey |
| Width of the jaw and girth of the neck, and how they change with sex, weight, stature and age | [Zhuang et al. 2010](https://stacks.cdc.gov/view/cdc/187926), from the same survey | As above | Published table of a US government survey |
| Ages within a population | [UN World Population Prospects 2024](https://population.un.org/wpp/) | | CC BY 3.0 IGO, stated in the data files |
| Sitting height, shoulder breadth and upper arm, and how they change with age | [NHANES III](https://wwwn.cdc.gov/nchs/nhanes/nhanes3/), 1988–1994 | US civilians, 20 to 90 | Public use, statistics only |
| Waist and hips, and how they change with age | [NHANES](https://wwwn.cdc.gov/nchs/nhanes/) 2017–March 2020 and 2021–2023 | US civilians, 20 to 80 and over | Public use, statistics only |
| Walking speed over 20 feet and knee extension strength | [NHANES](https://wwwn.cdc.gov/nchs/nhanes/) 1999–2002 | US civilians, 50 to 85 and over | Public use, statistics only |
| Mobility aids in Europe | DREES, [Enquête Autonomie 2022](https://data.drees.solidarites-sante.gouv.fr/explore/dataset/enquete-autonomie-2022-en-logement-ordinaire-donnees-detaillees/), mobility aids, tables 1 and 2 | France, living at home | [Free reuse as public information](https://drees.solidarites-sante.gouv.fr/article/mentions-legales), source and date to be named. Version of 12 November 2025 |
| Mobility aids in the United States, and how they change with age | [NHIS](https://www.cdc.gov/nchs/nhis/) 2022–2024, and [Gell et al. 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4439269/) for the share of walkers among canes | US civilians, 18 to 85 and over | Public use, statistics only; published table |
| Children under three | UN World Population Prospects 2024, births by age of the mother | | CC BY 3.0 IGO |
| Prams on the street | New York City Planning, [Pedestrian Level of Service Study](https://www.nyc.gov/assets/planning/download/pdf/plans/transportation/td_pedloschapterfive.pdf) (2006), and [a study of transit stops in Utah](https://arxiv.org/abs/2408.08890) (2024) | 8,978 and 2,582 pedestrians | Published shares |
| All other dimensions, and how everything varies together | [ANSUR II](https://www.openlab.psu.edu/ansur2/), 2012 | 1,986 women and 4,082 men in the US Army, 17 to 58 | Public release, unlimited distribution |

The package ships fitted coefficients only: means, slopes and covariances. It holds no record of any participant.

People lose height with age. A birth cohort’s stature at 18 shrinks by 5.5 cm for women and 4.0 cm for men between 30 and 80, and faster towards the end. These figures lie between those of the Framingham study and the [Baltimore study](https://doi.org/10.1093/oxfordjournals.aje.a010106) (Sorkin 1999).

`europe`, `eu` and European countries use the participants of the US surveys who reported their race as White only. All other populations use everybody. This is a stand-in until a European survey with open terms covers these dimensions.

### Checks

`scripts/anthropometry/fit.py <folder> --check` prints all comparisons.

| Compared with | Result |
| --- | --- |
| A fifth of ANSUR II, left out of the fit | Means within 5 mm. 5th and 95th percentiles mostly within 10 mm. Hip circumference reaches 20 to 25 mm too far at both ends |
| Knee height in NHANES III, 60 and over, unused by the fit | 9 mm (women) and 7 mm (men) too high, spread within 2 mm |
| Upper arm in NHANES 2017–2023, unused by the fit | A constant 22 mm (women) and 26 mm (men) between the landmarks of the two surveys, the same for people of 20 to 45 and over 60 |
| [Health Survey for England](https://digital.nhs.uk/data-and-information/publications/statistical/health-survey-for-england) 2022 | United Kingdom adults within 1 cm of stature and 0.3 of body mass index |

## Adding a population

A published table is enough. Give both sexes; lists hold the values at the ages 20, 30, … 90.

```js
import { definePopulation, populations, samplePeople } from 'parametric-human/population';

const drivers = definePopulation({
  id: 'drivers', year: 2025, source: 'Our own survey',
  structure: 'european',           // or 'pooled': how the dimensions vary together
  female: populations.europe.female,
  male: {
    people: [1, 2, 3, 3, 1, 0, 0, 0],                            // relative numbers by age
    stature: [1.80, 1.80, 1.79, 1.78, 1.77, 1.75, 1.73, 1.71],    // means, metres
    spread: .07,                                                  // standard deviation of stature
    bmi: [24, 25.5, 26.5, 27, 27, 26.5, 26, 25],                  // medians
    bmiSpread: populations.europe.male.bmiSpread,
    dimensions: { sittingHeight: { mean: .94, sd: .04 } },        // optional: anything else you measured
  },
  look: { tones: [5, 5, 2, 1, 1], fair: .5, coiled: .8 },          // optional, see Hair, skin and faces
});
samplePeople({ population: drivers, sex: 'male', count: 20 });
```

A dimension you add replaces the modelled one and carries along what goes with it: a longer trunk raises the eyes too.

## Segment proportions

`proportions` in a recipe sets the size of each body segment, as a factor of the base. [`fitPerson`](#bodies-with-these-dimensions) writes it, and you can too.

```js
assembleHuman(base, { proportions: { thigh: { length: 1.06 }, hand: .95, waist: { depth: 1.15 } } });
```

| Segment | Axes |
| --- | --- |
| `neck`, `chest`, `waist`, `pelvis` | `height`, `width`, `depth` |
| `shoulders` | `width` |
| `upperarm`, `forearm`, `thigh`, `shin` | `length`, `girth` |
| `hand` | `length`, `width`, `depth` |
| `foot` | `length`, `width`, `height` |

A number sets all axes of a segment. Factors run from 0.5 to 1.6. Joints, sockets, clothes, shoes, hair and solvers follow. The head is the unit and keeps its shape: `heightScale` sets its size and everything else is relative to it.

## How the bases were built

The builder sets arm lengths, shoulder placement and wrist girth from adult measurements. The legs retain MakeHuman’s proportions.

### Sources of the bases

| Source | Sample | Used for |
| --- | --- | --- |
| P. de Leva (1996), *Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters*, J. Biomechanics 29(9), 1223–1230, Tables 2 and 4 | 15 women (mean 1.735 m) and 100 men (mean 1.741 m) | Upper arm, forearm, depth of the shoulder joint |
| [ANSUR II](https://www.openlab.psu.edu/ansur2/) (2012), public data | 975 women and 2,817 men in the US Army who reported their race as White only | Hand length, shoulder breadth, length and breadth of the head, the place of the eyes and nine comparisons with the assembled bases |
| [Anthropometric Source Book, volume II](https://ntrs.nasa.gov/citations/19790005540) (NASA RP-1024, 1978) | 1,905 women (mean 1.62 m) and 2,420 men (mean 1.77 m) in the US Air Force | Wrist girth. A lean build lies near the 5th percentile, 138 and 162 mm, and a soft one near the 95th, 162 and 192 mm |

The ANSUR II subset follows the population sampled by de Leva. Limb proportions vary across populations. Use [variants](building.md#adding-a-family) for other proportions.

### Target measures

The builder reads fixed measures in metres from each variant’s `proportions` in [`contract.json`](../contract.json). The table gives millimetres at the native stature of 1.745 m.

| Measure (mm) | Female | Male | Origin |
| --- | ---: | ---: | --- |
| Shoulder joint to elbow joint | 276.7 | 282.3 | de Leva 275.1 and 281.7, scaled by stature |
| Elbow joint to wrist joint | 265.8 | 269.5 | de Leva 264.3 and 268.9, scaled by stature |
| Wrist joint to fingertip, hand flat | 187.6 | 188.9 | ANSUR II regression on stature, adjusted from stylion to wrist centre |
| Shoulder joint below the acromion | 33.9 | 34.6 | de Leva 33.7 and 34.5, scaled by stature |
| Half the breadth between the acromia | 190.9 | 206.3 | ANSUR II regression on stature |
| Breadth of the head over the ears | 148 | 155 | ANSUR II |
| Length of the head from the forehead to the back | 190 | 199.5 | ANSUR II |
| Girth of the wrist at the tip of the bone on the thumb side | 152 | 175 | US Air Force 1967 and 1968, means 150 and 176 |

The joints inside the hand follow [their own proportions](hands.md#proportions). Both bases use ANSUR II hand lengths. Its female sample includes 975 direct measurements, compared with 15 in de Leva’s estimate of 170.1 mm.

### Result

The comparison converts ANSUR II surface landmarks to joint centres using de Leva’s offsets. Values below are in millimetres for women and men respectively.

| Joint | Offset from landmark |
| --- | --- |
| Shoulder | 33.7 / 34.5 below the acromion |
| Elbow | 15.3 / 15.6 above the radiale |
| Wrist | 1.9 / 2.0 beyond the stylion |
| Hip | 2.8 / 3.2 above the trochanterion |
| Knee | Level with the lateral epicondyle |
| Ankle | Level with the lateral malleolus |

Survey columns give the mean ± one standard deviation as a fraction of stature.

| Share of stature | Female survey | Female base | Male survey | Male base |
| --- | ---: | ---: | ---: | ---: |
| Height of the eyes | 0.933 ± 0.005 | 0.935 | 0.935 ± 0.005 | 0.937 |
| Height of the shoulder joint | 0.799 ± 0.009 | 0.804 | 0.801 ± 0.010 | 0.807 |
| Upper arm | 0.160 ± 0.006 | 0.159 | 0.162 ± 0.006 | 0.162 |
| Forearm | 0.155 ± 0.005 | 0.152 | 0.161 ± 0.005 | 0.154 |
| Hand | 0.108 ± 0.004 | 0.107 | 0.108 ± 0.004 | 0.108 |
| Thigh | 0.233 ± 0.010 | 0.234 | 0.233 ± 0.011 | 0.242 |
| Lower leg | 0.244 ± 0.009 | 0.238 | 0.237 ± 0.008 | 0.252 |
| Height of the fingertips, arms straight down | 0.375 ± 0.012 | 0.386 | 0.369 ± 0.012 | 0.383 |
| Arm span | 1.007 ± 0.023 | 1.018 | 1.026 ± 0.024 | 1.055 |

The pupils stand 61.7 mm apart on the female base and 63.6 mm on the male. The survey gives 60.2 ± 3.2 mm and 63.3 ± 3.1 mm. The heads are 190 mm long and 148 mm wide for women, 200 and 155 mm for men, against 189 ± 7, 147 ± 5, 200 ± 7 and 154 ± 5 mm in the survey. A slim face says little about the skull behind it: `face_narrow` takes a little more than half as much from the width over the ears as from the cheekbones, as in the survey.

[The base tests](../tests/bases.test.mjs) allow two survey standard deviations per measure on each standard base. Arm span uses outstretched arms.

### Known differences

- The male base’s span exceeds the survey mean by 2.9% of stature.
- The female thigh is closer to the survey mean than to de Leva’s 368.5 mm. The male lower leg measures 439 mm, close to de Leva’s 441 mm at this stature and 1.9 standard deviations above the survey mean.
