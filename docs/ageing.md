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

Give the hair the colour it had in youth. Its strands turn white one by one, so a person of 50 is grey at the temples and dark at the nape. A [beard](facial-hair.md) turns some years earlier, and the brows some years later.

## Individuals

Two people of 70 do not age alike. `ageing` says how somebody differs from others of the same age and sex. Every trait runs from -1 to 1, and 0 is typical.

| Trait | More of it means |
| --- | --- |
| `volume` | Emptier temples and cheeks, thinner lips |
| `sag` | Deeper folds beside the mouth, jowls, a fuller throat with two bands, hooded lids and bags |
| `lines` | Lines in the face, neck and hands, as if up to 14 years older. The cheeks get theirs last |
| `sun` | More sun spots, most on fair skin, and more uneven colour, with redness round the nose |
| `grey` | Hair that turned white up to 12 years earlier |
| `thinning` | Less hair: from the temples and crown in men, along the parting in women. At 1 a man of 30 has lost as much as others at 80, and one of 75 keeps a ring round the sides and back |
| `stoop` | A rounder upper back, a head further forward, less height |
| `hands` | Plainer tendons, veins and knuckles |

The place of lines and spots follows from the person, as [moles and freckles](skin.md#traits-of-a-person) do. [`appearanceOf`](anthropometry.md#hair-skin-and-faces) draws all traits, so sampled people age one by one.

## What the years do

| | From 25 to 75, typical | Source |
| --- | --- | --- |
| Red of the lips | Upper 8.1 to 5.2 mm in women and 8.8 to 5.2 mm in men, lower 9.0 to 6.2 mm and 8.7 to 6.5 mm | [Skomina et al. 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC9199120), 120 faces |
| Nose | 2 mm longer in women, 4.5 mm in men | same |
| Pace of the face | Twice as fast in women, three times between 50 and 60 | [Windhager et al. 2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6771603) |
| Ears | 0.2 mm longer each year | [Heathcote 1995](https://jhanley.biostat.mcgill.ca/bios601/Surveys/BigEars.pdf), 206 people |
| Eyes | A tenth shorter between 45 and 85, with a lower lid that hangs. The brow keeps its height | [van den Bosch et al. 1999](https://pubmed.ncbi.nlm.nih.gov/10365046/), 320 people |
| Pupils | A third smaller by 85 in the same light, with a pale ring round the iris and a warmer white | [Winn et al. 1994](https://pubmed.ncbi.nlm.nih.gov/8125724/), 91 people |
| Lines | Beside the eyes first in women, across the forehead first in men, between the brows late | [Dermatologic Surgery 2014](https://pubmed.ncbi.nlm.nih.gov/24267416/) |
| Back of the hand | Half of the soft tissue goes, and tendons and veins show | [Review](https://pmc.ncbi.nlm.nih.gov/articles/PMC7023972) |
| Upper back | 26° of curve before 40, 33° after 60 | [Zappalá et al. 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8268398), 7,633 people |
| Head | 1.6° further forward each decade, with a level gaze | [Applied Sciences 2024](https://mdpi.com/2076-3417/14/19/8639), 122 people |
| Stature | About 3 cm less in men and 4 cm in women | [Sorkin et al. 1999](https://pubmed.ncbi.nlm.nih.gov/10547143/) |
| Grey hair | A quarter of the hair on average from 45 to 65, temples first, nape last | [Panhard et al. 2012](https://pubmed.ncbi.nlm.nih.gov/22716034/), 4,192 people |
| Hair loss in men | Noticeable in a third at 40 to 55 and in half at 65 to 69 | [Review](https://pmc.ncbi.nlm.nih.gov/articles/PMC5312176/) |

A typical person of 80 stands almost upright. A strong stoop is a trait of some people, set with `stoop`.

Temples, cheeks, jowls, folds, spots and redness are shaped by eye within the timing of these studies.

`ageAmounts({ age, sex, ageing })` returns all amounts as numbers. `figure.years` holds those of an assembled figure:

```js
import { ageAmounts } from 'parametric-human';

ageAmounts({ age: 75, sex: 'male' }).stoop; // degrees more than at 25
```

## With other parts

- **Stance.** The stance belongs to the figure at rest. Gaits, seats, sticks and frames start from it, and `nativeHeight` is the height of the person as they stand.
- **Walking.** `walking(human)` from the [export tools](exports.md#motion) keeps the pace of the figure's age. Give the solvers that age as [`walker: { age: 80 }`](walking.md#the-walker).
- **Proportions.** [`fitPerson`](anthropometry.md) counts the shorter spine in, so a sampled person of 80 has the measured stature, sitting height and reach.
- **Expressions and speech.** Lids still close, and lips still meet and rest on the teeth. Lines deepen with the [expression](skin.md#folds).
- **Hair.** Any style can turn grey and thin, hair by hair. `hair: { id: 'shaved', length: 1 }` is a shaved head with the same receding outline, up to 3 mm long. Without `hair` the head is bare. Hats, glasses and hearing aids sit on the changed head.
- **Film.** The [strands](hair.md) and skin maps for offline renders carry the same age.
- **Bases built with `--quality low`** have the shape, the stance and one mixed hair colour, without lines and spots.
