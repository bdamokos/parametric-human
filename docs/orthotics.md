# Face masks, braces, an insulin pump and an ostomy pouch

Seven medical accessories for adults: a surgical mask, a respirator, an ankle-foot orthosis, a hinged knee brace, a wrist splint, an insulin pump with tubing and an ostomy pouch. They live in a module of their own. Import it and register the parts once, then name them in a recipe like any other accessory.

```js
import { assembleHuman } from 'parametric-human';
import { registerOrthotics } from 'parametric-human/accessories/orthotics';

registerOrthotics();

const patient = assembleHuman(base, {
  wardrobe: ['basic_top', 'track_shorts', 'runner'],
  accessories: ['glasses', 'surgical_mask', { id: 'hinged_knee_brace', side: 'l' }, { id: 'wrist_splint', socket: 'wrist_r' }],
});
```

An app that never imports the module downloads none of it. `registerOrthotics(library)` adds the parts to a library of your own. `orthotics` holds the same parts as plain objects.

## Catalog

| ID | Piece | Socket | `color` |
| --- | --- | --- | --- |
| `surgical_mask` | Pleated mask with a nose wire and ear loops | `head` | Outer layer |
| `respirator` | Folded FFP2 or N95 respirator with a nose clip, welded seams and ear loops | `head` | Shell |
| `ankle_foot_orthosis` | Shell behind the calf and under the foot, with a padded calf strap and a sock | `waist` | Shell |
| `hinged_knee_brace` | Sleeve with an open kneecap, a hinged bar on either side and four straps | `waist` | Sleeve |
| `wrist_splint` | Sleeve with a stay in the palm, a thumb opening and straps | `wrist_l`, `wrist_r` | Sleeve |
| `insulin_pump` | Pump with a lit screen on the waistband and a loop of thin tubing | `waist` | Case |
| `ostomy_pouch` | Stoma bag with a cloth cover on a skin barrier, on the lower belly | `waist` | Cover |

A [glucose sensor](accessories.md) is a separate accessory.

## Options

| Parts | Option | Values |
| --- | --- | --- |
| `ankle_foot_orthosis`, `hinged_knee_brace` | `side` | `'l'` (default), `'r'` or `'both'` |
| `insulin_pump`, `ostomy_pouch` | `side` | `'l'` (default) or `'r'` |
| Masks, `hinged_knee_brace`, `wrist_splint` | `trim` | The colour of the edges and loops |
| `respirator` | `clip` | `'outside'` (default) or `'inside'` for the nose clip |
| `ankle_foot_orthosis` | `material` | `'carbon'` (default) or `'polymer'` |
| `ankle_foot_orthosis` | `sock` | A colour, or `false` for no sock |
| `ankle_foot_orthosis` | `over` | `true` gathers the trouser leg under the shell. Otherwise it is worn under the trousers |
| `hinged_knee_brace`, `wrist_splint` | `over` | `true` for over the clothes, `false` for under them. Left out, it goes over close trousers and sleeves and under wide ones |
| `insulin_pump` | `tubing` | `false` for a pump without tubing |
| `insulin_pump` | `reading` | The number on the screen as text, such as `'5.8'` or `'104'` |
| `ostomy_pouch` | `style` | `'closed'` (default) with a round end, or `'drainable'` with an outlet that is folded up and fastened |
| `ostomy_pouch` | `fill` | From `0`, flat, to `1`, full towards the lower end. `0.25` by default |

```js
const walker = assembleHuman(base, {
  wardrobe: ['oxford_shirt', { id: 'chinos', cut: 'straight' }, 'derby'],
  accessories: [{ id: 'ankle_foot_orthosis', side: 'r', material: 'polymer', over: true }, { id: 'insulin_pump', reading: '104' }],
});
```

Choose one brace per leg. Long trousers hide an ankle-foot orthosis that is worn under them, except where they leave the shoe free.

## How they fit

Every part is cut to the figure as it stands, sits or bends, so it suits any age, build and face:

- Masks close along the nose, the cheeks and under the chin. They end below glasses, give way to an open mouth and press a beard flat. The loops run behind the ears, past the arms of glasses and hearing aids.
- Braces bend with the knee, the ankle and the wrist. Clothes under a brace are gathered by its straps and hang free again above and below.
- The pump clips to the waistband. Over a dress or an untucked shirt it hangs on a belt of its own. Its tubing hangs in a loop and slips over the edge of the waistband, up under the hem of the shirt or behind the belt. A coat hides the pump.
- The ostomy pouch is worn on the skin, to the side of the navel and a little below it, as a colostomy bag is on the left and an ileostomy bag on the right. It lies under the clothes with its lower part inside the waistband. Clothes that touch it are eased out over it. The bag always covers the stoma, which is not modelled.

## While the figure moves

Parts are fitted again in every `human.setPose()`. After direct bone edits, a solver, `human.updateControls()` or a step of the [garment motion](drape.md), fit them yourself:

```js
import { createGarmentMotion } from 'parametric-human/solvers/garment-motion';
import { fitOrthotics } from 'parametric-human/accessories/orthotics';

const cloth = createGarmentMotion(walker);

function frame(pose, seconds) {
  walker.setPose(pose);
  cloth.step(seconds);
  fitOrthotics(walker);
}
```

Fitting a part takes tens of milliseconds. In a crowd or during speech, fit a few times per second or [export](exports.md) the figure in its pose.
