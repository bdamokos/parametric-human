// The ways in which people lie, as the joints they start from and what comes to
// rest on what. Joint controls as in a pose entry, in degrees. `a` is the side
// someone lies on and `b` the other one. How often people take each way and
// what it looks like: docs/lying.md. The angles are choices within the range
// that a relaxed joint keeps by itself.
const mirror = ([left, up, front], s) => [s * left, up, front];

// Arms on the back. `v` is a small difference of this person: v(spread).
// `on` rests on the bed, and what is also `loose` on the bed or the body.
const BACK_ARMS = {
  // Beside the body, half turned in.
  sides: v => ({ shoulder: { raise: 0, abduct: 16 + v(5), twist: -22 + v(6) }, elbow: { flex: 19 + v(7) }, wrist: { flex: 9, twist: 0 }, on: ['upperarm', 'forearm', 'hand'], palm: [[0, -1, 0], .3], edge: .6 }),
  belly: v => ({ shoulder: { raise: 10 + v(3), abduct: 21 + v(4), twist: -62 + v(5) }, elbow: { flex: 86 + v(6) }, wrist: { flex: 10 }, on: ['upperarm', 'hand', 'fingers'], loose: ['hand', 'fingers'], bodyRest: ['pelvis', 'chest'], palm: [[0, 0, -1], .16, 'trunk'], aim: { frame: 'trunk', at: [.055 + v(.015), .54 + v(.05), null], loose: .02 }, rides: true, elbowRest: true, edge: .25 }),
  // The hand beside the pillow.
  up: v => ({ shoulder: { raise: -4, abduct: 82 + v(9), twist: 72 + v(6) }, elbow: { flex: 82 + v(12) }, wrist: { flex: 6 }, on: ['upperarm', 'forearm', 'hand'], palm: [[0, 1, 0], .5], edge: .45 }),
};
const FRONT_ARMS = {
  up: v => ({ shoulder: { raise: 12, abduct: 83 + v(8), twist: 80 + v(5) }, elbow: { flex: 84 + v(12) }, wrist: { flex: 10 }, on: ['upperarm', 'forearm', 'hand'], palm: [[0, -1, 0], .4], edge: .34 }),
  down: v => ({ shoulder: { raise: 0, abduct: 18 + v(5), twist: -45 + v(8) }, elbow: { flex: 16 + v(6) }, wrist: { flex: 9 }, on: ['upperarm', 'forearm', 'hand'], palm: [[0, 1, 0], .4], edge: .7 }),
};
const both = (make, v) => ({ l: make(v), r: make(v) });

export const LYING_ARMS = {
  supine: { sides: 3, belly: 2, one_belly: 3, one_up: 1.5, up: .7 },
  prone: { up: 3, one_up: 2, down: 1 },
  lateral: { front: 3, along: 1.5 },
  curled: { front: 1 },
  recovery: { cheek: 1 },
  reclined: { lap: 3, one_lap: 2, sides: 2 },
};

