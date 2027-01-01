# Habits of the hands

`planHabit` gives a figure one of the everyday things that hands do without thinking: a look at the wristwatch, glasses off, folded and into a pocket, headphones round the neck, a backpack on and off, a jacket zipped up, hair tucked behind an ear. It works with what the figure wears and runs over any pose, standing or seated, still or moving.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planHabit } from 'parametric-human/solvers/habits';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { hair: 'chignon', wardrobe: ['breton', 'jeans'], accessories: ['round_wire'] });
const habit = planHabit(human, { habit: 'glasses_off', hand: 'right', start: 1 });

habit.show(2.4); // any second, in any order
```

A plan measures the figure once and takes [some seconds](#before-the-figure-is-seen). After that it is a pure function of time.

| Result | Meaning |
| --- | --- |
| `show(t)` | Poses the figure at a second and puts the glasses or the earbud where they belong then, on the head or in the hand |
| `pose(t, entry)` | The [pose entry](../CONTRACT.md#pose-entries) alone, over `entry` or the pose the plan was made with. Without `show`, the figure keeps wearing what it holds. |
| `duration` | Seconds from zero until all is done |
| `tracks` | As in [touch](touch.md#a-touch): `start`, `contact`, `release`, `end` and `reached` |

The third argument takes `{ pose }`, the pose underneath, as a pose entry or a function of time. Without it the figure stands as it is. Plan again after a change of clothes, hair or accessories.

### Before the figure is seen

`planHabit` works in one go and holds up the page: a few seconds for one hand, ten and more for both. `prepareHabit` makes the same plan between the frames, for up to `budget` milliseconds at a time, 10 without it:

```js
import { prepareHabit } from 'parametric-human/solvers/habits';

const leaving = new AbortController();
const habit = await prepareHabit(human, { habit: 'glasses_away' }, { budget: 8, signal: leaving.signal });
```

The rest of the page goes on. The figure itself takes up one pose after the other meanwhile, so keep it out of sight and pose it again only when the plan is there. At one turn a frame, the plan takes about twice as long as in one go. When `signal` is aborted, the promise rejects with its reason and the figure stands as before.

`glasses_away` and `glasses_out` are planned in steps of a few milliseconds. A few take longer the first time on a figure, up to half a second for the first hand in a pocket. The other habits still take most of their time in one step.

Then sleeves and trunk still have folds to solve, and the first showing is late wherever one comes up. Have the folds of the plan [solved ahead](drape.md#solve-folds-before-they-are-needed):

```js
import { prepareClothes } from 'parametric-human/solvers';

