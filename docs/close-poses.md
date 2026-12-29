# Close poses

`planClosePose` puts two people into everyday contact: a friendly hug, the closed hold of a ballroom dance, or a hand up from a chair. It takes any two dressed adults. Whoever is taller bends, whoever is shorter reaches up, and the hands lie on what the partner wears.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateClosePose, planClosePose } from 'parametric-human/solvers/close-pose';

const a = assembleHuman(await loadHuman('build/female_base.glb'), { wardrobe: ['breton', 'chinos', 'court_sneaker'] });
const b = assembleHuman(await loadHuman('build/male_base.glb'), { heightScale: 1.07, wardrobe: ['oxford_shirt', 'chinos', 'court_sneaker'] });
const hug = planClosePose(a, b, { kind: 'embrace', at: { x: 1, z: 0, yaw: 90 } });

evaluateClosePose(hug, 3); // poses both, any second, in any order
```

The plan measures both figures as they are dressed. Plan again after a change of clothes or of proportions.

With the release bases on a four-core AMD EPYC machine, planning took 7 to 9 seconds for an embrace, 7 to 12 seconds for a dance hold and 19 to 28 seconds for an assisted rise, depending on the two figures. Plan these movements ahead of playback.

`prepareClosePose` makes the same plan between the frames of a page:

```js
import { prepareClosePose } from 'parametric-human/solvers/close-pose';

const leaving = new AbortController();
const dance = await prepareClosePose(a, b, { kind: 'dance_hold', budget: 8, signal: leaving.signal });
```

It works for up to `budget` milliseconds at a time, 10 by default, and then lets the page draw. One step lays a hand on the partner or poses a body in its clothes. Most steps end within a few hundredths of a second, some thirty to a hundred take a tenth of a second or more, and a pose in which the clothes fold for the first time takes one to two seconds. The two figures take up one trial pose after the other while it runs, so keep them out of sight until the promise resolves. `signal` stops the work, and the promise rejects with the signal’s reason. A page that cannot spare such steps assembles and plans the scene in a worker and sends the sampled poses back.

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

- **`embrace`** Both step in with open arms and stagger their feet. The right arm goes over the partner’s shoulder and the left one round the ribs. Their heads pass beside one another and their eyes soften as the chests meet. The upper hand lies on the back and the lower one round the partner’s side, with the wrist nearly straight and each finger bent until it meets the cloth. With a substantial height difference, the taller person bends towards the partner and reaches over both shoulders while the shorter person holds around the lower ribs.
- **`dance_hold`** `a` leads. The leader’s right hand lies just below the follower’s left shoulder blade and the follower’s left hand rests on the leader’s upper right arm. Their free hands join palm to palm out to the side near the shorter person’s shoulder height. The dancers stand slightly offset and transfer their weight through a box step.
- **`assisted_rise`** `b` sits on a chair and `a` stands in front with staggered feet and bent knees. The helper takes the sitter’s forearms from outside and below, thumbs over the top, shifts back as the sitter leans forward and leaves the seat, and straightens up with them. The sitter’s forearms lie between the helper’s, and the sitter’s hands rest on the helper’s forearms. They keep contact until both are upright. Use `plan.seat.position` and `plan.seat.yaw` to place the front edge of the chair seat.

## How it works

A script supplies the joints of two people of the same height at intervals of about a tenth of a second. An interaction mesh joins the joints with tetrahedra and adapts their relative positions to the two figures’ bone lengths. The contact fit uses the drawn skin and clothing to place palms, shape fingers, and choose elbow positions with clearance. Each fitted hand follows the bone beneath its contact. Wrist bend and forearm rotation ease in as the hand approaches.

The dancers' joined hands share a frame and keep the same palm-to-palm clasp through the step. The plan chooses both elbow paths together to give the joined forearms room. During an assisted rise the sleeves change shape as the forearms turn. The sitter’s arm goes ahead, the helper takes hold of it, and the sitter’s hand then comes down on the sleeve below it. The plan fits the wrists and fingers at several points through the lift and interpolates between those poses.

The mesh is there for poses of your own, with any number of bodies:

```js
import { buildInteractionMesh, deformInteractionMesh } from 'parametric-human/solvers/interaction-mesh';

// Each figure contributes a pelvis, a chest, two shoulders and a left wrist.
const mesh = buildInteractionMesh([
  [0, .90, -.22], [0, 1.32, -.21], [.17, 1.39, -.22], [-.17, 1.39, -.22], [.23, 1.16, .08],
  [0, .91, .22], [0, 1.33, .21], [-.17, 1.40, .22], [.17, 1.40, .22], [-.23, 1.17, -.08],
]);
const { points: moved, error } = deformInteractionMesh(mesh, {
  lengths: [{ a: 0, b: 1, length: .43 }], // bones as they are on the new people
  pins: [{ point: 4, target: [.23, 1.16, .08], weight: 200 }], // 1 counts as much as the shape
  apart: [{ a: [0, 1], b: [5, 6], distance: .25 }], // segments that keep a distance
});
```

`error` has the largest miss of a bone and of a distance in metres, and `shape`, how far a joint is from its place among the neighbours.

## Sources

- E. S. L. Ho, T. Komura, C.-L. Tai: Spatial relationship preserving character motion adaptation. ACM Transactions on Graphics 29(4), 2010. The mesh, the weights by one over the distance and the constraints are theirs. The sum over time in their method is replaced by a smooth curve through the solved moments.
- A. Bowyer: Computing Dirichlet tessellations, and D. F. Watson: Computing the n-dimensional Delaunay tessellation. Both in The Computer Journal 24(2), 1981.

How far people lean, where the hands go, and all timings are choices.
