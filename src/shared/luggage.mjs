// A case that rolls behind the hand. `size` is the case without its handle.
// `pull.length` runs from the floor under the wheels to the middle of the grip
// while the case stands upright.
export const trolleyCase = Object.freeze({
  id: 'trolley_case', label: 'Cabin case', size: [.38, .53, .22],
  wheels: { fixed: { x: .14, z: 0, r: .026 } },
  pull: { length: 1.0, z: -.014, half: .062, radius: .0125 },
});

// A case that rolls upright on four casters beside whoever pushes it, by a
// handle on the side towards them. Its origin is on the floor under its middle.
export const spinnerCase = Object.freeze({
  id: 'spinner_case', label: 'Spinner case', size: [.36, .5, .22],
  wheels: { casters: { x: .14, z: .07, r: .024, trail: .016 } },
  pull: { length: .94, z: -.075, half: .062, radius: .0125 },
});

// A backpack that stands on the floor and is carried by the loop on its top.
// The loop runs along x, `height` above the floor at the middle of its grip.
export const travelPack = Object.freeze({
  id: 'travel_pack', label: 'Backpack', size: [.3, .46, .19],
  loop: { height: .505, half: .042, radius: .009 },
});