const samples = Array.from({ length: Math.ceil(20 * habit.duration) + 1 }, (_, i) => () => habit.show(i / 20));
await prepareClothes(human, { poses: samples });
```

Workers solve the folds, so the page goes on. The figure takes off and puts on its things meanwhile, so keep it out of sight until then. A second plan for the same figure takes about 70% of the time. A plan holds functions and cannot be sent from a worker or stored. `pose(t)` is plain data and can be, for habits in which nothing is taken along, such as `watch` or `glasses_push`.

## The habits

| `habit` | What happens | Needs |
| --- | --- | --- |
| `watch` | The forearm comes up before the chest with the elbow a little out. The dial turns to the eyes with twelve o’clock on top, the cuff stays clear of it, the head bows and the eyes read the time. | A wristwatch. The hand is the one that wears it. |
| `glasses_off` | Thumb and index finger take the temple behind its hinge, slide the glasses forward until the ends are clear of the ears, the temples giving outwards a little, and hold them before the chest. The lids half close as the frame goes past. | Glasses, not on a chain |
| `glasses_on` | The same way back, from before the chest to the nose | Glasses |
| `glasses_push` | One finger pushes the bridge up the nose | Glasses |
| `glasses_away` | Both hands take the glasses off, fold one temple and then the other, and one hand puts them in a pocket. With `to: 'hand'` they stay in it, folded. | Glasses that fold, and a pocket |
| `glasses_out` | The same way back, out of the pocket and onto the nose | The same |
| `headphones_off`, `headphones_on` | Both hands take the cups, draw them apart, and bring the headphones down before the chest. On is the same way back. | Over-ear headphones |
| `headphones_down`, `headphones_up` | From the ears to round the neck, and back up | The same |
| `headphones_adjust` | Both cups are lifted a little and set down again | The same |
| `backpack_on` | One hand has the pack by the loop on top. The other arm goes through its strap, the pack swings round to the back, the second arm goes through, and both hands pull the straps tight. `hand` is the arm that goes first. | A backpack |
| `backpack_off` | The same way back, until the pack hangs from the hand | A backpack |
| `backpack_adjust` | Both hands take the loose ends of the straps. The pack hops up and the straps are pulled tight. | A backpack |
| `bag_on`, `bag_off` | One arm goes through the strap, a hand leads the strap over the head and lays it on the other shoulder. Off is the same way back. | A `crossbody_bag`, `messenger_bag` or `document_bag` |
| `bag_adjust` | A hand lifts the strap off the shoulder and lays it down again | The same |
| `jacket_close` | One hand holds the hem and the other joins the slider and pulls it up to the throat, or does the buttons up one by one from below. The fronts meet below the hands and hang open above them. | A jacket, coat or cardigan [worn open](wardrobe.md), with `open: true` |
| `jacket_open` | The same way back | The same |
| `earbud_out`, `earbud_in` | Thumb and index finger take the bud by its stem or rim, out of the ear with a small turn, and keep it before the chest. In is the same way back. | An earbud in the ear on the side of the hand |
| `earbud_adjust` | The bud is pressed in and turned to and fro where it sits | The same |
| `hair_tuck` | Index and middle finger take the front edge of the hair at the temple, lead it over the ear and lay it down behind. The hair stays there and shows the ear. | Loose hair beside the ear, such as `long_straight` or `lob` |

A figure without what a habit needs gets a `RangeError` that says so. `HABITS` lists the names.

## Options

| Option | Meaning |
| --- | --- |
| `hand` | `'right'` (default) or `'left'`. For the watch it is found from the wrist. |
| `start` | Seconds before the hand sets out, default 0 |
| `reach` | Seconds to get there, about 0.8 |
| `hold` | Seconds at the watch, on the ear, or with the glasses or the bud in hand. For `glasses_off`, `glasses_on`, `earbud_out` and `earbud_in` the default is `true`: off ends with the thing held before the chest, on begins with it there. With a number the arm also comes up from below before, or goes down after, and keeps what it holds. |
| `leave` | Seconds for the arm to go back, about 0.8 |
| `to` | Only for `glasses_away` and `glasses_out`: `'pocket'` (default) or `'hand'` |
| `pocket` | Only for those two: the name of a [pocket](solvers.md#hands-in-pockets) on the side of the hand. Without it, the outermost. |
| `keep` | Only for `hair_tuck`: seconds that the hair stays behind the ear before it falls forward again. Without it the hair stays. |

## One after the other

Every plan starts from what the figure wears, wherever the last `show` left it. To take glasses off, talk, and put them on again, make both plans and show the one whose time it is:

```js
const off = planHabit(human, { habit: 'glasses_off' }), on = planHabit(human, { habit: 'glasses_on', start: 6 });
const show = t => (t < 6 ? off : on).show(t);
```

A jacket is told to be open in the recipe: `{ id: 'puffer_jacket', open: true }`, after `enableWardrobeStyling()`. Bags and headphones are accessories as always. Straps are ropes that lie on the arms, the shoulders and the clothes on them, so a plan with a bag takes longer to make than one with glasses.

The last `show` decides: what its habit does not hold is worn. A jacket stays as far done up as the last `show` of its own habit left it, in every pose and while other habits show.
