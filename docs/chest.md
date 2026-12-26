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

## How it works

The front of the trunk is read as a wall, the ribs, and the depth of what lies on it. Traits change the depth. Droop bends each point down along an arc, by an amount that depends on its depth alone, so a breast folds over the skin below and doesn't cut into it. Clothes are cut on the result. Plain tops and jackets hang from where the chest stands out most to the hem, so they don't show the fold below it.

The shape is one more identity target on the body. On the graphics card it takes 16 bytes for each vertex of the body mesh.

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

## Adults only

The bases of children have no `chest`, no apex, and take neither the field nor a plugin.

## Sources

- Coltman, Steele and McGhee (2017). Breast volume is affected by body mass index but not age. Ergonomics 60:1576.
- Coltman et al. (2022). [Breast size and shape of female soldiers](https://pmc.ncbi.nlm.nih.gov/articles/PMC8959632/).
- Cheong et al. (2019). [Natural symmetry of the breasts](https://pmc.ncbi.nlm.nih.gov/articles/PMC6952140/). Plast Reconstr Surg Glob Open.
- Arámbula-Sánchez et al. (2025). [Reference values for the male thorax](https://pmc.ncbi.nlm.nih.gov/articles/PMC12399017/).
