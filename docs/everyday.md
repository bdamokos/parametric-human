# Everyday props

Import `createEveryday` from `parametric-human/props/everyday`. Each call makes one prop. Add its `root` to the scene and position it in metres. The origin is at the bottom centre, with +Y up and +Z away from the reader. Call `dispose()` to detach the prop and release its geometry and materials.

| Name | Model | Colours to try |
| --- | --- | --- |
| `flask` | Insulated flask with a screw cap and carry loop | `enamel`, `lid` |
| `coffee` | Takeaway cup with a ribbed sleeve and sip lid | `paper`, `kraft`, `lid` |
| `notebook` | Hardback and pen in an elastic loop | `cloth`, `paper`, `ribbon` |
| `laptop` | Open laptop with a 13-inch display | `alloy`, `keys`, `screen`, `sea` |

For example, `createEveryday('flask', { level: 'preview', colors: { enamel: '#963829' } })` makes a red flask. The default level is `live`. Choose `crowd` for distant views.

## In the hand

Give the prop’s `object` to [planManipulation](manipulation.md). Pass the result of `plan.sample(seconds)` to `prop.apply(frame)` before running the helper driver. The cup uses [planDining](dining.md) for a sip, standing or seated. The flask rises 6 cm. The notebook and laptop slide 3 cm towards the reader and back. Set the counter at the same height as the prop and leave the near edge projecting about 4 cm for the thumbs. Each is rigid, including the notebook’s pen. For writing, use [the separate pen](manipulation.md).

For a standing adult at the origin facing +Z, start with these right-hand placements. For a left-hand lead, pass `hand: 'left'` to both functions and mirror X. Adjust the height and reach for the figure’s stature.

| Prop | `position` in metres | Grip |
| --- | --- | --- |
| `flask` | Planner default | Around the body |
| `notebook` | `[-.16, 1.14, .565]` | One hand on the near edge |
| `laptop` | `[0, 1.14, .565]` | Both hands on the near edge |
