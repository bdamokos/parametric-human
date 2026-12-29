# Age

A figure can be any adult age from 18 to 95. The years shape the face, neck, hands, skin, hair and stance together, on both bases and at every level of detail.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  age: 72,
  ageing: { lines: .6, stoop: -.4, thinning: .3 },
  hair: { id: 'short', color: '#4d3025' },
});
```

Give the hair the colour it had in youth. Its strands turn white one by one, so a person of 50 is grey at the temples and dark at the nape. The [beard](facial-hair.md) greys with the hair, a little ahead of it. The brows turn grey later.

## Individuals

Two people of 70 do not age alike. `ageing` says how somebody differs from others of the same age and sex. Every trait runs from -1 to 1, and 0 is typical.

| Trait | More of it means |
| --- | --- |
| `volume` | Emptier temples, eye sockets and cheeks, thinner lips |
| `sag` | Deeper folds beside the mouth, jowls, a fuller throat with two bands, lower and hooded lids, and bags. A lower chest and lower [buttocks](body-fat.md#the-buttocks), and looser upper arms |
| `lines` | Lines in the face, neck and hands, as if up to 14 years older. The cheeks get theirs last |
| `sun` | More sun spots, most on fair skin, and more uneven colour, with redness round the nose |
| `grey` | Hair that turned white up to 12 years earlier |
| `thinning` | Less hair: from the temples and crown in men, along the parting in women, by [hormone](#hormones). At 1 a man of 30 has lost as much as others at 80, and one of 75 keeps a ring round the sides and back |
| `stoop` | A rounder upper back, a head further forward, less height |
| `hands` | Hollows between the bones on the back of the hand, with plainer tendons, veins and knuckles |

The place of lines and spots follows from the person, as [moles and freckles](skin.md#traits-of-a-person) do. [`appearanceOf`](anthropometry.md#hair-skin-and-faces) draws all traits, so sampled people age one by one.

## Hormones

`ageing.hormone` is `'estrogen'` or `'testosterone'` and sets which course the years take, on either base. Without it the female body follows estrogen and the male body testosterone.

```js
assembleHuman(base, { age: 58, ageing: { hormone: 'testosterone', lines: .2 }, hair: 'side_part' });
```

| Follows the hormone | Follows the body | The same for everybody |
| --- | --- | --- |
| Pace of the face: temples, cheeks, folds and jowls | Length of the nose | Ears and pupils |
| Fullness of the lips and the skin above them | Loss of height | Upper lids and bags |
| Where lines come first, and lines round the lips | Lower lids, how far the chest and the buttocks sink, and how loose the upper arms get | Spots, redness and dry skin |
| How much hair thins, and where: from the temples and crown, or along the parting | When hair turns grey | Upper back, head and hands |

The studies [below](#what-the-years-do) counted women and men. Their curves for women stand for estrogen and those for men for testosterone.

A figure has one hormone for all its years. For somebody whose hormones changed during life, choose the one that shaped most of them.

`hairLoss` from an [illness, a treatment or a tight style](hair.md#hair-loss) looks the same with either. For sampled people set [`person.hormone`](anthropometry.md#sex-and-gender), which also decides on facial hair.

## What the years do

| | From 25 to 75, typical | Source |
| --- | --- | --- |
| Red of the lips | Upper 8.1 to 5.2 mm in women and 8.8 to 5.2 mm in men, lower 9.0 to 6.2 mm and 8.7 to 6.5 mm | [Skomina et al. 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC9199120), 120 faces |
| Nose | 2 mm longer in women, 4.5 mm in men | same |
| Pace of the face | Steady in men. Half as fast again between 50 and 60 in women as before and after | [Windhager et al. 2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6771603) |
| Ears | 0.2 mm longer each year | [Heathcote 1995](https://jhanley.biostat.mcgill.ca/bios601/Surveys/BigEars.pdf), 206 people |
| Eyes | A tenth shorter between 45 and 85, with a lower lid that hangs | [van den Bosch et al. 1999](https://pubmed.ncbi.nlm.nih.gov/10365046/), 320 people |
| Open eye | A tenth less of the eye shows at 65 and a sixth at 80, as the lid and the skin above it come down | [Park et al. 2020](https://thieme-connect.de/products/ejournals/html/10.5999/aps.2019.01200), 320 people |
| Pupils | A third smaller by 85 in the same light, with a pale ring round the iris and a warmer white | [Winn et al. 1994](https://pubmed.ncbi.nlm.nih.gov/8125724/), 91 people |
| Lines | Beside the eyes first in women, across the forehead first in men, between the brows late | [Luebberding et al. 2014](https://pubmed.ncbi.nlm.nih.gov/24267416/), 200 people |
| Back of the hand | The fat under the skin gets 1.9 mm thinner. The skin sinks between the bones, and tendons, veins and knuckles show | [Hung et al. 2022](https://doi.org/10.1093/asj/sjac035), ultrasound of 105 people |
| Buttocks and upper arms | From 35 on the buttocks sink and flatten above, and from 45 on the skin at the back of the upper arms hangs, more in women. The amounts are estimates | [Gonzalez 2006](https://doi.org/10.1007/s00266-005-0051-y) for the buttocks, 87 patients |
| Upper back | 26° of curve before 40, 33° after 60 | [Zappalá et al. 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8268398), 7,633 people |
| Head | 1.6° further forward each decade, with a level gaze | [Applied Sciences 2024](https://mdpi.com/2076-3417/14/19/8639), 122 people |
| Stature | 3 cm less in men and 3.6 cm in women | [Sorkin et al. 1999](https://pubmed.ncbi.nlm.nih.gov/10547143/) |
| Grey hair | A third of the hair on average from 45 to 65 | [Panhard et al. 2012](https://pubmed.ncbi.nlm.nih.gov/22716034/), 4,192 people |
| Hair loss in men | On the crown of 31% of men at 40 to 55 and of 53% at 65 to 69 | [Severi et al. 2003](https://pubmed.ncbi.nlm.nih.gov/14674898/), 1,390 men |

Four rows differ from their source:

- **Pace of the face.** The study found that women's faces change about twice as fast as men's, and up to three times as fast between 50 and 60. Here only that peak is kept. Both sexes have changed equally by 75, so that a woman and a man of the same age look it. From about 60 to 88, temples, eye sockets and cheeks also hollow further, and jowls, throat and neck bands hang lower.
- **Stature.** The study found 3 cm less in men and 5 cm in women from 30 to 70, and 5 and 8 cm by 80. Here it is 2.4 and 3 cm at 70 and 3.6 and 4.4 cm at 80, and only 3 to 6 mm more by 95. All of it comes from the trunk and the stoop, and the legs keep their length. For somebody of a measured height use [`fitPerson`](anthropometry.md).
- **Open eye.** The study, of Koreans, found more than a quarter less at 80 than at 25.
- **Grey hair.** The study found grey hair on 74% of people from 45 to 65, 27% of the hair on average. Here it is 29% in women and 36% in men.

A typical person of 80 stands almost upright, and the upper back rounds by 13° in all by 90. A strong stoop is a trait of some people, set with `stoop`.

Temples, cheeks, jowls, throat, folds, spots, the hollow beside the thumb, redness and the places that turn grey first are shaped by eye within the timing of these studies.

`ageAmounts({ age, sex, ageing })` returns all amounts as numbers. `sex` is that of the body. `figure.years` holds those of an assembled figure:

```js
import { ageAmounts } from 'parametric-human';

ageAmounts({ age: 75, sex: 'male' }).stoop; // degrees more than at 25
```

## With other parts

- **Stance.** The stance belongs to the figure at rest. Gaits, seats, sticks and frames start from it, and `nativeHeight` is the height of the person as they stand.
- **Walking.** `walking(human)` from the [export tools](exports.md#motion) keeps the pace of the figure's age. Give the solvers that age as [`walker: { age: 80 }`](walking.md#the-walker).
- **Proportions.** [`fitPerson`](anthropometry.md) counts the shorter spine in, so a sampled person of 80 has the measured stature, sitting height and reach.
- **Hands.** The palm and the inside of the fingers keep their form, so grips and touches close the same way at every age.
- **Expressions and speech.** Lids still close, and lips still meet and rest on the teeth. Lines deepen with the [expression](skin.md#folds).
- **Hair.** Any style can turn grey and thin, hair by hair. `hair: { id: 'shaved', length: 1 }` is a shaved head with the same receding outline, up to 3 mm long. Without `hair` the head is bare. Hats, glasses and hearing aids sit on the changed head.
- **Film.** The [strands](hair.md) and skin maps for offline renders carry the same age.
- **Bases built with `--quality low`** have the shape, the stance and one mixed hair colour, without lines and spots.
