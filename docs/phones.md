# Phones and screen interaction

A phone is a Three.js group in metres. Use it as a product model or attach it to an assembled human with `createPhoneInteraction`. A live screen is optional. The hardware includes its own artwork and works without a canvas.

| Model | Width × height × depth in mm | Controls |
| --- | --- | --- |
| `smartphone_pro` | 75 × 159 × 8.3 | Three rear lenses and a separate camera control on the right rail |
| `smartphone_pro` with `size: 'large'` | 78 × 163.4 × 8.75 | The same controls on a larger frame |
| `smartphone` | 72 × 151 × 7.7 | Two rear lenses, power and volume |
| `flip_smartphone` | 71.5 × 166 × 6.9 open | Hinged upper panel, cover display and split inner display |
| `burner_phone` | 47 × 112 × 14 | Raised rubber keypad, navigation ring and LCD |

## Animate a shot

```js
import { assembleHuman, createHelperDriver } from 'parametric-human';
import { createPhone } from 'parametric-human/props/phones';
import { createPhoneScreen } from 'parametric-human/props/phone-screen';
import { createPhoneInteraction } from 'parametric-human/solvers/phone-interaction';

const human = assembleHuman(base, { wardrobe: ['long_sleeve', 'trousers'] });
scene.add(human.root);
const helpers = createHelperDriver(human);
const screen = createPhoneScreen({ clock: '16:42', app: 'photos' });
const phone = createPhone('smartphone_pro', { screen, glow: 0.55 });
const motion = createPhoneInteraction(human, phone, { seed: 17, hand: 'right' });

function draw(seconds) {
  const frame = motion.sample(seconds, { mode: 'scroll', direction: 'up' });
  helpers();
  renderer.render(scene, camera);
  return frame;
}
```

