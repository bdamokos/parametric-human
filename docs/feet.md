# Feet

The bare feet of an adult can be shaped one by one: the arch, the order of the toes, bunions and swelling. Toenails are plates of their own, with the same polish and wear as the [fingernails](hands.md).

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  feet: { arch: .3, toes: 'greek', bunion: { r: .4 } },
  toenails: { color: '#a3122e', gloss: .9 },
});
human.setPose({ surfaceY: 0 });
```

Both fields are for adult figures. A figure without them is the plain base, with a sole that is nearly flat and toes that hang a few millimetres over the floor.

## Standing

With `feet`, even as `{}`, the foot carries weight. Heel, ball, outer edge and the pads of all five toes rest on the same plane within 1 mm, the skin spreads out where it presses, and the inner arch is free. The toes close up as they do under weight: the webs reach about half way along the lesser toes, which rise to their middle joint and bend down from there, and the little toe lies against its neighbour. The ankle bones show, the outer one lower and further back than the inner one. The height of the hips stays the same.

The shape is that of someone who stands on both feet. To let arch, pads and toes respond to weight, raised heels and the ground, add [`createFootBiomechanics`](foot-biomechanics.md).

## Traits

`arch` and `bunion` take one number for both feet or `{ l, r }`.

| Trait | Range | At the ends |
| --- | --- | --- |
| `arch` | -1 to 1 | -1 is a flat foot: the inner edge lies on the floor and bulges inwards, the back of the foot is 9 mm lower, and the heel leans. 0 leaves about 13 mm free under the inner edge. 1 leaves 25 mm, lifts the back of the foot by 9 mm and the outer edge just off the floor, and bends the toes a little |
| `toes` | `egyptian`, `greek`, `roman` | Big toe longest, then an even slope. Second toe 5 mm past the big one. First three level, the outer two slightly shorter. Without it toes keep the length of the base |
| `bunion` | 0 to 1 | At 1 the big toe leans 25° further to the outside and rolls inwards, and the bone behind it stands out by about 9 mm. The other toes give way |
| `swelling` | 0 to 1 | At 1 the ankle is about 27 mm rounder, the hollows beside the tendon and round the ankle bones are full, and the back of the foot is puffed. It ends a third up the shin |

Toes never pass through each other, whatever the traits. Shoes are cut on the shaped foot, so a bunion or a high instep gets a wider or higher shoe.

## Toenails

`toenails: {}` gives ten short, plain nails. Every option but `seed` takes one value for all, or values by name: `big`, `second`, `third`, `fourth` and `little`, `big_l` for one side, and `all` for the rest.

| Option | Values |
| --- | --- |
| `length` | 0 to 8 mm past the usual short cut |
| `color` | Polish as `#rrggbb` |
| `gloss` | 0 matt to 1 wet |
| `chips` | 0 to 1, how much polish has flaked off |
| `grown` | 0 to 6 mm of bare nail grown out behind the polish |
| `seed` | Ridges, edges and chips of this person |

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  toenails: { color: { all: '#23386e', big: '#c98a1b' }, chips: .3, length: { big: 1 } },
});
```

The big nail is about 14 mm wide, the little one 5 to 6 mm. Past an [age](ageing.md) of 60 the plates turn thicker, yellower and duller, with coarser ridges. The nails are drawn at the detailed level of a figure with skin maps, so not at `crowd`. Wardrobe shoes omit the nails. With [open footwear](open-footwear.md) the plates stay on the toes. With `toenails` the ends of the toes are also drawn finer and round, with an even fold round every nail. With `feet` alone they keep the coarser shape of the base. At the `live` [level](levels.md) the finer toes raise the triangles of the skin from about 121,000 to 156,000 and take about 25 MB of memory, and `feet` takes 2 MB.

From `live` up the heel, sole, arch and ankle of every bare foot are drawn round, with edges of about 5 mm on the sole. That takes 16,000 to 18,000 triangles for each person and about 11 MB for each base, shared by everybody on it. At `crowd` and in shoes the feet keep the triangles of the base.

## Sources

| | Value | Source |
| --- | --- | --- |
| Back of the foot at half its length, standing | 61.8 mm in women, 68.7 mm in men, standard deviation 5 mm. One step of `arch` is two of them | [McPoil et al. 2009](https://doi.org/10.1186/1757-1146-2-6), 345 people |
| Second toe longest | 40% of feet, from 28 to 66% by study | [Habib et al. 2026](https://doi.org/10.12688/f1000research.180137.3), five studies |
| Bunions | 23% of adults to 65 and 36% of older people, women more than men | [Nix et al. 2010](https://doi.org/10.1186/1757-1146-3-21), 76 surveys |
| Angle of the big toe | 20 to 40° is a moderate bunion, more is severe | [Spindler et al. 2024](https://doi.org/10.1007/s00402-024-05522-z), a review of grades |
| Breadth of the forefoot | 5 mm more with a mean angle of 24° | [Limanou et al. 2026](https://doi.org/10.1002/jfa2.70234), 40 women |

The free height of the arch, the millimetres between toes, the measures of swelling, the size of the nails and their change with age are estimates.
