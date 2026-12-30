# Photographic studio

`parametric-human/studio` lights figures for photographs in Three.js. It sets up a room with one of five kinds of light, and while nothing moves it turns the picture on the canvas into a refined still. The rest of the package neither needs nor loads it; [`createStudioLights`](../CONTRACT.md) stays the small rig for everything else.

```js
import { createPhotoStudio } from 'parametric-human/studio';

renderer.shadowMap.enabled = true;
const studio = createPhotoStudio({ renderer, scene, camera, humans: [human], preset: 'window' });

let playing = true;
function frame(now) {
  if (playing) {
    human.setPose({ gaze: [0, 1.6, 2] });
    studio.moved(now);
  }
  studio.render(now); // in place of renderer.render(scene, camera)
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
```

The studio notices when the camera moves. Tell it about anything else with `studio.moved()`. Figures should have the [level](levels.md) `preview` or above.

## Light

| Preset | Key light | Behind the person | Backdrop |
| --- | --- | --- | --- |
| `studio` | Softbox beside the camera | Cool strip light | Grey paper |
| `window` | Tall window on one side | Pale daylight | Light wall |
| `blinds` | Low sun through slats | Cool daylight | Wall with the same stripes |
| `sunset` | Warm sky | Low orange sun | Orange and plum |
| `dusk` | Lamp in the room | Blue evening light | Dark blue |

`studio.setPreset('dusk', { key: { angle: 20, power: 1.8 } })` changes the light, and any part of a preset with it. Angles count from the camera, in degrees to the right and above the horizon, and the lights turn with it. Pass `follow: false` to leave them in the room; `studio.aim()` then turns them once. The eyes mirror the softbox, the window or the slats.

The backdrop is one sheet of paper that curves from floor to wall without an edge. `floor` sets its height, and `backdrop: false` keeps your own room.

## Stills

After a third of a second without movement, each frame adds one sample to a running mean in linear light:

- The key light and the light behind the person move over the area of a real lamp. A shadow is sharp where two surfaces touch and gets softer with distance. The shadow map has up to 4096 texels a side, and in a close picture it covers only what the camera sees.
- Light spreads a few millimetres inside the skin, red the furthest.
- Surfaces that nearly touch keep light from each other, and feet darken the floor within 7 cm.
- Light from behind shines through ears, nostrils and fingers by the millimetres of flesh in its way.
- Edges and single hairs become smooth. The picture ends with up to twice as many pixels each way as the screen.

While the scene moves, none of this runs and no memory is held for it. Between two samples the scene is as your page left it, so you can draw it elsewhere too.

| Option | Default | Meaning |
| --- | --- | --- |
| `budget` | 192 MiB | Bytes of graphics memory for a still. With less, the shadow map shrinks to 3072 or 2048 texels first, then the picture |
| `samples` | 128 | Samples at each size, at most |
| `seconds` | 15 | Time until it stops at the latest |
| `wait` | 300 | Milliseconds of rest before it begins |
| `stills` | `true` | `false` draws the light alone |
| `onStatus` | | Called with `studio.status`: `phase` (`live`, `refining`, `settled`, `budget` or `unavailable`), `samples`, `tier`, `bytes`, `shadowSize` |

Stills need WebGL 2 with `EXT_color_buffer_float`. Without it the studio stays live.

`studio.add(human)` and `studio.remove(human)` change who is in the picture. Remove a figure before you dispose of it. `studio.dispose()` gives the scene and the materials back.

## Without the studio

`PausedRefinement` refines stills of any scene, with your own lights:

```js
import { PausedRefinement } from 'parametric-human/studio';

const sun = scene.getObjectByName('Key');
const still = new PausedRefinement(renderer, scene, camera, { lamps: [{ light: sun, size: 0.4 }] });

function draw(now, moving) {
  if (moving) still.reset(now);
  if (!still.render(now)) renderer.render(scene, camera);
}
```

`present()` draws the best picture so far onto the canvas again. A finished picture stays until the next size has caught up.

A page that wants its still at once can take the samples in a row, before it draws anything else:

```js
const still = new PausedRefinement(renderer, scene, camera, { wait: 0 });
for (let i = 0; i < 24; i++) still.render(0);
still.present();
```

Up to 40 samples taken this way all go into one picture at the size of the screen, as long as `samples` is higher than their number. The same time in every call keeps `seconds` from ending it early. After more samples the still goes on to the next size.

`size` is the radius of a directional light in metres. `closeShadow(light, camera, meshes)` returns the edges of a shadow camera that fits a close picture, or `null` if it needs the whole map.

## Close pictures

Close to the skin, the texels of its relief and colour are larger than the pixels. The studio reads them through a cubic B-spline, so pores keep round edges at any distance. From about a hand's breadth away it adds finer furrows between the large ones. This holds for live frames too.
