// What people do with their hands while they stand about or sit. Each use is planned
// once on the dressed figure, from the hang to where the hands stay, and kept
// as joint controls relative to the chest. Playback is a look-up.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createBodyEnvelope, pressed, thickness } from '../shared/body-envelope.mjs';
import { drapes } from '../shared/cloth.mjs';
import { FINGERS, handModel, namedAngles } from '../shared/hand-model.mjs';
import { handSkin, patch, patchPoint, poseSkin, restingHand } from '../shared/hand-contact.mjs';
import { coversOf } from '../shared/pocket-aside.mjs';
import { pocketsOf } from '../shared/pocket-cloth.mjs';
import { skinner } from '../shared/posed-points.mjs';
import { shoulderGirdle } from '../shared/shoulder-girdle.mjs';
import { planArmMotion } from './arm-motion.mjs';
import { foldArms } from './folded-arms.mjs';
import { planWrap, preparedWrap } from './handshapes.mjs';
import { createPocketHands } from './pocket-hands.mjs';
import { rotation as turn, X } from './locomotion-rig.mjs';
import { blend } from './standing.mjs';

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const degrees = 180 / Math.PI, v = (...a) => new Vector3(...a), DOWN = v(0, -1, 0);
const worldPoint = object => object.getWorldPosition(v()), worldRotation = object => object.getWorldQuaternion(new Quaternion());
const ease = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (10 + u * (6 * u - 15)); };
// The way of a hand that knows where it goes: fastest early on, then a longer
// slowing down.
const swift = x => { const u = Math.min(1, Math.max(0, x)); return u * u * u * (20 - u * (45 - u * (36 - 10 * u))); };
// Seconds by which a loose hand trails its forearm, and how far it bends at most.
const TRAIL = .07, MOST = .45;

// Reads the arms of a posed skeleton as the controls of the pose bridge.
export function createArmReader(skeleton) {
  const bone = name => skeleton.getBoneByName(name), rest = {}, girdle = shoulderGirdle(skeleton);
  skeleton.bones.forEach((b, i) => {
    const p = v(), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(p, q, v());
    rest[b.name] = { p, q };
  });
  const hung = (from, to) => new Quaternion().setFromUnitVectors(rest[to].p.clone().sub(rest[from].p).normalize(), DOWN).multiply(rest[from].q).invert();
  const ends = Object.fromEntries(['l', 'r'].map(s => [s, { upper: hung('upperarm_' + s, 'lowerarm_' + s), lower: hung('lowerarm_' + s, 'hand_' + s), hand: hung('hand_' + s, 'middle_01_' + s) }]));
  const angles = (q, sign) => {
    const { x, y, z } = new Euler().setFromQuaternion(q, 'ZXY');
    return { raise: -x * degrees, abduct: z * degrees * sign, twist: y * degrees * sign };
  };
  // What the shoulder does beyond the rhythm of an arm like this, when it
  // stretches after the hand: lift and protraction that put it where it is.
  function collar(s, arm) {
    const joints = ['clavicle_', 'scapula_'].map(name => bone(name + s)), now = joints.map(b => b.quaternion.clone()), { lift = 0, protract = 0, ...controls } = girdle.controls[s];
    const place = (up, ahead) => {
      girdle.set(s, girdle.rhythm(s, arm, { ...controls, lift: lift + up, protract: protract + ahead }));
      return worldPoint(bone('upperarm_' + s));
    };
    const goal = worldPoint(bone('upperarm_' + s)), found = [0, 0];
    for (let pass = 0; pass < 3; pass++) {
      const from = place(...found), off = goal.clone().sub(from), a = place(found[0] + 1, found[1]).sub(from), b = place(found[0], found[1] + 1).sub(from);
      const aa = a.lengthSq(), ab = a.dot(b), bb = b.lengthSq(), det = aa * bb - ab * ab + 1e-12;
      found[0] = clamp(found[0] + (bb * a.dot(off) - ab * b.dot(off)) / det, -20, 20);
      found[1] = clamp(found[1] + (aa * b.dot(off) - ab * a.dot(off)) / det, -20, 20);
    }
    joints.forEach((b, i) => b.quaternion.copy(now[i]));
    joints[0].updateMatrixWorld(true);
    return { lift: found[0], protract: found[1] };
  }
  return s => {
    const sign = s === 'l' ? 1 : -1, chest = worldRotation(bone('spine_03')).multiply(rest.spine_03.q.clone().invert());
    const upper = worldRotation(bone('upperarm_' + s)).multiply(ends[s].upper), lower = worldRotation(bone('lowerarm_' + s)).multiply(ends[s].lower), hand = worldRotation(bone('hand_' + s)).multiply(ends[s].hand);
    const a = DOWN.clone().applyQuaternion(upper), b = DOWN.clone().applyQuaternion(lower), hinge = b.clone().cross(a), bend = hinge.length();
    // The elbow is a hinge. Turn the upper arm until its axis is that hinge.
    const x = bend > .05 ? hinge.divideScalar(bend) : X.clone().applyQuaternion(upper), y = a.clone().negate();
    x.addScaledVector(y, -x.dot(y)).normalize();
    const frame = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
    const flex = Math.atan2(b.clone().cross(a).dot(x), a.dot(b)), turned = chest.clone().invert().multiply(frame), shoulder = angles(turned, sign);
    const wrist = angles(frame.clone().multiply(turn(X, -flex)).invert().multiply(hand), sign);
    return { ['clavicle_' + s]: collar(s, turned), ['shoulder_' + s]: shoulder, ['elbow_' + s]: { flex: flex * degrees }, ['wrist_' + s]: { flex: wrist.raise, abduct: wrist.abduct, twist: wrist.twist } };
  };
}

