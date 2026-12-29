# Veins of the legs and swelling

Varicose veins, spider veins and swollen feet or hands, on every skin tone. [Children](children.md) always wear an outfit and shoes, so on them only swollen hands show. All of them are off unless a recipe asks, and then cost nothing.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  level: 'preview',
  skin: { varicose: .6, spider_veins: .4 },
  swelling: { feet: .5 },
});
```

| Field | Range | Default | Effect |
| --- | --- | --- | --- |
| `skin.varicose` | 0–1 | 0 | Raised, winding branches on the calf, then on the thigh and shin |
| `skin.spider_veins` | 0–1 | 0 | Fine red and purple webs and the blue-green veins that feed them |
| `swelling.feet` | 0–1 | 0 | Fuller feet, ankles and lower calves |
| `swelling.hands` | 0–1 | 0 | Fuller hands and fingers |

## Varicose and spider veins

Sizes follow the [CEAP classes](https://pubmed.ncbi.nlm.nih.gov/15622385/): varicose veins are wider than 3 mm, reticular veins 1 to 3 mm, spider veins less than 1 mm.

- **Where.** The long trunk on the inner side of the leg and the short one up the calf stay flat and shine through. Their branches wind and bulge, first on the inner and back calf. Spider veins lie on the back of the thigh, in the hollow of the knee and on the upper calf, where the [Edinburgh Vein Study](https://pubmed.ncbi.nlm.nih.gov/18848475/) found most of them, and on the outer thigh. Strong ones form a fan round the inner ankle.
- **How much.** At 0.3 one cord begins to show on the calf. At 0.8 each leg has one main winding cord and two or three side ones. At 1 there are more, over the shin and thigh too. One leg is always worse than the other. A higher amount adds to the same veins, so a leg gets worse without changing.
- **Whose.** The course follows `skin.seed`, as [moles and other veins](skin.md#traits-of-a-person) do.
- **Skin tones.** Melanin lies above the blood and hides its colour. Fair skin shows blue-green cords and red webs. Dark skin shows a slightly darker line with a soft relief and sheen.
- **Body fat** lowers the relief.

The veins are drawn at the levels that carry [skin maps](levels.md), on the detailed body. They are painted in up to sixteen pictures of 512 × 512 texels when the figure is first drawn, about 45 MB on the graphics card. Lines finer than a texel fade into a blush.

### Typical amounts

`legVeinsFor({ age, sex, pregnant, standing, bmi })` from `parametric-human/physiology` suggests both amounts for a picker. Spread them over `skin` yourself; age alone never switches them on.

`pregnant` and `standing` are true or false. The result is `{ varicose, spider_veins }`.

| | Source |
| --- | --- |
| Varicose trunks in 40% of men and 32% of women from 18 to 64, more with every decade | [Evans et al. 1999](https://pubmed.ncbi.nlm.nih.gov/10396491/), 1,566 people |
| Spider veins in 88% of women and 79% of men, 92% of them mild | [Ruckley et al. 2008](https://pubmed.ncbi.nlm.nih.gov/18848475/), same people |
| Odds 1.26 times as high with a higher body mass index, in women | [Lee et al. 2003](https://pubmed.ncbi.nlm.nih.gov/12654412/), same people. Taken per 5 kg/m² |
| Odds 1.82 times as high after pregnancy | [Meta-analysis, 2016](https://pubmed.ncbi.nlm.nih.gov/27639009/), 17,109 women |

The curve over the years between these points is set by eye. Studies disagree about long standing, so `standing` raises the odds by a quarter only.

## Swelling

Fluid gathers in the parts that hang lowest. It fills the hollows beside the Achilles tendon and round the ankle bones first, then lays a cushion on the back of the foot that ends in a crease before the toes. In the hand it softens the knuckles, tendons and drawn veins, and the fingers grow fuller between their joints.

| At 1 | Change |
| --- | --- |
| Girth above the ankle | about +80 mm |
| Girth of the lower calf | about +45 mm |
| Girth of the middle calf | about +22 mm |
| Girth round the instep | about +49 mm |
| Girth of the palm | about +16 mm |
| Girth of a finger | about +20%, less where two fingers lie close |

At 0.3 the change is slight. At 1 the swelling is severe: the leg runs straight into the foot, and the ankle bones and the Achilles hollows are gone.

The soles and the joints stay where they are. Shoes, trousers, rings, watches and nails are fitted to the changed skin, as they are for any [build](../CONTRACT.md#families). For a shoe that no longer fits, choose an open or a wider one.

On bare feet of an adult, [`feet: { swelling }`](feet.md) is a milder swelling of either foot. The two add up.
