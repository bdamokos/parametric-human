# parametric-human

Make people for Three.js and Blender: any adult age and build, dressed, with faces that speak and bodies that walk, sit, reach and talk to each other. Build the `female` and `male` base once, then describe each person in a few lines and pose them in the browser or in Node.

![STUDIO-ALT](docs/media/studio.webp)

[Quickstart](#quickstart) · [Appearance](#appearance) · [Movement](#movement) · [Faces and speech](#faces-and-speech) · [Levels and crowds](#from-a-crowd-to-a-film-frame) · [Exports](#exports) · [API contract](CONTRACT.md)

## Quickstart

You need Node 24 or newer and Blender 5.2 with MPFB enabled ([setup](docs/building.md)). Set `MPFB_ASSETS_DIR` to the extracted [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), the folder with `packs`, `skins` and `hair`. No Blender at hand? [Let GitHub build the bases](docs/building.md#without-blender).

```bash
git clone https://github.com/bdamokos/parametric-human.git
cd parametric-human
npm ci
export MPFB_ASSETS_DIR=/path/to/system-assets
npm run build:bases
npm run verify:bases
```

Save this as `demo.mjs` in the repository root and run `node demo.mjs`. It writes a dressed, rigged figure to `ada.glb`, which opens in Blender and in any other program that reads glTF.

```js
import { writeFile } from 'node:fs/promises';
import { assembleHuman } from 'parametric-human';
import { rigFigure, writeGLB } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';

const base = await loadHuman('build/female_base.glb');
const human = assembleHuman(base, {
  build: 'athletic', age: 48, stature: 'average',
  hair: { id: 'bun', color: '#382321' },
  wardrobe: [{ id: 'blazer', color: '#1f5f63' }, 'contrast_v_neck', 'pleated_trousers', 'penny_loafer'],
  accessories: ['glasses', 'stud', { id: 'stud', socket: 'ear_r' }, 'watch'],
});
human.setPose({ surfaceY: 0, gaze: [0.4, 1.7, 2], morphs: { expr_smile_duchenne: 0.5 } });

await writeFile('ada.glb', await writeGLB(rigFigure(human)));
```

**In a browser**, load a base with `GLTFLoader` from `three/addons/loaders/GLTFLoader.js`, pass the result to `assembleHuman` and add `human.root` to the scene. On a page that is already drawing, `await prepareHuman(base, recipe)` makes the same figure between frames. `human.dispose()` releases a figure and keeps the base.

**In a project of your own**, install the checkout and its Three.js peer: `npm install ../parametric-human three@^0.187.0`.

## Appearance

![WARDROBE-ALT](docs/media/wardrobe.webp)

| | | Recipe IDs, for example |
| --- | --- | --- |
| [Clothes](docs/wardrobe.md) | 55 garments and shoes | `oxford_shirt` · `hoodie` · `blazer` · `jeans` · `wrap_dress` · `dinner_jacket` · `derby` |
| [Hair](docs/hair.md) | 34 styles, and [beards](docs/facial-hair.md) | `pixie` · `lob` · `long_waves` · `chignon` · `twin_braids` |
| [Accessories](docs/accessories.md) | 79 pieces, and four [phones](docs/phones.md) with working screens | `glasses` · `fedora` · `pendant` · `gmt_watch` · `knit_scarf` · `backpack` |

![Close-ups of the glasses and ear stud, pendant collar, watch face, bracelet and ring](docs/media/sockets.webp)

Set [`build`, `stature`](CONTRACT.md#families) and the [`age`](docs/ageing.md) in years independently. [Skin](docs/skin.md) has freckles, moles, veins and scars of its own, folds with the expression and blushes. [Tattoos](docs/tattoo.md), a [jewellery set](docs/accessories.md#jewellery-set) and [your own additions](CONTRACT.md#plugins) are plugins.

![Athletic, muscular, lean, soft and broad builds in identical sportswear, above three joint studies](docs/media/builds.webp)

![Three dressed figures at a fixed camera scale showing nominal statures of 1.58, 1.745 and 1.91 metres](docs/media/stature.webp)

![A clean-shaven head, the same head with a short beard, and a geometric forearm tattoo](docs/media/plugins.webp)

### Groups like real ones

[`samplePeople`](docs/anthropometry.md) draws adults whose stature, build, widths and reach go together as measured, for 199 countries, by age and percentile. `fitPerson` gives each a body with those dimensions, and `appearanceOf` a face, skin and hair.

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const people = samplePeople({ count: 4, age: [65, 90], percentiles: { thumbTipReach: [5, 95] }, seed: 3 });
const recipes = people.map(person => fitPerson(bases[person.sex], person, { recipe: appearanceOf(person) }).recipe);
```

**[Children](docs/children.md)**, dressed, of about 2, 4, 7, 10 and 13 years, are there for street scenes and studies of reach and sightlines. They have bases of their own and are off until you load one.

![Children and adults on a pavement: walking hand in hand, riding in a pushchair, waiting and pressing a button](docs/media/children.webp)

## Movement

![A hand in a cylindrical grip, an overhead reach, a seated figure and a walking stride](docs/media/motion.webp)

Pose the joints in degrees, then let a [solver](docs/solvers.md) finish the job. Here a hand closes on a cylinder with a radius of 26 mm:

```js
import { solveFingerGrasp } from 'parametric-human/solvers';

human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 25, abduct: 23 }, elbow_l: { flex: 60 } } });
solveFingerGrasp(human.skeleton, 'left', { type: 'cylinder', radius: 0.026 });
```

- **Stand and sit.** Everybody has [ways of their own](docs/life.md#ordinary-ways-to-stand): arms folded, a hand in a pocket or on a bag strap, hands in the lap or on the armrests. `createIdleLife` adds breath, blinks and shifts of weight, and `planSitToStand` gets people up and down.
- **Walk.** [`planFootsteps`](docs/walking.md) takes floors, stairs, slopes, kerbs and soft ground.
- **Meet.** People [stand and talk in groups](docs/groups.md) and make room for whoever comes, [wait in line and pass each other](docs/meeting.md) without touching.
- **Eat, drink and handle things.** [Meals](docs/dining.md) with bites, chewing and sips. [Keys, jars, pens and pouring](docs/manipulation.md). [Grips and loads](docs/solvers.md#grips-and-loads) checked against adult strength.
- **Hands.** They [touch](docs/touch.md) a face, a coat or each other, take [handshapes](docs/hands.md), and [spell words](docs/signing.md) in British, German and French Sign Language. [Shoulders](docs/shoulder.md) follow each reach.
- **Clothes and hair** [swing](docs/drape.md) and [fall over the shoulders](docs/hair-physics.md).

![AIDS-ALT](docs/media/aids.webp)

**Mobility aids** are used the way people use them: [wheelchairs](docs/wheelchair.md) by their rims, [power chairs and scooters](docs/driving.md) by joystick and tiller, [sticks, crutches and walkers](docs/walking-aids.md), and [prams, rollators and passengers pushed](docs/pushing.md) over slopes and kerbs or [taken on a bus or train](docs/passengers.md). [Describe an aid of your own](docs/aids.md) as a plain record.

## Faces and speech

![Neutral face, isolated morphs, a gaze target and five samples from the expression engine](docs/media/expressions.webp)

- **Speech.** Give [sounds in IPA](docs/speech.md), text or a recording, and lips, jaw and tongue [form them](docs/mouth.md) on the teeth of each face, in any language.
- **Conversation.** [Gestures, gaze and listening](docs/conversation.md) follow the stress and pauses of what people say.
- **Expression.** The [expression engine](docs/facial-expression.md) blends emotions over time, such as worry behind a polite smile in the last two panels above.
- **Gaze.** [Eyes and head](docs/ocular-gaze.md) shift, read and follow a moving target. [Pupils](docs/optics.md) react to light.

![The same eye with the pupil at 22, 45 and 72 percent of the visible iris](docs/media/optics.webp)

## From a crowd to a film frame

![The same figure at every level, from crowd to film](docs/media/levels.webp)

```js
assembleHuman(base, { ...recipe, level: 'live' });    // the default
assembleHuman(base, { ...recipe, level: { ms: 8 } }); // the best that fits in 8 ms per frame
```

| [Level](docs/levels.md) | Drawn with |
| --- | --- |
| `crowd` | WebGL. [Bake](docs/crowd.md) people to draw 300 different ones in about 4 ms |
| `live` | WebGL, every frame |
| `preview` | WebGL stills, or Cycles in seconds |
| `still`, `film` | [Cycles](docs/offline.md), minutes to hours, in a studio or [a real place](docs/offline.md#stand-in-a-real-place) |

![Three hundred different people on a square](docs/media/crowd.webp)

A bare figure has about 29,000 triangles at `crowd`, 121,000 at `live` and 223,000 from `preview` up.

![Wireframe comparison of the two face meshes, with close-ups of fingers, shoulder, knee and a single eye](docs/media/topology.webp)

## Exports

[Export](docs/exports.md) a figure and its motion as GLB, VRM 1.0, USDZ or BVH, with walking, sitting down, phone use and gestures baked in.

## Limits

- In close-ups, skin looks waxy and cloth too smooth, in offline renders as well. People look best from the chest up and further away.
- Seated trousers have fewer folds than real ones, and a pleated skirt under a coat can show skin beside the knee ([#52](https://github.com/bdamokos/parametric-human/issues/52)). Sleeves of sweaters and coats hardly crease in a sharply bent elbow ([#68](https://github.com/bdamokos/parametric-human/issues/68)).
- No deaf signer has reviewed the [three manual alphabets](docs/signing.md) yet.

## Extending the library

[Register custom parts](CONTRACT.md#library), [fit garments](CONTRACT.md#garments), [write plugins](CONTRACT.md#plugins) or [add morph targets](docs/building.md#extensions). [`contract.json`](contract.json) lists the 106 joints, 37 expression targets, 20 sockets and all presets. [Testing](docs/testing.md) explains `npm test`, and [the studio guide](docs/studio.md) redraws the pictures on this page.

## Licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates the generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). See [sources and licences](LICENSE-ASSETS.md) for the asset IDs, tools and measurement datasets.