// Where the hands go on a figure in its own directions: x left, y up, z ahead,
// in metres for legs of 0.86 m and scaled by `k`. The left hand is `under` and
// the right one `over`. `on` is the joint that carries them, usually the pelvis;
// for the right one it can be a joint of the left arm.
// `elbows` says which way the upper arms point, if the body leaves the choice.
// `clear` says on what stretch of the way back, from 0 to 1, the hands become
// free for something else.
const lie = (position, palmNormal, fingerDir, more) => ({ position: v(...position), palmNormal: v(...palmNormal).normalize(), fingerDir: v(...fingerDir).normalize(), contact: 1, ...more });
const mirror = ({ position, palmNormal, fingerDir, ...rest }) => ({ ...rest, position: position.clone().setX(-position.x), palmNormal: palmNormal.clone().setX(-palmNormal.x), fingerDir: fingerDir.clone().setX(-fingerDir.x) });
// A hand round a forearm or an upper arm that runs along `line`: the palm
// comes from `side` and the fingers go round towards `round`.
function round(centre, line, side, to, { thick, reach }) {
  const along = line.clone().normalize(), palmNormal = side.clone().negate().addScaledVector(along, side.dot(along)).normalize();
  const fingerDir = along.clone().cross(palmNormal);
  if (fingerDir.dot(to) < 0) fingerDir.negate();
  return { position: centre.clone().addScaledVector(palmNormal, -thick).addScaledVector(fingerDir, -reach), palmNormal, fingerDir, contact: 1 };
}
export const HAND_USES = {
  // One hand lies in front of the lap, the other rests on its back.
  clasp: {
    clear: [.05, .5],
    flat: true,
    lap: true,
    elbows: [[.3, -.93, .12], [.3, -.93, .12]],
    under: ({ hip, k, height, seated }) => lie([.07 * k, hip.y + (.01 + .1 * height) * k, hip.z + .17 * k], [-.1, -.1, -1], seated ? [-.93, -.32, .15] : [-.75, -.65, .1]),
    over: ({ k }, { hand, palm, fingers }) => ({ on: 'hand', ...mirror({ position: hand, palmNormal: palm, fingerDir: fingers }), position: hand.clone().setX(-hand.x - .02 * k).addScaledVector(palm, -.034 * k), contact: 1 }),
  },
  // The right hand holds the left wrist in front of the lap.
  wrist: {
    clear: [.05, .5],
    flat: true,
    lap: true,
    elbows: [[.3, -.93, .12], [.3, -.93, .12]],
    under: ({ hip, k, height }) => lie([.045 * k, hip.y + .1 * height * k, hip.z + .185 * k], [-.35, -.1, -1], [-.45, -.9, .12]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.25, .1, 1), v(1, -.2, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  // The same behind the back.
  behind: {
    clear: [.5, 1],
    under: ({ hip, k }) => lie([.06 * k, hip.y + .03 * k, hip.z - .17 * k], [.1, 0, -1], [-.8, -.55, 0]),
    over: ({ k }, { hand, elbow }) => ({ on: 'hand', ...round(hand.clone().lerp(elbow, .06), hand.clone().sub(elbow), v(-.1, -.1, -1), v(1, -.3, 0), { thick: .046 * k, reach: .075 * k }) }),
    grip: .029,
  },
  // The forearms cross at the lower ribs, the right one in front, and its hand
  // holds the left upper arm or goes under it. The left hand goes under the
  // right arm.
  crossed: {
    clear: [.05, .5],
    on: 'spine_03',
    folds: true,
    shoulder: { lift: -3, protract: 11 },
    manners: { tucked: ['tuck', 'hold'], both: ['tuck', 'tuck'] },
    seconds: 1.22,
    // Seconds in which the trunk gives before the arms start.
    lead: .2,
    // How far the arms loosen when they shift a little.
    stir: .05,
    // The upper back rounds and the head comes down with it.
    body: { spine: { lean: 6 }, head: { pitch: -2 } },
  },
  // Leaning forward on a seat, the forearms on the thighs, one hand holds the
  // other between the knees.
  between: {
    seated: true,
    elbows: [[.35, -.85, .4], [.35, -.85, .4]],
    under: ({ knee, k }) => lie([.05 * k, knee.y + .06 * k, knee.z - .1 * k], [-.8, -.5, -.3], [-.45, -.45, .8]),
    over: ({ k }, { hand, fingers }) => ({ on: 'hand', ...round(hand.clone().addScaledVector(fingers, .075 * k), fingers, v(-.35, 1, 0), v(1, -.3, 0), { thick: .035 * k, reach: .085 * k }) }),
    grip: .032,
  },
  // A hand in the outermost pocket on its side.
  pocket: { clear: [.5, 1], pocket: true },
  // A hand on the strap of a bag, in front of the shoulder that carries it.
  strap: {
    on: 'spine_03',
    over: ({ strap, k }) => {
      // Near the armpit the forearm comes up steeply.
      const palm = v(.42, 0, -.9).normalize(), fingers = v(.68, .66, .32).lerp(v(.28, .92, .13), clamp((-strap.x / k - .06) / .08, 0, 1)).normalize();
      return lie(strap.clone().addScaledVector(palm, -.03 * k).addScaledVector(fingers, -.082 * k).toArray(), palm.toArray(), fingers.toArray());
    },
    grip: .02,
  },
  hip: {
    flat: true,
    over: ({ hip, k }) => lie([-.19 * k, hip.y + .1 * k, hip.z + .03 * k], [1, -.15, -.25], [.4, -.6, .7]),
  },
};

// Points of the straps over the chest, at one height. The strap of a pack forks
// low down: one end hangs and the other goes back under the arm. The hand takes
// it above the fork.
function strapPoints({ skeleton, lod }, height) {
  const p = v(), found = [];
  for (const mesh of lod[0]) if (mesh.visible && /^Accessory_.*_strap$/.test(mesh.material.name) && mesh.skeleton === skeleton) {
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.y > height - .015 && p.y < height + .115 && p.z >= 0) found.push(p.clone());
    }
  }
  const at = [0, .02, .04, .06, .08, .1].map(up => found.filter(q => Math.abs(q.y - height - up) <= .015)).filter(near => near.length);
  return at.find(near => { const z = near.map(q => q.z); return Math.max(...z) - Math.min(...z) < .07; }) ?? at[0] ?? [];
}
const mean = points => points.reduce((sum, p) => sum.add(p), v()).divideScalar(points.length);
// Where a strap runs over the chest, or null. Negative x is the right side.
function strapOf(human, height) {
  const points = strapPoints(human, height);
  return points.length ? mean(points.map(p => p.setX(-Math.abs(p.x)))) : null;
}
// The hand on the side of the strap. With a strap on each side, either will do.
export function strapSide(human) {
  human.setPose({ surfaceY: 0 });
  const across = strapPoints(human, worldPoint(human.bones.spine_03).y + .1).map(p => p.x);
  return !across.length || Math.min(...across) < -.05 && Math.max(...across) > .05 ? null : mean(across.map(x => v(x))).x > 0 ? 'left' : 'right';
}

// The same goal in the space of a joint.
function local({ position, palmNormal, fingerDir, ...rest }, bone, frame) {
  bone.updateWorldMatrix(true, false);
  const back = worldRotation(bone).invert();
  return { ...rest, frame, position: bone.worldToLocal(position.clone()), palmNormal: palmNormal.clone().applyQuaternion(back), fingerDir: fingerDir.clone().applyQuaternion(back) };
}

