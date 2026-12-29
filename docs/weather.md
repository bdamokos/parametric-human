# Wind, rain and umbrellas

`createWeather` is one wind and one rain for everything on a figure. Hair, coat tails, skirt hems, drawstrings and scarves meet the same gust as it passes. Rain darkens cloth, makes skin shine and lets hair hang heavier. `createUmbrella` builds an umbrella, and `createUmbrellaHold` puts it in a hand and leans it into the rain. Everything here is opt-in, and a figure without weather moves and looks as before. Lengths are in metres, time in seconds and speeds in m/s.

## Walk through the rain

```js
import { assembleHuman } from 'parametric-human';
import { createUmbrella } from 'parametric-human/props/umbrella';
import { createGarmentMotion, createHairPhysics, evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { createUmbrellaHold } from 'parametric-human/solvers/rain';
import { createRainfall, createWeather, createWetLook } from 'parametric-human/solvers/weather';

const human = assembleHuman(base, {
  hair: 'long_layers', accessories: ['knit_scarf'],
  wardrobe: ['rib_turtleneck', 'a_line_skirt', 'chelsea_boot', 'peacoat'],
});
human.setPose({ surfaceY: 0 });

const weather = createWeather({ velocity: [-1, 0, -4], turbulence: .25, rain: 4 });
const umbrella = createUmbrella({ type: 'stick' });
const hold = createUmbrellaHold(human, umbrella, { hand: 'right', weather });
const clothes = createGarmentMotion(human, { weather });
const hair = createHairPhysics(human, { weather });
const look = createWetLook(human, weather, { umbrella });
const drops = createRainfall(weather, { umbrella });
scene.add(human.root, umbrella, drops);

const walk = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 8 }, armSwing: { right: false } });

function draw(seconds, dt) {
  weather.step(dt);
  evaluateLocomotionPose(human.skeleton, walk, seconds);
  hold.update({ velocity: [0, 0, 1.3] });
  clothes.step(dt);
  hair.step(dt);
  look.update();
  drops.userData.update(camera, 1080);
  renderer.render(scene, camera);
}
```

Keep this order in every frame: weather, pose, umbrella, clothes, hair, look. Leave out what you don't need. The wind works without rain, and the umbrella works without weather.

## The weather

| Option | Meaning |
| --- | --- |
| `velocity` | Mean wind in world space, default `[0, 0, 0]`. A light breeze is 2 to 3 m/s, a fresh one 8 to 10. |
| `turbulence` | How much the gusts vary, as a share of the mean wind from 0 to 1. Default 0.2; about 0.1 over open water and 0.3 between houses. |
| `rain` | Millimetres per hour. Drizzle is below 1, steady rain about 4, a downpour 20 and more. |
| `wetness` | How wet everything is at the start, from 0 to 1 |
| `seed` | The same seed always gives the same gusts. |

`velocity`, `turbulence`, `rain` and `wetness` can be changed on the weather at any time. A gust is a pattern in space that travels with the wind, so two people 5 m apart feel it one after the other.

| Method | Effect |
| --- | --- |
| `step(dt)` | Moves the gusts on. In rain, `wetness` rises: 4 mm per hour soaks clothes in about ten minutes. Without rain it falls again over some 40 minutes. |
| `seek(seconds)` | Goes to the gusts of any moment, for offline frames. It leaves the wetness alone. |
| `at(x, y, z)` | The wind at a place now, for your own flags, leaves or smoke |
| `drops()` | The velocity of a falling drop |

One weather can serve a whole street. Step it once per frame.

## Hair and clothes in the wind

