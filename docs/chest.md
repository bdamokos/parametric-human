# Chest

`chest` in a recipe shapes the chest of an adult, on either base. Both reach from flat to full, so the base doesn't decide who somebody can be: a woman after a mastectomy or a man with a flat chest, a man with soft tissue on his chest or a woman with large breasts.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  age: 58,
  chest: { size: .3, droop: .2, spacing: -.2 },
  asymmetry: { chest: .4 },
});
human.chest.volume; // { l: .55, r: .48 }, in litres
```

The surface stays plain, without nipples or areolae.

## Traits

Each goes from -1 to 1, and 0 is the chest of the base. All but `size` and `pectoral` keep the volume.

| Trait | -1 | 1 |
| --- | --- | --- |
| `size` | Flat | Full: 1.2 litres a side |
| `droop` | A little higher | Hangs well below the fold |
| `fullness` | A sloping upper half | A round one |
| `projection` | Wide and shallow | Narrow and further forward |
| `spacing` | Close together | Far apart |
| `splay` | Straight ahead | Outwards |
| `pectoral` | Flat muscle | A broad, firm chest muscle |

A large chest hangs lower by itself, and so does an old one: `age` lowers it, and `ageing.sag` more or less than usual. `asymmetry.chest` makes the left side larger, or the right one below zero, and the sum stays the same. `proportions.chest` widens the ribs along with what lies on them.

The female base has 0.36 litres on each side. Coltman et al. (2022) measured 0.37 ± 0.17 in 97 women of 26 years. [Sampled people](anthropometry.md) get a chest from their sex, age and body mass index. In women, volume follows body mass and not age (Coltman et al. 2017, 356 women). The chest of men gets softer with body mass and age. How droop and form vary is a rough estimate.

## Support

`underlayer` names what an adult wears next to the skin. No garment is drawn. It shapes the chest under any clothes, or without them, and calms its motion. The volume stays the same.

```js
assembleHuman(base, { chest: { size: .5, droop: .3 }, underlayer: 'everyday' });
```

| `underlayer` | Shape | Motion against the trunk, sideways, up and down, forward |
| --- | --- | --- |
| `none` | Hangs by its own weight | All of it |
| `bralette` | A little higher | 85, 80 and 85 % |
| `everyday` | Lifted by 1 to 3 cm, rounder above, closer together | 68, 61 and 70 % |
| `sports` | Lifted and pressed by a fifth of its depth | 44, 37 and 42 % |
| `binder` | Flat: more than half of the depth goes, the rest lies wider and further to the side | 25, 20 and 22 % |

The shapes and shares are estimates in the order that support has in practice, not measurements of a product.

## Through a thin top

`print` from 0 to 1 lets the nipples of an adult show a little through a thin top, on either base. The cloth rises by up to 3 mm over each. It is 0 unless you set it.

```js
import { cold } from 'parametric-human/physiology';

const human = assembleHuman(base, { chest: { print: .3 }, wardrobe: ['basic_top', 'jeans'] }, { plugins: [cold()] });
human.setPose({ cold: .6 });
```

It shows most in `basic_top`, and less in `long_sleeve`, `breton`, `contrast_v_neck` and `henley`. Other clothes are too thick or too stiff for it, and outerwear hides it. A `bralette` lets a third of it through, and `everyday`, `sports` and `binder` nothing. A side after a mastectomy has none. With the [cold](cold.md) plugin it rises further when the figure is cold. It needs the `live` [level](levels.md) or above.

## Gravity

The chest gives way to its own weight in every posture. `setPose` does it from the turn of the trunk, so a figure that leans or lies needs nothing else:

| Posture | What happens |
| --- | --- |
| Upright, or leaning by less than 6° | The shape of the recipe |
| Leaning forward, on all fours | Hangs from the ribs, narrower and further out |
| On the back | Flat and wide, up and towards the arms |
| On the side | Both sides sink to the lower arm, the upper one as far as the middle |
| On the front | `human.chest.settle({ on: 'front' })` after the pose presses it flat on what it lies on |

```js
human.setPose({ root: { pitch: 90 } });
human.chest.settle({ on: 'front' });
human.chest.load; // gravity in the axes of the trunk, or null when upright
```

If your scene turns the figure in another way than by its pose, call `human.chest.settle()` afterwards. The next pose starts afresh.

Large and drooping breasts move most, small and firm ones hardly. The volume doesn't change. Muscle doesn't sink, so on the male base it takes some `size`. In women, gravity alone moves the apex by 26 mm down, 15 mm back and 7 mm outwards (Mills et al. 2016, 14 women), and the figure is set by that. Clothes follow the skin below them.

A figure at the `crowd` level keeps the shape of the recipe.

## Motion

`solveChestMotion` lets the chest swing after every jolt of the trunk:

```js
import { solveChestMotion } from 'parametric-human/solvers';