// Lay a hand on the body as it is, clothes and belly included. A shirt that hangs
// free of the stomach gives a centimetre, not all the way. First turn the
// fingers along it, then bring the wrist to where the palm rests.
// The front of a lap can lie beyond its fitted outline once the cloth drapes.
function envelope(skeleton, { press = 1, legs = false, front } = {}) {
  const body = createBodyEnvelope(skeleton), outline = body.read([], press, { legs, give: .012 }), n = v();
  return { outline: p => {
    const gap = body.distance(outline, p, n), hung = front ? front(p) : Infinity;
    return hung < gap ? { gap: hung, out: v(0, 0, 1) } : { gap, out: n.clone() };
  }, radii: (s, share = .3) => pressed(body.radii[s], share) };
}
// Read the actual draped lap in each stance. Cells find the triangles beneath
// a point, including the panels that bridge the gap between the legs.
const lapGarment = mesh => /^Garment_(top|bottom|outerwear)/.test(mesh.material.name);
function drawnLap(human) {
  const { skeleton, lod } = human, p = v(), cell = .025, key = (x, y) => x + ':' + y, bin = x => Math.floor(x / cell);
  const arm = skeleton.bones.map(b => /^(clavicle|scapula|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
  const fore = skeleton.bones.map(b => /^lowerarm_/.test(b.name) ? b.name.at(-1) : null);
  const layouts = new WeakMap();
  return () => {
    const level = drapes.get(skeleton).level(), bins = new Map(), sleeves = { l: [], r: [] };
    const hip = worldPoint(human.bones.pelvis);
    for (const mesh of lod[level]) {
      const cloth = lapGarment(mesh);
      if (mesh.skeleton !== skeleton || !(cloth || mesh.material.name === 'Human_skin')) continue;
      const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry;
      if (!index) continue;
      if (!layouts.has(mesh)) {
        layouts.set(mesh, Array.from({ length: position.count }, (_, i) => {
          let limb = 0, l = 0, r = 0;
          for (let j = 0; j < 4; j++) {
            const b = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
            if (arm[b]) limb += w;
            if (fore[b] === 'l') l += w;
            if (fore[b] === 'r') r += w;
          }
          return cloth && limb < .2 ? 'lap' : l > .85 ? 'l' : r > .85 ? 'r' : null;
        }));
      }
      const parts = layouts.get(mesh), points = [], forearm = { l: new Set(), r: new Set() };
      const sample = j => points[j] ??= mesh.getVertexPosition(j, p).applyMatrix4(mesh.matrixWorld).toArray();
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
        if (parts[a] !== 'lap' || parts[b] !== 'lap' || parts[c] !== 'lap') {
          for (const j of [a, b, c]) if (parts[j] === 'l' || parts[j] === 'r') forearm[parts[j]].add(j);
          continue;
        }
        const [x, y, z] = sample(a), [bx, by, bz] = sample(b), [cx, cy, cz] = sample(c);
        if (Math.max(y, by, cy) < hip.y - .38 || Math.min(y, by, cy) > hip.y + .28) continue;
        const dx = bx - x, dy = by - y, ex = cx - x, ey = cy - y, area = dx * ey - dy * ex;
        if (Math.abs(area) < 1e-10) continue;
        const face = { x, y, z, db: bz - z, dc: cz - z, dx, dy, ex, ey, area };
        for (let u = bin(Math.min(x, bx, cx)); u <= bin(Math.max(x, bx, cx)); u++)
          for (let w = bin(Math.min(y, by, cy)); w <= bin(Math.max(y, by, cy)); w++) {
            const k = key(u, w);
            if (!bins.has(k)) bins.set(k, []);
            bins.get(k).push(face);
          }
      }
      for (const side of ['l', 'r']) if (forearm[side].size) {
        const step = Math.ceil(forearm[side].size / 240);
        sleeves[side].push(skinner(mesh, [...forearm[side]].filter((_, i) => i % step === 0)));
      }
    }
    return {
      gap({ x, y, z }) {
        let front = -Infinity;
        for (const f of bins.get(key(bin(x), bin(y))) ?? []) {
          const b = ((x - f.x) * f.ey - (y - f.y) * f.ex) / f.area, c = (f.dx * (y - f.y) - f.dy * (x - f.x)) / f.area;
          if (b >= 0 && c >= 0 && b + c <= 1) front = Math.max(front, f.z + b * f.db + c * f.dc);
        }
        return z - front;
      },
      sleeves,
    };
  };
}
function settle(from, flat, { position, palmNormal, fingerDir, ...rest }, k) {
  if (!flat) return { position, palmNormal, fingerDir, ...rest };
  position = position.clone(); palmNormal = palmNormal.clone(); fingerDir = fingerDir.clone();
  for (let pass = 0; pass < 4; pass++) {
    // Fingers side by side reach over the dip between two thighs.
    const beside = fingerDir.clone().cross(palmNormal).multiplyScalar(.035 * k), wrist = from(position);
    const tips = [-1, 0, 1].map(i => from(position.clone().addScaledVector(fingerDir, .15 * k).addScaledVector(beside, i))).reduce((a, b) => b.gap < a.gap ? b : a);
    if (!Number.isFinite(wrist.gap + tips.gap)) break;
    const lean = clamp((tips.gap - .014 * k - wrist.gap + .035 * k) / (.15 * k), -.4, .4), axis = fingerDir.clone().cross(palmNormal).normalize();
    const turned = turn(axis, .8 * lean);
    palmNormal.applyQuaternion(turned);
    fingerDir.applyQuaternion(turned);
    position.addScaledVector(palmNormal, clamp(wrist.gap - .035 * k, -.06, .06) / Math.max(.5, -wrist.out.dot(palmNormal)));
  }
  return { position, palmNormal, fingerDir, ...rest };
}

// Plan a use. `pose(load, body)` poses the figure as it stands without it, with
// its weight from the right leg (-1) to the left (1) and what `body` adds to
// its joints. `side` is the hand that acts, `manner` one of several ways to do
// it, `height` goes from low in front of the lap (0) to the belt (1) and `pace`
// is how much time it takes, against the usual.
// Returns arm controls and finger angles from 0, hanging, to 1, the same for
// the way back, and what the arms do so that the hands stay in place while the
// weight moves. For somebody `seated` it returns the end alone.
export function planHandUse(human, use, { side = 'right', manner, height = 0, pose, pace = 1, scale = 1, seated = false } = {}) {
  const plan = HAND_USES[use], legal = Object.keys(HAND_USES).filter(name => seated ? !HAND_USES[name].pocket : !HAND_USES[name].seated);
  if (!legal.includes(use)) throw new RangeError(`Unknown use of the hands ${use}. Expected ${legal.join(', ')}`);
  const manners = Object.keys(plan.manners ?? {});
  if (manner !== undefined && !manners.includes(manner)) throw new RangeError(`Unknown manner ${manner} of ${use}. Expected ${manners.join(', ') || 'none'}`);
  if (plan.pocket) {
    const { pockets } = createPocketHands(human), [pocket] = pockets(side);
    if (!pocket) throw new RangeError(`These clothes have no pocket for the ${side} hand`);
    // A thumb stays outside where nothing hangs over it. A coat closes round the whole hand.
    const sewn = pocketsOf(human).find(p => p.name === pocket && !p.level), open = sewn.slot !== 'outerwear' && !coversOf(human, sewn).length;
    return { use, strain: 0, sides: [side], seconds: 1.3 * pace, leaves: 1.1 * pace, lead: 0, stir: 0, pockets: { [side]: { pocket, thumb: open && height < .7 ? 'out' : 'in' } }, clearance: { body: 0, arms: Infinity } };
  }
  const { skeleton } = human, flip = side === 'left' ? mirror : x => x, other = side === 'left' ? 'right' : 'left', o = other[0], s = side[0];
  const bone = name => skeleton.getBoneByName(name), read = createArmReader(skeleton), seconds = (plan.seconds ?? 1.5) * (plan.folds ? .6 + .4 * pace : pace);
  // Clothes take their time to pose, so go back to a pose instead of asking for
  // it twice. The shoulders go back to what that pose asked of them as well.
  const known = new Map(), joints = [...skeleton.bones], root = joints[0].parent, girdle = shoulderGirdle(skeleton), { controls } = girdle;
  const skirt = (human.recipe?.wardrobe ?? []).some(item => /skirt|dress/.test(item.id ?? item));
  const readLap = plan.lap && !seated && (use === 'clasp' || skirt) && human.lod[0].some(lapGarment) ? drawnLap(human) : null;
  const fitClasp = use === 'clasp' && readLap;
  for (let above = root; above; above = above.parent) joints.push(above);
  function recall(load, bent) {
    const key = load + ' ' + bent;
    if (!known.has(key)) {
      pose(load, bent ? plan.body : undefined);
      known.set(key, { at: joints.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() })), controls: { ...controls }, lap: readLap?.() });
    }
    return known.get(key);
  }
  function posed(load, share = 0) {
    const bent = plan.body ? share : 0, a = recall(load, bent === 1), b = bent > 0 && bent < 1 ? recall(load, true) : null;
    joints.forEach((joint, i) => {
      joint.position.copy(a.at[i].p);
      joint.quaternion.copy(a.at[i].q);
      if (b) { joint.position.lerp(b.at[i].p, bent); joint.quaternion.slerp(b.at[i].q, bent); }
    });
    Object.assign(controls, a.controls);
    root.updateWorldMatrix(true, true);
  }
  const start = () => posed(0, 1);
  const sign = side === 'left' ? -1 : 1, point = name => { const p = worldPoint(bone(name)); return p.setX(sign * p.x); };
  start();
  const body = { chest: point('spine_03'), hip: point('thigh_l').lerp(point('thigh_r'), .5), knee: point('calf_l').lerp(point('calf_r'), .5), k: scale, height, seated };
  let ways = plan.manners?.[manner ?? manners[0]], grip = i => ways ? ways[i] : i ? 'hold' : undefined;
  // Elbows stay at the sides, each a little ahead of its shoulder.
  const long = point('upperarm_' + s).distanceTo(point('lowerarm_' + s)), lower = point('lowerarm_' + s).distanceTo(point('hand_' + s));
  body.shoulders = [o, s].map(a => point('upperarm_' + a));
  if (plan.elbows) {
    body.elbows = plan.elbows.map(([x, y, z], i) => body.shoulders[i].clone().addScaledVector(v(i ? -x : x, y, z).normalize(), long));
  }
  const { outline, radii } = envelope(skeleton, { press: plan.folds ? .4 : 1, legs: !seated, front: readLap && recall(0, false).lap.gap }), across = p => outline(v(sign * p.x, p.y, p.z));
  // Bend an arm towards a goal: the elbow goes where the forearm fits round the
  // body and past the other one, and the hand as far as the forearm reaches.
  const strain = [0, 0];
  function fold(i, goal, past) {
    const [x0, y, z0] = plan.elbows[i];
    let best = { cost: Infinity };
    for (let a = -3; a <= 5; a++) for (let b = -3; b <= 8; b++) {
      const x = x0 + .08 * a, z = z0 + .08 * b, elbow = body.shoulders[i].clone().addScaledVector(v(i ? -x : x, y, z).normalize(), long), wrist = goal.position;
      const short = elbow.distanceTo(goal.position) - lower;
      let cost = .12 * (a * a + b * b) + (short / (.03 * scale)) ** 2;
      for (let j = 0; j <= 6; j++) {
        const p = elbow.clone().lerp(wrist, j / 6), into = .03 * scale - across(p).gap;
        if (into > 0) cost += (into / .016) ** 2;
        if (past) {
          const along = past[1].clone().sub(past[0]), q = past[0].clone().addScaledVector(along, clamp(p.clone().sub(past[0]).dot(along) / along.lengthSq(), 0, 1)), close = .08 * scale - p.distanceTo(q) * (p.z + p.y < q.z + q.y ? -1 : 1);
          if (close > 0) cost += (close / .02) ** 2 / 2;
        }
      }
      if (cost < best.cost) best = { cost, elbow, short };
    }
    body.elbows[i] = best.elbow;
    strain[i] = best.short;
    return goal;
  }
  const pole = i => body.elbows && { elbowFrame: seat, elbowPole: bone(seat).worldToLocal(body.elbows[i].clone().setX(sign * body.elbows[i].x)) };
  if (use === 'strap' && !(body.strap = strapOf(human, body.chest.y + .1 * scale))) throw new Error('No strap to hold in front of the shoulder');
  // The shoulders come forward for folded arms, which lie on a trunk that leans
  // or turns as on an upright one.
  const line = body.shoulders[0].clone().sub(body.shoulders[1]).normalize(), up = body.shoulders[0].clone().lerp(body.shoulders[1], .5).sub(body.hip), ahead = line.clone().cross(up).normalize();
  const lean = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(line, ahead.clone().cross(line), ahead)), level = lean.clone().invert(), upright = p => p.applyQuaternion(level), leaned = p => p.applyQuaternion(lean);
  // A hand lies on the whole sleeve, which stands off a little where the arm bends.
  const full = plan.folds && radii(o, 1.1).upper, held = full && thickness(full, .6);
  // The cut radius alone misses the rolls of wool that collect in a bent
  // peacoat sleeve. Filled sleeves have the same problem when they bunch.
  const winterCoat = plan.folds && human.lod[0].some(mesh => mesh.material.name === 'Garment_outerwear'
    && (mesh.material.userData.textile === 'melton' || mesh.userData.padding >= .009));
  const sleeveRise = winterCoat ? .02 * scale : 0;
  const brought = i => upright(body.shoulders[i].clone()).add(v(i ? -.012 : .012, 0, .048).multiplyScalar(scale));
  const lay = holds => foldArms({ shoulders: [brought(0), brought(1)], upper: long, lower, palm: point('hand_' + s).distanceTo(point('middle_01_' + s)), scale, radii: [radii(o), radii(s)], held, sleeveRise, holds,
    gap: p => { const { gap, out } = across(leaned(p.clone())); return { gap, out: upright(out.setX(sign * out.x)) }; } });
  let folded = plan.folds && lay(grip(1) === 'hold');
  // A hand that does not get round the other arm goes under it.
  if (folded && manner === undefined && folded.strain > .02 * scale) { manner = 'both'; ways = plan.manners.both; folded = lay(false); }
  if (folded) for (const p of [...folded.elbows, ...folded.hands.flatMap(hand => [hand.position, hand.fingerDir, hand.palmNormal])]) leaned(p);
  if (folded) { body.elbows = folded.elbows; strain[0] = folded.strain; }
  const first = folded ? folded.hands[0] : plan.under?.(body), below = first && plan.elbows ? fold(0, first) : first, under = below && settle(outline, plan.flat, flip(below), scale);
  // Hands on the hips and the lap go with the hips, those on the chest with it.
  const seat = plan.on ?? 'pelvis', carried = goal => ({ ...local(goal, bone(seat), seat), ...plan.shoulder && { shoulder: plan.shoulder } });
  const goals = {};
  if (under) {
    goals[other] = { ...carried(under), ...pole(0) };
    planArmMotion(skeleton, () => ({ [other]: goals[other] }), { to: .1, pose: start, spine: false }).solve(.1);
    bone('pelvis').updateWorldMatrix(true, true);
  }
  const arm = { shoulder: point('upperarm_' + o), elbow: point('lowerarm_' + o), hand: point('hand_' + o) };
  if (under) Object.assign(arm, { palm: flip(under).palmNormal, fingers: flip(under).fingerDir });
  let { on, ...over } = folded ? folded.hands[1] : plan.over(body, arm);
  if (plan.elbows) over = fold(1, over, [arm.elbow, arm.hand]);
  const goal = under ? flip(over) : settle(outline, plan.flat, flip(over), scale);
  goals[side] = { ...on && under ? local(goal, bone(on + '_' + o), on + '_' + o) : carried(goal), ...pole(1) };
  const bar = folded ? held : plan.grip * scale;
  const model = handModel(skeleton, side), loose = restingHand(model); let wrap = bar ? preparedWrap(model, bar) ?? planWrap(skeleton, side, bar) : loose;
  // The arm that is held comes to lie a little off its place, and the hand
  // follows it there.
  if (folded && grip(1) === 'hold') {
    const at = (from, to) => from.clone().lerp(to, .67), meant = at(leaned(brought(0)), body.elbows[0]);
    const settled = () => { planArmMotion(skeleton, () => goals, { to: .1, pose: start, spine: false, laid: true }).solve(.1); bone('pelvis').updateWorldMatrix(true, true); };
    settled();
    const aside = at(point('upperarm_' + o), point('lowerarm_' + o)).sub(meant);
    body.elbows[1].addScaledVector(aside, .5);
    // The palm lies on the sleeve that is really there, with its heel and both of
    // its edges. The arms make room for each other as it does, so look again.
    const press = ([deep, roll, pitch]) => {
      start();
      const across = over.palmNormal.clone().cross(over.fingerDir), fingerDir = over.fingerDir.clone().applyAxisAngle(across, -pitch), palmNormal = over.palmNormal.clone().applyAxisAngle(across, -pitch).applyAxisAngle(fingerDir, roll);
      goals[side] = { ...carried(flip({ ...over, fingerDir, palmNormal, position: over.position.clone().add(aside).addScaledVector(palmNormal, deep) })), ...pole(1) };
      settled();
      return palmOff(skeleton, side, wrap);
    };
    const far = ([deep, ...turned]) => Math.hypot(deep, ...turned.map(x => .04 * x));
    let laid = palmOff(skeleton, side, wrap), off = press(laid);
    for (let pass = 0; pass < 6 && far(off) > .002; pass++) {
      const next = laid.map((x, i) => clamp(x + .7 * off[i], i ? -.5 : -.05, i ? .5 : .05)), left = press(next);
      if (far(left) < far(off)) [laid, off] = [next, left]; else break;
    }
    press(laid);
    start();
  }
  // On the way there one hand leads and the other follows. On the way back the
  // outer arm falls first. Folded arms just fall apart, sooner than they folded.
  // An elbow takes a moment longer to its place than its hand, and leaves it sooner.
  const settles = seconds + .35, away = settles + .5, leaves = folded ? Math.max(.86, .7 * seconds) : .72 * seconds, end = away + leaves;
  const going = (t, name) => !under ? ease(t / leaves) : folded ? swift((t / leaves - (name === side ? 0 : .1)) / .9) : name === side ? ease(t / leaves / .82) : ease((t / leaves - .16) / .84);
  const weight = (t, name) => t > away ? 1 - going(t - away, name) : !under ? ease(t / seconds) : folded ? swift(name === other ? t / seconds / .84 : (t / seconds - .14) / .86) : name === other ? ease(t / seconds / .8) : ease((t / seconds - .15) / .85);
  // Folding arms, the second one starts while the first is still on its way,
  // swings round it in front and lands on it. It keeps its distance in a way
  // that leaves its speed one peak. Unfolding is a movement of its own: both
  // forearms drop and swing apart.
  const inSeat = p => v(sign * p[0], p[1], p[2]).multiplyScalar(scale).applyQuaternion(worldRotation(bone(seat)).invert());
  const swing = folded && { [side]: { there: inSeat([0, .03, .24]), back: inSeat([-.16, -.2, .3]) }, [other]: { back: inSeat([.16, -.3, .12]) } };
  const aside = (g, name, t) => {
    const w = weight(t, name), by = swing[name][t > away ? 'back' : 'there'];
    if (!by) return g;
    const share = t > away ? 1 - w : 1 - w * w, off = by.clone().multiplyScalar(share);
    return { ...g, position: g.position.clone().add(off), ...name === side && t <= away && { elbowPole: g.elbowPole.clone().add(off) } };
  };
  const targets = t => Object.fromEntries(Object.entries(goals).map(([name, g]) => [name, { ...folded ? aside(g, name, t) : g, weight: weight(t, name) }]));
  // On the way the fingers hang curled, as in any hand that has nothing to do.
  const curls = loose.map((x, j) => ['mcp', 'pip', 'dip'].includes(model.angles[j].control) ? .45 * x : 0);
  const fingers = (u, curl = 0) => Object.fromEntries((under ? [side, other] : [side]).map((name, i) => { const to = grip(1 - i) === 'hold' ? wrap : folded ? loose : i ? flat : null; return [name, to ? namedAngles(model, loose.map((x, j) => x + u * (to[j] - x) + curl * curls[j])) : {}]; }));
  const about = { use, strain: Math.max(...strain) / scale, manner: manner ?? manners[0], sides: under ? [side, other] : [side], body: plan.body, clear: plan.clear };
  const bent = t => t > away ? 1 - ease((t - away) / leaves / .8) : folded ? ease(t / seconds / .9) : ease((t / seconds - .3) / .7);
  const motion = planArmMotion(skeleton, targets, { to: seated ? settles : end, step: 1 / 20, spine: false, laid: Boolean(folded), pose: t => posed(0, bent(t)) });
  let result;
  const at = t => {
    posed(0, bent(t));
    result = motion.solve(t);
    bone('pelvis').updateWorldMatrix(true, true);
    return { ...read(s), ...under && read(o) };
  };
  const track = (from, long) => { const n = Math.round(long * 20), times = Array.from({ length: n + 1 }, (_, i) => from + long * i / n); return folded ? trailing(times) : times.map(t => { const now = at(t); noteSpeed(t); return now; }); };
  // How quick the hands are at each step against the chest, or their fingertips,
  // which may go faster.
  const moving = under ? [s, o] : [s];
  const resting = fitClasp && moving.map(a => ['upperarm_', 'lowerarm_', 'hand_'].map(name => bone(name + a)));
  function fitLap(load, flat) {
    const { gap, sleeves } = recall(load, false).lap;
    const shapes = moving.map((a, i) => {
      const skin = handSkin(skeleton, a === s ? side : other);
      return skin && poseSkin(skin, i ? flat ?? loose : wrap);
    });
    const hands = resting.map(arm => ({ at: worldPoint(arm[2]), turn: worldRotation(arm[2]) }));
    const across = worldPoint(bone('upperarm_l')).sub(worldPoint(bone('upperarm_r'))).normalize();
    // Breathing and the small lean that follows the arms change the drawn lap
    // by a few millimetres between the poses used to plan the hold.
    const p = v(), guard = .009 * scale;
    const depth = (points, matrix) => {
      let most = -Infinity;
      for (let i = 0; i < points.length; i += 3) {
        p.fromArray(points, i);
        if (matrix) p.applyMatrix4(matrix);
        most = Math.max(most, -gap(p));
      }
      return most;
    };
    const handDepth = i => shapes[i] ? depth(shapes[i], resting[i][2].matrixWorld) : -Infinity;
    const foreDepth = i => {
      girdle.drive(moving[i]);
      return Math.max(-Infinity, ...sleeves[moving[i]].map(sleeve => depth(sleeve.pose())));
    };
    const elbowRoom = ([upper, lower], i) => (moving[i] === 'l' ? 1 : -1) * worldPoint(lower).sub(worldPoint(upper)).dot(across);
    // Both wrists advance together, so the upper hand stays on the lower one.
    // The elbows swing just enough to pass alongside the cloth.
    let advance = 0;
    for (let pass = 0; pass < 3; pass++) {
      resting.forEach((arm, i) => clearOf(arm, hands[i].turn, () => {
        // Keep the elbow on the outside of its shoulder. Swinging it inside
        // may clear the lap in projection while leading the sleeve into the ribs.
        const room = 5 * Math.max(0, .018 * scale - elbowRoom(arm, i));
        return room + clamp(foreDepth(i) + guard / 2, 0, .06 * scale);
      }, 16));
      const need = Math.max(...resting.map((_, i) => Math.max(handDepth(i), foreDepth(i))));
      if (need <= -guard / 2 || advance >= .065 * scale) break;
      advance = Math.min(.065 * scale, advance + need + guard);
      resting.forEach((arm, i) => reach(arm, hands[i].at.clone().add(v(0, 0, advance)), hands[i].turn));
    }
  }
  let speeds = [], last = null;
  function noteSpeed(t) {
    const chest = bone('spine_03'), now = { t, at: moving.flatMap(a => { const wrist = worldPoint(bone('hand_' + a)), knuckle = bone('middle_01_' + a); return [wrist, knuckle ? worldPoint(knuckle).sub(wrist).multiplyScalar(1.8).add(wrist) : wrist].map(p => chest.worldToLocal(p)); }) };
    if (last) speeds.push(Math.max(...now.at.map((p, k) => p.distanceTo(last.at[k]) / (k % 2 ? 1.45 : 1) / (t - last.t))));
    last = now;
  }
  // Hands with a longer way take longer over it: folded arms all the way, others
  // where they would be too quick.
  function unhurried(list, most = 1.8) {
    const quick = speeds.slice(-(list.length - 1)).map(v => clamp(v / most, 1, 3));
    speeds = []; last = null;
    if (folded) return { path: smooth(list), longer: Math.min(1.5, Math.max(...quick)) };
    const wide = quick.map((_, i) => Math.max(...quick.slice(Math.max(0, i - 1), i + 2))), slow = wide.map((x, i) => (2 * x + (wide[i - 1] ?? x) + (wide[i + 1] ?? x)) / 4), ends = [0];
    for (const x of slow) ends.push(ends.at(-1) + x);
    const path = list.map((_, i) => {
      const at = ends.at(-1) * i / (list.length - 1), k = clamp(ends.findIndex(x => x >= at), 1, list.length - 1), u = (at - ends[k - 1]) / (ends[k] - ends[k - 1]);
      return blend([list[k - 1], list[k]], [1 - u, u]);
    });
    return { path: smooth(path), longer: ends.at(-1) / (list.length - 1) };
  }
  // A loose hand trails behind its forearm and arrives a little after it.
  function trailing(times) {
    const names = [s, o], arms = names.flatMap(a => ['clavicle_', 'scapula_', 'upperarm_', 'lowerarm_', 'hand_'].map(name => bone(name + a))), chest = bone('spine_03');
    const way = times.map(t => { at(t); noteSpeed(t); const back = worldRotation(chest).invert(); return { arms: arms.map(b => b.quaternion.clone()), fore: names.map(a => back.clone().multiply(worldRotation(bone('lowerarm_' + a)))) }; });
    return times.map((t, i) => {
      posed(0, bent(t));
      arms.forEach((b, j) => b.quaternion.copy(way[i].arms[j]));
      root.updateWorldMatrix(true, true);
      const before = way[Math.max(0, i - 1)], after = way[Math.min(times.length - 1, i + 1)], late = i && i < times.length - 1 ? TRAIL / (times[i + 1] - times[i - 1]) : 0;
      if (late) names.forEach((a, j) => {
        const turned = before.fore[j].clone().multiply(after.fore[j].clone().invert()), angle = 2 * Math.acos(clamp(Math.abs(turned.w), 0, 1)), go = MOST * Math.tanh(late * angle / MOST);
        if (angle > 1e-4) turned.slerp(new Quaternion(), 1 - go / angle);
        const hand = bone('hand_' + a), back = worldRotation(chest), world = back.clone().multiply(turned).multiply(back.invert()).multiply(worldRotation(hand));
        hand.quaternion.copy(worldRotation(hand.parent).invert().multiply(world));
        hand.updateWorldMatrix(false, true);
      });
      return { ...read(s), ...read(o) };
    });
  }
  // The arms as they are now, with the weight anywhere from the right leg (-1) to
  // the left (1). Folded ones go with the chest. Otherwise the shoulders take part
  // and the hands stay on what carries them. Hands that hold each other on the hips
  // hang from the shoulders too, and go with the chest to its side.
  function carrying(flat) {
    const all = moving.map(a => ['clavicle_', 'scapula_', 'upperarm_', 'lowerarm_', 'hand_'].map(name => bone(name + a))), kept = all.map(arm => arm.map(b => b.quaternion.clone()));
    const places = moving.map(a => { const on = bone(goals[a === s ? side : other].frame), hand = bone('hand_' + a), back = worldRotation(on).invert(); return { on, at: on.worldToLocal(worldPoint(hand)), turned: back.multiply(worldRotation(hand)), with: under && on === bone('pelvis') && bone('spine_03') }; });
    for (const place of places) if (place.with) place.above = place.with.worldToLocal(place.on.localToWorld(place.at.clone()));
    const near = folded ? [] : moving.map(a => alongArm(a).map(p => Math.min(outline(p).gap, .03 * scale)));
    let usual;
    return load => {
      if (!usual) {
        posed(0, 1);
        usual = all.map(arm => arm.map(b => b.quaternion.clone().invert()));
      }
      posed(load, 1);
      all.forEach((arm, i) => arm.forEach((b, j) => folded || j > 1 ? b.quaternion.copy(kept[i][j]) : b.quaternion.multiply(usual[i][j]).multiply(kept[i][j])));
      root.updateWorldMatrix(true, true);
      // The hand below goes first, the other one may lie on it.
      if (folded) return;
      const { outline: now } = envelope(skeleton, { legs: true });
      [...all.keys()].reverse().forEach(i => {
        const { on, at, turned, with: chest, above } = places[i], arm = all[i].slice(2), hand = worldRotation(on).multiply(turned), goal = on.localToWorld(at.clone());
        if (chest) { const aside = worldPoint(bone('thigh_l')).sub(worldPoint(bone('thigh_r'))).normalize(); goal.addScaledVector(aside, chest.localToWorld(above.clone()).sub(goal).dot(aside)); }
        reach(arm, goal, hand);
        if (!fitClasp) clearOf(arm, hand, () => alongArm(moving[i]).reduce((sum, p, j) => sum + Math.max(0, near[i][j] - .002 - now(p).gap), 0));
      });
      if (fitClasp && load) fitLap(load, flat);
    };
  }
  // Points on an arm that may meet the trunk.
  function alongArm(a) {
    const [shoulder, elbow, wrist] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => worldPoint(bone(name + a)));
    return [shoulder.lerp(elbow, .6), ...[0, .2, .4, .6, .8].map(t => elbow.clone().lerp(wrist, t))];
  }
  const { path, longer } = unhurried(steady(track(0, seconds)), folded ? 1.6 : 1.8), holds = folded && grip(1) === 'hold';
  // The hands settle where the arms come to rest, one that holds the other arm on
  // the sleeve where that is by then, and its fingers close round it.
  at(settles);
  const { bodyClearance, armClearance } = result;
  if (holds) layOn(skeleton, side, wrap);
  // First let the fingers open onto the cloth. Then fit both hands and their
  // sleeves together, so the clasp itself keeps its shape.
  const flat = under && plan.flat ? laidFlat(skeleton, other, outline) : null;
  if (fitClasp) fitLap(0, flat);
  const now = unwind([path.at(-1), { ...read(s), ...under && read(o) }])[1], settled = blend([now, path.at(-1)], [1, -1]), carry = carrying(flat);
  path.forEach((joints, i) => { path[i] = blend([joints, settled], [1, ease((i / (path.length - 1) - .25) / .75)]); });
  if (holds) wrap = laidRound(skeleton, side, wrap, loose);
  // Arms that get into each other's way end up elsewhere than they were laid.
  if (body.elbows) {
    posed(0, 1);
    const laid = body.elbows.map((_, i) => bone(seat).worldToLocal(v(sign * body.elbows[i].x, body.elbows[i].y, body.elbows[i].z)));
    at(settles);
    const off = [o, s].map((a, i) => worldPoint(bone('lowerarm_' + a)).distanceTo(bone(seat).localToWorld(laid[i].clone())) / scale);
    about.strain = Math.max(about.strain, ...off.map(x => x - .03));
  }
  // So do those that end up inside one another.
  if (folded) about.strain = Math.max(about.strain, -1.8 * armClearance / scale);
  // Whoever sits does not shift weight, and takes the end alone.
  if (seated) return { ...about, joints: path.at(-1), fingers: fingers(1) };
  const rest = path.at(-1), loads = fitClasp ? [-1, -2 / 3, -1 / 3, 0, 1 / 3, 2 / 3, 1] : [-1, -.5, 0, .5, 1];
  const sweep = loads.map(load => { carry(load); return unwind([rest, { ...read(s), ...under && read(o) }])[1]; });
  const { path: home, longer: slower } = unhurried(steady([rest, ...track(away, leaves)]).slice(1));
  // The way back starts where the way there ended.
  const off = blend([path.at(-1), home[0]], [1, -1]), back = home.map((joints, i) => blend([joints, off], [1, 1 - i / (home.length - 1)]));
  const keyed = (list, shut) => list.map((joints, i) => ({ joints, fingers: fingers(shut(i / (list.length - 1)), folded ? 4 * i * (list.length - 1 - i) / (list.length - 1) ** 2 : 0), bent: bent((shut === closing ? 0 : away + 1e-9) + i / (list.length - 1) * (shut === closing ? seconds : leaves)) }));
  const closing = u => ease((u - .45) / .5), opening = u => 1 - ease(u / .4);
  return { ...about, seconds: seconds * longer, leaves: leaves * slower, lead: plan.lead ?? 0, stir: plan.stir ?? 0, keys: keyed(path, closing), back: keyed(back, opening), shifts: sweep.map(joints => blend([joints, rest], [1, -1])),
    clearance: { body: bodyClearance, arms: armClearance } };
}

