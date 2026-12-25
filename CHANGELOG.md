# Changelog

## Unreleased

**Rebuild the bases for this version.** The rig, the mouth and the eyes have changed, and the assembler stops with a clear message on bases from 0.1.0.

- Hands have adult proportions, a thumb that opposes from its base, a palm that folds and natural resting curls. Grips and typing press on the surface without sinking in
- Fists, grips and seated hands keep their fingers apart on every build, with rings on. Knuckles, creases and tendons follow each finger, and nails have a moon, a bed and a free edge
- [Nails](docs/hands.md#nails) can be painted, chipped, grown out, lengthened and shaped, and carry your own pictures without distortion. Hands with long nails pinch, grip and type without pushing them through skin or glass. Sampled people have nails of their own
- Collarbone, shoulder blade and arm move as one mechanism in poses, reaches, walks and chair transfers, with shrugs, loads on the hand and long reaches. Shoulders and armpits keep their form overhead, across the chest and under axial twist, in every build and in clothes. See [shoulders](docs/shoulder.md)
- Lips, cheeks, teeth, gums and a jointed tongue form speech sounds, blend with emotion and close on the teeth of each face
- Lip-sync: figures speak any language written in IPA, from the timings of common speech engines and aligners, from text, or from a recording. Lips close for every p, b and m whose time is known, and part and meet in one movement at the speed measured in people
- Eyes have adult size, a refracting cornea, a fibrous iris, a tear film and single lashes, and take less GPU time in portraits
- Pupils rest at 36% of the visible iris (4.1 mm), as in a lit room
- Blinks close, and lids slide on the eye without clipping through any mix of blink, squint, smile and gaze, at every level
- Brows sit level at rest, stay at LOD1 and move the forehead
- Offline renderers get glass, iris and tear layers through `mesh.userData.film`
- Soft shadow edges in the studio lights, without a weave of dots on skin
- Speech, gaze, gestures and ambient motion can share a figure through a channel mixer with smooth, seekable hand-over
- Raised brows read as intended, and a smile can last through speech
- People differ in [how they speak](docs/speech.md#manners): `speaking` sets jaw, lips, brows and tempo, and sampled people have it. Brows and blinks go along with the words
- Conversations: speakers gesture from stroke to stroke with varied hand shapes, their head and trunk move with the stress, and listeners shift, nod, blink and look away
- Smiles and laughs move the whole face, from the lids to the chin. A laugh has a target of its own, `expr_laugh`, and comes in bursts on the breath. See [smiles and laughs](docs/facial-expression.md#smiles-and-laughs)
- Standing figures sway like people on a force plate, rest on one hip, breathe visibly and hang their arms loosely
- `planStanding` and `planSitting` give each figure a way of its own [to stand](docs/life.md#ordinary-ways-to-stand) and [to sit](docs/life.md#ordinary-ways-to-sit): folded or clasped arms, a hand in a pocket or on the strap of a bag, hands in the lap or on the armrests
- Figures [walk on stairs, kerbs, slopes, cobbles and soft ground](docs/walking.md), with a hand on the rail if you like. They choose their footholds before the first step and start, or stop midway, without a jump
- A hand on a stair rail holds all the way down, pauses on loaded steps without pushing the elbow up, and opens and slides forward off the rail at the top
- Walks can vary from step to step. `createArrival` leads a walk into [a stance of its own](docs/life.md#arrive-and-stand), on slopes too. Hands holding a phone tremble slightly
- The same seed gives different idle motion than in 0.1.0
- Posing dressed figures is up to five times faster, and assembling them takes a quarter less time
- `prepareHuman` and `prepareChild` assemble a figure between frames, in steps of a few milliseconds, so a page goes on drawing. Sitting down takes a tenth less time per frame, and a dressed figure that stands and talks takes half the time
- `prepareClothes` gets clothes ready in workers while the figure stays usable: five dressed figures in about three seconds. `cloth.step(seconds, { seen: false })` runs cloth in before a figure appears
- 55 garments and shoes, 34 hairstyles and 79 accessories, up from 18 in all. Loose hair and clothes can swing
- The Oxford shirt is [sewn from a pattern](docs/wardrobe.md#the-shirt-sewn-for-the-body): cut to measure for each base, simulated on the body, and refitted for other builds and ages
- Four phones with working screens, and hands that hold, tap, type and film with them
- Earrings are fitted about three times as fast
- A misspelt name in a recipe, a pose or the options of a part stops with the names to choose from
- **Levels.** `level` replaces `quality` and `detail`: a name, or a budget in milliseconds that buys the best steps for every part of a figure. `figure.level` says what it bought, what it takes and what it left out.
- **Crowds.** `parametric-human/crowd` bakes any dressed figure, plugins included, into a light double with its own atlas and motion, and draws hundreds in a few draw calls. A closer level holds up to 900 pixels, and full figures take over from it at 700 without a jump. Hair, open jackets and the straps of bags keep a surface of their own, so they swing away from what they lie on. Everybody can turn the head to what they look at (`member.look`), alone or in a talk. A full figure needs nothing but the member it stands in for, blinks and looks about on its own, and draws only the triangles that its size on screen can show. `things` keeps a stick, pram or trolley moving with the person who uses it. Cloth and hair of a full figure keep swinging without a frozen frame: the cloth of a repeating clip is solved once and shown again, several figures take turns, and `createCrowd(people, { full })` says how many milliseconds a frame full figures may take together. `bakePerson(human, { cloth: true })` brings folds and swing along, so that somebody who walks up to the camera has no cloth to solve, and `crowd.update(…).loading` tells a loading screen what the graphics card still waits for
- Figures of one base share the targets of their skin in graphics memory. Each further figure takes about 90 MB less there and in the page, and draws faster
- Dressed child figures of about 2, 4, 7, 10 and 13 years for street scenes and for studies of reach and sightlines, with statures by age and region. They have the teeth of their age, load separately and are off by default. `samplePeople({ children: .15 })` draws them into a group
- Two people of any height walk hand in hand
- **Groups in conversation.** `planGroup` lets [two to eight people](docs/groups.md) stand and talk, on foot or in a wheelchair. They look at who speaks, make room for whoever comes, laugh together and take leave. `createGroupActor` draws a figure as one of them
- **Queues and corridors.** `planQueue` and `planPassing` let people [wait in line](docs/meeting.md), move up and pass each other without touching, with prams, wheelchairs, sticks, children and luggage. `parametric-human/props/luggage` has a trolley case and a travel pack
- **Offline rendering.** `parametric-human/export` and `scripts/studio/film.py` render any figure in Cycles, with strands, pores, woven yarns and refracting eyes.
- Film pictures keep the colour of lit skin and cloth: `film.py` uses the Khronos PBR Neutral view and white lamps
- `film.py --place` stands a figure in a panorama of measured light, with six places that come with Blender. A light meter sets exposure and white balance, clothes hang and crease as cloth, and the picture gets the softness, halation and grain of a lens and film
- Close-ups in `film.py`: canvas and twill thread by thread with loose fibres, stubble as single hairs whose roots show through the skin, and `--view detail` with the focus on any point
- Heads have a smooth outline at the default level.
- Groups of people with measured, correlated body dimensions, for 199 countries, by age and percentile, and bodies that have them
- `proportions` sizes each body segment, with clothes, shoes, hair and solvers following
- `face` shapes the face with 54 traits, and sampled people get faces, skin and hair of their own
- **Ages.** Any adult age from 18 to 95 (`age`, `ageing`): face, neck, hands, skin, hair and stance follow published measurements, with eight traits for how a person ages. See [Age](docs/ageing.md)
- Hair thins hair by hair, down to a ring round the sides and back. New style `shaved`, a shaved head with 0 to 3 mm of hair
- Hair loss from illness, chemotherapy and tight styles, with brows, lashes and beard, and regrowth
- Stubble, moustaches and beards through `facialHair` in a recipe
- Skulls have the measured width and length, and every sampled person their own (`skull_width`, `skull_length`)
- `asymmetry` makes the two sides of a figure differ, and sampled people have a little of it
- **Mobility aids.** Sticks, crutches, walkers, rollators, prams, wheelchairs, power chairs and mobility scooters from `parametric-human/props/aids`, each a plain record that also takes [an aid of your own](docs/aids.md). `npm run build:aids` builds detailed models of the chairs and scooters
- `strapIn(pushchair, rider)` buckles a child into the five-point harness of a pushchair. The straps lie on the clothes and follow the chest, and without a rider the harness lies on the empty seat
- Figures [walk with a stick, crutches or a walker](docs/walking-aids.md), [drive a wheelchair by its rims](docs/wheelchair.md), with speed that comes and goes with each push and rests on a long climb, and [push](docs/pushing.md) a wheelchair with a passenger, a pram or a rollator over slopes and kerbs
- Figures [drive power chairs and scooters](docs/driving.md) with the hands on the joystick or the tiller, along a route or to a goal that the solver finds a way to
- Passengers [ride in a bus, tram, metro, train or ferry](docs/passengers.md). They hold a pole, a rail or a strap, sway each in their own way and step before they fall, with a pram, a rollator or a seat on wheels too. `parametric-human/props/holds` has the pole, the rail and the strap
- Sampled people can come with a stick, a rollator, a wheelchair or a pram, as often as surveys count them
- `sitOnChair` seats a figure on a chair of any height with its feet on the floor
- [Meals](docs/dining.md): figures lift bread, fork, spoon and glass, close their lips behind each bite, chew it on one side and swallow. Every round differs a little. A roll loses the mouthful that was bitten off. A pose moves the jaw and the throat with `mouth`
- [Getting up and sitting down](docs/solvers.md#chair-transfers) are movements of their own. The feet come back under the knees and the trunk swings forward before the hips leave the seat; on the way down the hips land with some speed and the trunk gives. `armrestFront` closes the hands round the ends of the armrests, and `lean` sets how far the trunk comes forward
- Dressed, posed figures and their motion clips export as GLB, VRM 1.0, VRM animation, USDZ and BVH
- Exported clips carry the lids along with the gaze and through a blink
- `createSigner` [spells words](docs/signing.md) with the British, German and French manual alphabets, and signs that you describe. `prepareSpelling` and `prepareSigning` plan between frames
- `createTouch` [lays a hand](docs/touch.md) on a face, a coat or the other hand, and strokes along it. A palm laid on the cheek rests along the jaw, with the fingers beside glasses and the eyes free
- Hairstyles take `mirror: true`, and `createIdleLife` takes `habit` for a favourite leg
- Knit scarves and neckerchiefs lie over a full chest and climb a short neck
- Skin no longer shadows itself in rings under shadow-casting lights
- Hands no longer have black points round the wrist on NVIDIA graphics cards
- [Skin](docs/skin.md) folds with the expression, blushes and pales, and has pores, oil, down, freckles and moles through `recipe.skin`
- Veins that differ from person to person, on hands, arms and feet
- Birthmarks, scars, bruises, plasters and skin conditions, on every skin tone. Sampled people carry them as often as surveys find them, and people of a country the [scars of its vaccinations](docs/anthropometry.md#vaccination-scars)
- `skinHex` draws the nearest colour that measured faces have, and `human.skinHex` tells which. Light behind an ear shines red through it
- Exported figures keep their iris and pupil at every level, and GLB, VRM and USDZ files carry skin tone, freckles and moles in one colour map
- Hair lies on shoulders, collars, hoods, scarves, straps and packs, and parts round them
- Seams, nostrils and collars show no dark dots from a few metres away, and stubble stays an even shade there
- Hair is lit like fibres, and its roots are drawn on the scalp. At `live` it takes a third of the triangles
- Coily styles and locs blend the fine hairs of their outline into the background at LOD0
- Tied hair is combed from the hairline to the tie, with clean partings and closed over the ears
- `hairStrands` returns the hair of a posed figure as single strands for offline renderers

Breaking:

- The rig has 106 joints: shoulder blades and twist joints in the upper arms, joints that fold the crook of the elbow, metacarpals, half-rotation helpers and finger pads in the hands, a jaw and four tongue joints
- `upperarm.parent` is the new `scapula`. Look joints up by name
- `shoulderRhythm` and `armPlane` replace `scapulohumeralRhythm` and `rhythmFromDirection`. `SHOULDER_REST` and `SHOULDER_RAISED` replace `BONE_PIN`
- The `shoulder` sockets sit on the blade
- `gaze` and `eyes` aim the line of sight instead of the pupil’s axis, which stands 4.5° further towards the temple. Figures no longer seem slightly cross-eyed when they look into the camera
- `pupilSize` is the pupil’s share of the iris as seen through the cornea. For the earlier look multiply by 1.12
- `skinHex` is the colour of the skin itself. Values lighter than L* 60 are drawn darker, up to L* 72 for white
- `appearance.hairSample` is gone. Figures with card hair have an extra mesh and material, `Human_scalp`
- [`level`](docs/levels.md) replaces `quality` and `detail`. The builder's `--quality` only sizes the maps of a base

## 0.1.0

Initial release with two adult bases for Three.js, a Blender and MPFB builder, a shared 61-joint rig, two mesh levels and three quality presets.

- Fitted clothing, hair, accessories, facial expressions and gaze
- Reach, walking, opposed grips and force or torque estimates for rigid objects
- Breathing, soft tissue, attention and cloth simulation
- Runtime plugins and Blender build hooks
