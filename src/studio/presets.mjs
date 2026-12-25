// Five ways to light a person for a photograph. Angles are degrees to the right
// of the camera and above the horizon, so a setup looks the same from any side.
// `size` is the radius of a lamp in metres, 3.2 m from the person: a wide lamp
// gives wide half shadows.
const setup = list => Object.freeze(list);

export const studioPresets = Object.freeze({
  // A large softbox beside the camera, a white card opposite, a cool strip behind.
  studio: setup({
    key: { color: 0xfff1e2, power: 2.9, angle: -42, lift: 31, size: .62 },
    fill: { color: 0xf0ede8, power: .62, angle: 40, lift: 8 },
    rim: { color: 0xdbe9ff, power: 2.6, angle: 146, lift: 34, size: .4 },
    sky: { top: 0xf4f3f1, ground: 0x6b5d54, power: .42 },
    wall: [0x2b3036, 0x7d868c, 0x3a2f2a], floor: 0x767b80, box: [.36, .62], panes: [1, 1],
  }),
  // A tall north window on one side of a pale room.
  window: setup({
    key: { color: 0xf6f9ff, power: 2.7, angle: -62, lift: 20, size: 1.0 },
    fill: { color: 0xfff0de, power: .58, angle: 46, lift: 10 },
    rim: { color: 0xfff3e4, power: 1.15, angle: 158, lift: 24, size: .7 },
    sky: { top: 0xeaf1fb, ground: 0x9a8875, power: .62 },
    wall: [0x8f8f8a, 0xd8d6cd, 0x453c30], floor: 0xb1aca2, box: [.36, .74], panes: [2, 3],
  }),
  // Low sun through a slatted blind.
  blinds: setup({
    key: { color: 0xffe6c8, power: 3.9, angle: -38, lift: 24, size: .014 },
    fill: { color: 0xdfe8f6, power: .50, angle: 48, lift: 12 },
    rim: { color: 0xcfe0ff, power: 1.3, angle: 150, lift: 30, size: .5 },
    sky: { top: 0xe9eefa, ground: 0x7a6553, power: .46 },
    wall: [0x5a5149, 0xa28f78, 0x2c241c], floor: 0x8a7d6e, box: [.26, .34], panes: [1, 9],
    slats: { pitch: .064, open: .60, tilt: 6 },
  }),
  // The sun goes down behind the person, the sky fills from the front.
  sunset: setup({
    key: { color: 0xffdcbb, power: 2.1, angle: -54, lift: 16, size: .55 },
    fill: { color: 0xc6d6f4, power: .66, angle: 34, lift: 22 },
    rim: { color: 0xff9a4e, power: 8.5, angle: 142, lift: 15, size: .14 },
    sky: { top: 0xb7c8ea, ground: 0x7d5a48, power: .46 },
    wall: [0x3f2c3a, 0xb8663a, 0x4a2430], floor: 0x7a5f55, box: [.30, .42], panes: [1, 1],
  }),
  // Blue evening outside and one warm lamp in the room.
  dusk: setup({
    key: { color: 0xffcf9d, power: 4.2, angle: 48, lift: 26, size: .5 },
    fill: { color: 0x9fbcf2, power: .95, angle: -52, lift: 14 },
    rim: { color: 0x7fa8ff, power: 2.7, angle: -148, lift: 28, size: .55 },
    sky: { top: 0x9db7ea, ground: 0x4a4350, power: .44 },
    wall: [0x171d2b, 0x435a7c, 0x43302a], floor: 0x4a5162, box: [.32, .46], panes: [1, 1],
  }),
});
