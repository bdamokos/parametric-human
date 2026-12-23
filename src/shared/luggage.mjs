// A case that rolls behind the hand. `size` is the case without its handle.
// `pull.length` runs from the floor under the wheels to the middle of the grip
// while the case stands upright.
export const trolleyCase = Object.freeze({
  id: 'trolley_case', label: 'Cabin case', size: [.38, .53, .22],
  wheels: { fixed: { x: .14, z: 0, r: .026 } },
  pull: { length: 1.0, z: -.014, half: .062, radius: .0125 },
});
