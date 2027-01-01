# parametric-human

Generate realistic 3D adults for Three.js and Blender: dressed, of any age and build, with speech, expressions and everyday movement.

Build two base bodies (`female` and `male`) once from MakeHuman assets, then assemble and pose figures in the browser or Node.

![Four adults of different ages from head to hip in a grey studio, wearing a wrap dress, hoodie, peacoat and blazer](docs/media/studio.webp)

[Quickstart](#quickstart) · [Appearance](#appearance) · [Movement](#movement) · [Faces and speech](#faces-and-speech) · [Levels and crowds](#from-a-crowd-to-a-film-frame) · [Exports](#exports) · [API contract](CONTRACT.md)

## Quickstart

Requires Node 24+. Clone and install first:

```bash
git clone https://github.com/bdamokos/parametric-human.git
cd parametric-human
npm ci
```

Then get the two bases:

- **Without Blender:** [run the workflow in a fork](docs/building.md#without-blender) (a few minutes) and unpack the download into `build/`. No Blender, MPFB or `MPFB_ASSETS_DIR`.
- **Locally:** Blender 5.2 with MPFB ([setup](docs/building.md)) and `MPFB_ASSETS_DIR` set to extracted [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) (`packs`, `skins`, `hair`):

```bash
export MPFB_ASSETS_DIR=/path/to/system-assets
npm run build:bases
npm run verify:bases
```

Save as `demo.mjs` in the repository root and run `node demo.mjs` to write a dressed, rigged `ada.glb` for Blender or any glTF viewer. The second argument to `assembleHuman` is the recipe.

```js
import { writeFile } from 'node:fs/promises';
import { assembleHuman } from 'parametric-human';
import { rigFigure, writeGLB } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';

const base = await loadHuman('build/female_base.glb');
const human = assembleHuman(base, {
  build: 'athletic', age: 48, stature: 'average',
  hair: { id: 'bun', color: '#382321' },
  wardrobe: [{ id: 'blazer', color: '#1f5f63' }, 'oxford_shirt', 'pleated_trousers', 'penny_loafer'],
  accessories: ['glasses', 'stud', { id: 'stud', socket: 'ear_r' }, 'watch'],
});
human.setPose({ surfaceY: 0, gaze: [0.4, 1.7, 2], morphs: { expr_smile_duchenne: 0.5 } });

await writeFile('ada.glb', await writeGLB(rigFigure(human)));
```

**In a browser:** load a base with `GLTFLoader` (`three/addons/loaders/GLTFLoader.js`), make the figure with `prepareHuman` and add `human.root`. It makes the same figure as `assembleHuman`, but [between frames](CONTRACT.md#assembling-a-human), so the page goes on drawing meanwhile. With the plugin [`shadersAhead`](docs/three.md#the-first-picture) the first picture takes about 1 second to draw instead of 8:

```js
import { prepareHuman } from 'parametric-human';
import { shadersAhead } from 'parametric-human/shaders-ahead';

// After the lights are in the scene.
const human = await prepareHuman(base, recipe, { plugins: [shadersAhead({ renderer, scene, camera })] });
scene.add(human.root);
```

`human.dispose()` frees a figure and keeps the base.

**In another project:** run `npm install three@^0.188.0 "$(npm pack -s ../parametric-human)"` to pack the checkout into a `.tgz` and keep one copy of Three.js, [release 187 or 188](docs/three.md). Copy the `.glb` bases from `build/` to where your project reads or serves them.

**From an older version:** bases of 0.3 have to be built again for 0.4. [Moving to 0.4](docs/moving-to-0.4.md) says how, and what else changes.

## Appearance

![Seven dressed adults full length in a grey studio wearing a dinner jacket, cable sweater, field jacket, wrap dress, peacoat, hoodie and blazer](docs/media/wardrobe.webp)

| Part | Included | Example IDs |
| --- | --- | --- |
| [Clothes](docs/wardrobe.md) | 55 garments and shoes, plus three [adaptive garments](docs/wardrobe.md#dressing-for-a-seated-pose), a [robe, tunic and shalwar](docs/wardrobe.md#robe-tunic-and-shalwar) and an [abaya, kilt, kimono, sari and wheelchair cape](docs/world-dress.md) | `oxford_shirt` · `hoodie` · `blazer` · `jeans` · `wrap_dress` · `dinner_jacket` · `derby` |
| [Legwear](docs/legwear.md) | Adult hosiery in its own wardrobe slot | `sheer_tights` · `thigh_high_stockings` · `knee_high_stockings` · `leggings` |
| [Hair](docs/hair.md) | 34 styles, plus [beards](docs/facial-hair.md), [body hair](docs/body-hair.md) and [hair loss](docs/hair.md#hair-loss) | `pixie` · `twist_out` · `long_curls` · `lob` · `twin_braids` |
| [Accessories](docs/accessories.md) | 95 items, plus four [head wraps and caps](docs/accessories.md#with-hair) and four [phones](docs/phones.md) with live screens | `glasses` · `fedora` · `pendant` · `gmt_watch` · `knit_scarf` · `backpack` |
| [Masks, braces, an insulin pump and an ostomy pouch](docs/orthotics.md) | 7 opt-in medical accessories | `surgical_mask` · `respirator` · `ankle_foot_orthosis` · `hinged_knee_brace` · `wrist_splint` · `insulin_pump` · `ostomy_pouch` |
| [Workwear](docs/workwear.md) | 12 opt-in pieces of workwear, uniforms and protective equipment | `hi_vis_vest` · `hard_hat` · `lab_coat` · `scrub_top` · `utility_belt` |

![Close-ups of the glasses and ear stud, pendant collar, watch face, bracelet and ring](docs/media/sockets.webp)

Set [`build`, `stature`](CONTRACT.md#families) and [`age`](docs/ageing.md) (in years) independently. [Skin](docs/skin.md) has freckles, moles, veins and scars; it creases with expressions and can blush. Bruises, grazes and cuts change by the day. Adults can wear [makeup](docs/makeup.md) over it, and have chapped lips or balm on them. It feels the [cold](docs/cold.md) in goose bumps, dusky fingertips and a shiver, and legs can have [varicose and spider veins](docs/veins.md). A [glucose sensor, a cast](docs/medical.md) and an [arm sling](docs/sling.md) go on like any accessory. [A day in the sun](docs/sunburn.md) burns, tans and peels it, around the clothes that were worn. [Work and heat](docs/sweat.md) bring out sweat, flush each region and leave wet patches on the clothes that spread and dry over hours. The [chest](docs/chest.md) of either adult base goes from flat to full, and clothes are cut to it. It gives way to gravity, and underlayers and operations change its shape. [`bodyFat` and `glutes`](docs/body-fat.md) set where an adult carries fat and how firmly the skin holds, and [`feet` and `toenails`](docs/feet.md) shape bare feet. [Open footwear](docs/open-footwear.md) can be put on or taken off. Adults have a [navel](docs/navel.md) that can be round, upright, folded across or raised. Pass `pregnancy` (0 to 40 weeks) on either adult base; clothes adapt to the belly via [`maternity`](docs/wardrobe.md#over-a-pregnant-belly). Sleeves [roll up and shirts tuck in](docs/styling.md), and coats and cardigans [hang open](docs/wardrobe.md#open-fronts).

[Pressure marks](docs/skin.md#after-contact) fade with time since release. On adult figures you can also set [weeks after birth and pose a clothed feeding hold](docs/chest.md#after-birth).

![Athletic, muscular, lean, soft and broad builds in identical sportswear, above three joint studies](docs/media/builds.webp)

![The same woman in a striped top and jeans at 25, 50 and 75 years: 1.58, 1.745 and 1.91 m tall](docs/media/stature.webp)

Choose a [hat](docs/accessories.md#hats) and its fabric. A ponytail passes through the opening of a baseball cap or ties below the bill when you wear it backward.

Plugins add what makes one face its own: [teeth](docs/mouth.md#teeth-of-ones-own) with their shade, crowding, gaps and fillings, [braces](docs/mouth.md#braces), [eyes that differ](docs/optics.md#eyes-that-differ), [ear shapes](docs/ears.md) and stretched lobes, [baby hairs](docs/hair.md#baby-hairs), and [worn joints and calluses](docs/hands.md#worn-joints-and-calluses). A face can also [cry](docs/tears.md).

Set a beard with `facialHair` and [tattoos](docs/skin.md#tattoos) with `skin.tattoos` in the recipe; a [tattoo plugin](docs/tattoo.md), the [jewellery set](docs/accessories.md#jewellery-set) and [your own additions](CONTRACT.md#plugins) come as plugins.

![Three panels of the same man: clean-shaven, with a built-in short beard, and a geometric forearm tattoo added by a plugin](docs/media/plugins.webp)

### Populations and children

[`samplePeople`](docs/anthropometry.md) draws adult groups with correlated height, build, widths and reach across 199 countries by age and percentile; `fitPerson` shapes a base and `appearanceOf` picks face, skin and hair.

```js
import { samplePeople } from 'parametric-human/population';
import { appearanceOf, fitPerson } from 'parametric-human/population/bodies';

const bases = { female: base, male: await loadHuman('build/male_base.glb') };
const people = samplePeople({ count: 4, age: [65, 90], percentiles: { thumbTipReach: [5, 95] }, seed: 3 });
const recipes = people.map(person => fitPerson(bases[person.sex], person, { recipe: appearanceOf(person) }).recipe);
```

Body, [presentation and hormone](docs/anthropometry.md#sex-and-gender) are set separately: `samplePeople({ presentation: { feminine: .5, neutral: .2, masculine: .3 } })`. Clothes are [fitted or straight](docs/wardrobe.md#fitted-or-straight) on either base.

Dressed [children](docs/children.md) aged about 2, 4, 7, 10 and 13 and teenagers of about 15 and 17 cover street scenes, reach and sightlines; their bases are built and loaded separately. So are [babies](docs/babies.md) of 3 to 12 months, in a pram, in the arms or in a carrier.

![Children and adults on a pavement: walking hand in hand, riding in a pushchair, waiting and pressing a button](docs/media/children.webp)

## Movement

![Four studio panels showing a hand gripping a steel rod, an overhead reach in a polo shirt, a seated woman and a walking stride](docs/media/motion.webp)

Pose joints in degrees, then let a [solver](docs/solvers.md) handle contacts. Here a hand closes on a 26 mm radius cylinder:

```js
import { solveFingerGrasp } from 'parametric-human/solvers';

human.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 25, abduct: 23 }, elbow_l: { flex: 60 } } });
solveFingerGrasp(human.skeleton, 'left', { type: 'cylinder', radius: 0.026 });
```

- **Liquids and reflexes.** [Spills, drops and runs](docs/fluids.md) that follow the skin, sneezes and coughs with their spray, and nosebleeds or wounds that clot and dry.
- **Stand and sit.** [Ordinary postures](docs/life.md#ordinary-ways-to-stand) (folded arms, pockets, bag straps, armrests, laps). `createIdleLife` adds breath, blinks, weight shifts and the occasional step. `planRecovery` lets someone [get their breath back](docs/life.md#getting-the-breath-back). [Chair transfers](docs/solvers.md#chair-transfers) vary with the person and seat height. People [cross their legs, work at a desk and slouch on a sofa](docs/sitting.md).
- **On the floor.** Adults [sit cross-legged or to one side, kneel and squat](docs/floor-postures.md), and get up over one knee or come down the same way, in trousers, skirts and coats. After a fall or a rest they [get up from lying flat](docs/get-up.md), over the hands and knees or out of a crouch.
- **Walk.** [`planFootsteps`](docs/walking.md) handles floors, stairs (also with [both feet on every step](docs/walking.md#both-feet-on-every-step)), slopes, kerbs and soft ground, and supports [walking moods](docs/walking.md#moods). [`planBalanceRecovery`](docs/recovery.md) catches trips, slips and shoves, and stops for a wait. On the level, people can [speed up into a run](docs/walking.md#running-on-the-level). People can [take or leave a handrail midway](docs/walking.md#a-hand-on-the-rail), and recover from [heel clips, trodden toes, toe catches and rolling-suitcase heel clips](docs/misstep.md).
- **Gravity.** [Set the gravity field](docs/gravity.md) for adult movement, hair, cloth, jewellery and loads, including free float at zero gravity.
- **Bare feet.** Arches [sink under weight and rise with the heel](docs/foot-biomechanics.md), pads press flat, and toes grip, lift and fidget.
- **Terrain and sport.** [Adults walk and stand on any surface you describe](docs/terrain-athletic.md), with feet that take slopes, kerbs, sand and ice. They throw and catch, jump, hop off a ledge and stretch.
- **Crouch, lean and press.** [Crouch or kneel to pick up a bag, lean on a wall or counter, walk with a white cane](CONTRACT.md#everyday-movement), or press a button or tap a card at a reader, also from a wheelchair.
- **Two people together.** They [shake hands, pass something on](docs/encounters.md) or walk as a sighted guide and the person who holds the arm, whatever their heights.
- **Everyday life.** People [lie down](docs/lying.md) on a bed or a raised backrest, [roll over and get out of bed](docs/bed-transfer.md), [go through doors](docs/doors.md) with a lever, a knob or a bar, [tap in at ticket gates and use touchscreens](docs/gates-and-screens.md), [use a toilet or a basin](docs/fixtures.md), [yawn, cough, sneeze, stretch and rub their eyes](docs/gestures-physio.md) and [hug, dance or help each other up](docs/close-poses.md).
- **Groups and queues.** People [talk in groups](docs/groups.md), greet newcomers, close the ring after a farewell and [queue or pass](docs/meeting.md) without touching. In [a line with luggage](docs/queue.md) a case rolls along, and a clipped heel makes both people react. [Corridor passing](docs/corridor-passing.md) steers live through a doorway.
- **Several tasks at once.** The [motion composer](docs/motion-composer.md) blends walking, gaze and grip tasks for one figure. [Solvers in a row](docs/motion-chain.md) go from one to the next: walk, sit down, take a mug, get up and walk on with it.
- **Meals and objects.** [Meals](docs/dining.md) cover biting a breadstick or a roll, eating with cutlery and sipping. [Napkins and tissues](docs/napkins.md) fold over the lap or move with the fingers. [Manipulation](docs/manipulation.md) covers turning keys, opening jars, writing and pouring. [Opening a packet](docs/packets.md) covers a crisp bag, a notched pouch, a sachet and a foil lid. [Grips and loads](docs/solvers.md#grips-and-loads) check adult strength.
- **[Street props](docs/street.md).** Carry a camera, yoga mat or shopping basket.
- **[Dress accessories](docs/variety-accessories.md).** Fit reading glasses, a knit bow tie or a claw clip.
- **[Everyday props](docs/everyday.md).** Carry an insulated flask, sip coffee, or set out a notebook and laptop.
- **Habits of the hands.** [A look at the watch, glasses off and on, earbuds, hair behind an ear](docs/habits.md), over any pose.
- **Hands and shoulders.** Hands [touch](docs/touch.md) faces, coats or each other, [hold a chin, a heart or a wrist](docs/landmark-contact.md) by name, form [handshapes](docs/hands.md) and [spell](docs/signing.md) in British, German and French Sign Language. [Shoulders](docs/shoulder.md) move collarbone and blade on each reach. [Contact indentation](docs/contact-indent.md) adds pressure folds and pad flattening where surfaces meet, and [muscle and soft-tissue deformation](docs/muscle-tissue.md) distributes forearm twist, contracts loaded muscles and compresses seated thighs and glutes.
- **Cloth and hair.** Clothes [swing](docs/drape.md) and [moving hair](docs/hair-physics.md) slides over collars, hoods, scarves, straps and headphones.
- **[Zip hoodie and belted coat](docs/wardrobe-variety.md).** Register two extra garments for adults.
- **Wind, rain and umbrellas.** Hair, coats, skirts and scarves [share one gusty wind](docs/weather.md). Rain darkens cloth and wets skin, and a walker leans an umbrella into it.
- **Everyday activities.** [Walk a dog on a lead, lift and carry a box, or ride a bicycle](docs/activities.md) fitted to the rider: push it, get on over the rear wheel or through a low frame, ride out of the saddle, through bends and to a stop on one foot, and get off. [Pull a case on wheels](docs/luggage.md) over rough ground. [Walk with a load](docs/carrying.md): a backpack, a bag on a strap, a case or tote in the hand or a box change the steps, the trunk and the arms.

![Four portraits of a woman spelling H, A, N and D with one hand in the German manual alphabet](docs/media/signing.webp)

![Three adults on a street: a woman pushing wheelchair rims, an older woman with a walking frame and a man driving a mobility scooter](docs/media/aids.webp)

**Mobility aids.** Push [wheelchairs](docs/wheelchair.md) by their rims, drive [power chairs and scooters](docs/driving.md) by joystick or tiller, use [sticks, crutches and walkers](docs/walking-aids.md), push [prams, rollators and chairs](docs/pushing.md) over slopes and kerbs, or ride [on a bus or train](docs/passengers.md). [Describe custom aids](docs/aids.md) as plain records.

**Cars and e-scooters.** [Get into a car](docs/vehicles.md) under its roof, belt up over any chest or coat, steer hand over hand, change gear and check a mirror, or kick off on an e-scooter and lean into a bend.

## Faces and speech

![Neutral face, isolated morphs, a gaze target and five samples from the expression engine](docs/media/expressions.webp)

- **Speech.** Pass [IPA](docs/speech.md) in any language, plain text (English, French, Hungarian or Vietnamese) or a recording with its text or IPA; lips, jaw and tongue [form sounds](docs/mouth.md) on the teeth.
- **Tongue.** [Curl the tip or sweep a lip](docs/mouth.md#gestures-and-treats), raise a lollipop or cone for a taste, or touch a fingertip to the tongue.
- **Conversation.** [Gestures, gaze and listening](docs/conversation.md) follow speech stress and pauses.
- **Expressions.** The [expression engine](docs/facial-expression.md) blends emotions over time, such as worry behind a polite smile above.
- **Photographs.** A [studio](docs/photo-studio.md) with five kinds of light refines the picture on the canvas while nothing moves: soft shadows of real lamps, light inside the skin and through the ears.
- **Eyes.** Adults have [nine named shapes](docs/anthropometry.md#eyes-and-lids), from `almond` to `prominent`, and upper lids with a high crease, a low one or none, a hood or an inner fold.
- **Gaze.** [Eyes and head](docs/ocular-gaze.md) shift, read and track targets; [pupils](docs/optics.md) react to light.

![Nine pairs of adult eyes: almond, round, hooded, without a crease, with a low crease, upturned, downturned, deep set and prominent](docs/media/eyes.webp)

![The same eye with the pupil at 22, 45 and 72 per cent of the visible iris](docs/media/optics.webp)

## From a crowd to a film frame

![The same figure at every level, from crowd to film](docs/media/levels.webp)

Pick a named level or a millisecond budget (laptop integrated graphics):

```js
assembleHuman(base, { ...recipe, level: 'live' });    // the default
assembleHuman(base, { ...recipe, level: { ms: 8 } }); // the best that fits in 8 ms per frame
```

| [Level](docs/levels.md) | Drawn with |
| --- | --- |
| `crowd` | WebGL. [Bake](docs/crowd.md) once; draw 300 different people in ~4 ms graphics time/frame (1920 × 1080, laptop integrated graphics) |
| `live` | WebGL, every frame (default) |
| `preview` | WebGL stills, or Cycles in seconds |
| `still`, `film` | [Cycles](docs/offline.md), minutes to hours, in a studio or [a real place](docs/offline.md#stand-in-a-real-place) |

![Three hundred different people on a square, some with a pram, walking stick or wheelchair](docs/media/crowd.webp)

A bare textured figure (`standard` base) has about 15,000 triangles at `crowd`, 203,000 at `live` and 305,000 from `preview` up (untextured `low` bases: 15,000, 143,000 and 210,000).

![Wireframe comparison of the two face meshes, with close-ups of fingers, shoulder, knee and a single eye](docs/media/topology.webp)

## Exports

[Export](docs/exports.md) figures and motion as GLB, VRM 1.0, VRM animation, USDZ or BVH, with walking, sitting down, phone use and gestures baked in.

## Extending the library

A page can [load only what it needs](docs/modules.md): the core with the features and clothes of your choice, or a crowd in 37 KB. `npx parametric-human pack` makes [smaller copies of the bases](docs/pack.md) for it. The long loops of the clothes are [compiled](docs/kernels.md), and run in JavaScript where a page does not allow that.

[Register parts](CONTRACT.md#library), [fit garments](CONTRACT.md#garments), [write plugins](CONTRACT.md#plugins) or [add morph targets, bones and skin](docs/building.md#extensions). [`contract.json`](contract.json) lists the 114 joints of an adult, 37 expression targets, 35 sockets and all presets. See [testing](docs/testing.md) (`npm test`) and [the studio guide](docs/studio.md).

## Licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). See [sources and licences](LICENSE-ASSETS.md) for asset IDs, tools and measurement datasets.