let motion;
function animate(dt, pose, acceleration) {
  human.setPose(pose);
  motion = solveChestMotion(human.skeleton, { swing: human.chest.swing, acceleration, previous: motion }, dt);
  human.chest.settle({ motion });
}
```

`acceleration` is that of the trunk in world space in m/s², without gravity: steps, stairs, a jump, or the shaking of a bus. `human.chest.swing` has the frequency and the damping, which follow from the underlayer and the tissue. Each axis is a damped spring that is solved in closed form, so any `dt` is stable. The further the tissue is pulled, the less it gives. Keep `previous` for each figure. Without it, or after more than two seconds, the chest is at rest.

## Operations

| `chest` field | One of `left`, `right`, `both` |
| --- | --- |
| `mastectomy` | A flat closure. That side has no tissue left |
| `implant` | Round above, sinks little with age, and yields 40 % as much. On the back it keeps its height |
| `flap` | Rebuilt with tissue from the belly. Almost like a breast, a little firmer |

`size` and the other traits shape the sides that are left, and an implant or a flap. In a pilot study, light implants halved the acceleration of the breast in walking (Norris et al. 2020, two women with and two without).

The [scars](skin.md#scars-of-operations) are marks of their own:

```js
assembleHuman(base, {
  age: 52,
  chest: { size: .4, mastectomy: 'left' },
  skin: { marks: [{ id: 'mastectomy_scar', side: 'left', months: 30 }] },
});
```

Sampled people have neither operations nor an underlayer unless you ask:

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';

const [person] = samplePeople({ surgery: true });
appearanceOf(person, { underlayers: true });
```

