# Load only what a page needs

`parametric-human` brings every feature, garment and hairstyle. A page that shows a crowd or one plain figure can import less: each path below loads its own part and what that part builds on.

| Page | With gzip | Imports |
| --- | ---: | --- |
| Everything for one adult | 1,020 KB | `parametric-human` |
| [An assembler of your own](#an-assembler-of-your-own), without features or clothes | 134 KB | `parametric-human/core` |
| [A baked crowd](crowd.md), with people drawn from a country | 39 KB | `parametric-human/crowd/play`, `parametric-human/population/adults` |

[Three.js](three.md) is not included. The base bodies that you [build](building.md) and load beside the code are not counted either: [make them smaller](pack.md) for the page at hand.

## I want …

| … | Import |
| --- | --- |
| an adult with everything | `assembleHuman`, `prepareHuman` from `parametric-human` |
| an adult with the features I choose | `createAssembler` from `parametric-human/core` |
| every feature, but clothes of my own | `adultFeatures` from `parametric-human/features/adult` |
| the built-in clothes, hair and accessories | `library` from `parametric-human/library/adult` |
| one family of [clothes](wardrobe.md) | `parametric-human/wardrobe/` `basics`, `shirts`, `knits`, `coats`, `pants`, `skirts`, `evening`, `footwear`, [`workwear`](workwear.md) |
| one family of [hair](hair.md) or [beards](facial-hair.md) | `parametric-human/hair/` `short`, `medium`, `long`, `updos`, `coils`, `facial` |
| one family of [accessories](accessories.md) | `parametric-human/accessories/` `classic`, `eyewear`, `headwear`, `hairpieces`, `ears`, `piercings`, `neck`, `wrist`, `hands`, `wraps`, `carry`, `audio`, `hearing`, `medical`, `clock`, `watches`, `watches-digital`, `watches-sport`, `watches-smart` |
| to play a baked [crowd](crowd.md) | `createCrowd`, `unpackPeople` from `parametric-human/crowd/play` |
| to bake one | `bakePerson` from `parametric-human/crowd/bake` |
| [adults of a population](anthropometry.md) | `samplePeople` from `parametric-human/population/adults` |
| to write a plugin or a feature | `definePlugin`, `defineFeature` from `parametric-human/plugin` |
| [children](children.md), [teenagers](children.md) or [babies](babies.md) | `parametric-human/children`, `parametric-human/teenagers`, `parametric-human/babies` |
| walking aids and wheelchairs without prams | `parametric-human/props/aids-adult` |
| [prams and pushchairs](pushing.md) | `parametric-human/props/prams` |
| to load bases in Node | `parametric-human/node/adult`, `node/children`, `node/babies`, `node/figure` to write a figure to a file, or all of them from `parametric-human/node` |

[The contract](../CONTRACT.md#package-exports) lists what each path exports. A path for adults never loads the code of children and babies.

## An assembler of your own

```js
import { createAssembler, createLibrary } from 'parametric-human/core';
import { bodyFat } from 'parametric-human/features/body-fat';
import { hands } from 'parametric-human/features/hands';
import { nails } from 'parametric-human/features/nails';
import { optics } from 'parametric-human/features/optics';
import { skin } from 'parametric-human/features/skin';
import { short } from 'parametric-human/hair/short';
import { pants } from 'parametric-human/wardrobe/pants';
import { shirts } from 'parametric-human/wardrobe/shirts';

const people = createAssembler({
  features: [skin, optics, nails, hands, bodyFat],
  library: createLibrary({ wardrobe: { ...shirts, ...pants }, hair: short }),
});

const human = people.assemble(base, {
  hair: 'side_part', wardrobe: ['oxford_shirt', 'chinos'], bodyFat: { distribution: -.7 },
});
```

`accessories/classic` has plain versions of six pieces that other families replace, so spread it first.

`people.prepare(base, recipe, { signal, budget })` does the same between frames, as `prepareHuman` does. Both take the options of [`assembleHuman`](../CONTRACT.md#assembling-a-human).

| Option of `createAssembler` | |
| --- | --- |
| `features` | A list of features. Default none |
| `library` | The clothes, hair, beards and accessories that a recipe can name. Default empty |
| `plugins` | Plugins that go on every figure, before those of a call |
| `registry` | [Families](../CONTRACT.md#families) of bases. Default the built-in ones |

`people.with({ features, plugins, library, registry })` returns another assembler with more features and plugins. A feature takes the place of one with the same `id`. `people.features` is a `Set` of their ids, and `figure.features` has those of a figure.

Without features a figure has its skeleton, poses, clothes, hair and motion, with the plain materials of the base. A recipe that asks for something the assembler lacks throws:

```
recipe.feet needs parametric-human/features/feet
```

## Features

Each is at `parametric-human/features/` followed by its id.

| Id | Recipe fields | Needs |
| --- | --- | --- |
| `skin` | [`skin`](skin.md) | |
| `optics` | [`irisHex`, `pupilSize`, `brows`](optics.md) | `skin` |
| `nails` | [`nails`](hands.md) | `skin` |
| `hands` | none, adds [creases, prints and knuckles](hands.md) | `nails` |
| `mouth` | [`speaking`](speech.md), adds [teeth, gums and tongue](mouth.md) | |
| `face` | `face`, `asymmetry.face`, `asymmetry.smile` | |
| `proportions` | `proportions`, `asymmetry.shoulders`, `asymmetry.head` | |
| `ageing` | [`ageing`](ageing.md) | `face`, `proportions` |
| `hair-loss` | [`hairLoss`](hair.md#hair-loss) | |
| `body-hair` | [`bodyHair`, `shaving`](body-hair.md) | `skin` |
| `chest` | [`chest`, `underlayer`](chest.md), `asymmetry.chest` | |
| `body-fat` | [`bodyFat`, `glutes`](body-fat.md) | |
| `feet` | [`feet`, `toenails`](feet.md) | `skin`, `nails` |
| `navel` | [`navel`](navel.md) | |
| `pregnancy` | `pregnancy`, [`postpartum`](chest.md#after-birth) | `chest`, `proportions` |
| `swelling` | [`swelling`](veins.md) | |

`features/adult` has all of them as `adultFeatures`, and each by name. A feature without those it needs throws when the assembler is made. The order of the list has no effect.

`age` in the recipe of an adult is always checked, from 18 to 95, and only `ageing` lets it change the figure.

[Cold](cold.md), [sweat](sweat.md), [sunburn](sunburn.md), [makeup](makeup.md), [tears](tears.md), [ears](ears.md) and the like are plugins of one figure. Pass them in `plugins`, to the assembler or to one call. `features/sweat` and `features/sunburn` are the same plugins as `parametric-human/sweat` and `parametric-human/sunburn`.

## Plugins that need a feature

A [plugin](../CONTRACT.md#plugins) defaults to adult figures (`stages: ['adult']`) and fails closed on any other stage before its hooks run. A plugin that builds on a feature names it in `needs`. On a figure without that feature it throws, instead of doing nothing. A plugin with a `skin` hook needs `skin` without saying so.

```js
import { definePlugin } from 'parametric-human/plugin';

const thimble = definePlugin({
  id: 'thimble', needs: ['hands'],
  install({ figure, addMesh, own }) { /* … */ },
});
```

## Write a feature

A plugin adds to one figure. A feature belongs to an assembler: it has fields in the recipe and may change the body before the skeleton is fitted. For most additions a plugin is enough.

```js
import { defineFeature } from 'parametric-human/plugin';

export const feet = defineFeature({
  id: 'feet',
  fields: ['feet', 'toenails'],
  needs: ['skin', 'nails'],
  refuse: 'The shape of feet and toenails is for adult figures',
  read(recipe, facts) { /* check the fields, return what later steps need */ },
  * shape(parts, facts, state) { /* move the body in its bind pose */ },
});
```

| Field | |
| --- | --- |
| `id` | Lower case, unique in an assembler |
| `fields` | Recipe fields that belong to it, out of those in [`contract.json`](../contract.json). `'asymmetry.face'` names one inside another |
| `needs` | Ids of the features it builds on |
| `applies(facts)` | Defaults to `({ adult }) => adult`. Set `applies: () => true` (or a predicate on `facts`) to opt a feature into children or babies. Where false, its fields throw a `RangeError` with the message `refuse` |

The other fields are its steps. `state` is what `read` returned, or an empty object. Steps marked `*` are generators, and each `yield` lets a page draw a frame.

| Step | When |
| --- | --- |
| `read(recipe, facts)` | First. Checks the fields and returns `state` |
| `expressions(meta)` | Returns names of expression targets that a pose may set |
| `plugins(recipe, facts)` | Returns plugins to go on after those of the caller and the library |
| `leave(mesh, state)` | For each mesh of the base. True leaves it out of the figure |
| `dress(mesh, material, state)` | For each mesh that stays, with a material of its own |
| `* shape(parts, facts, state)` | On the bind pose, before the skeleton is fitted. Returns `[target, meta]` for a new morph target, or nothing |
| `slots(state)` | Returns properties to put on the figure |
| `rig(figure, facts, state)` | The skeleton is fitted |
| `* surface(figure, facts, state)` | Before plugins are installed. Returns a hook like [`install`](../CONTRACT.md#plugins), or nothing |
| `* under(figure, facts, state)` | Before the skin is divided. Returns a hook |
| `* edges(base, facts, state)` | Returns `{ edges, ends, near, always }`, where the skin is divided |
| `* seat(skin, facts, state, fine)` | Moves the points of the divided skin |
| `* finish(figure, facts, state, fine)` | Everything is installed. Returns a hook, or nothing |
| `seal(figure, facts, state)` | No vertex is added after this. Packs what the vertices carry for the graphics card |
| `expression(frame, state)` | For each pose. Returns the weights of the face |
| `stand(facts, state)` | Returns options for the pose bridge |
| `poseBridge(figure, fitted, state)` | The pose bridge is ready. `fitted` holds its options |

`edges` returns lists of functions `attributes => (a, b) => boolean`, true for an edge to divide. `edges` are divided twice, `ends` three times. `near(i)` says which vertices are part of a hand or foot, and `always` asks for a skin of its own at every level. `fine` is true where the level has divided skin.

A step can also be an object of named steps, `{ relief, knuckles }`. The built-in features keep a fixed order within a phase, and others come after them.

`facts` has what the features know together:

| | |
| --- | --- |
| `meta`, `family`, `adult`, `form` | The base, whether it is an adult, and how figures of its kind differ from adults |
| `recipe`, `given`, `identity` | The recipe with presets, the recipe as given, and the weights of the body’s shape |
| `library`, `detail`, `scene` | The library, the steps of the [level](levels.md), and the decoded base |
| `use(id)` | The `state` of another feature, or `undefined` where the assembler lacks it |
| `own(release)` | Calls `release` when the figure is disposed |
| `figure`, `plugins`, `done()` | From `surface` on: the figure, everything installed on it, and whether it is finished |