// Hands sketched with a few points have no pads to lay down.
function padded(skeleton, side) {
  const skin = handSkin(skeleton, side);
  return skin && skin.members.slice(0, 5).every(list => list.length >= 30) ? skin : null;
}

// How deep a hand presses in a sleeve: up to a centimetre, but no more than
// half of what the cloth stands off the arm.
const give = ({ sleeve, skin }) => Math.min(.009, .5 * (sleeve - skin));
// How far the palm has to go on until it lies on the sleeve of the other arm, in
// metres, and how far it has to roll round its fingers and tip them towards that
// arm until both edges and its heel do.
function palmOff(skeleton, side, shape) {
  const skin = padded(skeleton, side), worn = drapes.get(skeleton), hand = skeleton.getBoneByName('hand_' + side[0]);
  if (!skin || !worn) return [0, 0, 0];
  poseSkin(skin, shape);
  const [palm, near, far] = ['palm', 'index.proximal.pad', 'pinky.proximal.pad'].map(name => hand.localToWorld(patchPoint(skin, patch(skin, name)).clone()));
  const over = worn.outline(side === 'left' ? 'right' : 'left', palm), off = p => { const at = over(p); return at.out - at.sleeve + .4 * give(at); }, [heel, a, b] = [palm, near, far].map(off);
  return [clamp((heel + a + b) / 3, -.03, .03), clamp((b - a) / near.distanceTo(far), -.35, .35), clamp(((a + b) / 2 - heel) / near.lerp(far, .5).distanceTo(palm), -.35, .35)];
}
// Bring a wrist to a goal, with the hand turned like that. The elbow stays about
// where it is.
function reach([upper, lower, hand], goal, turned) {
  const set = (b, q) => { b.quaternion.copy(worldRotation(b.parent).invert().multiply(q)); b.updateWorldMatrix(false, true); };
  const point = (b, from, to) => set(b, new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()).multiply(worldRotation(b)));
  const [from, elbow, wrist] = [upper, lower, hand].map(worldPoint), a = from.distanceTo(elbow), b = elbow.distanceTo(wrist), line = goal.clone().sub(from), far = Math.min(line.length(), .999 * (a + b)), along = (a * a + far * far - b * b) / (2 * far);
  line.normalize();
  const out = elbow.sub(from), next = out.clone().addScaledVector(line, -out.dot(line)).normalize().multiplyScalar(Math.sqrt(Math.max(0, a * a - along * along))).addScaledVector(line, along);
  point(upper, out, next);
  point(lower, worldPoint(hand).sub(worldPoint(lower)), from.addScaledVector(line, far).sub(worldPoint(lower)));
  set(hand, turned);
}
// Swing the elbow round the line from the shoulder to the hand, as little as it
// takes until nothing is left `inside`. The hand stays as it is.
function clearOf([upper, lower, hand], turned, inside, steps = 20) {
  const before = [upper, lower].map(b => b.quaternion.clone()), from = worldPoint(upper), line = worldPoint(hand).sub(from).normalize();
  const swung = angle => {
    [upper, lower].forEach((b, i) => b.quaternion.copy(before[i]));
    upper.quaternion.copy(worldRotation(upper.parent).invert().multiply(turn(line, angle)).multiply(worldRotation(upper.parent)).multiply(before[0]));
    upper.updateWorldMatrix(false, true);
    hand.quaternion.copy(worldRotation(lower).invert().multiply(turned));
    hand.updateWorldMatrix(false, true);
    return inside();
  };
  let best = 0, least = swung(0);
  for (let step = 1; step <= steps && least > 1e-4; step++) for (const angle of [.05 * step, -.05 * step]) {
    const left = swung(angle);
    if (left < least - 1e-5) [best, least] = [angle, left];
  }
  swung(best);
}
// Bring the palm of a bent arm onto that sleeve.
function layOn(skeleton, side, shape) {
  const [upper, lower, hand, middle, index, pinky] = ['upperarm', 'lowerarm', 'hand', 'middle_01', 'index_01', 'pinky_01'].map(name => skeleton.getBoneByName(name + '_' + side[0])), arm = [upper, lower, hand], sign = side === 'left' ? 1 : -1;
  let last = Infinity, before;
  for (let pass = 0; pass < 5; pass++) {
    const [deep, roll, pitch] = palmOff(skeleton, side, shape), left = Math.hypot(deep, .04 * roll, .04 * pitch);
    if (left > last) { arm.forEach((b, i) => b.quaternion.copy(before[i])); upper.updateWorldMatrix(false, true); break; }
    if (left < .0015) break;
    last = left; before = arm.map(b => b.quaternion.clone());
    const wrist = worldPoint(hand), fingers = worldPoint(middle).sub(wrist).normalize(), palm = worldPoint(pinky).sub(worldPoint(index)).cross(fingers).multiplyScalar(sign).normalize(), across = palm.clone().cross(fingers);
    const tipped = turn(across, -.8 * pitch), turned = turn(fingers.clone().applyQuaternion(tipped), -.8 * sign * roll).multiply(tipped).multiply(worldRotation(hand));
    reach(arm, wrist.addScaledVector(palm, .8 * deep), turned);
  }
}
// How far a finger that holds on presses into a sleeve, in metres.
const PRESS = .001;
// Each finger closes link by link until it lies on that sleeve. An arm that is
// held at a slant is nearer to some fingers than to others.
function laidRound(skeleton, side, shape, loose) {
  const skin = padded(skeleton, side), worn = drapes.get(skeleton), model = handModel(skeleton, side), hand = skeleton.getBoneByName('hand_' + side[0]), links = ['mcp', 'pip', 'dip'];
  if (!skin || !worn) return shape;
  // Side by side, closer than they hang.
  shape = shape.map((value, i) => ({ spread: .25 * loose[i], cup: loose[i] })[model.angles[i].control] ?? value);
  poseSkin(skin, shape);
  const place = name => hand.localToWorld(patchPoint(skin, patch(skin, name)).clone()), at = worn.outline(side === 'left' ? 'right' : 'left', place('palm'));
  const closed = FINGERS.map(() => [0, 0, 0]);
  const bent = () => shape.map((value, i) => { const { digit, control } = model.angles[i], f = FINGERS.indexOf(digit), l = links.indexOf(control); return f < 0 || l < 0 ? value : value * closed[f][l]; });
  // A link stops once it or a further one lies on the cloth, and the next goes on.
  const beyond = [['proximal.pad', 'middle.pad', 'pad', 'tip'], ['middle.pad', 'pad', 'tip'], ['pad', 'tip']];
  const going = FINGERS.map(() => 0);
  for (let pass = 0; pass < 60 && going.some(l => l < 3); pass++) {
    const last = closed.map(x => [...x]);
    going.forEach((l, f) => { for (let i = l; i < 3; i++) closed[f][i] += .08; });
    poseSkin(skin, bent());
    going.forEach((l, f) => {
      if (l > 2) return;
      const lies = beyond[l].some(name => { const p = at(place(FINGERS[f] + '.' + name)); return p.along > 0 && p.along < 1 && p.out < p.sleeve - give(p) - PRESS; });
      if (lies) { closed[f] = last[f]; going[f]++; } else if (closed[f][l] > 1.7) going[f]++;
    });
  }
  // Neighbours lie side by side.
  for (const f of [1, 2, 3, 2, 1, 0]) for (const g of [f - 1, f + 1]) if (g in closed) for (let l = 0; l < 3; l++) closed[f][l] = Math.min(closed[f][l], closed[g][l] + .35);
  // The thumb lies beside them, opened as far as the sleeve asks.
  shape = bent();
  const open = { abduct: -32, flex: -6, roll: 0, mcp: 0, ip: 0 }, thumb = u => shape.map((value, i) => { const { digit, control } = model.angles[i]; return digit !== 'thumb' ? value : loose[i] + u * ((open[control] ?? 0) / degrees - loose[i]); });
  let best = shape, most = -Infinity;
  for (let u = 0; u < 1.01 && most < 0; u += .125) {
    const tried = thumb(u);
    poseSkin(skin, tried);
    const room = Math.min(...['pad', 'tip'].map(name => { const p = at(place('thumb.' + name)); return p.out - p.sleeve + give(p); }));
    if (room > most) { best = tried; most = room; }
  }
  return best;
}