`sample(t, options)` seeks to absolute seconds. `step(dt, options)` advances from the last sample by a nonnegative interval. Both accept per-frame overrides of the constructor defaults. Pass an original body `pose` when you need a seated stance or root transform, or `standing` from [`planStanding`](life.md#ordinary-ways-to-stand) to the constructor for somebody who stands at ease. The solver applies the pose, directs the gaze, solves the arms and fingers, and parents the phone to the holding wrist. Calling `human.setPose` afterwards resets the solved joints. Run helper bones after the solve.

| Mode | Action |
| --- | --- |
| `idle`, `read` | Relaxed hold with breathing, slight wrist motion and eyes on the display. The default is `read`. |
| `scroll` | Swipe with the holding thumb. Set `direction` to `up` or `down`. |
| `type` | Choose `method` from `one_hand_thumb`, `two_hand_thumb` or `one_finger_index`. The last holds the phone in the opposite hand. The feature phone uses its physical keypad. |
| `tap` | Touch `{ u, v }` with the index finger at time zero. The finger lifts and repeats. |
| `photo`, `qr_scan` | Raise the phone and touch the shutter. Set `orientation` to `portrait` or `landscape`. Use `cameraButton: true` on the pro model for its right index control. In landscape both thumbs support the lower edge. |
| `film` | Record one-handed in landscape by default. The index rests on the top edge and the little finger supports the lower edge. Use `orientation: 'portrait'` for an upright recording. |
| `open` | Open the clamshell from 0 to 180 degrees between 0.12 and 0.72 seconds. Other modes use the flat display. |

One hand holds the phone the way its width asks for. Round a phone that fits the hand, the index finger lies along the back, the middle and ring fingertips fold round the far edge and the little finger carries the lower one. On a phone wider than 95% of the palm's length the fingertips stay on the back, and so do those with [long nails](hands.md#nails), whatever the phone. For two-thumb typing each hand holds its own half, and the fingers of the two hands stop at the middle. The skin rests on the case, and on the camera plate where a finger lands there. A hold is solved once for each hand and phone.

`hand` is the active hand or the first typing thumb, either `right` or `left`. The physical camera control fixes the active hand to the right. Keep scrolling, typing and opening in portrait.

In a mode for one hand the other one relaxes. `freeHand: 'busy'` leaves it as the pose has it, for example on the [pole of a tram](passengers.md#the-free-hand).

For a continuous take use `motion.sample(t, { mode: 'film', hand: 'left' })`. The timer reads elapsed scene seconds. The thumb rests beside the stop control, so there are no repeated shutter presses or tap contacts. Use `view.image` for the viewfinder content. Recording is a screen animation and does not access a camera or write a video file.

Each frame includes `pose`, `hands`, `centre`, `contacts` and the optional `display`. For each active hand, `target` is the world-space contact point, `point` includes the planned lift, and `pad` is the measured distal skin position. `tap` is `'pad'`, or `'nail'` where a [long nail](hands.md#nails) is in the way of the pad and touches the glass itself. `error` is the residual distance to `point` in metres. Check it when using unusual body proportions or a custom thumb sequence. Use `samplePhoneGesture(t, options)` for the device-independent gesture timing and normalized paths before keyboard layout and skin fitting.

## Script a conversation

```js
screen.set({
  app: 'messages', title: 'Sam', messages: [],
  style: {
    fontFamily: 'system-ui, sans-serif', backgroundColor: '#faf8f3',
    accentColor: '#166566', color: '#202e34',
    incoming: { backgroundColor: '#e5e7ea', borderRadius: 12 },
    outgoing: { backgroundColor: '#166566', color: '#ffffff', fontSize: 17 },
    keyboard: { backgroundColor: '#d8dfe2' }, key: { backgroundColor: '#ffffff' },
  },
});
screen.send('Which entrance?', 'them');
const text = 'South gate';
for (let i = 0; i < text.length; i++) {
  const { display } = motion.sample(i / 3.25, { mode: 'type', text });
  console.log(display.draft, display.pressed);
}
screen.send(text);
motion.sample(4, { mode: 'read' });
helpers();
renderer.render(scene, camera);
```

`send(text, from)` appends an incoming (`them`) or outgoing (`me`, the default) bubble, clears the draft and redraws immediately. Messages stay local. For seekable edits, pass a full `view: { app: 'messages', messages, draft }` on each frame. `set` persists changes and replaces each supplied field, including the style object. Colors accept CSS canvas colors. Numeric sizes use a 360 × 780 layout.

The typing gesture loops over letters A–Z and spaces. A supplied `text` uses the index finger by default for full keyboard reach. Single-hand and index strokes run at 3.25 keys per second, alternating thumbs at 4.9. Explicit thumb methods work best with letters on the active thumb’s side. The exported `phoneKeyboard` contains normalized key centers and sizes. Thumbs press the part of a key that lies closest to their working area, and the index finger presses its centre. Key feedback requires a pad within 0.5 mm of the surface and at most 2 mm from its goal. A message supplied directly to `send` can contain punctuation and line breaks.

## Choose a screen

Call `screen.sample(t, view)` to draw independently. During interaction the solver updates the screen. Typing selects messages, the camera modes select the viewfinder, and scrolling defaults to short video. Use `view` to supply content. The clock advances from the supplied 24-hour `HH:MM` value using scene seconds, including across midnight.

| App | Content fields |
| --- | --- |
| `clock` | `clock`, `date`, `image` |
| `messages` | `title`, `messages` as an array of `{ from, text }`, `draft`, `style` |
| `photos`, `microblog`, `social` | `author`, `location`, `caption`, `image`, optional `comment` |
| `dating` | `profile`, `location`, `image` |
| `short_video` | `author`, `caption`, `image`, `nextImage`, `scroll` in display heights |
| `camera` | `image`, `orientation`, `hand`, `shutter`, `scan`, `recording` |
| `assistant` | `prompt`, `reply`, `draft` |
| `search` | `query`, `results` as an array of `{ title, text }` |

These are offline screen compositions. Supply any loaded Canvas 2D image source, including a video or a canvas rendered from a second camera. Node callers can pass a compatible `canvas` to `createPhoneScreen`. Browsers create a 720 × 1560 canvas automatically.

## Hardware and rendering

`createPhone(id, { color, glow, openAngle })` exposes `root`, `width`, `height`, `depth` and local landmarks. The front normal is +Z and up is +Y. `screenPoint(u, v)` runs left to right and top to bottom from 0 to 1, following the rounded ends of each row. `setOpenAngle(degrees)` updates the lid and its landmarks. The cover uses the upper portion of the screen texture. The feature phone has twelve `keypad` points in reading order and a central `select`. The pro model exposes `cameraButton`. Use `createPhone('smartphone_pro', { size: 'large' })` for the larger shell. Both sizes place the button 37.5 mm above the bottom edge.

Use `screenTexture` instead of `screen` for a caller-owned Three.js texture. Set its color space to sRGB and `flipY = false`. For Cycles, transfer the display map to both base color and emission color, with emission strength set to `glow`. When baking a live canvas, capture the pixels after the interaction sample. Preserve the top-left texture origin during conversion.

Call `phone.dispose()` to detach the prop and release its geometry, materials and generated textures. Dispose any caller-owned textures or live screen separately with `texture.dispose()` or `screen.dispose()`.

The implementation uses MIT. The procedural hardware and built-in artwork use CC0 1.0.
