# Bathroom fixtures

`planFixture` puts a dressed figure at a toilet, a basin or a wall bowl, for layouts and clearance drawings.

```js
import { planFixture } from 'parametric-human/solvers/fixtures';

const { pose, feet, clearance, place } = planFixture(human, { fixture: 'toilet', way: 'squat', seat: .42, stool: .15, root: { x: 0, z: 0, yaw: 0 } });
human.setPose(pose);
```

| Option | Meaning |
| --- | --- |
| `fixture` | `'toilet'`, `'basin'` or `'wall_bowl'` |
| `way` | Toilet: `'upright'` (default, hands on the thighs) or `'squat'` (feet on a stool, trunk forward, forearms across the thighs). Basin: `'wash'`. Wall bowl: `'stand'` |
| `seat`, `stool` | Heights for a toilet, 0.3 to 0.6 m and 0 to 0.25 m |
| `rim`, `depth` | Height of the edge of a basin or bowl, and how far it stands out from the wall |
| `wall` | Distance from `root` to the wall ahead. Without it the fixture stands where this figure wants it. A wall too close is an error that names the room needed. |
| `root` | `{ x, z, yaw }` in metres and radians: the middle between the hips on a seat, or between the ankles of somebody who stands |
| `seed` | One person’s habits |

`FIXTURES` holds the default sizes.

| Result | Meaning |
| --- | --- |
| `pose` | [Pose entry](../CONTRACT.md#pose-entries) |
| `feet` | Ankle and heading of each foot, `{ x, y, z, yaw }` in the world |
| `clearance` | How far the dressed body reaches from `root` to the `front`, `back`, `left` and `right`, and its `top` above the floor, in metres |
| `heels` | How far the heels are up, for short legs on a high seat |
| `size`, `place` | The sizes used, and the middle of the front edge of the fixture `{ x, z, yaw }` with `front`, its distance from `root` |

The seat supports the thighs and buttocks. In the squat, the elbows sit close to the knees and the hands hang forward. At the basin the elbows stay near the ribs and one palm rubs across the other under the spout, 0.45 of the depth from the front edge. A low basin calls for a deeper bend, and at last for bent knees. At the wall bowl, the head tips down, the hips shift toward one foot and one hand lies loosely over the other before the hips.

## Sources

- Sizes and the room round each fixture: A. Kira, *The Bathroom*, revised edition, Viking, 1976.
- Feet on a stool and the trunk leaning forward: D. Sikirov, “Comparison of straining during defecation in three positions”, *Digestive Diseases and Sciences* 48 (2003), 1201–1205; R. M. Modi et al., “Implementation of a defecation posture modification device”, *Journal of Clinical Gastroenterology* 53 (2019), 216–219.

The default sizes and joint angles are choices within the usual ranges.
