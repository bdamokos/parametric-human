# Touch

`createTouch` brings a hand to a named place on the body and lays it on whatever is worn there: bare skin, a shirt, a coat over a shirt, a hat, a scarf, the other hand. Fingers settle one by one on the surface. Glasses and hearing devices are obstacles: the hand takes the nearest free spot, above them if there is one. Skin and cloth give a little, hair lies flat, and eyes, head and trunk come to meet the hand.

For a chin held in thought or a hand on the heart, [landmark contact](landmark-contact.md) picks the hand for you.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTouch } from 'parametric-human/solvers';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { wardrobe: ['oxford_shirt', 'peacoat', 'chinos'], accessories: ['glasses'] });
const touch = createTouch(human);
const scratch = touch.plan({ hand: 'right', place: 'temple', using: 'index', path: [[0, -.006], [0, .008]], cycles: 3, period: .32 });

human.setPose(scratch.pose(.9)); // any second, in any order
```

`plan` measures the figure once, as it is dressed and posed. The result is a pure function of time: `plan.pose(t)` returns a [pose entry](../CONTRACT.md#pose-entries) with `hands` added. Before the start and after `plan.duration` it is the pose underneath.

## A touch

| Field | Meaning |
| --- | --- |
| `hand` | `'right'` (default) or `'left'` |
| `place` | [A name](#places), a point `[x, y, z]` in metres on the skin of the figure in its bind pose, or a spot in the air, `{ before, distance, at, facing }`, or a [hand of your own](#a-hand-of-your-own) |
| `using` | [What touches](#ways-to-touch), default `'fingers'` |
| `offset` | `[across, up]` in metres along the surface, towards the hand’s own side and up. On a level surface up means forward. On an arm up means towards the shoulder, and across towards the front of the arm. |
| `path` | A list of such offsets to stroke along. The stroke is shorter where the wrist cannot follow. Glasses, and cloth in a `pinch`, go with the hand. |
| `cycles`, `period`, `loop` | How often the stroke runs (2), seconds for one (0.5), and `loop: true` to go round instead of back and forth |
| `start`, `reach`, `hold`, `leave` | Seconds before setting out, to get there (0.8), at rest there (0.4, or 0 after a stroke) and to leave (0.96) |
| `along` | Direction of the fingers, `[to the hand’s own side, up, forward]` as the touched part of the body faces. For arms and hands that is the way the chest faces. |
| `palm` | Way the palm faces, in the same directions. The hand then keeps `along` and `palm`. Without it, the hand turns to suit wrist and arm. |
| `turn` | Degrees that the hand may turn away from `along` and `palm` to suit the arm. Default 8 with `palm`. With `0` the hand only tilts a degree or two to lie on the surface. |
| `press` | Metres that the contact presses in |
| `nod` | How the body meets the hand, in degrees, or `false`: the head bows (`pitch`) and tilts to the hand’s side (`tilt`), sinks further once the hand bears it (`rest`), the trunk leans forward (`lean`) and turns away from the hand’s side (`twist`), the eyes glance down (`eyes`). Every place has its own. |

The second argument takes `{ pose }`, the pose underneath, by default the one on show. It can be a function of time, so a touch can run over [idle life](life.md) or a seated pose. Plan again after a change of clothes, or when the pose underneath changes a lot.

`touch.hold(touchOptions, { pose })` solves one contact without a course. Its `pose` is the pose entry for a still.

`plan.tracks` lists for each touch `start`, `contact`, `release` and `end` in seconds and `reached`. `reached: false` says that the arm cannot get there or that something worn covers the place, such as a hand on the knee of someone who stands upright.

### A hand of your own

`place` also takes a hand that is solved already, such as a grip on a thing: `{ frame, position, quaternion, digits }` with the wrist in metres in the space of the joint `frame`, and `digits` as [handshapes](hands.md) give them. The touch then plans the way there and back, the nod, and the skin, cloth and hair that give way. `way` is the direction in that space from which the hand arrives, `elbow` a point near the elbow in the space of `spine_03`, and `hair: false` leaves the hair alone. `path` and `offset` do not apply. [Habits of the hands](habits.md) are made this way.

### Places

`TOUCH_PLACES` lists the names.

- **Head:** `forehead`, `brow`, `eye`, `nose_bridge`, `nose`, `cheek`, `lips`, `chin`, `under_chin`, `jaw`, `temple`, `ear`, `crown`, and `glasses`, the bridge of those the figure wears
- **Trunk:** `throat`, `nape`, `collar`, `collarbone`, `sternum`, `heart`, `chest`, `ribs`, `belly`, `hip`
- **Limbs:** `shoulder`, `upperarm`, `biceps`, `elbow`, `forearm`, `wrist`, `thigh`, `knee`
- **The other hand:** `palm`, or a part of a digit such as `index.tip`, `thumb.distal.pad` or `ring.middle.back`

Add `_l` or `_r` for a side. Without one, a paired place is on the side of the hand that touches it, and a shoulder or a place on the arm is the other one. On the cheek, `palm` lies further back, so that the fingers pass beside glasses.

Bend the other arm before you reach for its elbow, forearm or wrist. Lean the trunk forward to reach the thighs and knees. The nape is in reach of the fingers (`pads`), not of the whole palm.

Each place is a ray through the figure’s own joints and eyes, so it lands on the same anatomy on every build and face. The hand follows the skin there: it rises with a smile and moves with a breath.

`{ before: 'sternum', distance: .11, at: [0, .06], facing: [1, 0, 0] }` is a spot 11 cm in front of the clothes on the chest and 6 cm higher, where the palm faces along `facing`, in the figure’s own directions (x left, y up, z forward). The first number of `at` counts to the hand’s own side.

### Ways to touch

`TOUCH_GRIPS` holds the presets. `using` also takes an object of the same form.

| Name | What touches |
| --- | --- |
| `index` | One fingertip, the others closed further |
| `fingers` | The pads of the index and middle finger |
| `palm` | The whole hand laid flat |
| `pads` | Only the fingers laid flat, for a place where the palm has no room, such as the nape |
| `flat` | A straight, closed hand for another hand to meet |
| `pinch` | Thumb and index finger on an edge, which goes with them |
| `clasp` | Bent fingers over an arm |
| `knuckles` | A loose fist, its first finger links on top |

## Two hands

Pass a list. A hand on the other one comes second in every frame, and the hand below waits until it has gone.

```js
// Praying hands
touch.plan([
  { hand: 'left', place: { before: 'sternum', distance: .11, at: [0, .06], facing: [1, 0, 0] }, using: 'flat' },
  { hand: 'right', place: 'palm', using: 'flat' },
]);

