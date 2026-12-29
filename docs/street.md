# Street props

Import `createStreet` and `streetWear` from `parametric-human/props/street`.

## Basket

`createStreet('basket')` returns a shopping basket with a horizontal handgrip. Pass its `object` to [planManipulation](manipulation.md). For a right-handed lift, start with `{ hand: 'right', position: [-0.245, 0.767, 0.411] }`. Reverse the sign of the first coordinate for the left hand. At each sample, copy `moving.position` and `moving.rotation` into the root with `root.position.fromArray(moving.position)` and `root.quaternion.fromArray(moving.rotation)`.

The basket has a Three.js `root` and a `dispose()` method. Pass a second argument to select `level` or change colours, for example `{ level: 'preview', colors: { shell: '#447a65' } }`. Use `shell` for the basket and `plastic` for the handle.

## Camera and mat

Register the two accessories once with `for (const [id, part] of Object.entries(streetWear)) library.accessories.register(id, part)`, using `library` from `parametric-human`.

Use `accessories: ['mirrorless']` for a camera hanging at the chest or `accessories: ['yoga_mat']` for a roll carried at the left side. Set `color` on the accessory to change the camera body or mat foam. The straps fit the dressed torso at assembly time and travel with the chest. These are standing poses. Check clearance if you raise an arm or bend the trunk.
