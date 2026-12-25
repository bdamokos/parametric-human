# Close poses

`planClosePose` puts two people into everyday contact: a friendly hug, the closed hold of a ballroom dance, or a hand up from a chair. It takes any two dressed adults. Whoever is taller bends, whoever is shorter reaches up, and the hands lie on what the partner wears.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateClosePose, planClosePose } from 'parametric-human/solvers';

const a = assembleHuman(await loadHuman('build/female_base.glb'), { wardrobe: ['breton', 'chinos', 'court_sneaker'] });
const b = assembleHuman(await loadHuman('build/male_base.glb'), { heightScale: 1.07, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] });
const hug = planClosePose(a, b, { kind: 'embrace', at: { x: 1, z: 0, yaw: 90 } });

evaluateClosePose(hug, 3); // poses both, any second, in any order
```

The plan measures both figures as they are dressed. Plan again after a change of clothes or of proportions.

| Option | Meaning |
| --- | --- |
| `kind` | `'embrace'` (default), `'dance_hold'` or `'assisted_rise'` |
| `at` | `{ x, z, yaw }`: the middle between the two in metres, and where `a` faces in degrees, positive to the left. `b` faces `a`. |
| `duration` | Seconds, by default 7.5, 9 and 5 |
| `seed` | Small differences in timing between the two |
| `press` | Metres that the chests give in a hug, from 0 to .02. Default .006 |
| `seatHeight` | Height of the chair in `assisted_rise`, by default the one of [planSitToStand](solvers.md) |

`evaluateClosePose` returns `{ time, touching, a, b }`, for each person `trunkLean` in degrees and what the hand solver found for both hands.

## Kinds

- **`embrace`** Both start about a metre apart, take one step in with open arms and close them. The right arm goes over the partner’s shoulder and the left one round the ribs, heads pass on opposite sides, the upper chests meet and the hips stay apart. One hand pats, then both step back. When the heights differ by more than about 6 cm, the taller one has both arms over the shoulders and the shorter one both round the lower ribs.
- **`dance_hold`** `a` leads. The right hand lies on the partner’s left shoulder blade, the partner’s left hand on the upper right arm, and the other hands are joined at about the eye level of the shorter one. After a moment they dance one box: ahead, aside, close, back, aside, close.
- **`assisted_rise`** `b` sits on a chair and `a` stands in front, one foot ahead, knees and hips bent and the back straight. Each holds the forearms of the other. `b` leans forward and rises, `a` shifts the weight back. They end upright and still hold each other. `plan.seat` has the middle of the front edge of the seat for your chair, as `{ position, yaw }`.

## How it works

A script gives the joints of two people of the same height at every tenth of a second. An interaction mesh carries them over to the real two. It joins the joints of both bodies by tetrahedra, and each joint tries to keep its place among its neighbours while the bones keep their real lengths. Legs, hips and trunks then follow over planted feet. In the middle of the contact the plan measures the drawn skin and clothes: how close the trunks come, where each palm lies flat, how the fingers follow the cloth, and which height of the elbow keeps the arm out of the partner. Each hand keeps its place on the bone below it.

The mesh is there for poses of your own, with any number of bodies:

```js
import { buildInteractionMesh, deformInteractionMesh } from 'parametric-human/solvers';

const mesh = buildInteractionMesh(points); // [[x, y, z], ...], the joints of all bodies in the source pose
const { points: moved, error } = deformInteractionMesh(mesh, {
  lengths: [{ a: 0, b: 1, length: .43 }], // bones as they are on the new people
  pins: [{ point: 4, target: [.1, .08, 0], weight: 200 }], // 1 counts as much as the shape
  apart: [{ a: [0, 2], b: [16, 18], distance: .25 }], // segments that keep a distance
});
```

`error` has the largest miss of a bone and of a distance in metres, and `shape`, how far a joint is from its place among the neighbours.

## Sources

- E. S. L. Ho, T. Komura, C.-L. Tai: Spatial relationship preserving character motion adaptation. ACM Transactions on Graphics 29(4), 2010. The mesh, the weights by one over the distance and the constraints are theirs. The sum over time in their method is replaced by a smooth curve through the solved moments.
- A. Bowyer: Computing Dirichlet tessellations, and D. F. Watson: Computing the n-dimensional Delaunay tessellation. Both in The Computer Journal 24(2), 1981.

How far people lean, where the hands go, and all timings are choices.
