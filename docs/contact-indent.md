# Contact indentation

Use `createContactIndent(human)` from `parametric-human/solvers/contact-indent` to deform an adult figure where a prop, hand or strap presses it. The controller works on the current pose and LOD. It updates the mesh positions and shading normals, and can darken compressed fabric through its existing vertex colors.

## Apply a contact

Pose and fit the figure first. Measure each contact on the unloaded surface of the posed mesh, in world coordinates. For a pad against a button, point the normal from the pad towards the button, and align the button face perpendicular to that normal. The loaded face sits `depth` metres inward from the unloaded point. Keep the button within the flat part of the footprint.

```js
const { createContactIndent } = await import('parametric-human/solvers/contact-indent');
const releaseContact = createContactIndent(human);
const skinMesh = human.lod[0].find(mesh => mesh.material.name === 'Human_skin');

function pressButtonPad(point, normal, tangent, penetration) {
  const [contact] = releaseContact.apply([{
    mesh: skinMesh,
    kind: 'pad',
    point,
    normal,
    tangent,
    radii: [.012, .015],
    penetration,
  }]);
  return contact.depth;
}
```

Call `clear()` before changing the pose, LOD, wardrobe or contact measurements. Apply the whole contact list after fitting and render with the latest result. `apply([])` releases all contacts. `dispose()` restores the source geometry and releases the controller's buffers. Use one controller per figure and pass the meshes from the LOD you intend to render.

Every mesh in a contact stack must belong to that figure or be a loose prop outside any figure's hierarchy.

## Shape the footprint

| Kind | Placement and shape |
| --- | --- |
| `pad` | Center on the fleshy fingertip or palm facing the rigid surface. Keep the depth reach shorter than the thickness of the digit. Use a broader ellipse for the palm. |
| `skin` | Place the ellipse on bare skin under a watch or belt. Align the long axis with the band. Sample a curved band with several local contact frames. |
| `fabric` | Place the footprint on the fitted garment under a palm, forearm, belt or bag strap. Use a narrower cross-section for a strap. Include each compressible layer under the cloth in `under`, from outermost to innermost. |
| `face` | Center on the soft cheek or jaw. Use `presser: 'finger'` for a fingertip or `presser: 'pillow'` for a broader contact. Point the tangent in the direction of slip. |

`point`, `normal` and `tangent` accept triples or Three.js vectors. The tangent defines the first axis of `radii` and is projected onto the contact plane. `radii`, `reach`, `penetration`, `maxDepth` and `clearance` use metres. `force` uses newtons and `stiffness` uses newtons per metre. Either load input works on its own. Together they add before the compliance curve. `shear` ranges from −1 to 1 and defaults to 0.42.

The load curve limits deep compression. A smooth rim receives displaced volume. The controller adds triangles around loaded fabric so the depression and rim stay rounded, including at a seam. A tight fabric footprint limits the height of the raised shoulders and reduces the depth of the contact if needed. For fabric with an enabled vertex color channel, `shadow` controls the maximum color reduction and defaults to 0.20. Scene lighting and shadows supply the occlusion on other materials.

A facial contact defaults to `presser: 'finger'`. It limits each radius to 14 mm and fades to zero within twice that radius. The assembled figure's eye and mouth joints locate the orbital rim, cheekbone and jaw, where the skin moves less. Positive `shear` moves the skin slightly along the tangent and raises a short fold on that side. Negative values reverse the effect. Coarse or clipped patches with too little room for a rim can return a scale of zero.

## Fit skin and fabric together

A layered contact moves each surface along the same normal. The controller checks the gap across projected triangles and reduces the load where the layers would cross. It preserves any original gap thinner than `clearance`, which defaults to 0.25 mm. Use an already fitted stack and an outward normal that sees each layer in the patch. Include the skin even where the garment hides it. Keep facial shear on a single surface.

`apply()` returns one result per contact. `depth` is the effective indentation at the footprint center and `scale` reports how much of the compliant request was applied. `initialOverlap` flags a crossing in the supplied layers before that contact. Refit the stack if that flag is set. Place overlapping contacts in the same outer-to-inner stack so each pass can check the preceding one.

The solver takes contact frames and loads from your scene. Use your grip, touch, strap or animation system to supply them each frame. Thin fabric and fine facial folds resolve best at the detailed LOD.