// Fingers that hang curled would dip into the clothes below them, so each one
// opens until it lies on top.
function laidFlat(skeleton, side, outline) {
  const skin = padded(skeleton, side);
  if (!skin) return null;
  const model = handModel(skeleton, side), hand = skeleton.getBoneByName('hand_' + side[0]), loose = restingHand(model), open = FINGERS.map(() => 1);
  const bent = () => loose.map((value, i) => { const { digit, control } = model.angles[i], f = FINGERS.indexOf(digit); return f >= 0 && ['mcp', 'pip', 'dip'].includes(control) ? value * open[f] : value; });
  for (let pass = 0; pass < 12; pass++) {
    poseSkin(skin, bent());
    const sinks = FINGERS.map(name => ['middle.pad', 'pad', 'tip'].some(part => outline(hand.localToWorld(patchPoint(skin, patch(skin, name + '.' + part)).clone())).gap < -.002));
    if (!sinks.some(Boolean)) break;
    sinks.forEach((sinks, f) => { if (sinks) open[f] -= .1; });
  }
  return bent();
}

// Angles run on past half a turn.
function unwind(list) {
  for (let i = 1; i < list.length; i++) for (const joint in list[i]) for (const key in list[i][joint])
    list[i][joint][key] -= 360 * Math.round((list[i][joint][key] - list[i - 1][joint][key]) / 360);
  return list;
}

