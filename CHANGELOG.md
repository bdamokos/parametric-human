# Changelog

## 0.4.2 (2 January 2027)

Everyday life:

- Two hands [laid together](docs/touch.md#two-hands) as in prayer now cover each other, finger on finger and thumb beside thumb. The second one used to lie up to 4 cm lower, its thumb spread wide.
- A tall person bends forward behind a [shopping trolley](docs/pushing.md) and walks behind its bar, no longer with the bar at the belly.
- Somebody can [get off a bicycle that still rolls](docs/activities.md#get-off-while-the-bicycle-rolls): `planBikeMount({ ride, off: true, end: 'rolling' })` brakes with the far hand, brings the leg back over the rear wheel and walks the last steps beside it.
- The green packet lies inside the basket of a full [shopping trolley](docs/pushing.md). It stuck out at the back.
- Whoever holds a key lays the side of the index finger on its bow.
- In the [quad stretch](docs/terrain-athletic.md) the hand lies closer round the foot.

Clothes:

- The folds and the hem of a skirt fall straight down beside the upper thigh of somebody who sits with [crossed legs](docs/sitting.md). They used to roll up under it.
- The seat of trousers stays round in a long stride. A dark hollow showed beside the middle seam, on the side of the leg behind, and the back pockets slanted when a thigh came up.
- The pressed crease of trousers lies flat on the thighs of somebody who sits cross-legged.
- The front of an open coat is lit from the side it shows while its wearer gets up from the floor. Pale patches there looked like holes.
- A garment that a page [binds itself](docs/wardrobe.md) goes along with a raised arm in less time, and skin no longer ends beneath a cap sleeve in the armpit.
- A kilt, a sari, a kimono and an abaya [sit](docs/world-dress.md) as skirts do. The end of a sari hangs down behind somebody who kneels, and the feet of somebody on all fours or on one knee stay inside a long skirt.
- In a kilt, a kimono or an abaya, [`planSitting`](docs/sitting.md#crossed-legs) and `planLounging` refuse `ankle_over_knee` with a `RangeError`, as in other skirts, and `planLounging` takes `knee_over_knee` only after a call of `enableSeatedFolds()`.
- The wide sleeves of a kimono and an abaya fall from the shoulder and hang beside the arm, and the arm stays inside when it is folded. People who stand about in them fold their arms unasked.
- The turbans `dumalla` and `patiala` go over the tops of the ears, and the `dumalla` is a tall dome of thin layers. Its `trim` now dyes the cloth that shows at the brow.
- A hijab ends at the neckline of a wheelchair cape, and the sporran of a kilt keeps its shape on a lap.

Faces, hands and hair:

- [Breath before a phrase](docs/speech.md#breath) (`parametric-human/solvers/speech-breath`): speakers breathe in through parted lips before they talk and in longer pauses, and chest and belly sink as the words come.
- `human.mouth.opening` gives the gap that shows between the lips. It used to measure deeper between them, and gave up to twice as much for "ee" and "oo". Code that compares it with a fixed number may need a smaller one.
- The fingers of a hanging hand curl together instead of fanning out.
- Long hair on a [bed](docs/hair-physics.md#lying-down) no longer folds back on itself, and comes to rest in less than half the time.

Walking:

- The knee of a leg that leaves the ground goes on at the speed it had there. From the third step of a walk on it used to jump at every lift.

Speed:

- Movements of a hand near clothes are planned with fewer fittings of the cloth.
- When a worker that [solves cloth](docs/drape.md) fails, the console says so once and what to do. The page does the work itself, as before, only later: a bundler that changes the functions of the package can cause that.
- A page whose bundler cannot load the compiled loops keeps its own solvers. In some bundlers it stopped with an error.

## 0.4.1 (1 January 2027)

Everyday life:

- Tall and heavy people, and people in coats and long skirts, get [into a car](docs/vehicles.md) that has room for them. Tall people sit down first with the chin down, a driver leans back under the roof, and a coat or a skirt lies flat under them.
- [Buckles on shoes](docs/open-footwear.md) are in reach from an ordinary chair, with a bow in the hips and the knees apart.
- Somebody gets on [a high bed](docs/bed-transfer.md) and sits on it with hanging feet, and slides off to stand up.
- Where a bed, a chair or a car really doesn't suit a person, the message names what would: another height, the other way in, or another shoe.
- Somebody who crouches or kneels to pick up a bag leans the free hand on the thigh, and the bag hangs level from an almost straight arm on the way up.
- [Push off with a foot on the pedal](docs/activities.md#push-off-with-a-foot-on-the-pedal): `planBikeMount({ ride, start: 'rolling' })` pushes the bicycle along two or three times with the other foot, and the leg goes over while it rolls. With `age` and `seed` the person chooses: 30% of people up to 40 years get on like this, and 80% from 65 years.
- Whoever gets on or off a bicycle leads with a bent knee, and the foot passes closer over the saddle.
- At a stop the elbows of a cyclist point out a little, so that thick sleeves stay clear of the belly.
- A forearm that has turned as far as it goes waits there while the hand turns on, where the elbow can give way calmly. Before, it spun back through its whole range. A man of 1.87 m whom a pulled [door](docs/doors.md) with a lever refused can now open it.
- A [bag at the hip](docs/accessories.md) stays on its strap and against the body when its wearer kneels, squats, stoops, falls or gets up from the floor. A messenger bag lies along the back.
- Tall people push a [door](docs/doors.md) higher up on its plate. A man of 1.98 m was refused there before.
- Somebody who [sits down on a chair or gets up](docs/solvers.md#chair-transfers) has their weight on the sitting bones. Soft thighs give way at the front edge of the seat and slack trousers lie flat on it, where both held people up, older and heavier ones by up to 11 cm on a high chair. Hands that do not reach as far along the thighs rest nearer the hips.

Clothes:

- Crossing the legs of a dressed figure without [`enableSeatedFolds`](docs/wardrobe.md) logs a warning, once for each figure, that names the call. Without it clothes do not follow crossed legs.
- The hem of a T-shirt, polo, hoodie or sweater dips between the thighs of somebody who sits, where it used to hang straight across from one thigh to the other.
- With an ankle on the other knee, the back of a coat hangs over a tunic and does not roll up, and the tunic covers the raised thigh, also in shoes and on a high seat. Loose trousers no longer show below the hem of a blazer on older people who sit.
- The untucked `oxford_shirt` hangs on the hips over leggings, where its sides caught on the hands, and covers the drawstring of shorts and joggers.
- The edges of a seat no longer show through the long faces of a skirt or a coat that [falls over it](docs/sitting.md#skirts-and-coats-that-fall-over-the-seat), nor through a skirt at the front corner when the legs are crossed.
- Skirts in a [crowd](docs/crowd.md) keep their shape when somebody squats, kneels or sits: the folds catch the light as they lie, and the knees stay covered.
- Jeans and other tailored trousers keep their shape round the hips of somebody who stands with the feet wide apart or sits cross-legged.

Skin, faces and bodies:

- Somebody who sits with [`createMuscleTissue`](docs/muscle-tissue.md) and `seat` touches the seat. Before, a gap of 3 to 6 mm stayed under them.
- With [hair physics](docs/hair-physics.md), hair over the forehead keeps its roots in a walk. It slid up and down by up to 3 cm with every step.
- The long hair of somebody who [lies down](docs/hair-physics.md#lying-down) comes to rest on the pillow, the mattress or the floor (`ground` of `createHairPhysics`). It hung down through the bed. It lies there in broad locks and keeps its place while the figure breathes.
- Hair gets drawn right when a figure gets hair physics a second time, for example to lie down after a walk. Bare patches showed in the hair, because the shader kept the body in its former pose.
- People who laugh, smile broadly, are angry or close to tears still [look it while they speak](docs/speech.md): half of the smile and the laugh stays and the eyes stay narrow, the lip stays raised and the chin pushed up. Light smiles are as before.
- Children and teenagers round their lips in "oo" and "o", with a small dark opening in place of a slit full of teeth. The rows of their teeth nearly meet in *sh*, without a black band between them.

Walking and movement:

- The hands of a pregnant figure go round the hips as it gets up from a squat.
- The hips roll past the mark and back when a walk stops.
- Who sets off to the side or back [walks out of the turn](docs/walking.md#turning-round), eyes and head first, and old people turn in smaller steps.
- Plans for queues and groups leave room for the elbow of somebody who waits with a hand on the belly.

Speed:

- Putting a dressed adult together takes about a sixth less time in Node and in Chrome, and gives the same figure. The pictures of skin, eyes, hair, nails and cloth are made when they are first drawn or read, so the first drawing takes longer. From loading the page to the first picture Chrome needs about 5% less time.
- Dressing a figure takes less time: only the cloth that moves is checked at the shoulder, and only the skin near it is measured.
- Cloth [falls over a chair](docs/sitting.md#skirts-and-coats-that-fall-over-the-seat) in a worker while the figure is still being posed, so the way down to the seat is ready sooner.
- [`prepareHabit`](docs/habits.md) plans a habit between the frames of a page, which goes on meanwhile.
- Lying poses are planned three times as fast, and getting into and out of bed more than twice as fast.
- The plugin [`shadersAhead`](docs/three.md#the-first-picture) has the graphics driver compile the shaders of an adult while the figure is put together. The first picture is drawn in 1 to 1.5 seconds instead of 6 to 8, and is on the page 1 to 2 seconds sooner (`parametric-human/shaders-ahead`).
- A bag at the hip takes about half of the time per picture in a composed walk.
- [Habits](docs/habits.md) with glasses, bags and jackets are planned in up to a fifth less time, with the same movements.
- Clothes are solved in [compiled loops](docs/kernels.md) that a page loads when it first needs them. In Chrome, clothes settle on a chair or the floor in about 25 to 40 % less time and round a raised arm in about 30 % less. In Node it is about 17 to 27 % less. The shapes are the same to the last bit.
- There is nothing to set up. A page with a `script-src` policy needs `'wasm-unsafe-eval'` for the compiled loops, and with esbuild `kernels.wasm` has to lie next to the bundle. Without them clothes are solved in JavaScript as before. In esbuild, `splitting` keeps the 32 KB around the loops out of the first file.

## 0.4.0 (1 January 2027)

Bodies and faces:

- The fold of an adult's laugh fades out round the mouth, and the lower lip of an old man stays round as it gets thinner.
- A shoulder [keeps its flesh](docs/shoulder.md) when the arm of an adult rises overhead: a round cap, no hollow, and sleeves that follow. Recipes and poses need no change.
- In speech the edges of the two upper front teeth show in *f* and *v*, and the mouth opens less for "ee". The teeth show as a row in *s*, *z*, *sh*, *t* and *d*, also next to "oo" and "o", and lips and corners move no faster than those of people.
- A blink stays shut a little longer and ends softly, after half a second in all. Contentment takes 1.5 s to reach the face in place of 2.1 s.
- Nostrils lead up into the nose on both sides of a thin septum, and a septum ring goes through it.
- [Bare knees](docs/body-fat.md#deep-knee-bends) of adults fold like flesh in a deep bend and a squat: the kneecap stands out, and calf and thigh keep their volume where they press on each other. Shorts lift with them, and garments of your own and exported clips go along. Knees and elbows have a finer skin from the level `live` up, with round outlines.
- The skin of the forearm turns with the palm in adults, teenagers, children and babies, and sleeves turn with it.
- The wrist of an adult stays round when the hand bends, on a cup or a handrail.
- On the back, no foot points like a dancer's.

Clothes:

- Skirts, dresses and the tails of long coats can [fall over a chair](docs/sitting.md#skirts-and-coats-that-fall-over-the-seat) as they do on the floor, over crossed legs as well and on the way down to the seat (`createClothOver`, `prepareClothOver`, `parametric-human/solvers/cloth-over`).
- The same cloth falls [over anything made of boxes, rods and discs](docs/sitting.md#cloth-over-other-things): the back of a chair, a round stool, the edge of a desk (`solids`, `chairSolids`, `deskSolids`).
- Skirts and long coats go [over a bicycle](docs/activities.md#skirts-and-long-coats-on-a-bicycle) with their rider, while somebody pushes it, gets on, rides and gets off: over the saddle and on both sides of the top tube (`bikeMotion`, `parametric-human/solvers/bike-cloth`).
- [Postures on the floor](docs/floor-postures.md#clothes) can be planned between frames, in steps of less than half a second and with the cloth in a worker (`prepareFloorPosture`, `prepareFloorToStand`, `prepareStandToFloor`).

Changes to existing calls:

- Bases have format 4. Those of 0.3 are refused with a message that says what to do: [build them again](docs/moving-to-0.4.md), and pack them again if you pack. Recipes and poses stay as they are.
- Adults have [eight more joints](docs/moving-to-0.4.md#eight-more-joints), which carry the skin of the forearm and the wrist. They follow `lowerarm` and `hand` by themselves, so poses, clips and retargeting need no change. The socket at the wrist hangs on `lowerarm_twist_02`.
- `distributeForearmTwist` is gone, since the joints of the forearm turn by themselves.
- New bases have 746 more points on the face of an adult and 376 round the mouth of a child or baby. The file of an adult is 1 MB larger, that of a child 0.4 MB.
- A bare adult has about 203,000 triangles at `live` and 305,000 from `preview` up, 7,000 to 8,000 more than in 0.3.5. `crowd` stays as it was.
- A page that loads everything by default has 15 KB more code with gzip than in 0.3.6, the core 1.8 KB.
- Exported adults have two more morph targets, `raised_l` and `raised_r`, for the skin round a raised arm. `rigFigure` returns them also with `expressions: false`. [Clips](docs/exports.md) set them, and `writeVRMA` does in a VRM.
- Blender needs `node` on its `PATH` to [build an adult](docs/building.md). `--finer` chooses which parts of the face get more points.

## 0.3.6 (1 January 2027)

Everyday life:

- Planning a habit with two hands, such as headphones, a backpack or a coat, takes less time.
- In [idle life](docs/life.md) and in a line, the weight mostly goes off a leg and comes back, and only one time in five stays on the other. `restlessness` 0.5 now gives the rate measured in long standing.
- Crossed legs in a [supported lean](docs/solvers.md) stay clear of each other at a wall, a counter and a railing, in wide trousers and thick boots too.
- The second palm lands on a pushed [door](docs/doors.md) without turning on the spot.
- On a straight walk, a pulled [case](docs/luggage.md) stays clear of the heel in front of it.
- A tall person lowers the hand from a pulled [door](docs/doors.md) straight down, without a swing up past the shoulder.
- The wrist stays straight on the [lead](docs/activities.md) of a dog that pulls to the side or backwards.
- Somebody on [one knee at a shoelace](docs/floor-postures.md) has both hands on the bow of the front shoe.
- A deep [squat](docs/floor-postures.md) on raised heels has the weight over the balls of the feet, and the forearms rest on the knees instead of going through them.
- Doors that stick, close against a seal or stand in the wind: give the [moment that you have measured](docs/doors.md#a-door-that-you-have-measured) in N·m, and see what it takes at the handle (`planDoorForce`: `moment`).

Clothes and accessories:

- Closed shoes have round toes, and the saddle of the penny loafer goes down into its welt.
- Hiking boots and work boots [bend less over the ball of the foot](docs/wardrobe.md#fit-and-movement) than soft shoes, by 22° instead of 30° at the end of a step, and roll on over their tips.
- Long trousers [break at the same height](docs/wardrobe.md#fit-and-movement) over every closed shoe, with a shallow crease at `break: 'half'` and a fuller one at `'single'`.
- The band of an open cardigan runs on from the chest to the skirt without a gap.
- A long lab coat keeps its hem and its shoulder on somebody who leans on a counter with crossed ankles.
- The lowest buttons of a closed coat lie on the lap of somebody who sits, and the tails of an open coat no longer jump with the first step.
- The front of a sewn [Oxford shirt](docs/wardrobe.md) folds into the lap bit by bit when somebody leans forward or draws up the knees, without a jump. Its inside no longer shows, and the buttons stay on the cloth.
- Trousers and tops lie closer to the hips beside a pregnant belly.
- Leggings and tights cover the knee that somebody kneels on.
- Clothes fold over a lap and at a bent waist under `createMuscleTissue`, `createTissueMotion` and other solvers that press them, as they do without. No fold stays behind when the solver is taken off.
- In a [crowd](docs/crowd.md), an open coat shows its lining where one looks in past the front, instead of a gap.

Skin, faces and bodies:

- [`short`](docs/hair.md#short) is an ordinary haircut cut with scissors. The hair hides the skin down to the hairline, comes close behind the ears and ends unevenly at the nape. Before, its sides and nape thinned out like a fade. `fade` stays as it was. At the `live` level the nape of every short cut keeps its hair, where patches of skin showed under the back of the head.
- [Calves tense](docs/muscle-tissue.md) on tiptoe and as a heel leaves the floor, where they stayed flat, and thighs tense in a deep squat and on stairs, no longer in the leg that swings (`sampleMuscleTension`, `createMuscleTissue`).
- In British [finger-spelling](docs/signing.md), one hand goes round the other between letters such as L and F, not through it, and fingers no longer pass through each other between letters such as E and V.

Walking and movement:

- Walkers bring [both feet on to every step](docs/walking.md#both-feet-on-every-step) of a stair with `stairs: 'step-to'`, up and down.
- Somebody with a stick or with crutches of either kind takes [stairs and kerbs](docs/walking-aids.md#stairs) (`planAided`), with a weaker leg that bears a part or nothing, and with one crutch and a rail.
- From the back, most young people [get up](docs/get-up.md#which-way) by sitting up and rising out of a crouch. `way` chooses it or the way over the knees.
- In a [fall](docs/recovery.md) to a side, the arm catches the body and the head mostly stays off the floor.
- With a pregnancy, the front foot of somebody on [one knee](docs/floor-postures.md) stands further out and turned out, and [steps](docs/walking.md) are 1.4 cm wider in place of 3 cm, as measured.
- The [white cane](docs/solvers.md#walls-posts-and-rails) meets walls, posts, plinths and rails (`obstacle`): the tip stops there, the next sweep starts back from it, and the walker stops with the hips 40 to 70 cm before the thing, or nearer with `stopAtObstacle: .3`.

## 0.3.5 (1 January 2027)

Everyday life:

- [Habits](docs/habits.md) with two hands: fold glasses and put them in a pocket, take over-ear headphones off, on and round the neck, swing a backpack on and off and pull its straps tight, sling a bag across the body, and do a jacket up or undo it by zip or buttons.
- Thumbs hook in the waistband or the front pockets, as the standing rest `hooked` and as `thumb: 'hook'` in [`pockets`](docs/solvers.md).
- On a [sofa](docs/sitting.md), `arms` takes `pockets`, `hooked`, `behind_head` and `propped`, `legs` takes `knee_over_knee`, and the back is rounder.
- [Ride a bicycle](docs/activities.md#ride-through-a-bend-and-stop) out of the saddle, through a bend with the arm out before it, and to a stop with one foot down, and set off again (`planBikeRide`). The handlebar and front wheel of `createBicycle` turn.
- [Get on and off a bicycle](docs/activities.md#get-on-and-off-a-bicycle) (`planBikeMount`): the leg swings over the rear wheel, or steps through a low frame (`stepThrough: true` for the ride and `createBicycle`).
- [Push a bicycle](docs/activities.md#push-a-bicycle) on foot, straight on, round a bend and to a stand (`planBikeWalk`). Walk, getting on, ride, getting off and walk join in the same poses.
- A [calf stretch](docs/terrain-athletic.md), free or at a wall (`createStretch` with `kind: 'calf'`). The hand of a quad stretch closes round the ankle and that of a hamstring stretch over the toes, over any trousers and shoes.
- A hand on the belly of somebody who [lies on the back](docs/lying.md) rests on the clothes, and its fingers do not sink into them.
- The straps of a backpack go round the arms, not through them, while somebody [puts it on](docs/habits.md).
- Adults [tap a card, phone or watch on a ticket gate](docs/gates-and-screens.md) while they walk through, without a break in their stride, and [tap and swipe on the touchscreen](docs/gates-and-screens.md#touchscreens) of a ticket or cash machine, standing or from a wheelchair (`createGateTap`, `createScreenTouch`).
- [A dog that lunges](docs/activities.md#a-dog-that-lunges) pulls the arm straight and the shoulder with it. The person catches the pull with a step, looks at the dog and leans back (`createLeashWalk`).
- [A case on two wheels](docs/luggage.md) follows the hand, rocks on rough ground and swings its grip against the arm (`createCasePull`).
- [Heavy doors](docs/doors.md#heavy-doors) by the mass of the leaf and the size of the closer: the hand pushes down and forwards or pulls up and back, and the body leans into a push and hangs back from a pull on staggered feet (`planDoorForce`).
- Hands come to a [door](docs/doors.md) and leave it without fingers in the leaf.
- [A shopping trolley](docs/pushing.md#a-shopping-trolley) to push, with groceries (`createShoppingTrolley`), and [the stoop of tired people](docs/activities.md#tired-or-with-a-straight-back) who lift a box, with the load on the lower back (`planBoxLift`: `fatigue`).

Walking and movement:

- [Walk with a load](docs/carrying.md): a backpack, a bag on one shoulder or across the chest, a case or tote in one hand or in both and a box before the body each change the steps, the turn and tilt of the pelvis, the lean of the trunk, the shoulders and the swing of the arms, after published measurements. Hands close round handles and straps, and cases hang plumb and clear of the legs (`carriedLoad`, `planCarrying`, `createCarriedThing`). On stairs the elbow lifts the case over the treads, and people who [pass and queue](docs/meeting.md) walk under the bags they wear (`loads`).
- [Raised heels](docs/walking.md#raised-heels) shorten and flatten the steps and bend the knees that land on them, by the height of the shoes that are on (`heels`).
- A baby sits [astride a hip](docs/babies.md#in-the-arms) or in a [carrier on the back](docs/babies.md#in-a-carrier), and adults lean and step as people do with a child on the hip, on the chest or on the back (`style: 'hip'`, `place: 'back'`, `carriedLoad`).
- People who walk, run or stand [catch a trip, a slip or a shove](docs/recovery.md) from any side, on stairs, slopes and kerbs and with a load (`planBalanceRecovery`). One search finds where the next feet land, and hands go to a wall, a table or a rail close by (`obstacles`).
- What nobody could catch is told as a fall, with its place and speed (`error.fall`), and `planFall` shows it: the knees give, the hands go to the floor, the head turns aside, and the body comes down and lies still (`parametric-human/solvers/fall`). Who is thrown down in a vehicle is told that such falls are not covered.
- Somebody who has fallen or lies on the floor [gets up](docs/get-up.md): over a side, on the hands and knees, one foot ahead, a hand on that knee and to a stand, away from walls, at the pace of their age, and walks on from there (`planGetUp`, `evaluateGetUp`, `parametric-human/solvers/get-up`).
- Crouching, stooping and kneeling with a pregnancy: the feet stand wider, the knees go beside the belly and the trunk bends less. Before, both thighs went through the belly.
- A pregnant walker sways further from side to side, as measured, and no longer swings the legs further than without a pregnancy.
- The steps with which a standing passenger catches a hard brake are planned in less than half the time.

Clothes and accessories:

- [A sari, a kimono, an abaya, a kilt and a cape for wheelchair users](docs/world-dress.md) for adults, each to load on its own. Wide sleeves, the end of the sari and the cape hang loose and lie over the arms and the lap in every pose. The `turban` can be tied as a `dumalla`, `patiala` or `safa`, and the `easy_jacket` can close with magnets.
- Leggings and tights reach up behind the hem of a top. A strip of bare skin showed below `basic_top` and `long_sleeve`.
- The lower part of a `kurta` hangs out below a closed coat, a blazer or a peacoat for example.
- With `enableWardrobeStyling`, pocket flaps, button bands, zips and the front edges of open coats [keep their shape](docs/styling.md#flaps-bands-and-zips) over the folds of a bent waist or a lap.
- The two bands of a cardigan meet, the zip of a jacket runs in one line from chest to hem, and the collar of a lab coat stays on the neck of somebody who leans.
- Scarves, pins, glasses chains and splints lie on a lab coat, and it soaks in the rain.
- In a [crowd](docs/crowd.md), a bag over a lab coat or a vest follows it through every clip and hangs clear of the swinging arms, also with the cloth of the bake. The sleeve of a shirt stays hidden in that of a lab coat.
- Knee-high stockings end below the swelling of the knee, so that their band lies flat on a bent leg.
- Hoodies, sweaters, jackets and coats fold deep in the crook of a bent elbow and go round its point in a wide curve. Padded jackets slope smoothly from the shoulder into the sleeve.
- A backpack lies along the back, from the shoulder blades to the small of the back, and leans and bends with it.
- Closed shoes, all but the evening pump, [bend over the ball of the foot](docs/wardrobe.md#fit-and-movement), in a step and on somebody who kneels or squats on the toes: the sole rolls off the floor in an arc and the vamp stays full. So they do on the full figures of a crowd, in exported clips and where your own code only turns the joints. `enableFootwearResponse` adds creases and foam.
- [Sandals, mules and other open shoes](docs/open-footwear.md) bend at the ball, so that the front of the sole stays flat on the floor on tiptoe and at the end of a step.
- Open shoes also fit people who squat, kneel or sit. The knee stays on the floor and the sitter on the seat, and a shoe in the air goes along with its foot.
- Open shoes stand on [stairs, slopes and terrain](docs/open-footwear.md), and people in them sit down on a chair and rise from it without floating above the seat.
- Tights cover the roots of the toes when they bend back, and stay on the feet in open shoes when a knee bends far.
- Tights and leggings keep the skin covered at the waistband of somebody who sits, behind the knee after they get up, and under a skirt on one knee or on the floor.
- The elastic edges of stockings and leggings run straight across the leg, all round, also on a low seat, in a squat and on one knee.
- A tunic keeps loose trousers in at the hip that crossed legs raise.
- A short sleeve of the basic top ends on the upper arm at every length, and the forearm stays bare.
- With `createMuscleTissue` on, an arm can go up in a shirt or a jacket without an error, and the cloth folds at the shoulder as it does without the solver.
- A jacket that was done up stays so in the next poses and habits and when its wearer sits down, where it sprang open again. Planning the same jacket twice gives the same movement.
- The shoulders of a safety vest stay off the ears when the arms go up, its back stays whole, and its armholes keep a round edge when the arms are folded.
- A knit scarf lies on a coat in full rolls, as close as on other clothes, and stays clear of a jacket when the arms go up. The collar of a lab coat lies lower on top of the shoulders and round the nape without a kink, and its sleeves stay joined to its body when the arms go up.
- The tails of an open coat part at the vent on somebody who sits or kneels on the floor, and fall flat instead of standing up in points.
- The strap of a badge lies hidden under the collar of a lab coat, a ribbon collar lies on the neck instead of standing off it, and the strap of a backpack hangs straight at the hand that holds it.
- A messenger bag or a document bag hangs behind the hip during a walk, clear of the swinging hands, and a crossbody bag hangs in front without a jump.
- The ends of a scarf swing on the full figure that takes the place of a double in a [crowd](docs/crowd.md#walk-up-to-somebody).
- Under an open coat the shirt reaches up to the edges of the fronts when seen from the side. A dark strip of lining showed there.
- The hem of a top stays beneath a pregnant belly in a crouch or a kneel. Before, it came out through the front, inside out.

Skin, faces and bodies:

- Somebody who [kneels or squats on the toes](docs/floor-postures.md) has them flat on the floor.
- Bare feet with [foot biomechanics](docs/foot-biomechanics.md) have a smooth, round heel when it leaves the floor, and an update takes less than half the time.
- Long hair keeps an even tone when the head bows, turns or walks, without dark locks where the hair slides apart. It falls smoothly over the rim of a hood, a scarf and the straps of a bag, without hair physics as well. `long_straight` closes over the back of a coat collar, and a lock turns grey from its root to its tip alike.

Hands and motion:

- The thumb turns about the [two axes of its saddle joint](docs/hands.md#the-saddle-joint), from measured anatomy, so that its pad faces the finger in a pinch and no step is left over the wrist.
- Finger-spelling: fingertips meet at every point of a British B, D and Z, little fingers hook for an S, and the fingers of a W take turns. German K and T and French F, K and T show the reader both fingers and where they cross. A French K becomes an E in half the time ([letters for signers to check](docs/signing.md#letters-for-signers-to-check)).

Changes to existing calls:

- `planStanding` folds the arms and clasps the hands with the left one on top about as often as with the right, so the same seed can give the other one.
- `restlessness` also sets how often people in a [queue](docs/meeting.md) shift their hips. The default stays the same.
- `planLounging` gives other angles than before for the same seed, and refuses `belly` with `knee_over_knee`.
- Works with [releases 187 and 188 of Three.js](docs/three.md) and looks the same on both. If a later release lacks a line that a shader needs, the error names the part of the figure and the line.
- With `WebGPURenderer` the console says once that figures need `WebGLRenderer`. `measureDevice` and `createPhotoStudio` throw.
- A hand that [touches the body](docs/touch.md) takes 0.96 s to `leave` unless told otherwise, 0.06 s longer than before.
- `planBoxLift` with the same arguments walks and leans differently: the weight of the box now changes the walk, as in `planCarrying`.
- `planFootsteps` for a figure in high heels, such as pumps, is 6 to 7 % slower by default. `heels: 0` keeps the old pace.
- `thumb` angles of your own in `solveHandshape` put the tip of the thumb about 7 mm from where it was, unless `contacts` say what it touches: the thumb now turns in a [saddle joint](docs/hands.md#the-saddle-joint).
- `planBalanceRecovery` takes other steps for the same events than in 0.3.4.

## 0.3.4 (31 December 2026)

Everyday life:

- [Solvers in a row](docs/motion-chain.md): `planChain` joins walking, sitting down, taking an object, getting up and walking on, on the same planted feet and with the object still in the hand. Tasks that want the same hand are settled by priority, a later start, the other hand, a step or a refusal with its reason (`parametric-human/solvers/chain`).
- Adults [open packets](docs/packets.md) with both hands, tear a stubborn corner with their teeth or peel a lid off a cup. The wrapper moves with the grips (`planPacketOpening`, `createPacketProp`).
- Adults [unfold a napkin](docs/napkins.md) over their lap, wipe their mouth or hands, pull a tissue from a box, blow or wipe their nose and dab beneath an eye.
- People [lie](docs/lying.md) on their back, front or side, curl up or lean back in bed. Body, head and limbs settle on the mattress and the pillow, which give way (`planLying`).
- Adults [sit, kneel and squat on the floor](docs/floor-postures.md), get up from it over one knee and come down again, with a hand on the knee or the floor when age or strength asks for it (`parametric-human/solvers/floor-postures`). Skirts and long coats fall over the legs and the floor in the order they are worn, and hands rest on them.
- Adults [roll onto either side, sit up at the edge of a bed and stand](docs/bed-transfer.md), or get into bed from standing or sitting (`planBedTransfer`).
- Legs [cross](docs/sitting.md) knee over knee or ankle over knee, with either leg on top (`planSitting`: `legs`, `cross`), over a lower foot that lies flat on the floor. People type, use a mouse and read at a desk (`planDeskWork`, `createDesk`) and slouch on a sofa (`planLounging`).
- [Doors](docs/doors.md) with a lever, knob or pull bar (`createDoor`), and people who walk up, push or pull them open and go through (`planDoor`).
- Drivers [get in and out of a car](docs/vehicles.md) with bent knees, a hand on the wheel or the door frame and shoes clear of the door. The seat belt presses into shirts and coats and stays over the collarbone in a turn. A scooter rider bends the standing knee in the kick.
- Two people [hug, dance in a closed hold or help each other up from a chair](docs/close-poses.md). The contact adapts to both bodies and what they wear (`planClosePose`). `prepareClosePose` plans it between frames, so that a page keeps drawing.
- People [yawn, cough, sneeze, stretch and rub their eyes](docs/gestures-physio.md) over any pose, standing or seated (`planGesture`).
- A look at the wristwatch, glasses off, on and pushed up, earbuds in, out and adjusted, hair tucked behind an ear. See [habits](docs/habits.md) (`planHabit`).
- Touch, press, brush or hold [twelve landmarks](docs/landmark-contact.md) of the face, chest, shoulder and other hand by name, over skin or clothes and beside glasses, with a report of how the hand lies (`createLandmarkContact`).
- Postures at a [toilet, a basin and a wall bowl](docs/fixtures.md), with the room they need, for layouts (`planFixture`).
- [Everyday props](docs/everyday.md) with hand grips: an insulated flask, a coffee cup, a laptop and a hardback notebook with a pen. Standing adults carry a [camera, yoga mat or shopping basket](docs/street.md).
- [Groups](docs/groups.md) find a shape that fits their place, leave doors and ways free and stand as far apart as they like. Whoever sees a newcomer nods.
- [Walk up to somebody in a crowd](docs/crowd.md#walk-up-to-somebody) without a stall: a full figure works out its cloth behind its double, in steps of a few milliseconds. `crowd.update` counts the figures that still do so (`preparing`), and lab coats and aprons follow the clothes below them in every moment of a clip.
- In a [crowd](docs/crowd.md), coats open below the last button in a stride, the clothes below show between the fronts of an open coat, a loose shirt under an open coat stays free of dark patches, the cuff of a crutch lies over the sleeve, and eyes are shaded by their lids as they are on the full figure.

Walking and movement:

- People who walk catch a trip, a slip or a shove: the next feet land where they hold the body, the arms fly out and come back in, and hips, trunk and pace answer each fright in their own way. People who wait on the way put the feet side by side and set off again (`planBalanceRecovery`, `parametric-human/solvers/recovery`). See [trips, slips, shoves and waits](docs/recovery.md).
- [Pedestrian missteps and wheeled-suitcase heel clips](docs/misstep.md) (`parametric-human/solvers/misstep`): mid-stride heel-clip reactions (`heel_clip`), trodden toes with a foot snatched up and a moment on one leg (`toe_tread`), swing-foot toe catches over a curb or lip (`toe_catch`), and rolling-suitcase heel clips with bag wobble, pulling-arm tug, side-step clearance and glance back (`suitcase_clip`), plus companion trailing-person reactions.
- Standing passengers live through hard brakes and jolts: they catch the fall with a step or two, take the speed out with the arm on a pole, lose their hold if they must, look for it and take it again (`plan.releases`, `hold.held`; `letGo: false` refuses such a ride instead). A free arm flies out with the step and sinks back. The elbow follows one path through the whole ride. Between pushes they shift their weight, correct their balance, lift a free hand and look around, each in their own way. See [passengers](docs/passengers.md).
- [Smaller entries](docs/solvers.md) for hand reach, whole-body reach, footsteps, grips, loads and rigid motion (`parametric-human/solvers/hand-ik`, `whole-body-ik`, `footstep`, `grip`, `load`, `rigid-motion`). `grip`, `load` and `rigid-motion` need no Three.js, so they run in a Web Worker without an import map.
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

- [Legwear](docs/legwear.md) for adults: tights, stockings and leggings from 10 to 120 denier with elastic welts, sheerer where they stretch. The knit stays over the skin of somebody who sits, at the waistband, behind the knee and at the band below it.
- Shorts, trousers and jeans lie over tights and leggings, also on a chair, cross-legged and on one knee.
- Knees are smooth again on somebody who gets up from crossed legs.
- The nipples of an adult can show a little [through a thin top](docs/chest.md#through-a-thin-top), more in the cold and not through a lined underlayer (`chest.print`, 0 unless set).
- [Open footwear](docs/open-footwear.md) on whole feet: sandals, slippers, flip-flops, mules, Mary Janes and slingbacks with straps that move, stepping in and out, and heels whose height you set.
- Shirts and knits with the [sleeves rolled or pushed up, tucked in, half tucked or out](docs/styling.md) (`sleeves`, `tuck`). Jackets, the peacoat, cardigan, hoodie and track top [hang open](docs/wardrobe.md#open-fronts) over the top beneath, or part of the way (`open`). Call `enableWardrobeStyling` first.
- After a call of [`enableSeatedFolds`](docs/wardrobe.md), trousers, skirts and dresses drape over [crossed legs](docs/sitting.md#crossed-legs) with a coat on top, and seated trousers fold across the groin, over the lap and behind the knee. After a call of `enableFootwearResponse`, shoes crease over the ball as the heel comes up, each material in its own folds, with toe caps that stay firm, and foam soles give under the weight.
- Clothes look [worn in](docs/styling.md#wear-creasing) with `wear`: lasting creases at the elbows, behind the knees, across the lap and in the gathers of waistbands and cuffs, deeper in linen and cotton than in wool. `oxford_shirt`, `western_shirt`, `denim_jacket` and `field_jacket` take a [turned-up collar and open cuffs](docs/styling.md#collar-and-cuff) (`collar`, `cuff`), and the polo the collar. Both jackets can roll their sleeves, and `bomber_jacket` can push them up.
- The collars of the polo, camp and western shirts and the shirt dress, and the folded neck of the turtleneck, follow the neck of whoever wears them.
- The neckline of `basic_top` and `long_sleeve` lies at the base of the neck like that of a T-shirt, also when the head bows.
- The armhole of shirts and bombers stays a round curve under a raised arm, and the rib collar of a bomber stands up beside the neck. The armpit of sewn coats goes up with the arm, with folds that run out from it.
- Pockets, lapels, zips and yokes of jackets lie on the cloth when somebody walks, reaches or gets up. A peacoat tucks its double breast in over the lap. Fingers in a trouser pocket stay under the cloth when the leg turns out.
- The front of a coat hangs between the thighs in a deep squat instead of lying across the chest.
- Coats, hoodies and skirts keep their shape however long somebody walks. Folds no longer add up from frame to frame.
- A lab coat stays on both shoulders of somebody who stands with the weight on one leg, crosses the arms or clasps the hands.
- [For a seated wearer](docs/wardrobe.md#dressing-for-a-seated-pose): `seated_trousers` with a raised back, longer legs and a thigh pocket within reach, and a `magnetic_shirt` with a shorter front and a concealed fastening (`registerAdaptive`).
- A draped or tucked `hijab`, which covers the shoulders of an open coat, with an undercap that can be tinted, and a `turban` with adjustable fullness ([`registerHeadwraps`](docs/accessories.md#with-hair)).
- An ankle-length `thobe`, a knee-length `kurta` and tapered `shalwar` for adults ([`registerCultural`](docs/wardrobe.md#robe-tunic-and-shalwar)), and two caps to go with them or with anything else: a knitted or velvet `kippah` and an embroidered `kufi` (`registerHeadwraps`).
- An `easy_jacket` for [getting dressed in a chair](docs/wardrobe.md#dressing-for-a-seated-pose): two zips from hem to collar let the whole front come away, with loops to pull them and a hem that ends above the lap (`registerAdaptive`).
- A crossbody or messenger bag hangs on either hip, with the strap over the other shoulder ([`side`](docs/accessories.md#options): `left` or `right`). The pouch of a crossbody bag moves round the hip as a knee rises, so that it stays clear of the thigh on stairs. Bags and their straps lie on a lab coat, safety vest, apron or tool belt, whichever is named first.
- [Face masks, braces, an insulin pump and an ostomy pouch](docs/orthotics.md) for adults (`parametric-human/accessories/orthotics`): surgical mask, FFP2/N95 respirator, ankle-foot orthosis, hinged knee brace, wrist splint, a pump with tubing and an ostomy pouch, closed or drainable, on either side and from empty to full. They fit any pose, face and build, over and under clothes.
- [A zip hoodie and a belted coat](docs/wardrobe-variety.md), and [reading glasses, a knit bow tie and a claw clip](docs/variety-accessories.md), to register one by one.
- Skirts and dresses [fall from the knee of a lifted leg](docs/drape.md#animate-fitted-clothing), in a walk, in a run and on one leg, and go from one leg to the other evenly.
- Trousers and shorts [settle on the thighs](docs/wardrobe.md#fit-and-movement) of a sitter and dip between them, with the side seams and pockets turned forward round the hips and the waistband even and in sight. Long legs lie on the kneecap, also on the way up stairs, and their hems on the shoe without teeth. The hem of shorts stays on the thigh, also in a squat, and the hem of a T-shirt runs in a line above them.
- An arm raised overhead holds its shape better when it turns, and its sleeve keeps its width. The shoulders of jackets and coats follow it up. Fitted tops and zip jackets gather in the crook of a bent elbow like sewn sleeves. A seated shirt sleeve is round at the elbow. A cuff rests above a bracelet as it does above a watch. Folded hands lie on the sleeve in every reach.
- [Dyed hair](docs/hair.md#dyed-hair) on every style (`hair.dye`): highlights, balayage, ombre, stripes, two halves, an under layer, grown-out roots and washed-out colours. `samplePeople` takes `dyedHair`.
- `short`, `textured_crop`, `side_part` and `buzz` taper into the nape. They ended level with the middle of the ear, above a band of bare skin.
- [Moving hair](docs/hair-physics.md) slides more smoothly over shoulders, raised collars, hoods and bag straps. Headphone bands and implant coils catch the lengths between guide particles.
- Long hair lies over the collar and the back of [workwear](docs/workwear.md#long-hair-over-workwear): lab coats, safety vests, aprons and lanyards.
- The cables of the cable sweater and the zip of the track top run on whole to the hem on the female base.
- The safety vest keeps its neckline and armholes in shape on somebody who stands with the weight on one leg, and the straps of the bib apron stay on the shoulders when the arms are folded.

Skin, faces and bodies:

- Adults have a fold at the [groin](docs/body-fat.md#groin-and-inner-thighs) and inner thighs that follow the build: a gap on a lean body, thighs that touch on a heavy one. Heavy bodies walk with their feet further apart.
- [Shapes of the eyes](docs/anthropometry.md#eyes-and-lids) by name for adults (`face: { eyes: 'almond' }`). Skin of the upper lid folds down in front of the inner corner (`inner_fold`), hangs over the crease (`lid_hood`), or runs smooth to the lashes (`lid_crease: -1`). Tilt, wide open, deep and prominent eyes and a low root of the nose reach further. In sampled people these traits vary one by one.
- Adults get [crow's feet](docs/skin.md) in a felt smile or squint, folds over the whole forehead when the brows rise, and dimples on a tensed chin.
- A blush or flush takes the tint of the skin: red on fair skin, warm brown on brown skin.
- Eyeliner ends at the inner corner of the eye on both bases and leaves no marks beside the nose. The line of the upper lid stays off the lower one, and below the outer corner it fades out.
- [Bare knees](docs/body-fat.md) of adults round over in a deep bend, where calf and thigh press on each other and spread, and shorts lift with them.
- [Vitiligo](docs/skin.md#conditions) reaches the scalp of some people, and the hair that grows from a white patch is white in every style, at every level. Large marks keep their place and size from afar, and a crowd sees the margin that tight braids have pulled out.
- `raised_scar` for adults, a cut that [healed thick](docs/skin.md#marks-and-conditions). Keloids are lower and shine less like wet skin, burn scars have a net of soft cords, and the veins at the temple wind and fork.
- [Hairlines](docs/hair.md#hairline-and-partings) thin out hair by hair on every style, against the light as well and at both levels of detail. Clipped hair shows single strands, locs grow out of the skin around them, shaved hair and hair pulled back reach close to the ear, and a crop keeps its texture and brightness from further off.
- `curly_bob` and `long_curls` hang in rounder ringlets, with one curl on each side of the face. The fringe of `wavy_bob` covers the forehead without gaps, `long_layers` has even roots along the part, and hair in a low tie starts in fine strands at the temples and over the ears.
- Beards run softly into the cheek, the sideburns and the ends of the moustache, and their first grey hairs come one by one.
- Sweat and rain darken skin and cloth the same, whichever comes first. Drops and trails stay clear on dark skin.
- Adults have rounder ear lobes and nostrils that darken inside. The tip of the tongue lies on the lip it touches.
- Strands that a mesh brings for [offline pictures](docs/offline.md#add-detail-that-webgl-cant-draw) can be oval (`aspect`, `across`), in exported figures and `film.py`.
- [Ageing](docs/ageing.md) goes on after 70: temples, eye sockets and cheeks hollow further, jowls, throat and neck bands hang lower, lines are cut deeper and the upper back rounds more. Older hands are thinner, and tendons, middle joints and the end of the ulna stand out. The smile fold of older faces runs on round the corner of the mouth. Short coils keep the head round as they thin.
- Bare [heels, soles, arches and ankles](docs/feet.md) of adults are drawn round from `live` up. With `parametric-human/solvers/foot-biomechanics` they [give way](docs/foot-biomechanics.md): the arch sinks under weight and rises when the toes bend back, heel, ball and toes press flat, and toes grip, lift and fan out. `raiseHeels` rolls a posed figure onto the balls of its feet.
- With the foot solver on, the toes keep moving after the figure sits down or squats, and drawing the face no longer stops with an error once the solver is disposed.
- The big toe bends back in a round fold, the hem of jeans clears a raised bare heel, and [open shoes](docs/open-footwear.md) hold back the toes that they cover.
- [Muscles and soft tissue](docs/muscle-tissue.md) of adults (`createMuscleTissue`): the forearm twists evenly from elbow to wrist, muscles of arm, shoulder, neck and leg swell as they tense, and thighs flatten and spread on a seat.
- [Contact indentation](docs/contact-indent.md) flattens fingertip pads and palms under pressure, presses creases into skin and fitted cloth, and adds shear folds to the cheek or jaw (`createContactIndent`).
- Nail beds redden and pale under [the force of a finger](docs/hands.md) (`fingerForce`), on phones and on what a hand holds.
- [Skin](docs/skin.md): palms and soles of dark hands have the pigment of real ones, on the palm side alone, and patches of uneven tone keep the hue of the skin. Knuckles, elbows and knees have their tone and lines in the right place on figures that stoop or have other proportions. Highlights no longer change with distance. In offline renders light spreads further in fair skin than in dark skin.
- Teeth, gums and tongue shine once, at their film of saliva. [Upper lids](docs/anthropometry.md) differ a little between the eyes, and the wet line follows both. Polite smiles pull to one side as much as felt ones.

Hands and motion:

- [Fingertips](docs/hands.md#skin) are round from every side from `live` up, and the pads of a pinch lie flat on each other. The ridges of the pads run on round the end of the finger. The back of a fist runs up to the knuckles without an edge. On the adult bases the ball of the thumb moves in one curve from the wrist to the web, without a shelf or a fold, and the root of a closed index finger shows no slits. The skin of the palm and of the back of the hand meets in one colour. In `flat` and `open` the thumb lies a little wider, so its web has no slit there either.
- The thumb turns until its pad faces the finger it pinches, in [handshapes](docs/hands.md#handshapes), letters and grips. The fingers of `M`, `N` and `T` fold over the thumb, and in a `T` its end shows between index and middle finger. A fist closes further. Places on a digit gain the face `ball`, and handshapes the field `lie`.
- Hands stay alive while they hold a sign. The British letters B, H, S, V and W and the French F touch and change more cleanly.
- The hands of somebody who sits lie on the lap of a robe, a tunic, a long coat or an apron, where they went through the cloth between the thighs. In these clothes the same `seed` can give another way to sit.
- Old people can hold hands, loose fingers follow the [wrist](docs/hands.md), and a tapping finger draws its neighbours along.
- A deep breath moves belly and ribs alike, and the breath keeps its phase while `exertion` or `arousal` change over time.
- Adults stand with their hips slightly ahead of their ankles, the knee eases into flexion just before heel strike, and the soles of a seated person settle on the floor when the feet reach it.
- Eyes stay on their target through an idle turn of the head, laughing lids move without jumps, the head tips back as the jaw opens for food, and a pen slows down in the bends.
- All fingers of a hand bend over a thick shoulder, and a raised arm begins to turn without a jump.

Changes to existing calls:

- [Build the adult bases](docs/building.md) again: the ball of the thumb, the colours of the palm and toes that stay clear of each other are part of them.
- `present()` of a [refined still](docs/photo-studio.md#without-the-studio) always shows the best picture so far. A finished picture stays until the next size has caught up, within `budget`, so where memory is short the last size is a little smaller.
- `definePlugin` defaults to `stages: ['adult']` (valid stages `'adult'`, `'child'`, `'baby'`) and fails closed on other stages before any hook runs; `defineFeature` defaults `applies` to `({ adult }) => adult`, so features opt into children and babies explicitly.
- Parts and solvers for adults know the stage of a figure by a mark that its copies keep, and refuse a figure without one. Liquids check it where they are put on somebody and where they are drawn.
- `crotchHeight` in the [measurements](docs/anthropometry.md#dimensions) is where an upward probe meets the surface of the trunk.
- `thumb.roll` of a hand goes up to 80°, in place of 55°.
- A hand cannot go into a pocket beneath a `lab_coat` or an apron any more, where it went through the cloth. `createPocketHands` and `planHandUse` throw a `RangeError` that names the garment.
- A bare adult has about 187,000 triangles at `live` and 290,000 from `preview` up, in place of 170,000 and 280,000. Shoes, socks and `crowd` stay as they were.
- All of `parametric-human` takes 1,020 KB with gzip in place of 940 KB, and `parametric-human/core` 134 KB in place of 127 KB. For that, a page gets sleeves that follow a raised arm, clothes that sit, cross their legs and hang open, better hands, round bare feet and knees, new shapes of the eyes, older hands and a choice of gravity.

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
