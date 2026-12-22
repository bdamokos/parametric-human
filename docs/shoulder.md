# Shoulders

Three bones carry an arm: the collarbone turns on the breastbone, the shoulder blade turns on the outer end of the collarbone and glides over the ribs, and the upper arm hangs on the blade. The figure has all three. Every pose, hand target and walk moves them together, by a rhythm measured on people.

```js
import { solveHandChain, shoulderGirdle } from 'parametric-human/solvers';

human.setPose({ joints: { shoulder_l: { raise: 150 }, clavicle_r: { lift: 18, protract: 10 } } });
solveHandChain(human.skeleton, 'right', { position: shelf, shoulder: { lift: 6 }, force: new Vector3(0, -120, 0) });
```

## Joints

| Joint | Parent | Turns about | Skin |
|---|---|---|---|
| `clavicle_l/r` | `spine_03` | The sternoclavicular joint, 2.5 cm from the midline | Over the collarbone and the front of the neck's base |
| `scapula_l/r` | `clavicle_l/r` | The acromioclavicular joint, at the tip of the shoulder | Over the blade |
| `upperarm_l/r` | `scapula_l/r` | The centre of the humeral head | The lower half of the upper arm |

Three helpers per side spread the turn of the upper arm over the skin. They stand at the head of the humerus and [the helper driver](../CONTRACT.md#rig) sets them.

| Helper | Parent | Swing of the arm | Axial roll |
|---|---|---|---|
| `upperarm_half_l/r` | `scapula_l/r` | Half | A quarter |
| `upperarm_twist_01_l/r` | `upperarm_l/r` | All | A quarter |
| `upperarm_twist_02_l/r` | `upperarm_l/r` | All | 62% |

Roll is counted from the middle of the range a shoulder has in that direction. The elbow crease then faces ahead on a hanging arm and the head on one overhead. A figure can therefore swing an arm through any reachable path without a jump in the skin.

## Rhythm

`shoulderRhythm({ elevation, plane, level, roll, lift, protract, dominant })` returns the angles of both bones against the ribcage, in degrees. `plane` is 0 to the side, 90 to the front, 180 across the chest and negative behind the body. `armPlane(direction, side)` gives `elevation`, `plane` and `level` for the direction of an upper arm.

| Arm | Collarbone: retraction, elevation, backward roll | Blade: internal rotation, upward rotation, tilt |
|---|---|---|
| At the side | 19°, 6°, 0° | 41°, 5°, −14° |
| Raised 120° between front and side | 39°, 17°, 31° | 35°, 50°, 8° |

- An arm raised to the side draws the shoulder back up to 15° more than one raised to the front, and its blade lies flatter on the ribs.
- Reaching across the chest pulls collarbone and blade forward around the ribs. Reaching behind the body tips the blade forward.
- The blade of the preferred arm hangs up to 3° lower. Set it with the pose field `dominantHand: 'left'` or `'right'`.

`clavicleDelta` and `scapulaDelta` turn the angles into rotations from the resting bone. Both work without Three.js, from `parametric-human/solvers/scapulohumeral`.

## Shrugs, loads and long reaches

| Control | Where | Effect |
|---|---|---|
| `lift`, `protract` | Pose `joints.clavicle_l/r` or `target.shoulder` of a hand target | Degrees on top of the rhythm. A pose's shrug stays when a hand solver moves the arm later. |
| Force on the hand | Pose `handForce: { left: [x, y, z] }` or `target.force`, newtons in world space | A suitcase pulls the shoulder down by up to 5.5°, a strap overhead or a table under the hands pushes it up by up to 15°, a pushed wall moves it back or ahead |
| Stretch | Automatic in the hand solvers | Beyond 94% of the arm's length the shoulder follows the hand, up to 28° forward and 17° up |

`shoulderGirdle(skeleton)` gives other solvers the same mechanism: `pose(side, turn, controls)` places all three bones, `settle(side)` puts the collarbone and blade under an arm that something else has turned, and `drive(side)` updates the helpers.

## Reach

Fingertip above the top of the head with a vertical arm, and thumb tip in front of a wall behind the back, in centimetres. The survey is ANSUR 1988 (1,774 men, 2,208 women) at the median stature.

| Reach | Woman, 1.629 m | Survey | Man, 1.756 m | Survey |
|---|---:|---:|---:|---:|
REACH_ROWS

## Skin

The weights come from a simulation. A lattice of soft tissue fills half of the trunk and the upper arm. The ribs, collarbone, blade and humerus move inside it, and it settles so that every cell keeps its volume and as much of its shape as it can. Muscle takes up its own slack, and the arm presses against the trunk instead of passing through. [The fit](../blender/shoulder/) then finds the four joints and weights per vertex that come closest over SIM_TEXT.

The result is ordinary skinning. Clothes, bag straps, LOD1, baked crowds and exported files take the shoulder over with the joints.

## Sources

- **Resting angles and rhythm to 120°:** Ludewig et al. 2009, *Motion of the shoulder complex during multiplanar humeral elevation*, J Bone Joint Surg Am 91:378, bone pins in 12 adults.
- **Acromioclavicular joint above the humeral head:** Holzbaur et al. 2005, *A model of the upper extremity*, Ann Biomed Eng 33:829.
- **Reach:** FAA *Human Factors Design Standard*, chapter 14 (2009), exhibit 14.3.2.1, items 29, 43 and 44, which quotes ANSUR 1988.
- **Above 120°, across the chest, behind the body and under load** the values are set by eye and by the reach survey.
