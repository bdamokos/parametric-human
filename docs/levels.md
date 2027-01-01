# Levels

A level says how much work a figure may take, from a face in a crowd to a film frame.

```js
import { assembleHuman } from 'parametric-human';

assembleHuman(base, { ...recipe, level: 'live' });                          // the default
assembleHuman(base, { ...recipe, level: { ms: 8 } });                       // what fits in 8 ms per frame
assembleHuman(base, { ...recipe, level: { ms: 3, pixels: 400 } });          // the figure stands 400 px tall
assembleHuman(base, { ...recipe, level: { name: 'live', hair: 'solid' } }); // one part your way
```

| Level | Meant for | Drawn with |
| --- | --- | --- |
| `crowd` | [Dozens to hundreds of people](crowd.md) | WebGL, or a few draw calls for everybody once baked |
| `live` | People you talk to | WebGL, every frame |
| `preview` | Portraits and checks | WebGL stills, or Cycles in seconds |
| `still` | Pictures | [Cycles](offline.md) in minutes |
| `film` | Close-ups at cinema size | [Cycles](offline.md) in an hour or more |

![One person at every level, close up and full length: crowd, live and preview in WebGL, then preview, still and film in Cycles](media/levels.webp)

The upper row is far closer than a baked double is made for. In a crowd, a [full figure takes over](crowd.md) before anybody gets that large.

A named level always takes the same steps, so everybody gets the same detail whatever they wear:

| Part | Steps, light to rich | `crowd` | `live` | `preview` | `still` | `film` |
| --- | --- | --- | --- | --- | --- | --- |
| `body` | `coarse`, `full`, `round` (head, neck and bare adult feet subdivided, adult knees and elbows finer), `smooth` (all of it), `displaced` | `coarse` | `round` | `smooth` | `smooth` | `displaced` |
| `skin` | `plain`, `mapped`, `layered` | `plain` | `mapped` | `layered` | `layered` | `layered` |
| `eyes` | `painted`, `layered`, `fine` | `painted` | `layered` | `fine` | `fine` | `fine` |
| `hair` | `solid`, `cards`, `dense`, `strands` | `solid` | `cards` | `dense` | `strands` | `strands` |
| `cloth` | `plain`, `woven`, `draped` | `plain` | `woven` | `draped` | `draped` | `draped` |
| `trim`: accessories | `simple`, `fitted`, `fine` | `simple` | `fitted` | `fine` | `fine` | `fine` |
| `motion` of clothes | `joints` (settle once, then follow the joints), `settled` (in every pose) | `joints` | `settled` | `settled` | `settled` | `settled` |

A base built without skin maps keeps `plain` skin.

## Give it a budget

`{ ms: 8 }` starts everybody at the lightest steps and buys the ones that add most to the look per millisecond until the time is used up. The time covers drawing the figure, its shadow and `setPose`. `pixels` is the height of the whole figure on screen, or what it would be in a close-up that crops it. Detail smaller than half a pixel is left out, however much time there is.

A bob, a T-shirt, jeans, sneakers and a watch get this:

| Budget | On screen | `body` | `skin` | `eyes` | `hair` | `cloth` | `trim` | `motion` | Estimate |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 ms | 100 px | coarse | plain | painted | solid | plain | simple | joints | 1.1 ms |
| 2 ms | 300 px | full | mapped | layered | solid | plain | simple | joints | 1.6 ms |
| 4 ms | 600 px | full | layered | layered | cards | draped | fitted | joints | 3.9 ms |
| 8 ms | 1080 px | full | layered | layered | dense | draped | fitted | joints | 7.5 ms |
| 16 ms | 1080 px | full | layered | layered | dense | woven | fitted | settled | 15.6 ms |
| 33 ms | 1080 px | round | layered | layered | dense | draped | fitted | settled | 27.1 ms |

The estimate of the first row is the least a full figure takes with these clothes. For less, [bake people into a crowd](crowd.md).

Read the result back:

