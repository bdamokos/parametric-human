# Changelog

## Unreleased

Movement:

- Adults [run](docs/walking.md#running-on-the-level) on level ground: `planFootsteps` with `gait: 'auto'` speeds up from a stand through a walk into a run of up to 4.5 m/s and slows down to a stand again. Feet land on the heel, the middle or the ball (`strike`).
- [Solvers in a row](docs/motion-chain.md): `planChain` joins walking, sitting down, taking an object, getting up and walking on, on the same planted feet and with the object still in the hand. Tasks that want the same hand are settled by priority, a later start, the other hand, a step or a refusal with its reason (`parametric-human/solvers/chain`).
- Adults [open packets](docs/packets.md) with both hands, tear a stubborn corner with their teeth or peel a lid off a cup. The wrapper moves with the grips (`planPacketOpening`, `createPacketProp`).
- In a turn the inner foot opens first and the other one follows round it, so feet no longer point at each other. The hip over the free leg of somebody who stands at ease drops by 4 to 6°, and by 8° at most.
- [Groups](docs/groups.md) find a shape that fits their place, leave doors and ways free and stand as far apart as they like. Whoever sees a newcomer nods.
- Behind a [rollator](docs/pushing.md) the knee bends less and the steps are lower, most in frail people. The back is upright over grips that fit and stoops over low ones, and thumbs stay round the grips while the fingers brake.
- The lower foot of [crossed legs](docs/sitting.md) lies flat on the floor. All fingers of a hand bend over a thick shoulder, and a raised arm begins to turn without a jump.
- Jumps, balls, scooters and skirts on the floor follow the [gravity](docs/gravity.md) of the figure.
- Constrained [keyframe-to-keyframe transitions](docs/solvers.md#keyframe-transitions) with minimum-jerk easing, swing-twist joint limits, scheduled world/surface contact pins and capsule self-collision avoidance (`parametric-human/solvers/transition`).
- [Cyclical motion and secondary followers](docs/solvers.md#cyclical-motion-and-secondary-followers) with C² triple-pole parameter filtering, partition-invariant minimum-jerk waveforms, exact matrix-exponential damped springs for scalar, vector and quaternion channels, and breath-phase coupling (`parametric-human/solvers/cyclical`).
- Standardized [mouth aperture measurement and driving](docs/mouth.md#mouth-aperture-frame) for everyday eating, drinking, speech, wind instruments and dental exams on adults and clothed minors (`parametric-human/mouth/aperture`).
- Multi-body relative 6-DoF [site-frame docking](docs/solvers.md#site-frame-docking) across figures and props with priority weights, compliance, ROM limits and contact-distance offsets (`parametric-human/solvers/docking`).

Bodies and faces:

- [Shapes of the eyes](docs/anthropometry.md#eyes-and-lids) by name for adults (`face: { eyes: 'almond' }`). Skin of the upper lid folds down in front of the inner corner (`inner_fold`), hangs over the crease (`lid_hood`), or runs smooth to the lashes (`lid_crease: -1`). Tilt, wide open, deep and prominent eyes and a low root of the nose reach further. In sampled people these traits vary one by one.
- Eyeliner ends at the inner corner of the eye on both bases and leaves no marks beside the nose. The line of the upper lid stays off the lower one, and below the outer corner it fades out.
- [Bare knees](docs/body-fat.md) of adults round over in a deep bend, where calf and thigh press on each other and spread, and shorts lift with them.
- [Vitiligo](docs/skin.md#conditions) reaches the scalp of some people, and the hair that grows from a white patch is white in every style, at every level. Large marks keep their place and size from afar, and a crowd sees the margin that tight braids have pulled out.
- `raised_scar` for adults, a cut that [healed thick](docs/skin.md#marks-and-conditions). Keloids are lower and shine less like wet skin, burn scars have a net of soft cords, and the veins at the temple wind and fork.
- [Hairlines](docs/hair.md#hairline-and-partings) thin out hair by hair on every style, against the light as well and at both levels of detail. Clipped hair shows single strands, locs grow out of the skin around them, shaved hair and hair pulled back reach close to the ear, and a crop keeps its texture and brightness from further off.
- Beards run softly into the cheek, the sideburns and the ends of the moustache, and their first grey hairs come one by one.
- Sweat and rain darken skin and cloth the same, whichever comes first.
- Strands that a mesh brings for [offline pictures](docs/offline.md#add-detail-that-webgl-cant-draw) can be oval (`aspect`, `across`), in exported figures and `film.py`.

Clothes:

- Trousers and shorts [settle on the thighs](docs/wardrobe.md#fit-and-movement) of a sitter and dip between them, with the side seams and pockets turned forward round the hips and the waistband even and in sight. Long legs lie on the kneecap, also on the way up stairs, the hem of shorts stays on the thigh, also in a squat, and the hem of a T-shirt runs in a line above them.
- The collars of the polo, camp and western shirts and the shirt dress, and the folded neck of the turtleneck, follow the neck of whoever wears them.
- The armhole of shirts and bombers stays a round curve under a raised arm, and the rib collar of a bomber stands up beside the neck. The armpit of sewn coats goes up with the arm, with folds that run out from it.
- Pockets, lapels, zips and yokes of jackets lie on the cloth when somebody walks, reaches or gets up. A peacoat tucks its double breast in over the lap.
- A hijab covers the shoulders of an open coat.

Changes to existing calls:

- `definePlugin` defaults to `stages: ['adult']` (valid stages `'adult'`, `'child'`, `'baby'`) and fails closed on other stages before any hook runs; `defineFeature` defaults `applies` to `({ adult }) => adult`, so features opt into children and babies explicitly.
- Parts and solvers for adults know the stage of a figure by a mark that its copies keep, and refuse a figure without one. Liquids check it where they are put on somebody and where they are drawn.
- All of `parametric-human` takes 990 KB with gzip in place of 964 KB, and `parametric-human/core` 132 KB in place of 131 KB.

## 0.3.3

Everyday life:

- [Solvers in a row](docs/motion-chain.md): `planChain` joins walking, sitting down, taking an object, getting up and walking on, on the same planted feet and with the object still in the hand. Tasks that want the same hand are settled by priority, a later start, the other hand, a step or a refusal with its reason (`parametric-human/solvers/chain`).
- Adults [open packets](docs/packets.md) with both hands, tear a stubborn corner with their teeth or peel a lid off a cup. The wrapper moves with the grips (`planPacketOpening`, `createPacketProp`).
- People [lie](docs/lying.md) on their back, front or side, curl up or lean back in bed. Body, head and limbs settle on the mattress and the pillow, which give way (`planLying`).
- Adults [sit, kneel and squat on the floor](docs/floor-postures.md), get up from it over one knee and come down again, with a hand on the knee or the floor when age or strength asks for it (`parametric-human/solvers/floor-postures`).
- Legs [cross](docs/sitting.md) knee over knee or ankle over knee, with either leg on top (`planSitting`: `legs`, `cross`), over a lower foot that lies flat on the floor. People type, use a mouse and read at a desk (`planDeskWork`, `createDesk`) and slouch on a sofa (`planLounging`).
- [Doors](docs/doors.md) with a lever, knob or pull bar (`createDoor`), and people who walk up, push or pull them open and go through (`planDoor`).
- Two people [hug, dance in a closed hold or help each other up from a chair](docs/close-poses.md). The contact adapts to both bodies and what they wear (`planClosePose`). `prepareClosePose` plans it between frames, so that a page keeps drawing.
- People [yawn, cough, sneeze, stretch and rub their eyes](docs/gestures-physio.md) over any pose, standing or seated (`planGesture`).
- A look at the wristwatch, glasses off, on and pushed up, earbuds in, out and adjusted, hair tucked behind an ear. See [habits](docs/habits.md) (`planHabit`).
- Touch, press, brush or hold [twelve landmarks](docs/landmark-contact.md) of the face, chest, shoulder and other hand by name, over skin or clothes and beside glasses, with a report of how the hand lies (`createLandmarkContact`).
- Postures at a [toilet, a basin and a wall bowl](docs/fixtures.md), with the room they need, for layouts (`planFixture`).
- [Everyday props](docs/everyday.md) with hand grips: an insulated flask, a coffee cup, a laptop and a hardback notebook with a pen. Standing adults carry a [camera, yoga mat or shopping basket](docs/street.md).
- [Groups](docs/groups.md) find a shape that fits their place, leave doors and ways free and stand as far apart as they like. Whoever sees a newcomer nods.

Walking and movement:

- People who walk catch a trip, a slip or a shove: the next feet land where they hold the body, the arms fly out and come back in, and hips, trunk and pace answer each fright in their own way. People who wait on the way put the feet side by side and set off again (`planBalanceRecovery`, `parametric-human/solvers/recovery`). See [trips, slips, shoves and waits](docs/recovery.md).
- Standing passengers live through hard brakes and jolts: they catch the fall with a step or two, take the speed out with the arm on a pole, lose their hold if they must, look for it and take it again (`plan.releases`, `hold.held`; `letGo: false` refuses such a ride instead). A free arm flies out with the step and sinks back. The elbow follows one path through the whole ride. Between pushes they shift their weight, correct their balance, lift a free hand and look around, each in their own way. See [passengers](docs/passengers.md).
- `swivel` in the target of `solveHandChain` sets the elbow at an angle.
- Adults [run](docs/walking.md#running-on-the-level) on level ground: `planFootsteps` with `gait: 'auto'` speeds up from a stand through a walk into a run of up to 4.5 m/s and slows down to a stand again. Feet land on the heel, the middle or the ball (`strike`).
- The first step up a flight takes no higher a knee than the steps after it. Fingers close side by side round a [handrail](docs/solvers.md) that they hold at a slant.
- [Moods of walking](docs/walking.md#moods): `tired`, `hurried`, `cold`, `relaxed`, `confident` and `sad`, in any mixture and strength, together with age, balance and a weaker side. Walkers also [lean over a load](docs/walking.md#carrying) (`carrying`).
- In a turn the inner foot opens first and the other one follows round it, so feet no longer point at each other. The hip over the free leg of somebody who stands at ease drops by 4 to 6°, and by 8° at most.
- Behind a [rollator](docs/pushing.md) the knee bends less and the steps are lower, most in frail people. The back is upright over grips that fit and stoops over low ones, and thumbs stay round the grips while the fingers brake.
- [Uneven ground and athletic movement](docs/terrain-athletic.md) for adults: `createTerrainWalk` and `createTerrainStance` fit feet, knees and hips to any `sample(x, z)` surface, with heels that sink into sand and careful steps on ice. Overhand and underhand throws, catches with one or two hands, jumps, hops off a ledge, steps down and stretches.
- [Configurable gravity](docs/gravity.md) for adult walking, hair, garments, jewellery, tissue, loads, jumps, balls, scooters and skirts on the floor, with a free-float posture at zero gravity.
- [White cane](docs/solvers.md#white-cane-navigation) travel with `technique: 'constant-contact'`, checks of kerbs and tactile paving before a step, a folding cane, and roller, pencil and ball tips.
- [Waiting in line](docs/queue.md) with luggage (`parametric-human/solvers/queue`): a case on four casters that rolls along beside its owner (`spinnerCase`), a bag taken up and set down for a step, a deeper lean to look past the line, and a heel clipped by a foot or a case, with both people reacting (`planClip`).
- [Corridor passing](docs/corridor-passing.md) samples local traffic and clearance to steer, turn shoulders and shorten steps. The [motion composer](docs/motion-composer.md) combines a grounded walk with torso, gaze and hand goals.
- Breath, heartbeat, shoulders and the colour of the face [settle after effort](docs/life.md#getting-the-breath-back) at measured rates, with deep breaths in between (`planRecovery`, `sampleRecovery`).
- Constrained [keyframe-to-keyframe transitions](docs/solvers.md#keyframe-transitions) with minimum-jerk easing, swing-twist joint limits, scheduled world/surface contact pins and capsule self-collision avoidance (`parametric-human/solvers/transition`).
- [Cyclical motion and secondary followers](docs/solvers.md#cyclical-motion-and-secondary-followers) with C² triple-pole parameter filtering, partition-invariant minimum-jerk waveforms, exact matrix-exponential damped springs for scalar, vector and quaternion channels, and breath-phase coupling (`parametric-human/solvers/cyclical`).
- Standardized [mouth aperture measurement and driving](docs/mouth.md#mouth-aperture-frame) for everyday eating, drinking, speech, wind instruments and dental exams on adults and clothed minors (`parametric-human/mouth/aperture`).
- Multi-body relative 6-DoF [site-frame docking](docs/solvers.md#site-frame-docking) across figures and props with priority weights, compliance, ROM limits and contact-distance offsets (`parametric-human/solvers/docking`).

Clothes and accessories:

- [Legwear](docs/legwear.md) for adults: tights, stockings and leggings from 10 to 120 denier with elastic welts, sheerer where they stretch.
- [Open footwear](docs/open-footwear.md) on whole feet: sandals, slippers, flip-flops, mules, Mary Janes and slingbacks with straps that move, stepping in and out, and heels whose height you set.
- Shirts and knits with the [sleeves rolled or pushed up, tucked in, half tucked or out](docs/styling.md) (`sleeves`, `tuck`). Jackets, the peacoat, cardigan, hoodie and track top [hang open](docs/wardrobe.md#open-fronts) over the top beneath, or part of the way (`open`). Call `enableWardrobeStyling` first.
- After a call of [`enableSeatedFolds`](docs/wardrobe.md), trousers, skirts and dresses drape over crossed legs, and seated trousers fold across the groin, over the lap and behind the knee. An open coat can still [crumple over them](docs/sitting.md#crossed-legs). Shoes crease over the ball as the heel comes up, and foam soles give under the weight, after a call of `enableFootwearResponse`.
- The collars of the polo, camp and western shirts and the shirt dress, and the folded neck of the turtleneck, follow the neck of whoever wears them.
- The armhole of shirts and bombers stays a round curve under a raised arm, and the rib collar of a bomber stands up beside the neck. The armpit of sewn coats goes up with the arm, with folds that run out from it.
- Pockets, lapels, zips and yokes of jackets lie on the cloth when somebody walks, reaches or gets up. A peacoat tucks its double breast in over the lap.
- A hijab covers the shoulders of an open coat.
- [For a seated wearer](docs/wardrobe.md#dressing-for-a-seated-pose): `seated_trousers` with a raised back, longer legs and a thigh pocket within reach, and a `magnetic_shirt` with a shorter front and a concealed fastening (`registerAdaptive`).
- A draped or tucked `hijab` with an undercap that can be tinted, and a `turban` with adjustable fullness ([`registerHeadwraps`](docs/accessories.md#with-hair)).
- [Face masks, braces and an insulin pump](docs/orthotics.md) for adults (`parametric-human/accessories/orthotics`): surgical mask, FFP2/N95 respirator, ankle-foot orthosis, hinged knee brace, wrist splint and a pump with tubing. They fit any pose, face and build, over and under clothes.
- A crossbody or messenger bag hangs on either hip, with the strap over the other shoulder ([`side`](docs/accessories.md#options): `left` or `right`). The pouch of a crossbody bag moves round the hip as a knee rises, so that it stays clear of the thigh on stairs.
- [A zip hoodie and a belted coat](docs/wardrobe-variety.md), and [reading glasses, a knit bow tie and a claw clip](docs/variety-accessories.md), to register one by one.
- An arm raised overhead holds its shape better when it turns, and its sleeve keeps its width. The shoulders of jackets and coats follow it up. Fitted tops and zip jackets gather in the crook of a bent elbow like sewn sleeves. A seated shirt sleeve is round at the elbow. Folded hands lie on the sleeve in every reach.
- The waistband of seated trousers stays even, and their hems lie on the shoe without teeth.
- [Moving hair](docs/hair-physics.md) slides more smoothly over shoulders, raised collars, hoods and bag straps. Headphone bands and implant coils catch the lengths between guide particles.

Skin, faces and bodies:

- [Shapes of the eyes](docs/anthropometry.md#eyes-and-lids) by name for adults (`face: { eyes: 'almond' }`). Skin of the upper lid folds down in front of the inner corner (`inner_fold`), hangs over the crease (`lid_hood`), or runs smooth to the lashes (`lid_crease: -1`). Tilt, wide open, deep and prominent eyes and a low root of the nose reach further. In sampled people these traits vary one by one.
- Eyeliner ends at the inner corner of the eye on both bases and leaves no marks beside the nose. The line of the upper lid stays off the lower one, and below the outer corner it fades out.
- [Bare knees](docs/body-fat.md) of adults round over in a deep bend, where calf and thigh press on each other and spread, and shorts lift with them.
- [Vitiligo](docs/skin.md#conditions) reaches the scalp of some people, and the hair that grows from a white patch is white in every style, at every level. Large marks keep their place and size from afar, and a crowd sees the margin that tight braids have pulled out.
- `raised_scar` for adults, a cut that [healed thick](docs/skin.md#marks-and-conditions). Keloids are lower and shine less like wet skin, burn scars have a net of soft cords, and the veins at the temple wind and fork.
- [Hairlines](docs/hair.md#hairline-and-partings) thin out hair by hair on every style, against the light as well and at both levels of detail. Clipped hair shows single strands, locs grow out of the skin around them, shaved hair and hair pulled back reach close to the ear, and a crop keeps its texture and brightness from further off.
- Beards run softly into the cheek, the sideburns and the ends of the moustache, and their first grey hairs come one by one.
- Sweat and rain darken skin and cloth the same, whichever comes first.
- Strands that a mesh brings for [offline pictures](docs/offline.md#add-detail-that-webgl-cant-draw) can be oval (`aspect`, `across`), in exported figures and `film.py`.
- [Ageing](docs/ageing.md) goes on after 70: temples, eye sockets and cheeks hollow further, jowls, throat and neck bands hang lower, lines are cut deeper and the upper back rounds more. Older hands are thinner, and tendons, middle joints and the end of the ulna stand out. The smile fold of older faces runs on round the corner of the mouth. Short coils keep the head round as they thin.
- Bare [heels, soles, arches and ankles](docs/feet.md) of adults are drawn round from `live` up. With `parametric-human/solvers/foot-biomechanics` they [give way](docs/foot-biomechanics.md): the arch sinks under weight and rises when the toes bend back, heel, ball and toes press flat, and toes grip, lift and fan out. `raiseHeels` rolls a posed figure onto the balls of its feet.
- [Contact indentation](docs/contact-indent.md) flattens fingertip pads and palms under pressure, presses creases into skin and fitted cloth, and adds shear folds to the cheek or jaw (`createContactIndent`).
- Nail beds redden and pale under [the force of a finger](docs/hands.md) (`fingerForce`), on phones and on what a hand holds.
- [Skin](docs/skin.md): palms and soles of dark hands have the pigment of real ones, on the palm side alone, and patches of uneven tone keep the hue of the skin. Knuckles, elbows and knees have their tone and lines in the right place on figures that stoop or have other proportions. Highlights no longer change with distance. In offline renders light spreads further in fair skin than in dark skin.
- Teeth, gums and tongue shine once, at their film of saliva. [Upper lids](docs/anthropometry.md) differ a little between the eyes, and the wet line follows both. Polite smiles pull to one side as much as felt ones.

Hands and motion:

- The thumb turns until its pad faces the finger it pinches, in [handshapes](docs/hands.md#handshapes), letters and grips. The fingers of `M`, `N` and `T` fold over the thumb, and a fist closes further. Places on a digit gain the face `ball`, and handshapes the field `lie`.
- Hands stay alive while they hold a sign. The British letters B, H, S, V and W and the French F touch and change more cleanly.
- Old people can hold hands, loose fingers follow the [wrist](docs/hands.md), and a tapping finger draws its neighbours along.
- A deep breath moves belly and ribs alike, and the breath keeps its phase while `exertion` or `arousal` change over time.
- Adults stand with their hips slightly ahead of their ankles, the knee eases into flexion just before heel strike, and the soles of a seated person settle on the floor when the feet reach it.
- Eyes stay on their target through an idle turn of the head, laughing lids move without jumps, the head tips back as the jaw opens for food, and a pen slows down in the bends.
- All fingers of a hand bend over a thick shoulder, and a raised arm begins to turn without a jump.

Changes to existing calls:

- `definePlugin` defaults to `stages: ['adult']` (valid stages `'adult'`, `'child'`, `'baby'`) and fails closed on other stages before any hook runs; `defineFeature` defaults `applies` to `({ adult }) => adult`, so features opt into children and babies explicitly.
- Parts and solvers for adults know the stage of a figure by a mark that its copies keep, and refuse a figure without one. Liquids check it where they are put on somebody and where they are drawn.
- `crotchHeight` in the [measurements](docs/anthropometry.md#dimensions) is where an upward probe meets the surface of the trunk.
- `thumb.roll` of a hand goes up to 80°, in place of 55°.
- A bare adult has about 187,000 triangles at `live` and 290,000 from `preview` up, in place of 170,000 and 280,000. Shoes, socks and `crowd` stay as they were.
- All of `parametric-human` takes 990 KB with gzip in place of 940 KB, and `parametric-human/core` 132 KB in place of 127 KB. For that, a page gets sleeves that follow a raised arm, clothes that sit, cross their legs and hang open, better hands, round bare feet and knees, new shapes of the eyes, older hands and a choice of gravity.

## 0.3.2 (28 December 2026)

- [Workwear, uniforms and protective equipment](docs/workwear.md) for adults (`parametric-human/wardrobe/workwear`): safety vest, hard hat, bicycle helmet, safety glasses, work boots, lab coat, scrubs, aprons, tool belt and ID badge. They load only when a page imports them.
- Adults [drive a car and ride an e-scooter](docs/vehicles.md): getting in and out, steering, pedals, gears, a three-point belt over any body and clothes, kicks, bends and stops, with a car and a scooter to draw (`parametric-human/props/vehicle`, `solvers/driving`, `solvers/scooter`).
- [One gusty wind](docs/weather.md) for hair, coat tails, skirts, cords and scarves, and rain that soaks cloth, wets skin and hair and falls as drops (`createWeather`, `createWetLook`, `createRainfall`). Stick and compact umbrellas open and close (`createUmbrella`), and whoever stands or walks holds them over any hat or hair and leans them into the rain (`createUmbrellaHold`).
- [Two people together](docs/encounters.md) shake hands, pass something from one to the other, or walk as a sighted guide and the person who holds the arm (`planHandshake`, `planHandover`, `planGuiding`).
- [Dog walks, two-handed box lifts and cycling](docs/activities.md) with a leash, cardboard box and bicycle that follow the figure.
- [Adults crouch, kneel and pick things up from the floor](CONTRACT.md#everyday-movement), lean on walls and counters, walk with a white cane, and press buttons or tap cards at a reader, standing or from a manual wheelchair.
- [Liquids](docs/fluids.md) (`planFluid`, `createFluidMesh`): jets that break into drops, sprays, splashes, runs that follow the skin, and puddles, for water, juice, saliva, tears, mucus and blood, with events for sound and contact.
- [Bleeding](docs/fluids.md#bleeding) for first-aid training and film (`planBleeding`): arteries that spurt with the heart, veins, grazes and nosebleeds. Blood clots, dries and turns brown. [Bruises, grazes and cuts](docs/fluids.md#bruises-grazes-and-cuts-over-days) change by the day on every skin tone, and `cut` is a new skin mark. Liquids on a body, bleeding, injuries and reflexes are for adult figures.
- [Reflexes](docs/fluids.md#reflexes) (`parametric-human/physiology/reflexes`): spitting, drooling, coughing, sneezing, belching, vomiting and flatulence as poses, breath, sound events and liquid.
- People [get up from a seat and sit down](docs/solvers.md#who-gets-up) as their strength and the height of the seat ask: hands on the thighs or the armrests, a deeper lean, more time (`walker` in `planSitToStand`, and by age in `chairTransfer`). A `seed` gives somebody the same habits on every chair.
- Walkers rise and fall as much as measured, with a knee that stretches early in the step. Behind a pram, wheelchair or rollator the pelvis tips forward with the trunk, and on crutches or a walking frame the trunk turns less than in a free walk.
- People change footing during long waits. Groups greet newcomers, nod while they listen and close the ring after a farewell. People in a queue shift their weight and keep their hands clear of whoever stands next, and the line goes on when somebody finds no room in it. Walkers make room in narrow passages.
- A breadstick joins the foods, a drink pauses at the lips, hands turn a key by its bow, and the last twist begins to lift the lid of a jar.
- [Manual wheelchair strokes](docs/wheelchair.md) ease into a climb. [Passengers](docs/passengers.md) answer a moving vehicle with the head and trunk, and the carrycot of a parked pram rocks with the baby in it.
- [Crowd bakes](docs/crowd.md) can resume from saved people. Eyes get more of the atlas, and crossbody straps keep a surface of their own.
- Standing hands settle farther into a hoodie pocket or rest over a dress, thumbs leave the lap without a flick, and arms go round a wide skirt smoothly while somebody gets up.

Changes to existing calls:

- Children and teenagers refuse the skin marks `bruise` and `scrape`. A `plaster` stays.
- `planPropel` rolls at 1.07 m/s on level ground without a `speed`, where it took 0.9 m/s. Slopes keep 0.9 m/s.
- `promote` of a crowd refuses a figure whose hairstyle differs from the baked one.
- The npm package takes 5.5 MB in place of 10.2 MB. It no longer has the tests and the pictures of the docs.

## 0.3.1 (28 December 2026)

- [Photographic studio](docs/photo-studio.md) for Three.js (`parametric-human/studio`): five kinds of light that follow the camera, a seamless backdrop, and stills that refine themselves while nothing moves, with area shadows, light that spreads in the skin and light through ears and fingers.
- [Hats](docs/accessories.md#hats) with fabric and trim choices, fitted or slouchy beanies, reversible baseball caps and a ponytail through the back opening. Dressed children and teenagers can wear a hat with `headwear`.
- [Tongue gestures and contact](docs/mouth.md#gestures-and-treats) for adults, with a lollipop, waffle cone and fingertip movements.
- [Marks of contact](docs/skin.md#after-contact) that fade within the hour: sock cuffs, waistbands, shoulder straps and pillow creases. `skin.sebum` adds shine on the forehead, nose and chin, and `breathVapor` gives the place and direction of breath in the cold.
- [The year after a birth](docs/chest.md#after-birth) (`postpartum`) in the shape and stretch marks of an adult, and four feeding holds for a clothed adult (`nursingHold`) with an anchor for a swaddled bundle.
- Coils and ringlets taper into fine ends. Long hair sweeps back from the brow, clipped cuts and pixie fringes soften at the hairline, and crowd bobs keep a blunt hem.
- [Hair loss](docs/hair.md#hair-loss) progresses in place with a fixed seed. The part widens with age, short hairs return gradually after chemotherapy, and beards grey alongside scalp hair. Combed updos keep visible strands under rim light at the `preview` level.
- Rounded lips open in an oval, close gradually along the consonant before *p*, *b* and *m*, and keep an even colour out to the corners on dark skin. Cheeks fold more softly during a broad laugh.
- Listeners nod so that it shows, speakers vary the shapes of their hands, and the hand on the side of a target points to it.
- Walkers lean into climbs and can take or release a stair rail midway through a flight. Fingers relax as the hand clears the rail.
- Shorter riders in the standard manual wheelchair rest their soles on fitted footplate inserts.
- Trousers hang straight on a shin that leans or lies, as behind a walking, running, stumbling or kneeling person. They sagged through the calf and looked bent halfway down.
- T-shirts and raglan tops rest on the shoulder and fall straight from there. The backs of shirts, sweaters and jackets lie smoothly over the spine when somebody crouches, lifts, rides or leans forward.
- Seated skirts and dresses keep the same folds from one height of the knees to the next. Seated shorts hang free round the thigh, and the skin goes on further up inside them. Under a coat the front of trousers and skirts goes on up over the belly, which closes the gap one saw from the front on a low seat.
- Long sleeves clear the thickest part of the forearm on lean, muscular and heavy builds, polo collars sit closer to the neck, and jeans follow shorter legs.
- A belt goes over the hem of a top that ends on it, with its whole buckle. The loose ends of backpack straps lie on a round flank, and the collar of the oxford shirt clears a wide neck.
- On high shoulders, curtain bangs end on the shoulder and the chin bob is cut a little shorter.
- [Offline](docs/offline.md) pictures show watch hands and dial markings through the crystal.
- Skin with every layer on takes 11 vertex attributes, 13 varying vectors and 12 texture units in WebGL, down from 16, 15 and 14, and looks the same. Feature modules have a new step, [`seal`](docs/modules.md#write-a-feature).

## 0.3.0 (27 December 2026)

- [Load only what a page needs](docs/modules.md). `createAssembler` (`parametric-human/core`) puts figures together from the features and clothes that you import, in 127 KB with gzip where all of `parametric-human` takes 917 KB. Clothes, hair and accessories have one path per family, and `parametric-human/crowd/play` with `parametric-human/population/adults` draws a baked crowd in 39 KB. `assembleHuman` works as before.
- [Smaller bases](docs/pack.md): `npx parametric-human pack` writes copies with only the morph targets, clothes and image sizes that an app needs, and checks each against its source. The two adult bases go from 79.9 MB to 28.3 MB with no visible loss, and to 13.5 MB with WebP images of 1024 pixels.
- `loadHuman`, `loadChild` and `loadBaby` read meshopt geometry and WebP images with the `decoders` you give them. Figures assemble from bases without expression targets.
- Your own [features](docs/modules.md#write-a-feature) (`defineFeature`) can take care of recipe fields and shape the body before the skeleton is fitted. Plugins name the features they build on (`needs`).
- Paths for adults load no code of children and babies. [Teenagers](docs/children.md) from 13.5 years have `parametric-human/teenagers`, and prams and pushchairs `parametric-human/props/prams`.
- Fitting sampled people (`createFitter` in `parametric-human/population/fit`) and dressing them (`appearanceOf` in `population/appearance`) work with any assembler and library.

Changes to existing calls:

- The recipe of a child refuses `facialHair`, which had no effect before.
- `contract` has no `exports` any more. Read the list from `parametric-human/contract.json`.

## 0.2.7 (27 December 2026)

- Adults can have [teeth of their own](docs/mouth.md#teeth-of-ones-own) (`dentition`): 16 VITA shades, wear, crowding, gaps, over- and underbite, lost teeth, fillings and a bonded retainer. They can wear [braces](docs/mouth.md#braces) (`braces`): metal or ceramic brackets, coloured or steel ties, three wires, molar bands and elastics. The lips close over them.
- [Eyes that differ](docs/optics.md#eyes-that-differ) (`eyeConditions`): two eye colours or a sector of another, a squint, a drooping lid, a cataract, red eyes or dark circles.
- [Crying](docs/tears.md) (`crying`) fills the eyes, runs tears down the cheeks and reddens lids, nose and eyes, from the `tears` of a pose.
- [Ears](docs/ears.md) (`earShape`) with attached or long lobes, prominent ears, other rims and folds, and stretched lobes with tunnels and plugs.
- [Worn joints and calluses](docs/hands.md#worn-joints-and-calluses) (`handDetails`), and `nails` that are `bitten` or `broken`.
- [Baby hairs](docs/hair.md#baby-hairs) along the forehead and temples (`babyHairs`). `brows` takes `sweep` and `strays`.
- Plugins can shape the skin of one figure (`figure.reshape`, `figure.finer`), draw on it (`figure.skin.extend`) and turn one eye aside (`figure.squint`).
- Dressed people rest their lids as undressed ones do. A resting blink in `morphs` came out up to 1.6 mm too open under clothes.

## 0.2.6 (27 December 2026)

- [Cold](docs/cold.md) (`cold`): goose bumps on arms, thighs and shoulders, pale and dusky fingertips, nails, ears, nose and lips on every skin tone, and a shiver for any pose (`shiver`).
- [Varicose veins, spider veins and swollen feet and hands](docs/veins.md).
- [Glucose sensor with an overpatch, forearm cast](docs/medical.md) and [arm sling](docs/sling.md), with an arm that rests in the sling.
- [Makeup and lip care](docs/makeup.md) for adults (`makeup`): foundation, concealer, blush, bronzer, highlighter, lip tint, lipstick, gloss, eyeshadow, eyeliner, mascara and brow powder over living skin, chapped lips and balm, and what a long day leaves of it all.

## 0.2.5 (27 December 2026)

- Adults differ in [where they carry fat](docs/body-fat.md), from hips to belly at the same weight, in the form of their buttocks and in loose skin at the arms, belly and neck (`bodyFat`, `glutes`). With [`age`](docs/ageing.md) the buttocks sink from 35 on and the upper arms loosen from 45 on. Sampled people follow their age, sex and body mass, and clothes fit over it, standing and seated.
- [Bare feet](docs/feet.md) stand with every toe on the floor and have low or high arches, three orders of toes, bunions and swelling (`feet`). `toenails` adds plates with polish and wear. Shoes are cut on the shaped foot.
- `skin.cellulite` for adults, and clearer [stretch marks](docs/skin.md) in more places.
- Where clothes settle in every pose (`motion: 'settled'`, the default from the `live` level up), plain trousers and shorts hang from the fullest line of the seat and no longer follow every hollow below it.
- With `motion: 'joints'` a sitter rests on clothes as they lie, so trousers no longer reach into the seat.
- Whoever leans on a `backrest` (`planSitting`) touches it with the clothes over the shoulder blades and no longer sinks into it there.

## 0.2.4 (26 December 2026)

- [Sunburn, tan and peeling](docs/sunburn.md) (`sunburn`): what a dose of sun does to each phototype over days and weeks, with pale skin where clothes, a watch or sunglasses were, and dead skin that comes off in thin, curled sheets.

## 0.2.3 (26 December 2026)

- [Sweat and wet clothes](docs/sweat.md) (`sweating`): a film of water, beads and running drops on ten zones of the skin, on every skin tone. Wet patches spread from armpits, breastbone and spine, cling, and dry with a line of salt.
- Sweat, wet clothes and flush at any moment of hours of work and rest, from temperature, humidity and wind (`planSweating`).
- [Flush](docs/skin.md#blood) by region (`blood.regions`) and sunburn that spares the skin under a T-shirt (`blood.sunburn`).

## 0.2.2 (26 December 2026)

- [Body hair](docs/body-hair.md) on adults through `bodyHair`: chest, belly, back, shoulders, arms, hands, underarms, legs and feet, with fine down in between, as single hairs in one draw.
- `shaving` leaves stubble by the day, skipped spots, razor burn, ingrown hairs and small cuts on any skin tone.
- `growHair` puts hair of a plugin on the skin of an adult.
- [Facial hair](docs/facial-hair.md) fits both bases and can be thin or patchy, and `wisps` are a few long soft hairs.
- Sampled adults have body hair and shaving habits by sex, hormone, presentation, age and looks.
- Earrings, necklaces, chains for glasses and charms on bags hang by gravity in every pose and swing in motion. `hangs` does the same for a piece of your own. See [accessories](docs/accessories.md#what-hangs-loose).
- 13 piercings for the ears, face and navel of adults, with hardware that stays in the skin as it moves. `pierces` puts one anywhere on an adult figure.
- Tattoos for adults lie under the skin: six drawings or your own, with age and laser removal. See [skin](docs/skin.md#tattoos).
- `samplePeople` takes `piercings` and `tattoos` to give adults as many as surveys found.
- Long hair in motion rests on the body of a figure near term too.

## 0.2.1 (26 December 2026)

- Dressed teenager figures for ages 14 to 17 (`child_15_female.glb`, `child_15_male.glb`, `child_17_female.glb`, `child_17_male.glb`, `teenBases`, `childBase(age, sex)`), opt-in via `assembleChild` and `drawChild`/`samplePeople` with sex-specific Snyder (1977) proportions, NCD-RisC (2020) regional statures, and smooth adolescent gait.
- Dressed baby figure of 3 to 12 months (`baby.glb`, `parametric-human/babies`), opt-in, carried in an open-top pram, a sling or carrier, or an adult's arms. `samplePeople({ babies })` draws babies along with adults.
- Chest of adults on either base from flat to full (`chest`: size, droop, fullness, projection, spacing, splay, muscle). Age lowers it, `asymmetry.chest` makes one side larger, `samplePeople` draws it, and `human.chest` tells the volume and tracks the apex. See [chest](docs/chest.md).
- Adults have a [navel](docs/navel.md) that varies by person, build and age. Shape it with `navel` or set `navel: false` for a smooth belly.
- Adult figures support `pregnancy` from 0 to 40 weeks with adapted stance, gait, sitting, belly touch and [maternity wardrobe fitting](docs/wardrobe.md#over-a-pregnant-belly).
- Plugins paint pigment, blood, relief and gloss into the skin of adults with a `skin` hook, at a named place, a landmark or a frame of their own, with a shine that can change.
- `underlayer` supports the chest of an adult (`bralette`, `everyday`, `sports`, `binder`). The chest gives way to gravity when the figure leans or lies down, with the clothes over it, and `solveChestMotion` lets it swing in motion.
- Mastectomy, implants and flaps on either side of an adult's `chest`, and seven scars of operations. `samplePeople({ surgery: true })` draws them.
- Tops hang from the chest to the hem in one smooth fall, with fewer wrinkles over the stomach.
- Skin up close has scattered pores and short, tapering lines, and highlights spread evenly as the camera moves away.
- Exported skin is painted under the clothes too, so no unpainted edge shows at a bare waist.
- Every garment but shoes comes `cut: 'fitted'` or `'straight'` on either base.
- The collars of the camp shirt, polo, western shirt and shirt dress turn over in one even roll.
- How adults dress and age no longer has to follow their body: `presentation` (`feminine`, `masculine`, `neutral`) for people and `samplePeople`, and `hormone` (`estrogen`, `testosterone`) for people and in `ageing`.
- Plugins can ask for finer skin round any part of an adult (`refineEdges`).
- Builder extensions can add bones (`rig`) and append skin to the body (`body_mesh`); `verifyAsset` with `extensions: true` accepts extra bones and checks the parent of every core bone.
- Up to 16 separately marked parts of the skin per figure.

## 0.2.0 (25 December 2026)

Base files have a new format (`npm run build:bases`); GitHub can also build them in a fork, without Blender.

### People

- Adult groups with correlated measurements across 199 countries by age and percentile (`samplePeople`) and fitted bodies (`fitPerson`).
- Adult ageing from 18 to 95 in face, neck, hands, skin, hair and stance (`age`, `ageing`).
- 54 face traits, body segments (`proportions`), measured skulls and `asymmetry`.
- Skin with pores, oil, down, freckles and moles that folds with expressions, blushes and pales; veins, birthmarks, scars, bruises, plasters and skin conditions.
- Dressed children aged about 2, 4, 7, 10 and 13 from separate bases.

### Faces and speech

- Eyes have a refracting cornea, fibrous iris, tear film, individual lashes and lids that slide over the eyeball.
- Lips, teeth, gums, cheeks and a jointed tongue form speech sounds on each face's teeth.
- Lip-sync from timed speech-engine or aligner output, IPA in any language, plain text (English, French, Hungarian or Vietnamese) or recordings paired with their text or IPA, with speaker habits (`speaking`).
- Whole-face smiles and laughs.
- Conversations with gestures, gaze, nods and listening.
- Standing groups of two to eight who open space for newcomers and close ranks when someone leaves (`planGroup`).

### Hands

- An opposing thumb, a folding palm and a natural resting curve; fingers stay clear in fists and grips.
- Fingernails: custom length, shape, polish and chips.
- Touch a face, coat or the other hand (`createTouch`).
- Object tasks: turning a key in a key grip (thumb against the side of the index finger), opening jars, pouring and writing.
- Meals with bread, fork, spoon and glass: biting, chewing and swallowing.
- Finger-spelling in British, German and French manual alphabets, plus custom signs (`createSigner`).
- Four phones with live screens, plus holding, tapping, typing and filming.

### Movement

- Collarbone, shoulder blade and arm move as one mechanism.
- Standing and seated postures (folded arms, pockets, laps) with breathing, sway and weight shifts (`planStanding`, `planSitting`).
- Getting up from a seat and sitting down with weight moving over the feet, plus walks settling into a stance (`createArrival`).
- Walking on stairs, kerbs, slopes, cobbles and soft ground; a hand can follow the stair rail going up and down with a steady elbow, opening and sliding off at the top.
- Sticks, crutches, walkers, rollators, prams, wheelchairs, power chairs and scooters: used, pushed and driven. Custom aids are plain records.
- Standing and seated passengers in buses, trams, metros, trains and ferries.
- Collision-free queues, corridors and doorways (`planQueue`, `planPassing`), plus walking hand in hand.
- Channel mixer sharing one figure across speech, gaze, gestures and idle motion.

### Clothes and hair

- 55 garments and shoes, 34 hairstyles and 79 accessories.
- Clothes fold where seated or bent, coats and jackets lie over seated skirts, and loose garments swing.
- Oxford shirt sewn from a pattern: cut to measure for each base body, simulated on it and refitted to other builds and ages.
- Hair grows from scalp roots, lies over shoulders, collars and straps, and thins strand by strand with age or illness.
- Built-in stubble, moustaches and beards (`facialHair`).

### Rendering

- Detail by level name or millisecond frame budget (`level`).
- Hundreds of dressed people in a few WebGL draw calls (`parametric-human/crowd`), swapping to full detail nearby; hair and open jackets swing, and people bring what they push, sit in or lean on.
- Crowd doubles keep each hairstyle's colour and length and the shape of wheelchairs, prams and rollators, with turning wheels.
- Cycles renders with single hairs, pores, woven yarns and hanging cloth, in a studio or real panorama (`film.py`).
- Build figures and pre-solve garment folds across frames (`prepareHuman`, `prepareClothes`).

### Export

- GLB, VRM 1.0, VRM animation, USDZ and BVH with motion.

### Interface

- 106 joints, up from 61 (shoulder blades, metacarpals, jaw, tongue); `upperarm` hangs on `scapula`.
- `age` takes years from 18 to 95 instead of `young_adult`, `middle_age` and `older_adult`; `ageing` replaces `adult_age`.
- `level` replaces `quality` and `detail`: `low` is `crowd`, `standard` is `live`, `studio` is `preview`; `still` and `film` are new. Set single parts as `level: { name: 'preview', hair: 'solid' }`.
- `gaze` and `eyes` aim the line of sight; `pupilSize` is the pupil's share of the iris through the cornea.
- `shoulderRhythm`, `armPlane`, `SHOULDER_REST` and `SHOULDER_RAISED` replace `scapulohumeralRhythm`, `rhythmFromDirection` and `BONE_PIN`.
- `facialHair` is a recipe field (`facialHair: 'full_beard'`) instead of the `parametric-human/examples/facial-hair` plugin.
- Custom parts list the options a recipe may set (`options: ['color']`).
- Misspelt recipe settings, joint names and garment options fail with an error listing the valid names.

### Tests

- `npm test` checks the code in about three minutes on four cores, without bases; `npm run test:changed` runs affected tests.

## 0.1.0 (19 December 2026)

First version: two adult bases for Three.js, a Blender and MPFB builder, a 61-joint rig, two mesh levels and three quality presets.

- Fitted clothing, hair, accessories, facial expressions and gaze.
- Reach, walking, opposed grips and force or torque estimates for rigid objects.
- Breathing, soft tissue, attention and cloth simulation.
- Runtime plugins and Blender build hooks.
