# Body hair and shaving

`bodyHair` in a recipe grows hair on the chest, belly, back, shoulders, arms, hands, underarms, legs and feet of an adult. `shaving` takes it off again and leaves what a razor leaves: stubble, skipped spots, sore skin, ingrown hairs and small cuts.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  skinHex: '#c28e72',
  bodyHair: .6,
  shaving: { face: { days: 1, missed: .2 }, chest: 6 },
  wardrobe: ['basic_shorts'],
});
```

Both are for adults: a base of a child or an `age` under 18 throws. The hair ends at the waist and leaves the pelvis and the top of the inner thigh bare at any amount.

## Body hair

Pass one amount from 0 to 1, or an object:

| Field | Meaning |
|---|---|
| `amount` | All areas at once, in the proportions usual for the base |
| `chest`, `belly`, `back`, `shoulders`, `arms`, `hands`, `underarms`, `legs`, `feet` | One area from 0 to 1, in place of its share of `amount` |
| `down` | The fine fair hair in between, on the arms, hands, legs and trunk (default .5). None grows on palms, soles and nails |
| `curl` | From straight at 0 to coiled at 1. Without it each area has a curl of its own |
| `color` | `#rrggbb`. Without it, the colour of the beard or the head, or else dark brown |
| `seed` | Another person with the same amounts |

More hair does not only mean denser hair. In every place a few strong dark hairs stand among many that are shorter, finer and paler. It starts where people have it first, such as the lower legs and the breastbone, and spreads from there, and at the edge it is finer and shorter. The [density, width, length and growth](../src/body-hair/growth.mjs) of each area are in millimetres and days and come from surveys where there are any. With [`age`](ageing.md) single hairs turn white, later than on the head and last under the arms.

[`appearanceOf`](anthropometry.md#body-hair-and-shaving) gives sampled adults amounts and shaving habits as surveys find them, with much overlap between any two groups.

## Shaving

Each area takes the days since the razor, or an object. The areas are `face`, `chest`, `belly`, `back` with the shoulders, `arms`, `underarms` and `legs`.

| Field | Meaning |
|---|---|
| `days` | From 0 to 60. Hairs grow back at the rate of their area, from 0.2 mm a day on the arms to 0.4 mm on the face, and some of them rest |
| `missed` | How much the razor skipped, from 0 to 1: small patches round the knee and ankle, under the jaw and in the armpit |
| `burn` | Sore, dry skin with a red dot at each hair. It fades over three days |
| `bumps` | Ingrown hairs. They are pink on fair skin, and brown to purple on dark skin with flat dark spots between them |
| `nicks` | The number of small cuts, up to 12, at bony and curved places. They bleed on the first day, then crust over and fade |
| `density`, `patchy` | For the `face` alone: how full the beard would grow, as in [facial hair](facial-hair.md) |

A shaved area without a `bodyHair` amount gets the stubble of an ordinary one. Right after shaving a dark beard still shades the skin from below.

Sore skin flushes over the whole shaved area. Single bumps, scratches and cuts are painted at a few places of it, on the neck, chin, knees, shins and wherever else a razor hurts most. A figure that shaves many areas shows them in fewer places of each.

## Hair from a plugin

`growHair` puts hair of your own on any skin of an adult. Call it from the `install` hook and return its result.

```js
import { definePlugin } from 'parametric-human';
import { growHair } from 'parametric-human/body-hair';
import { Vector3 } from 'three';

const down = new Vector3(0, -1, 0);
const calves = definePlugin({
  id: 'calves',
  install: context => growHair(context, {
    color: '#4a3022',
    grow({ limb, share }) {
      if (limb.kind !== 'leg' || limb.t < 1.1 || limb.t > 1.9) return null;
      return { density: 12 * share.leg, length: 14, width: .06, flow: down, lift: .3, curl: .2 };
    },
  }),
});
```

`grow(spot)` answers for one spot of the resting body: hairs per square centimetre, length and width in millimetres, and the way they lie. `lift`, `curl`, `white`, `taper` and `stray` are optional. A spot has its `point` and `normal` in metres, the `share` of each region of the body, and places that are the same for every build:

- `limb` with its `kind`, `t` from 0 at the shoulder or hip to 1 at the elbow or knee and 2 at the wrist or ankle, and the `angle` round it
- `trunk` with `h` from 0 at the hips to 1 at the shoulders, and `x` from 0 in the middle to 1 at the shoulder joint

Pass `kinds: [{ grow, coarse }]` for several sorts at once. Those that are not `coarse` are the first to go from further off. `most` limits the number of hairs.

## How it is drawn

Every hair is one instance of a narrow strip that bends, curls and faces the camera in the vertex shader. All of them are one draw call without a texture, with about 40 bytes to a hair: up to 110,000 hairs and 4 MB on the `dense` and `strands` steps of the hair, up to 45,000 on `cards`. A shaved face adds a second draw. A figure without body hair has neither.

Each root stands on a triangle of the skin and takes its joints, so the hair follows any pose without work on the CPU. Under clothes no hair is made, and at a cuff or a hem it lies flat. A hair thinner than a pixel is drawn a pixel wide and lets the skin through in proportion. Close up the same strip also draws the soft shadow of the hair on the skin, further down the higher the hair stands. From further off fewer hairs are drawn, the fine ones first, and the body at LOD1 has the tint of the hair in its vertex colours.

The light on a strand is that of the [hair on the head](hair.md). Exporters get the same hairs as curves through `mesh.userData.film.strands`, see [offline rendering](offline.md).

`human.plugins.get('body-hair').raise(share)` stands the hairs up, from 0 to 1, as cold does.