```js
const { budget, parts, estimate, skipped } = human.level;
// parts    { body: 'round', skin: 'mapped', …, motion: 'joints' }
// estimate { body: 1.2, …, total: 7.4 }
// skipped  [{ part: 'motion', step: 'settled', reason: 'takes 9.6 ms more, over the budget' }, …]
```

`planLevel(level, { recipe })` answers the same question without building anything.

## Measure your device

The times come from tables of counted draws, vertices and pixels and of timed hooks, valued at the speed of one laptop with integrated graphics. The same recipe and budget therefore give the same figure everywhere. To fit a budget to the machine in front of you, measure it:

```js
import { measureDevice } from 'parametric-human';

const device = await measureDevice(renderer); // takes under a second
assembleHuman(base, { ...recipe, level: { ms: 8, device } });
```

`human.cost()` returns `{ parts, pose }`: what the figure draws, counted per part, and the milliseconds that `setPose` takes, the middle one of the last five calls. Asking changes nothing, so a running scene can do it at any time.

## Change level while running

`human.setLevel({ ms: 3, pixels: 200 })` moves a figure to its light meshes or to `motion: 'joints'` and `human.setLevel()` brings it back. It keeps everything it was built with and can't go beyond that.

`human.setLOD(1)` shows the light meshes and nothing else. Nothing switches by distance on its own: call it from your scene, for example once a figure is more than 5 m away. A [crowd](crowd.md) swaps its full figures itself.

## In a plugin

Read the step of a part instead of the name of the level:

```js
import { definePlugin } from 'parametric-human';

const beads = definePlugin({
  id: 'beads',
  install({ figure }) {
    const segments = figure.atLeast('trim', 'fine') ? 48 : 16;
  },
});
```

`figure.detail` holds the step of every part, for example `figure.detail.hair === 'solid'`. Meshes that a plugin adds are counted, timed, [baked into crowds](crowd.md) and [exported](offline.md) without registration.

In WebGL every material of a figure is lit at a point inside its triangles, so seams, nostrils and collars stay clean from afar. If your material adds a value of its own to the shader, declare it with `varying` in both the vertex and the fragment shader.

A plugin can ask for finer, curved skin round any part of an adult, for example under a raised badge or a brace, without a new build of the base:

```js
import { Vector3 } from 'three';
import { definePlugin } from 'parametric-human';

const badge = definePlugin({
  id: 'badge',
  refineEdges(base, figure) {
    const centre = new Vector3(.08, 1.25, .1), a = new Vector3(), b = new Vector3();
    return ({ position }) => (i, j) => {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, j);
      return a.distanceTo(b) > .004 && a.add(b).multiplyScalar(.5).distanceTo(centre) < .03;
    };
  },
});
```

`refineEdges(base, figure)` returns `attributes => (i, j) => boolean`, or nothing to ask for nothing. `base` holds `geometry`, `bindMatrix` and `skeleton` of the resting base, and `attributes` its `position`, `normal`, `skinIndex` and `skinWeight` with the vertices added so far. The inner function tells whether to divide the edge between two vertices. It is asked in two rounds, the second time with the halves of the first, so set a shortest length. New vertices lie on the curve of the skin and follow every morph and pose.

Decide by `base` and `attributes`, never by the recipe, so that every person has the same vertices. The hook takes effect where the level gives the body at least the step `round`, which is from `live` up. It runs after the `install` of the plugins you pass. Figures of [children](children.md) refuse it with a `RangeError`.

Add a part of your own with steps from light to rich:

```js
import { definePart } from 'parametric-human';

definePart('nails', {
  steps: [
    { name: 'painted' },
    { name: 'modelled', size: 2, gain: 1, work: { draws: 2, vertices: 3 } },
  ],
  levels: { crowd: 'painted' },
});
```

Figures assembled before the call keep the first step. `size` is the smallest feature the step adds in millimetres, `gain` its weight against the built-in parts (most are 1 to 6) and `work` what it takes: `draws`, thousands of `vertices`, `fill` in shaded megapixels for a figure 1000 px tall and `hook` in milliseconds per pose.
