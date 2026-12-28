# Using objects

`planManipulation(human, object, { hand: 'right', position, pose })` fits an assembled figure to an object once. Import it from `parametric-human/solvers`. Call `plan.sample(seconds)` to pose the figure and read the rigid transforms. Sample in any order between 0 and `plan.duration`. Positions are in world metres. The figure faces +Z. Positive X is the figure’s left.

## Describe an object

A two-piece pepper mill can be described entirely in JSON.

```json
{
  "massKg": 0.39,
  "parts": [
    { "id": "head", "type": "cylinder", "height": 0.085, "radius": 0.031 },
    { "id": "mill", "type": "cylinder", "height": 0.14, "radius": 0.033,
      "center": [0, -0.115, 0], "fixed": true }
  ],
  "handles": [
    { "part": "head", "style": "wrap" },
    { "part": "mill", "style": "wrap" }
  ],
  "motion": { "type": "turn", "axis": [0, 1, 0], "angleDeg": 120, "strokeDeg": 40,
              "torqueNm": 0.35 }
}
```

All parts share one local coordinate system. Its origin is the pivot. Place it with `position`, or use the default placement. The key pivot is at 1.00 m and the switch and door lever are at 1.05 m. Vessels and paper rest on a 0.90 m worktop. For the tumbler, the origin is its centre, so a worktop at 0.90 m puts the origin at 0.962 m. Each part has a unique string `id`, a `center` (defaults to the origin) and [grip geometry](solvers.md#contact-geometry). Mark the parts that stay put with `fixed: true`.

Give one handle to the active hand and optionally a second to the opposite hand. A handle names a part and describes the contact. A `wrap` takes a cylinder. Its `offset` in metres moves the palm along the cylinder from its centre. A horizontal cylinder runs along X. Allow about 90 mm of clear length and a diameter below the hand’s span.

A `turn` moves the unfixed parts around a unit `axis` by `angleDeg` (right-hand rule). Read the accumulated turn in degrees from `frame.angleDeg`. Positive rotation about +Y is counterclockwise from above, with either hand. For a coaxial round handle the fingers lift and reset between strokes no larger than `strokeDeg`. Use `torqueNm` for starting resistance. Set `pitch` in metres per revolution to move along the thread while turning. The lid stays where it is during each regrip. Optional `rise` gives the lift in metres. On a jar, the hand begins lifting during the last few degrees of the turn, then carries the lid clear.

On a threaded cap, set `motion.seed` to vary the length and timing of successive turns. The first turn uses the full available stroke. The last turns use up the remaining angle, with a shorter final push. Changing the seed varies the rhythm while replaying the same seed gives the same poses.

For a general path use `{ "type": "path", "poses": [{ "offset": [0, 0.14, 0] }, { "offset": [0, 0, 0] }] }`. The first movement begins at rest. Each destination gives the translation from rest and an optional xyzw `rotation` about the origin. Set `seconds` on a destination to change the travel time.

## Description fields

Lengths and positions use metres, time uses seconds and angles use degrees. A rotation quaternion is an array in xyzw order. Field names are case-sensitive. Unknown fields raise an error.

| Where | Fields | Meaning |
| --- | --- | --- |
| Object | `massKg`, `parts`, `handles`, `motion` | Positive mass in kg, a list of solids, one or two grips, and one motion |
| Part | `id`, `type`, `center`, `yaw`, `fixed` | Unique name, shape, local position, turn about Y, a boolean that keeps this part with the support when true |
| Box | `half`, `cornerRadius` | Half extents along X, Y and Z. An optional radius rounds the grip surface and the mesh inside these dimensions |
| Cylinder or prism | `radius`, `height`, `sides`, `horizontal` | Extrusion along Y or, for a horizontal rail, X. A prism defaults to three sides |
| Appearance | `color`, `metalness`, `opacity`, `bands`, `marker`, `flutes`, `thickness`, `liquid` | The mesh can carry bands of [height, width, colour], a lid mark, ridges or a vessel wall. A liquid has `color` and `fill` |
| Shaped mesh | `sections`, `roundness`, `morsel`, `bite` | A profile, a rounded piece of food, or a roll that loses a mouthful of this length at its top end, for [dining](dining.md). The contact shape still comes from the box or cylinder |
| Handle | `part`, `style` | Part ID and one of `wrap`, `cap`, `lateral`, `press`, `pinch`, `grip`, `loop`, `tripod`, `quadrupod`, `cutting`, `scoop` |
| Grip placement | `offset`, `yawDeg`, `point`, `normal`, `thumbRest` | Signed distance along the handle, approach angle, contact point and outward normal for opposed grips, or upper rail ID for a loop |
| Motion | `type`, `held`, `carry` | One of `turn`, `path`, `sip`, `cut`, `bite`. Start in the hand with `held`. A carry vector lifts the assembly before the action |
| Turn | `axis`, `angleDeg`, `strokeDeg`, `torqueNm`, `pitch`, `rise`, `returnSeconds`, `seed` | Axis, total rotation, largest rotation per grip, resistance in N·m, thread travel per revolution, final lift, spring return time, variation between turns |
| Path | `start`, `poses`, `mirror`, `ink`, `paperDeg` | Starting translation, destinations, mirror for the left hand, line colour and sheet angle by hand (`left`, `right`). A quadrupod needs a held writing path with ink |
| Path destination | `offset`, `rotation`, `seconds`, `fill`, `pour` | Translation and orientation from rest, time to arrive, liquid fraction at arrival and whether to pour |
| Sip | `rim`, `seconds`, `tiltDeg`, `after` | Part ID, time at the lips, peak tilt and remaining liquid fraction |
| Cut or bite | `course`, `seconds`, `handheld` | A course has `servings`, `width`, `piece`, `bowl` and `sliced`. Set the cutting time or use `handheld` for a bite taken by hand |

Positive `offset` runs along +Y on an upright cylinder and +X on a horizontal one. For a rolling pin, give both handles the same part ID with offsets on either side of the centre. The right hand takes the smaller X, whichever hand leads.

## Place a handle within reach

The planner copies `pose` when you call it. For a low work surface it leans the torso forward and bends the knees, keeping both feet on the floor. When the figure is seated, supply the seat height and leg pose in `pose`. The planner preserves those leg positions. For a wall fitting, place its pivot in front of the working shoulder. It can help to move the figure a little closer or turn it towards the fitting.

For a one-handed task at a table, pass `supportPoint` as a world-space `THREE.Vector3` on the tabletop where the other hand can rest. Writing places that hand beside the sheet automatically. To carry an object while walking, pass a plan from `planFootsteps` as `route` and disable arm swing on the carrying side. The object follows the displacement of the chest.

The fingers can point down towards a low button or key. A hand around a cylinder can turn to another side or take a diagonal grip. If the motion would carry the wrist past a joint limit, the error names the hand, part and a change to try. Include neighbouring solids such as a drawer front in `parts` so their clearance counts when choosing a grip. If a part blocks the hand, increase the space between it and the handle.

For a standing figure facing forward, a reach error can include `error.suggestedRoot`. Pass this as `pose.root` to try the same object position from the usual working distance for that arm. Its `x` and `z` are world coordinates in metres. The object stays at the requested height, so a high or low handle may still require a different grip.

## Place the prop in a scene

```js
import { createHelperDriver } from 'parametric-human';
import { planManipulation } from 'parametric-human/solvers';
import { OBJECTS, createObjectProp } from 'parametric-human/props/objects';

const description = OBJECTS.jar;
const plan = planManipulation(human, description, { hand: 'left' });
const helpers = createHelperDriver(human);
const prop = createObjectProp(description);
scene.add(human.root, prop.root);

function draw(t) {
  const frame = plan.sample(t);
  prop.apply(frame);
  helpers();
  renderer.render(scene, camera);
}
```

The planner calls `human.setPose`, then poses the arms and fingers. It uses [arm motion](solvers.md#arms-in-motion) to plan both elbow paths across the action. The hands approach in a loose version of the grip. Once they take the load, the solver keeps the pads on the object using the planned elbow as a guide. Plan once and reuse the result. Run the helper driver after sampling. Supply the underlying pose with the `pose` option. Place the prop under an identity scene root. Call `prop.dispose()` to detach it and release its materials and geometry.

For your own meshes use `frame.moving` and `frame.fixed` directly. Each gives a world `position` and a unit `rotation` in xyzw order. `plan.contact` and `plan.release` are seconds at the beginning and end of the main action. For `OBJECTS.waterBottle`, the bottle returns to the worktop at `plan.release`. Continue to `plan.duration` to see the other hand set down the cap beside it. The wider jar lid stays in the hand. In `frame.hands`, `open` is 0 for a closed grasp and 1 for full release. Inspect `frame.arms[side].positionError` in metres and `orientationError` in degrees when fitting an object into a scene.

For a handle with opposed sides, allow roughly 68 mm of clear length for a fingertip pinch or 100 mm for a whole-hand grip. The fingers need room behind the handle too. Use `style: 'grip'` or `'pinch'` with the local `point` and outward `normal` of [solveGrip](solvers.md#contact-geometry). A `wrap` can set `yawDeg` in degrees to turn the fingers from straight ahead towards the body's midline. The solver rejects a missing part, a cylinder wider than the hand can wrap or a handle that cannot be pinched.

## Choose a lid

| Description | Diameter × height | Grip |
| --- | --- | --- |
| `OBJECTS.jar` | 72 × 16 mm | Fingers over the lid and around the edge |
| `OBJECTS.jam` | 86 × 23 mm | Wide lid under the palm |
| `OBJECTS.waterBottle` | 28 × 15 mm | A full turn in several short grips, with the palm close to the cap |
| `OBJECTS.canister` | 76 × 75 mm | Whole hand around a tall cap |

Use a `cap` handle for a short round lid gripped from above. The solver compares the diameter with the hand span to choose a pinch or a grip around the rim. On a small threaded cap the thumb opposes the index and middle fingers with the ring finger on the rim. The palm stays close for the first, stronger turn. The fingertips spread on every return. Use `wrap` for a tall cap held from the side. Set the lid part's `marker` to a contrasting colour for a stripe across the top and edge. It turns with the lid and stays still as the fingers lift and return.

## Handles and effort

A lever has a horizontal rail offset from its pivot. Use a `wrap` on the rail and turn around Z. When reaching across the body the hand can take the rail diagonally across the palm. The grip stays at the same angle through the turn and spring return.

For a drawer, give the front and bar separate parts that move together. Use a `wrap` on a horizontal bar along X, with a `path` that pulls towards the person along −Z. If the front blocks a full grip, the fingers can hook over the bar from above. Leave room for them behind the bar and above it as the hand lets go.

For a key, put its bow at the origin and the blade along +Z. Use `style: 'lateral'` and give the bow box half extents with the thin dimension along Y. The thumb and the side of the folded index finger oppose one another. The grip follows the two flat faces through the turn. The blade stays on the lock axis while the wrist adjusts to keep the thumb and index in contact.

For a movable object set `motion.carry` to a translation, for example `[0, .03, -.05]` to raise it 30 mm and bring it 50 mm closer. Both parts travel together before the turn and return together afterwards. `fixed` then means fixed relative to the supporting hand. A larger `massKg` slows pickup and increases trunk involvement. `torqueNm` lengthens the first hold and the first turn.

For a carry, pour or sip from rest, the hands start beside the vessel on a horizontal surface. Set the table height to the lowest point of the vessel in its starting pose. Include the jar body in that measurement when the lid turns. Keep the table separate from the prop so it stays put during the lift.

The planner compares wrist bend and forearm roll along the path. For a pour it gives the tilted position extra weight when choosing where to take hold of the glass. This follows the idea of [end-state comfort](https://pubmed.ncbi.nlm.nih.gov/26705898/).

The planner samples the finished motion from approach to withdrawal. It tries another arm path if a loaded finger is more than 3 mm from the surface in either direction or an elbow moves faster than 3 m/s between samples. If it cannot find a suitable path, a `RangeError` with “No reachable grip” names the hand, part and reason.

A `loop` grips an upright post. Set `thumbRest` to the part ID of its top rail to hook the fingers through the opening, as on the [mug](dining.md). Without a rail the thumb and index pads pinch the two Z faces. Use `returnSeconds` for the spring on a single-turn lever. A `press` places the index fingertip on the negative-Z face of a button box. A `tripod` brings the thumb, index and middle fingers to a narrow cylinder. Its `offset` is measured along Y from the cylinder centre.

Set `motion.held` to start and end with the hand on the tool. A path can begin at a `start` translation. To mirror a pouring path for the left hand set `mirror: true`.

## Write on a sheet

Place the origin of `OBJECTS.pen` on the paper. The default `tripod` rests the shaft on the thumb side of the curled middle finger. With a `quadrupod`, the middle finger joins the index on the barrel and the ring finger supports it. Both are [mature writing grips](https://pmc.ncbi.nlm.nih.gov/articles/PMC3722657/). Grip and handedness are independent.

```js
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';

const pen = structuredClone(OBJECTS.pen);
pen.handles[0].style = 'quadrupod';
const writing = planManipulation(human, pen, { hand: 'left' });
const tool = createObjectProp(pen);
const sheet = new Mesh(new BoxGeometry(.38, .001, .26), new MeshStandardMaterial());
sheet.position.y = -.0005; // top surface at local Y = 0
tool.fixed.add(sheet);
scene.add(tool.root);
tool.apply(writing.sample(1.5));
```

The nib traces “hello” from left to right in either hand. The index and wrist steer each stroke while the outer edge of the hand slides along the line. In sheet coordinates, −X goes along the line and +Z points towards the tops of the letters. The example uses `motion.paperDeg` to turn the sheet 12° counterclockwise for the right hand and 28° clockwise for the left. Omit it for a straight sheet. The [left-handed posture](https://children.nhslothian.scot/wp-content/uploads/2021/03/Left-Handers.pdf) keeps the wrist below the letters. The other hand steadies the opposite side of the sheet. Both the ink and the sheet follow `frame.fixed`.

To change the word, replace `motion.poses` with offsets in metres and give each stroke a duration in seconds. Segments with both ends at Y = 0 leave a line in the `ink` colour. Lift the tip above zero between separate marks.

A cylindrical vessel can have a wall `thickness` and `liquid: { color, fill }` with a volume fraction between zero and one. Supply a lower `fill` on a path destination and `pour: true` to drain near the end of the tilt. The liquid mesh keeps a horizontal surface, limited by the low rim. The caller chooses how much leaves the vessel and draws the stream and receiver using `frame.stream` (0 to 1) and `frame.fill`. The built-in glass shows the dimensions and tilt. Set `segments` on `createObjectProp` for the tessellation of the round parts.

## Drink from a glass

Use `OBJECTS.tumbler` or set the motion to `{ type: 'sip', rim: 'glass', after: .67 }`. The rim names a round part. The lift ends at the posed lower lip and the rim stays there as the wrist turns and the head tips back. Set `seconds` for the time at the lips, `tiltDeg` for the steepest angle away from upright and `after` for the remaining volume fraction. The lift takes longer with a heavier vessel or higher fill. The glass returns to its starting point on a lower arc. Use a base with a lip chart.