Pass `weather` to [`createHairPhysics`](hair-physics.md) and [`createGarmentMotion`](drape.md#animate-fitted-clothing). Walking counts too: someone who walks at 1.4 m/s in still air feels a breeze from the front.

- **Hair.** Free lengths stream away from the wind and lift with a gust. Short hair leans. Wet strands draw together, weigh more and move less.
- **Clothes.** Coat tails, skirt hems, open fronts and hood cords swing away from the wind, fall in folds and flutter at their free edge. On the windward side the cloth lies against the legs and takes their shape. Wet cloth is heavier, so it swings less and settles sooner.
- **Scarves.** The hanging ends of `knit_scarf` fly with a wind from behind or the side. One from the front presses them on the chest and sweeps both tips to one side.

## The wet look

`createWetLook(human, weather, options)` changes the materials that a figure already has. It adds no textures and no vertex attributes. Call `update()` before drawing, and `dispose()` to put the materials back.

| Surface | When wet |
| --- | --- |
| Woven and knitted cloth | Dark spots at first, then darkens as it soaks, from the shoulders and other parts that face the rain to all over. Soaked cloth clings and creases |
| Leather, rubber and the canopy | Darken a little, turn glossy and carry beads of water |
| Skin | A film of water with a sharper shine, and drops, some of which run down |
| Hair | Darker, in thinner locks, with a narrower shine |

| Option | Meaning |
| --- | --- |
| `umbrella` | Whatever its open canopy shields from the slanted rain stays dry. |
| `things` | Other objects in the rain, by default the umbrella |
| `floor` | Height of the ground, where shoes and hems catch the splash |

For a still, set `weather.wetness` yourself instead of waiting for the rain.

## Falling rain

`createRainfall(weather, options)` returns a mesh with every drop in one draw call. The drops slant with the wind, stop at an open `umbrella`, drip off its ribs and splash up from the bottom of the box. Call `drops.userData.update(camera, pixels)` before drawing, with the height of the picture in pixels, and `drops.userData.dispose()` at the end.

| Option | Default | Meaning |
| --- | --- | --- |
| `size`, `position` | `[5, 3.4, 5]`, `[0, 1.7, 0]` | The box that the rain fills, and its middle. Its bottom is the ground. |
| `exposure` | `1 / 70` | Shutter time. A longer one draws longer streaks. |
| `count` | from `weather.rain` | Number of drops |
| `color`, `opacity`, `seed` | `'#dfe8ee'`, `.75`, `0` | Look and pattern |

## The umbrella

`createUmbrella(options)` returns a `Group`. Its origin is the middle of the grip and +Y runs up the shaft.

| Option | Values |
| --- | --- |
| `type` | `'stick'`, a long umbrella with eight ribs, or `'compact'`, whose shaft and ribs fold |
| `handle` | `'crook'`, the curved J of a stick umbrella, or `'straight'` |
| `open` | From 0, rolled up and strapped, to 1 |
| `level` | `'film'`, `'live'` or `'crowd'`: about 50,000, 13,000 and 2,500 triangles |
| `size` | Scale of the canopy from 0.7 to 1.4 |
| `colors` | Colours by material: `canopy`, `ribs`, `shaft`, `metal`, `plastic`, `wood`, `rubber` |

```js
const compact = createUmbrella({ type: 'compact', open: 0, colors: { canopy: '#7a2230' } });
compact.userData.setOpen(.4); // ribs, runner and cloth move together
```

`umbrellas` holds the measures of both types. `userData.materials` gives you the materials, and `userData.dispose()` frees the model.

## In the hand

`createUmbrellaHold(human, umbrella, options)` works on top of any pose of somebody who stands or walks: a [walk](walking.md), an arrival, a wait or [idle life](life.md). It takes over one arm, draws the shoulders up and tucks the chin. The shaft leans against the slanted rain, up to about 34°, and follows the slow part of the gusts.

| Option | Default | Meaning |
| --- | --- | --- |
| `hand` | `'right'` | Which hand holds it |
| `weather` | none | What to lean into. Without it the umbrella is held upright. |
| `hunch` | 1 | How much the wearer draws in from the rain, from 0 to 1 |
| `clearance` | 0.03 | Room between the frame and hair or hat |

The hold measures the hair and hat of the figure once, and lifts the canopy over an afro or a fedora. Create it again when they change.

`hold.update({ raise, velocity })` returns `positionError` (how far the hand misses the grip), `tilt` in radians, `clearance` and the `wind` that the wearer feels. `velocity` is how fast the wearer moves. `raise` goes from 0, carried low beside the leg, to 1, held overhead. A long umbrella that is rolled up is carried where it balances and slides through the hand on its way up. To close the umbrella on the way down, move both:

```js
function lower(t) {
  human.setPose({ surfaceY: 0 });
  umbrella.userData.setOpen(1 - Math.min(1, 2 * t));
  hold.update({ raise: 1 - t });
}
```

Turn off the arm swing of that hand in the walk plan with `armSwing: { right: false }`.

## Sources

| What | Source |
| --- | --- |
| Gusts carried along by the mean wind | Taylor (1938), *The spectrum of turbulence* |
| Strength of gusts by size | Kaimal et al. (1972), *Spectral characteristics of surface-layer turbulence* |
| Speed of falling drops, 6.5 m/s for 2 mm | Gunn and Kinzer (1949), *The terminal velocity of fall for water droplets in stagnant air* |
| Number of drops in the air | Marshall and Palmer (1948), *The distribution of raindrops with size* |
| Darker wet cloth | Lekner and Dorf (1988), *Why some things are darker when wet* |