`surgery: 3` makes operations three times as common. The shares rest on 4.3 million people in the United States with a history of breast cancer ([American Cancer Society 2025](https://www.cancer.org/research/cancer-facts-statistics/survivor-facts-figures.html)) and on 32 % of births by caesarean ([CDC 2024](https://www.cdc.gov/nchs/fastats/delivery.htm)). How they spread over ages and kinds of operation is a rough estimate.

## How it works

The front of the trunk is read as a wall, the ribs, and the depth of what lies on it. Traits change the depth. Droop bends each point down along an arc, by an amount that depends on its depth alone, so a breast folds over the skin below and doesn't cut into it. Clothes are cut on the result. Plain tops and jackets hang from where the chest stands out most to the hem, so they don't show the fold below it.

The shape is one more identity target on the body. On the graphics card it takes 16 bytes for each vertex of the body mesh. When a figure leans or lies down for the first time, six more are made from the same description for the loads from each side, for the skin and the clothes over it. Clothes follow the outline of the chest: they span the hollow between the breasts and hang from where it stands out furthest. A figure that stays upright has none of them, and neither has a flat chest.

## Paint and relief from a plugin

`human.chest.apex(side)` gives the point that stands out furthest, as the figure is posed now: `position`, `normal`, `right` and `up` in world space, and its `uv`. It is a fixed point of the skin, so it goes along with every shape, age and pose.

A plugin paints there, or on any other [place of the skin](skin.md), with a `skin` hook. It returns a list of patches:

```js
import { assembleHuman, definePlugin } from 'parametric-human';

const dot = definePlugin({
  id: 'dot',
  skin: ({ figure, recipe, meta }) => [{
    at: 'chest_apex_l',
    reach: 12,
    paint: (x, y) => Math.hypot(x, y) < 10 ? { melanin: .8, height: .3 } : null,
  }],
});
assembleHuman(base, recipe, { plugins: [dot] });
```

| Field | Meaning |
| --- | --- |
| `at` | `chest_apex_l`, `chest_apex_r`, a place that marks use, with `_l` or `_r` if there are two, or a name in the `landmarks` of the base |
| `frame(surface, figure)` | In place of `at`, a [frame of your own](#anywhere-on-the-skin) |
| `reach` | How far from the place it may paint, up to 200 mm |
| `paint(x, y)` | Called for each texel, `x` to the right and `y` up as an onlooker sees it, in millimetres along the skin. Returns `null` or what it adds |
| `shift`, `turn` | Moves the patch by `[right, up]` millimetres and turns it by degrees. Not with `frame` |
| `sheen` | `{ roughness, coat }`, a [shine that changes](#a-shine-that-changes) while the figure is shown |

Paint can add `melanin` and `blood`, the two pigments, `vein`, `height` in millimetres, `gloss`, and `plain` from 0 to 1 for skin without pores. The same amount suits every skin colour. No material is copied: patches lie in the picture that also holds marks and veins, become real displacement [offline](offline.md), and are in [exports](exports.md) and crowds. A body too coarse for that picture shows patches with a `reach` of 15 mm or more.

### Anywhere on the skin

A [builder extension](building.md#extensions) can name points of the skin in `meta.landmarks`, as `name: { position: [x, y, z], offsets: {} }` on the plain base. A patch `at` that name goes along with the skin there through every shape and age.

Or find the place yourself. `frame` gets the skin of this person in its bind pose, in metres, and is called once for each level of detail:

```js
import { Vector3 } from 'three';
import { definePlugin } from 'parametric-human';

const badge = definePlugin({
  id: 'badge',
  skin: () => [{
    reach: 20,
    frame({ points, normals, joints }) {
      // The skin in front of the left knee.
      const knee = joints.get('calf_l'), p = new Vector3(), point = new Vector3(), n = new Vector3();
      let best = Infinity;
      for (let i = 0; i < points.length; i += 3) {
        const far = Math.hypot(p.fromArray(points, i).x - knee.x, p.y - knee.y) + (p.z > knee.z ? 0 : 1);
        if (far < best) {
          best = far;
          point.copy(p);
          n.fromArray(normals, i);
        }
      }
      const y = new Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize();
      return { point, n, x: y.clone().cross(n), y };
    },
    paint: (x, y) => Math.max(Math.abs(x), Math.abs(y)) < 12 ? { melanin: .8 } : null,
  }],
});
```

`n` points out of the skin, `x` to the right and `y` up as an onlooker sees it, each of length one. `surface` also holds `uv` and `index`.

### A shine that changes

Keep the object you pass as `sheen` and set its numbers at any time, for example while a cream dries. The next picture shows them, and nothing is painted again:

```js
import { definePlugin } from 'parametric-human';

const cream = { roughness: 0, coat: .8 };
const smear = definePlugin({
  id: 'smear',
  skin: () => [{ at: 'shoulder_l', reach: 25, sheen: cream, paint: (x, y) => ({ sheen: Math.max(0, 1 - Math.hypot(x, y) / 25) }) }],
});
// In your render loop, with the seconds since the last picture.
function dry(delta) { cream.coat = Math.max(0, cream.coat - .1 * delta); }
```

`roughness`, from -1 to 1, is added to that of the skin. `coat`, from 0 to 1, lays a clear wet film on it. `paint` tells with `sheen`, from 0 to 1, how much of both a texel takes, and without it all that is painted does. A figure can have eight such patches. They show from level `live` up. [Offline](offline.md) pictures and exports keep to `gloss`, which stays as it was painted.

## After birth

On either adult base, `postpartum: { weeks: 2, striae: 0.8 }` rounds the lower abdomen and adds fullness to the chest before fitting clothes. From week 0 to 52, both return to the figure's own shape. The abdominal stretch marks change from reddish or violet to pale and slightly glossy. The skin seed sets their pattern, and age and skin tone affect their contrast. Set `striae` to 0 to omit them. These curves are visual estimates.

Use `nursingHold` on a clothed adult with or without the recovery setting. Both features reject ages under 18.

```js
import { nursingHold } from 'parametric-human';

const parent = assembleHuman(base, {
  age: 31, postpartum: { weeks: 2 }, wardrobe: ['basic_top', 'jeans'],
});
const { anchor } = nursingHold(parent, { hold: 'cross_cradle', side: 'left' });
```

The function poses the adult and returns `{ hold, side, pose, anchor }`. Choose `cradle` (default), `cross_cradle`, `football` or `side_lying`. The side supporting the head is `left` (default) or `right`. Use the anchor's world `position` and `quaternion` to place a swaddled bundle, centred with local +X towards the head and +Y up. The suggested `length` and `radius` are in metres. The caller supplies the covered bundle.

## Adults only

The bases of children have no `chest`, no apex, and take neither the field, `underlayer`, the scars of operations nor a plugin. A recipe with an `age` below 18 can't have an underlayer, a `print`, an operation or its scars either.

## Sources

- Coltman, Steele and McGhee (2017). Breast volume is affected by body mass index but not age. Ergonomics 60:1576.
- Coltman et al. (2022). [Breast size and shape of female soldiers](https://pmc.ncbi.nlm.nih.gov/articles/PMC8959632/).
- Mills, Sanchez and Scurr (2016). [Estimating the gravity induced three dimensional deformation of the breast](https://doi.org/10.1016/j.jbiomech.2016.10.012). J Biomech.
- Norris et al. (2020). [The kinematics of breasts implanted with a reduced mass implant](https://doi.org/10.1093/asj/sjz239). Aesthet Surg J 40:NP253.
- Scurr, White and Hedger (2011). [Supported and unsupported breast displacement in three dimensions across treadmill activity levels](https://doi.org/10.1080/02640414.2010.521944). J Sports Sci 29:55. 15 cm in all directions together when 21 women with a D cup ran without support, 4 cm when they walked, half of it up and down.
- Cheong et al. (2019). [Natural symmetry of the breasts](https://pmc.ncbi.nlm.nih.gov/articles/PMC6952140/). Plast Reconstr Surg Glob Open.
- Arámbula-Sánchez et al. (2025). [Reference values for the male thorax](https://pmc.ncbi.nlm.nih.gov/articles/PMC12399017/).
- [Postpartum care](https://www.ncbi.nlm.nih.gov/books/NBK615369/), for the early phase of involution.
- [Risk factors for the development of striae gravidarum](https://pmc.ncbi.nlm.nih.gov/articles/PMC1913631/), for variation with age.