// Folded arms: one hand under, one over
touch.plan([
  { hand: 'left', place: 'ribs_r', using: 'palm' },
  { hand: 'right', place: 'upperarm_l', using: 'clasp' },
]);
```

When both hands go to the far side, the arms fold: the first in the list lies below, the second sets out later, and both open together.

```js
// Push the glasses up: half a stroke, from which the hand leaves
touch.plan({ place: 'glasses', using: 'index', path: [[0, 0], [0, .005]], cycles: .5, period: .7, hold: .15 });

// Tug at a collar twice, down and a little in
touch.plan({ place: 'collar', using: 'pinch', path: [[0, 0], [-.004, -.012]] });
```

## The course of a touch

The hand gets there in one movement, fastest before halfway, and comes down on the place without a stop above it. A stroke begins as the hand arrives, and the hand leaves out of it. Shoulder and elbow lead and the wrist follows. The fingers hang loose until the hand is close, and let go last. The way back is one of its own, closer to the body.

The eyes glance at the hand first. Trunk and head set out a tenth of a second before it when the touch starts late enough, arrive before it and return after it. A gaze target in the pose underneath keeps the eyes.

## With other motion

`pose(t, entry)` adds the touch to an entry of your own. The [channel mixer](life.md) takes the frames as a layer on `hand_l`, `hand_r`. Between touches on different places the arm travels joint by joint.

Touches of one hand may overlap: the next one sets out from the one before, without going back first.

Hands apply after the head, gaze, clothes and supports of the same `setPose`, so a target on the head stays on the head.

## Accuracy

Measured on the drawn meshes, every point of the hand against every surface around it, on both bases in the plain shape and all five builds:

- 34 places on head, trunk, arms, legs and the other hand, each once in light clothes and once in a shirt and coat with glasses and a hearing aid (the thigh with the trunk leaning 50°, the knee 85°);
- eight whole gestures: chin on the fist, temple beside glasses, eye, heart over a coat, folded arms, praying hands, rubbing hands and a collar held with both hands.

| At rest on the place | Usual | Most |
| --- | --- | --- |
| Depth of the hand under skin, cloth or glasses | up to 1 mm | 2 mm |
| Distance between the hand and what it touches | 0 mm | 0.2 mm |

One of the 816 touches goes deeper: the hand on the nape of an athletic woman in a peacoat has a fingertip 5 mm under the edge of the collar.

On the way there and back the hand cuts in by less than 3 mm. The exception is folding the arms, where the lower hand can brush up to 8 mm into the other sleeve as it passes.

`reached` is `false` where the arm is too short or the body in the way, such as the hanging upper arm (`biceps`) of a broad figure in a coat.

Straps, ears and hoods give up to 2 mm. The palm is hollow, so its middle stays clear while its rim rests.

A plan follows what happens under it later. A smile, a frown, a blink or a deep breath keeps the hand on the skin to about 1 mm. Plan again, or pass `pose` as a function, when the pose itself changes: the head turned by 25° or a mouth opened wide under a hand on the chin moves the hand up to 12 mm off.

## Levels

| [Level](levels.md) | What happens |
| --- | --- |
| `film`, `still` | The same contact on the subdivided body. Dents are part of the skin and cloth before subdivision, and the paused correctives work on top of them. |
| `preview`, `live` | Everything, in every frame. |
| `crowd`, or `setLOD(1)` | The same arm and fingers, without the dents. [Bake a clip](crowd.md) with `pose: (human, t) => human.setPose(plan.pose(t))`. |

Drawing a touch adds less than a millisecond to a frame. Planning takes 10 to 20 seconds for one hand and up to about a minute for two, so plan ahead of time. Keep the entries, not the plan, which is a set of functions: call `plan.pose(t)` for the seconds you need. They fit every figure with the same recipe at any level, survive `JSON.stringify` and need only `createTouch(human)` on the figure that plays them. Hair is other hair at each level: it lies flat under a hand only at the level the plan was made at. Entries can be made in Node with [`loadHuman`](../CONTRACT.md) and shipped with a scene.

## How it works

1. A ray from the bones finds the place on the bare skin. A second ray along the skin’s normal finds the outermost garment that lies over it.
2. The hand tries orientations round the wished one and keeps the one that costs wrist, forearm and shoulder least.
3. A damped Newton step with one-sided springs moves the wrist and all digits within their [ranges](hands.md#range-of-motion): the asked patch meets the place, the other digits lie down on what is under them, and no point of the hand or of the surface goes further in than it may.
4. The figure is posed again with the raised arm, because sleeves and lapels move with it, and the contact settles again.
5. The way there and back is checked against body, clothes and the other arm, and bent outwards where the hand would cut through.

Dents push the skin or cloth, and the layers under it, just out of the hand. They spread over one to two centimetres and leave when the hand does. A bag strap goes down as one piece until it lies on the clothes. Hair and beards lie flat under the hand and rise again around it.

## Limits

- Cloth gives way, and goes with fingers that pinch it, but does not wrinkle.
- Hair gives way to the hand but not to the arm, and hair tied up in a bun does not press flat.
- The trunk does not lean to extend the reach. Add a lean to the pose for a knee or a foot.
- Two hands cannot lie on each other’s arms at once. Put the first on the ribs.
