# Changelog

## 0.2.0 (25 December 2026)

Bases are built anew for this version (`npm run build:bases`).

### People

- Groups with measured, correlated body dimensions for 199 countries, by age and percentile (`samplePeople`), and bodies that have them (`fitPerson`)
- Any adult age from 18 to 95 in face, neck, hands, skin, hair and stance (`age`, `ageing`)
- 54 face traits, `proportions` for each body segment, measured skulls, `asymmetry`
- Skin with pores, oil, down, freckles and moles that folds with the expression, blushes and pales. Veins, birthmarks, scars, bruises, plasters and skin conditions
- Dressed children of about 2, 4, 7, 10 and 13 years, loaded separately

### Faces and speech

- Adult-sized eyes with a refracting cornea, a fibrous iris, a tear film, single lashes, and lids that slide on the eye
- Lips, teeth, gums, cheeks and a jointed tongue form speech sounds on the teeth of each face
- Lip-sync in any language written in IPA, from speech engines, aligners, text or a recording. `speaking` sets a person's manner
- Smiles and laughs move the whole face
- Conversations with gestures, gaze, nods and listening
- Groups of two to eight who stand and talk, make room for whoever comes and take leave (`planGroup`)

### Hands

- Adult proportions, an opposing thumb, a folding palm, natural resting curls. Fingers stay apart in fists and grips
- Nails that can be painted, chipped, lengthened and shaped
- `createTouch` lays a hand on the face, a coat or the other hand
- Turning a key, opening a jar, pouring and writing
- Meals with bread, fork, spoon and glass: figures bite, chew and swallow
- Words spelled in the British, German and French manual alphabets, and signs that you describe (`createSigner`)
- Four phones with working screens, and hands that hold, tap, type and film with them

### Movement

- Collarbone, shoulder blade and arm move as one mechanism
- Ordinary ways to stand and sit (`planStanding`, `planSitting`), with folded arms, hands in pockets or on the lap, sway, breath and shifts of weight
- Getting up and sitting down with the weight of the body, and walks that settle into a stance (`createArrival`)
- Walking on stairs, kerbs, slopes, cobbles and soft ground, with a hand on the rail
- Sticks, crutches, walkers, rollators, prams, wheelchairs, power chairs and scooters: used, pushed and driven. An aid of your own is a plain record
- Passengers who stand and sit in a bus, tram, metro, train or ferry
- Queues, corridors and doorways where nobody touches (`planQueue`, `planPassing`). Two people walk hand in hand
- A channel mixer shares one figure between speech, gaze, gestures and idle motion

### Clothes and hair

- 55 garments and shoes, 34 hairstyles, 79 accessories
- Clothes fold where they are sat on and bent, and loose ones swing
- Hair has roots on the scalp, lies on shoulders, collars and straps, and thins hair by hair with age or illness
- Stubble, moustaches and beards (`facialHair`)

### Rendering

- `level` sets the detail of a figure by name, or by a budget in milliseconds. It replaces `quality` and `detail`
- Crowds: hundreds of dressed people in a few draw calls, and full figures take over near the camera (`parametric-human/crowd`)
- `film.py` renders any figure in Cycles with single hairs, pores, woven yarns and hanging cloth, in the studio or in a panorama of a real place
- `prepareHuman` and `prepareClothes` get figures ready while a page goes on drawing. Posing a dressed figure is up to five times faster

### Export

- Dressed figures and their motion as GLB, VRM 1.0, VRM animation, USDZ and BVH

### Interface

- The rig has 106 joints, up from 61, with shoulder blades, metacarpals, jaw and tongue. `upperarm` hangs on `scapula`
- `age` takes years, and `ageing` replaces the target `adult_age`
- `gaze` and `eyes` aim the line of sight, and `pupilSize` is the share of the iris as seen through the cornea
- `shoulderRhythm`, `armPlane`, `SHOULDER_REST` and `SHOULDER_RAISED` replace `scapulohumeralRhythm`, `rhythmFromDirection` and `BONE_PIN`
- `facialHair` is a field of the recipe instead of a plugin
- A misspelt name in a recipe, pose or option stops with the names to choose from

### Tests

- `npm test` checks the code in about a minute without built bases. `npm run test:changed` runs what an edit can break

## 0.1.0 (19 December 2026)

First version: two adult bases for Three.js, a Blender and MPFB builder, a 61-joint rig, two mesh levels and three quality presets.

- Fitted clothing, hair, accessories, facial expressions and gaze
- Reach, walking, opposed grips and force or torque estimates for rigid objects
- Breathing, soft tissue, attention and cloth simulation
- Runtime plugins and Blender build hooks