// A straight elbow has no side it bends to. Its hinge may wander round the arm
// meanwhile, and the hand may go round the long way. Then both take the short
// way from where the arm begins to be straight to where it bends again.
const STRAIGHT = 12;
function steady(list) {
  unwind(list);
  for (const s of ['l', 'r'].filter(s => list[0]['elbow_' + s])) for (let a = 0, b; a < list.length - 1; a = b) {
    const bent = i => list[i]['elbow_' + s], shoulder = i => list[i]['shoulder_' + s], wrist = i => list[i]['wrist_' + s], short = way => way - 360 * Math.round(way / 360);
    for (b = a + 1; b < list.length - 1 && bent(b).flex < STRAIGHT;) b++;
    const from = shoulder(a).twist, hand = from + wrist(a).twist, way = shoulder(b).twist - from, all = from + way + wrist(b).twist - hand;
    if (Math.max(Math.abs(way), Math.abs(all)) < 200) continue;
    for (let i = a + 1; i <= b; i++) {
      const share = ease((i - a) / (b - a)), next = from + share * short(way);
      bent(i).flex *= Math.max(0, Math.cos((shoulder(i).twist - next) / degrees));
      shoulder(i).twist = next;
      wrist(i).twist = hand + share * short(all) - next;
    }
    unwind(list);
  }
  return list;
}

// Take the haste out of a path, but keep both of its ends.
function smooth(list) {
  const last = list.length - 1, at = (from, i) => i < 0 ? blend([from[0], from[-i]], [2, -1]) : i > last ? blend([from[last], from[2 * last - i]], [2, -1]) : from[i];
  // Next to an end less of it, or the path would set out and arrive at speed.
  for (let pass = 0; pass < 3; pass++) list = list.map((_, i) => { const share = .25 * Math.min(1, i / 3, (last - i) / 3); return blend([at(list, i - 1), list[i], at(list, i + 1)], [share, 1 - 2 * share, share]); });
  return list;
}