export function describeLying(way, { arms, side, angle, knees, v, toss }) {
  const s = side === 'left' ? 1 : -1, a = side[0], b = a === 'l' ? 'r' : 'l';
  const joints = {}, limbs = {}, put = (name, value) => { joints[name] = value; };
  const arm = (which, { shoulder, elbow, wrist, clavicle, ...rest }) => {
    put('shoulder_' + which, shoulder); put('elbow_' + which, elbow); put('wrist_' + which, { flex: 0, abduct: 0, twist: 0, ...wrist });
    if (clavicle) put('clavicle_' + which, clavicle);
    limbs[which] = rest;
  };
  const leg = (which, hip, knee, ankle, on) => { put('hip_' + which, hip); put('knee_' + which, { flex: knee }); put('ankle_' + which, { invert: 0, ...ankle }); limbs[which].leg = on; };
  const out = { joints, limbs, pillow: { height: .1, length: .46, width: .7 }, root: { pitch: -90, roll: 0 }, trunk: ['pelvis', 'chest'] };
  if (way === 'supine' || way === 'reclined') {
    const back = way === 'reclined';
    put('spine', { lean: back ? 6 : 2, twist: v(1.5), side: v(1.5) });
    put('head', { pitch: back ? 10 : 9, yaw: v(9), tilt: v(3) });
    const lap = w => ({ ...BACK_ARMS.belly(w), aim: { frame: 'trunk', at: [.055 + w(.02), .53 + w(.04), null], loose: .025 }, elbow: { flex: 82 }, edge: .14 });
    const [one, two] = { sides: ['sides', 'sides'], belly: ['belly', 'belly'], one_belly: ['belly', 'sides'], one_up: ['up', toss < .25 ? 'belly' : 'sides'], up: ['up', 'up'], lap: ['lap', 'lap'], one_lap: ['lap', 'sides'] }[arms];
    const make = { ...BACK_ARMS, lap };
    // Two hands on one belly lie one above the other.
    const first = make[one](v), second = make[two](v);
    if (one === two && first.aim) { first.aim.at[1] += back ? .1 : .13; first.aim.at[0] -= .01; second.aim.at[1] -= .06; }
    arm(a, first); arm(b, second);
    for (const which of [a, b]) {
      const wide = which === a;
      const turned = (wide ? 40 : back ? 25 : 28) + v(4);
      leg(which, { raise: back ? angle * .83 + (wide ? 4 : 1) : 2, abduct: (back ? (wide ? 16 : 9) : 5) + v(2), twist: turned },
        (back ? (wide ? 13 : 7) : 5) + v(2), { flex: (wide ? 29 : 23) + v(4), invert: wide ? 7 : 4 }, ['calf', 'foot']);
      if (!knees) limbs[which].footFall = (wide ? back ? 35 : 40 : back ? 22 : 25) + v(2);
    }
    if (knees) {
      // Soles on the mattress.
      out.firm = .5;
      for (const which of [a, b]) {
        const bent = which === a;
        leg(which, { raise: (back ? angle * .8 : 0) + (bent ? 45 : 35) + v(4), abduct: (bent ? 18 : 8) + v(2), twist: bent ? 15 : 7 },
          (bent ? 85 : 74) + v(5), { flex: bent ? 9 : 13 }, ['foot']);
      }
    }
    out.root.pitch = back ? -90 + .92 * angle : -90;
    if (back) Object.assign(out.pillow, { height: .09 });
  } else if (way === 'prone') {
    Object.assign(out, { pillow: { height: .06, length: .46, width: .7 }, root: { pitch: -90, roll: 180 } });
    // The side the face looks to.
    put('spine', { lean: -3, twist: s * 3, side: v(2) });
    put('head', { pitch: -6, yaw: s * 72, tilt: s * -4 });
    const up = FRONT_ARMS.up(v), down = FRONT_ARMS.down(v);
    // The hand goes up on the side of the face.
    arm(a, arms === 'down' ? down : up); arm(b, arms === 'up' ? FRONT_ARMS.up(v) : FRONT_ARMS.down(v));
    const drawn = toss < .55 && arms !== 'down';
    if (drawn) {
      // One knee drawn up beside the body lifts that side of the pelvis a little.
      leg(a, { raise: 30 + v(5), abduct: 46 + v(4), twist: 54 }, 74 + v(7), { flex: 36 }, ['calf', 'foot']);
      Object.assign(out, { firm: .35 });
      out.root.roll += s * 12;
    }
    else leg(a, { raise: -1, abduct: 5 + v(3), twist: 8 + v(8) }, 10 + v(3), { flex: 48 }, ['calf', 'foot']);
    leg(b, { raise: -1, abduct: 5 + v(3), twist: -10 + v(10) }, 9 + v(3), { flex: 48 }, ['calf', 'foot']);
  } else {
    const curled = way === 'curled', aid = way === 'recovery', tip = aid ? 20 : curled ? 4 : 9;
    out.trunk = ['pelvis', 'shoulder_' + a];
    Object.assign(out, { pillow: { height: .15, length: .46, width: .7, fits: true }, root: { pitch: -90, roll: s * (90 + tip + v(2)) } });
    put('pelvis', { lean: curled ? -9 : 0, twist: 0, side: 0 });
    put('spine', { lean: curled ? 26 + v(4) : aid ? 0 : 7 + v(3), twist: s * (aid ? 6 : 2 + v(2)), side: 0 });
    put('head', { pitch: curled ? 12 + v(4) : aid ? -20 : 4 + v(3), yaw: s * (aid ? -19 : 2 + v(2)), tilt: 0 });
    // The lower shoulder comes forward from under the body, and its arm lies on
    // the mattress with the hand before the face.
    arm(a, aid ? { clavicle: { protract: 6, lift: 0 }, shoulder: { raise: 88, abduct: 0, twist: 10 }, elbow: { flex: 78 + v(6) }, wrist: { flex: 2 }, on: ['upperarm', 'forearm', 'hand'], palm: [[.83, .55, 0], .25], aim: { frame: 'aidArm', loose: .035 } }
      : { clavicle: { protract: 11, lift: 2 }, shoulder: { raise: 86 + v(6), abduct: 0, twist: 8 }, elbow: { flex: 108 + v(8) }, wrist: { flex: 8 }, on: ['upperarm', 'forearm', 'hand'], palm: [[0, -1, 0], .28], edge: curled ? .32 : .52, aim: { frame: 'pillowEdge', loose: .025 } });
    arm(b, aid ? { shoulder: { raise: 55, abduct: -8, twist: -38 }, elbow: { flex: 119 }, wrist: { flex: 0 }, on: [], palm: [[0, -1, 0], .055], aim: { frame: 'cheek', loose: .008 } }
      : arms === 'along' ? { shoulder: { raise: 4 + v(5), abduct: 2, twist: -14 }, elbow: { flex: 26 + v(6) }, wrist: { flex: 8 }, on: ['upperarm', 'hand', 'fingers'], loose: ['upperarm', 'hand', 'fingers'], bodyRest: ['thigh_' + b], palm: [[0, -1, 0], .4], aim: { frame: 'thigh', at: [0, -.12, null], loose: .05 } }
        : { clavicle: { protract: 8, lift: 0 }, shoulder: { raise: 34 + v(5), abduct: -12, twist: -42 }, elbow: { flex: 70 + v(8) }, wrist: { flex: 12 }, on: ['hand', 'fingers'], palm: [[0, -1, 0], .26], edge: .82, aim: { frame: 'before', at: [0, (curled ? -.25 : -.33) + v(.035), null], loose: .055 } });
    if (aid) {
      leg(a, { raise: 8, abduct: 0, twist: 12 + v(3) }, 12, { flex: 45 + v(2), invert: 14 }, ['calf', 'foot']);
      leg(b, { raise: 88, abduct: -20, twist: -9 + v(3) }, 88, { flex: 36 + v(2), invert: -11 }, ['thigh', 'calf', 'foot']);
      out.firm = .35;
    } else {
      out.firm = .5;
      const bend = curled ? [78, 94] : [18, 36];
      leg(a, { raise: bend[0] + v(5), abduct: 0, twist: 14 + v(4) }, bend[1] + v(7), { flex: 46 + v(2), invert: 15 }, ['thigh', 'calf', 'foot']);
      // The upper leg lies ahead of the lower one, its foot on the mattress.
      leg(b, { raise: bend[0] + (curled ? 13 : 30) + v(5), abduct: curled ? -6 : -16, twist: -9 + v(4) }, bend[1] + (curled ? 0 : 40) + v(7), { flex: 35 + v(2), invert: -10 }, ['thigh', 'calf', 'foot']);
    }
  }
  for (const [which, side] of [[a, a], [b, b]]) if (limbs[which].aim?.at) limbs[which].aim.at = mirror(limbs[which].aim.at, side === 'l' ? 1 : -1);
  return out;
}
