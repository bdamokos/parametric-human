// The scenes that children-capture.mjs freezes. Metres, y up, z towards the viewer.
import { BoxGeometry, CylinderGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { createHelperDriver } from '../../src/index.mjs';
import { pressButton } from '../../src/children/reach.mjs';
import { measureLegs } from '../../src/solvers/footstep-pose.mjs';
import { evaluateHandInHand, planHandInHand } from '../../src/solvers/hand-holding.mjs';
import { createAid, moveAid, strapIn } from '../../src/props/aids.mjs';
import { solveHandChain } from '../../src/solvers/hand-ik.mjs';
import { evaluatePush, planPush } from '../../src/solvers/push.mjs';
import { evaluateRide, fitRider, rideAlong } from '../../src/solvers/ride.mjs';
import { createMeetingActor, describeWalker, measureOutline, planQueue } from '../../src/solvers/index.mjs';
import { eyesOf, lookTo, restOn, shapeHand, sitOnBench, wait } from './children-poses.mjs';

// A person has a face of their own, with one side unlike the other.
const own = (seed, face) => ({ face, asymmetry: { seed, face: 1, shoulders: [.3, -.4, .2, -.2][seed % 4], head: [-.6, .4, .7, -.3][seed % 4],
  smile: [.5, -.4, .3, -.6][seed % 4], stance: [.7, -.8, -.5, .6][seed % 4] } });
const adult = { base: 'female', skinHex: '#c79071', hair: { id: 'lob', color: '#4b2f25' }, ...own(9, { nose_length: .4, lips: .3, chin_width: -.4 }),
  wardrobe: [{ id: 'varsity_sweatshirt' }, { id: 'jeans' }, { id: 'court_sneaker' }] };
const looks = [
  { base: '4', skinHex: '#dba888', hair: { id: 'french_bob', color: '#8a6038' }, outfit: 'dress', irisHex: '#6b8a9c', ...own(1, { nose_tilt: .6, cheeks: .5, lips: -.3 }), skin: { freckles: .45 } },
  { base: '7', skinHex: '#cf9d7e', hair: { id: 'textured_crop', color: '#6b4a32' }, outfit: 'sweatshirt', irisHex: '#5f6a55', ...own(2, { brow_height: .5, chin_height: .4, nose_length: .3, eye_distance: -.3 }) },
  { base: '10', skinHex: '#8d5b41', hair: { id: 'twin_braids', color: '#241815' }, outfit: 'hoodie', irisHex: '#35261b', ...own(3, { nose_width: .4, lips: .5, eye_distance: .4, cheekbones: .4 }) },
  { base: '13', skinHex: '#b98560', hair: { id: 'side_part', mirror: true, color: '#2a1d18' }, outfit: 'jacket', irisHex: '#3a2a1e', ...own(4, { nose_bridge: .6, jaw_width: .5, brow_height: -.5, brow_ridge: .4 }) },
];
const child = i => looks[i];

// Everybody waits in their own way: the leg they rest on, where they look and
// what the hands do. `look` is a point or the number of another figure.
const waiting = list => figures => {
  for (let pass = 0; pass < 2; pass++) {
    const eyes = figures.map(eyesOf);
    figures.forEach((figure, i) => {
      const { at: [x, z = 0, yaw = 0], look, share = .85, shapes = {}, ...pose } = list[i], target = typeof look === 'number' ? eyes[look] : look;
      wait(figure, { seed: 5 + 11 * i, t: 8 + 3 * i, root: { x, z, yaw }, ...pose, ...pass && target && { gaze: { target, headShare: share } } });
      for (const [side, shape] of Object.entries(shapes)) shapeHand(figure, side, shape);
      figure.root.updateMatrixWorld(true);
    });
  }
};
const arm = (s, raise, flex, abduct = 0) => ({ ['shoulder_' + s]: { raise, abduct }, ['elbow_' + s]: { flex } });
// Hands behind the back, one holding the other.
const behind = { shoulder_l: { raise: -39, abduct: 5, twist: -60 }, elbow_l: { flex: 40 }, shoulder_r: { raise: -34, abduct: 4, twist: -58 }, elbow_r: { flex: 34 } };
const smiling = { expr_smile_duchenne: .55, expr_lip_part: .2 }, amused = { expr_smile_social_r: .6, expr_brow_raise: .4 };
const thinking = { expr_lip_press: .3, expr_inner_brow_raise: .15 }, asking = { expr_brow_furrow: .2, expr_lip_part: .35, expr_brow_raise: .2 };

const portrait = (person, { pose = {}, ...more } = {}) => ({ people: [person], centre: ([f]) => eyesOf(f).add(new Vector3(0, -.03, -.03)),
  prepare: waiting([{ at: [0], ...pose }]), height: .36, width: 700, pixels: 800, el: 0, az: 18, ...more });

const lineup = base => ({ people: ['sweatshirt', 'hoodie', 'dress', 'jacket'].map((outfit, i) => ({ base, outfit, asymmetry: looks[i].asymmetry, face: looks[(i + 2) % 4].face,
  skinHex: ['#cf9d7e', '#6f4733', '#dba888', '#b07c58'][i], irisHex: ['#5f6a55', '#2c2019', '#5d7f95', '#3a2a1e'][i], hair: [{ id: 'textured_crop', color: '#6b4a32' }, { id: 'afro', color: '#1f1613' },
    { id: 'bob', color: '#b98b55' }, { id: 'side_part', mirror: true, color: '#241a16' }][i] })),
centre: [0, .7, 0], height: 1.6, width: 2000, pixels: 1200, prepare: waiting([
  { at: [-.95, 0, .25], look: 1, stance: { on: 'right', foot: [.04, .10], turn: 20 }, morphs: smiling, armOffset: { right: arm('r', 10, 26) } },
  { at: [-.31, .05, -.35], look: 0, stance: { on: 'left', foot: [.05, .03], turn: 24, shift: .045, drop: 6 }, morphs: amused, armOffset: { left: arm('l', -8, 4), right: arm('r', 5, 12) } },
  { at: [.33, -.05, .1], look: new Vector3(-.4, 1.0, 3), morphs: thinking, joints: behind },
  { at: [.96, .04, -.3], look: 2, stance: { on: 'left', foot: [-.01, .13], turn: 8 }, morphs: asking, armOffset: { left: arm('l', 6, 16) } },
]) });

export const scenes = {
  'outfits-7': lineup('7'),
  'outfits-10': lineup('10'),
  'beside-adult': { people: [child(1), adult, child(2)], centre: [0, .86, 0], height: 1.95, width: 1300, pixels: 1300, prepare: waiting([
    { at: [-.58, .1, .2], look: 1, stance: { on: 'right', foot: [.05, .06], turn: 22 }, morphs: smiling, armOffset: { left: arm('l', 8, 20) } },
    { at: [0], look: 0, stance: { on: 'left', foot: [.05, .08], turn: 18, shift: .05 }, morphs: { expr_smile_duchenne: .35 }, armOffset: { right: arm('r', 8, 14) } },
    { at: [.62, .05, -.2], look: new Vector3(1.2, 1.2, 4), morphs: amused, joints: behind },
  ]) },
  'face-7': portrait(child(1)),
  'face-10': portrait(child(2)),
  'face-adult': portrait(adult),
  ages: { people: [...looks, adult], centre: [0, .88, 0], height: 2, width: 2000, pixels: 1300, prepare: waiting([
    { at: [-1.14, .04, .2], look: 1, stance: { on: 'left', foot: [-.02, .07], turn: -12, shift: .02, drop: 2 }, morphs: smiling, armOffset: { left: arm('l', 14, 38), right: arm('r', -4, 6) } },
    { at: [-.62, 0, -.3], look: 0, stance: { on: 'right', foot: [.05, .06], turn: 22 }, morphs: asking, armOffset: { right: arm('r', 12, 30) } },
    { at: [-.06, .02, .1], look: new Vector3(.3, 1.3, 3), morphs: amused, joints: behind },
    { at: [.54, -.03, .25], look: 4, stance: { on: 'left', foot: [.04, .12], turn: 16, shift: .05, drop: 6 }, morphs: thinking, armOffset: { left: arm('l', -6, 4), right: arm('r', 4, 18) } },
    { at: [1.18, 0, -.3], look: 3, stance: { on: 'right', foot: [.05, .08], turn: 18, shift: .05 }, morphs: { expr_smile_duchenne: .4, jaw_open: .08 }, armOffset: { left: arm('l', 10, 32) } },
  ]) },
};
// Most of them look at whoever takes the picture, with their lips closed.
const moments = [
  { morphs: { expr_smile_social_l: .45, expr_smile_social_r: .35 }, look: new Vector3(.56, .92, 1.9) },
  { morphs: { expr_smile_social_l: .4, expr_smile_social_r: .5, expr_lid_tighten: .15 }, look: new Vector3(.38, 1.16, 1.8) },
  { morphs: { expr_smile_social_l: .5, expr_smile_social_r: .55, expr_lid_tighten: .15 }, look: new Vector3(.64, 1.26, 1.9) },
  { morphs: { expr_smile_social_l: .15, expr_smile_social_r: .35 }, look: new Vector3(.56, 1.43, 1.9) },
];
looks.forEach((look, i) => { scenes['portrait-' + look.base] = portrait(look, { height: .30, pose: moments[i] }); });

const part = (geometry, hex, at, roughness = .6, metalness = 0) => {
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: hex, roughness, metalness, name: 'Prop' }));
  mesh.position.set(...at);
  return mesh;
};

// A lift panel with its lowest button at 0.90 m and its highest at 1.20 m.
scenes.button = { people: [child(1), child(2)], az: 128, centre: [0, .72, .1], height: 1.9, width: 1500, pixels: 1200,
  prepare([seven, ten], props) {
    const face = .42;
    props.push(part(new BoxGeometry(1.9, 1.7, .04), '#c9c4ba', [0, .85, face + .034], .8));
    // The boy stretches for the top button on his way, the girl turns to him while she presses hers.
    const legs = [seven, ten].map(f => measureLegs(f.skeleton));
    const ways = [{ morphs: { expr_lip_part: .3, expr_brow_raise: .3 }, joints: restOn(legs[0], { on: 'left', shift: .015, foot: [0, -.17], turn: 14, drop: 1 }), armOffset: { left: arm('l', -14, 18, 10) } },
      { morphs: smiling, joints: restOn(legs[1], { on: 'right', shift: .04, foot: [.05, .05], turn: 20 }), armOffset: { left: arm('l', 10, 34) } }];
    for (const [x, figure, height, way] of [[-.42, seven, 1.2, ways[0]], [.42, ten, 1.1, ways[1]]]) {
      props.push(part(new BoxGeometry(.11, .46, .012), '#8d9296', [x, 1.05, face + .010], .35, .9));
      for (const y of [.9, 1.0, 1.1, 1.2]) {
        const button = part(new CylinderGeometry(.017, .017, .012, 40), y === height ? '#e8a13a' : '#e9e7e1', [x, y, face], .4);
        button.rotation.x = Math.PI / 2;
        props.push(button);
      }
      const target = new Vector3(x, height, face - .006);
      const result = pressButton(figure, { target, normal: new Vector3(0, 0, -1), side: 'right', lean: figure === seven, pose: { ...way, root: { x: x + (figure === seven ? .12 : .16), yaw: figure === seven ? 0 : .25 } } });
      console.log('  button at', height, result.reached, result.gap.toFixed(4));
    }
    lookTo(ten, eyesOf(seven), .75);
    shapeHand(seven, 'left', 'open');
    for (const figure of [seven, ten]) createHelperDriver(figure)();
  } };

// Four friends on a bench of 45 cm, too high for the feet of two of them.
scenes.bench = { people: [child(0), child(1), child(2), { ...child(3), options: { fitSupports: true, floorY: 0 } }], az: 24, centre: [.05, .62, .1], height: 1.72, width: 1800, pixels: 1200,
  prepare(figures, props) {
    for (const z of [-.10, .02, .14]) props.push(part(new BoxGeometry(2.3, .035, .105), '#b98a5a', [0, .4325, z]));
    for (const x of [-.95, .95]) props.push(part(new BoxGeometry(.05, .415, .34), '#3b4146', [x, .2075, .02], .5, .6));
    const bench = { height: .45, edge: .1925 }, [four, seven, ten, teen] = figures;
    const poses = [
      // Swings her feet and listens to the boy beside her.
      { root: { x: -.80, yaw: .12 }, morphs: { expr_smile_duchenne: .55, expr_brow_raise: .25, expr_lip_part: .2 },
        joints: { spine: { lean: 9, side: -3 }, hip_l: { raise: 84, abduct: 4 }, hip_r: { raise: 86, abduct: 5 }, knee_l: { flex: 58 }, knee_r: { flex: 99 }, ankle_l: { flex: 8 }, ankle_r: { flex: -18 } },
        holds: { right: {} } },
      // Leans on both hands, ankles crossed, and tells her something.
      { root: { x: -.27, yaw: -.10 }, morphs: { expr_smile_duchenne: .3, expr_brow_raise: .45, jaw_open: .16 },
        joints: { spine: { lean: 17, side: 3, twist: -8 }, clavicle_l: { lift: 7 }, clavicle_r: { lift: 6 }, hip_l: { raise: 84, abduct: -2, twist: 9 }, hip_r: { raise: 83, abduct: -2, twist: 7 }, knee_l: { flex: 70 }, knee_r: { flex: 84 }, ankle_l: { flex: 12 }, ankle_r: { flex: 6 } },
        holds: { left: { turn: 8 }, right: { turn: 6, out: .01 } } },
      // Leans back and looks up at the street.
      { root: { x: .28, yaw: .05 }, morphs: { expr_brow_raise: .1, expr_lip_press: .15, blink: .06 },
        joints: { spine: { lean: -13, twist: 5 }, hip_l: { raise: 80, abduct: 7 }, hip_r: { raise: 82, abduct: 5 }, knee_l: { flex: 62 }, knee_r: { flex: 77 }, ankle_l: { flex: 10 }, ankle_r: { flex: 2 } },
        holds: { left: { back: .13, turn: 55, out: .05 }, right: { back: .11, turn: 40, out: .04 } } },
      // Turned to the others with a hand on each knee.
      { root: { x: .84, yaw: -.30 }, morphs: { expr_smile_social_l: .7, expr_brow_raise: .1, blink: .05 },
        joints: { spine: { lean: 12, side: -4 }, hip_l: { raise: 79.8, abduct: 16 }, hip_r: { raise: 81.5, abduct: 10 }, knee_l: { flex: 88 }, knee_r: { flex: 74 }, ankle_l: { flex: -8.8 }, ankle_r: { flex: 7.1 } } },
    ];
    figures.forEach((figure, i) => sitOnBench(figure, { ...bench, ...poses[i] }));
    const looks = [eyesOf(seven), eyesOf(four), new Vector3(1.6, 1.25, 3.5), eyesOf(seven).add(new Vector3(0, -.03, .02))];
    figures.forEach((figure, i) => sitOnBench(figure, { ...bench, ...poses[i], gaze: { target: looks[i], headShare: [.9, .85, .8, .75][i] } }));
  } };

// A parent and a child on the pavement, and the clasp from close by.
const together = (small, at, { looks = [null, 'left'], moods = [{ expr_smile_duchenne: .35 }, smiling], ...view }) => ({
  people: [adult, small].map((person, i) => ({ ...person, pose: { surfaceY: 0, morphs: moods[i] } })), ...view,
  prepare(pair) {
    const [left, right] = pair, plan = planHandInHand({ left, right, points: [{ x: 0, z: -3 }, { x: 0, z: 3 }] });
    scenes.hold = evaluateHandInHand(plan, at * plan.duration).hold;
    pair.forEach((figure, i) => {
      const target = looks[i] === 'left' ? eyesOf(left) : looks[i] === 'right' ? eyesOf(right) : looks[i];
      if (target) lookTo(figure, target);
      createHelperDriver(figure)();
    });
  } });
const held = () => scenes.hold;
scenes['walk-7'] = together(child(1), .47, { looks: ['right', 'left'], az: 32, centre: () => new Vector3(held().x, .86, held().z), height: 1.95, width: 1100, pixels: 1200 });
scenes['walk-4'] = together(child(0), .56, { looks: [new Vector3(1.5, 1.4, 9), new Vector3(-2.2, .7, 3)], moods: [{}, amused], az: 32, centre: () => new Vector3(held().x, .86, held().z), height: 1.95, width: 1100, pixels: 1200 });
for (const [name, side] of [['4', child(0)], ['7', child(1)], ['10', child(2)], ['two', { ...adult, base: 'male', wardrobe: [{ id: 'cable_sweater' }, { id: 'chinos' }] }]]) {
  for (const [view, az] of [['', 10], ['-back', 190]]) scenes['clasp-' + name + view] = together(side, .47, { az, el: 4, centre: held, height: .30, width: 900, pixels: 900 });
}

const paving = (props, [x0, x1], [z0, z1]) => {
  const tint = i => ['#a39e95', '#aca79d', '#9c978e', '#a7a198'][(i * 7 + (i >> 2)) % 4];
  let n = 0;
  props.push(part(new BoxGeometry(x1 - x0, .02, z1 - z0), '#6f6b64', [(x0 + x1) / 2, -.052, (z0 + z1) / 2], .95));
  for (let x = x0 + .3; x < x1; x += .6) for (let z = z0 + .3; z < z1; z += .6) props.push(part(new BoxGeometry(.594, .04, .594), tint(n++), [x, -.02, z], .85));
};

// A line at a stop that is just moving up, planned like any other queue.
const second = { base: 'female', skinHex: '#8a5a40', hair: { id: 'short_curls', color: '#1d1512' },
  wardrobe: [{ id: 'cable_sweater', color: '#7c8a6a' }, { id: 'chinos', color: '#3c3f45' }, { id: 'court_sneaker' }] };
scenes.queue = { people: [second, child(3), child(2), adult, child(1), child(0)], outdoor: true, az: 58, el: 5, centre: [0, .86, -2.05], height: 2.1, width: 2300, pixels: 1300,
  prepare(figures, props) {
    paving(props, [-3.6, 2.4], [-6.6, 1.8]);
    props.push(part(new BoxGeometry(.3, 5, 9), '#c8b79c', [-3.7, 2.5, -2.4], .9), part(new BoxGeometry(.36, .55, 9), '#8f867a', [-3.68, .275, -2.4], .85));
    props.push(part(new CylinderGeometry(.03, .03, 2.6, 32), '#4a5257', [-.55, 1.3, .35], .45, .5), part(new BoxGeometry(.34, .40, .03), '#2f6d8c', [-.55, 2.4, .35], .4));
    // The two youngest came with the adult.
    const people = figures.map((figure, i) => {
      figure.setPose({ surfaceY: 0 });
      return describeWalker(figure, measureOutline(figure), { seed: 5 + i, ...i > 3 && { beside: 3, side: i === 4 ? 'left' : 'right' } });
    });
    const plan = planQueue({ people, path: [{ x: 0, z: 0 }, { x: 0, z: -6 }], exit: [{ x: .5, z: 1 }, { x: .8, z: 5 }], service: 4, duration: 12 });
    figures.forEach((figure, i) => createMeetingActor(figure, plan.people[i], { people: plan.people })(5.6));
    for (const figure of figures) createHelperDriver(figure)();
  } };

// Somebody pushes a toddler along. The pushchair joins the props.
const toddler = { base: '2', outfit: 'jacket', skinHex: '#cf9d7e', irisHex: '#4a3a2b', hair: { id: 'short_curls', color: '#5a3f2b' }, colors: { top: '#d0a23a', bottom: '#3a4152' },
  ...own(6, { cheeks: .5, nose_width: .3, eye_distance: .2 }) };
function push(pusher, small, props, route, share) {
  const plan = planPush({ skeleton: pusher.skeleton, thing: 'pushchair', load: 14, route }), chair = createAid(plan.thing, { level: 'preview' });
  const fit = fitRider(small, plan.thing, { slouch: .4 }), way = rideAlong(plan, { seed: 2 }), at = share * plan.duration;
  const { thing } = evaluatePush(pusher.skeleton, plan, at);
  moveAid(chair, thing);
  evaluateRide(small, fit, way, at, { thing });
  chair.updateMatrixWorld(true);
  strapIn(chair, small);
  chair.traverseVisible(mesh => { if (mesh.isMesh) props.push(mesh); });
}
const ride = view => ({ people: [{ ...adult, pose: { surfaceY: 0, morphs: { expr_smile_duchenne: .4 } } }, { ...toddler, pose: { surfaceY: 0, morphs: asking } }], ...view,
  prepare([pusher, small], props) {
    push(pusher, small, props, [[0, -3], [0, 3]], .5);
    lookTo(pusher, eyesOf(small), .6);
    lookTo(small, eyesOf(small).add(new Vector3(1.4, .2, 1.6)), .7);
    for (const figure of [pusher, small]) createHelperDriver(figure)();
    scenes.head = eyesOf(small);
  } });
scenes.pushchair = ride({ az: 58, centre: () => [0, .82, scenes.head.z - .42], height: 1.95, width: 1300, pixels: 1200 });
scenes['pushchair-close'] = ride({ az: 40, centre: () => scenes.head.clone().add(new Vector3(0, -.25, -.05)), height: .95, width: 900, pixels: 900 });

// A pavement at a crossing.
const father = { base: 'male', skinHex: '#a8714f', hair: { id: 'textured_crop', color: '#1c1512' }, ...own(7, { jaw_width: .5, nose_bridge: .4, brow_ridge: .3 }),
  wardrobe: [{ id: 'peacoat', color: '#2c3646' }, { id: 'chinos', color: '#6d5f4b' }, { id: 'chelsea_boot', color: '#3a2a20' }] };
const street = [adult, child(1), { ...second, hair: { id: 'shoulder_layers', color: '#1d1512' }, ...own(5, { nose_width: .3, lips: .4, cheekbones: .5 }), wardrobe: [{ id: 'cable_sweater', color: '#c9b79a' }, { id: 'jeans', color: '#4a6079' }, { id: 'court_sneaker' }] }, child(0), child(2), father, toddler,
  { ...child(3), hair: { id: 'textured_crop', color: '#2a1d18' }, outfit: 'hoodie', colors: { top: '#6f8f5a', trim: '#64824f', bottom: '#2f4661' } }];
const moods = [{ expr_smile_duchenne: .65, expr_lip_part: .15 }, { expr_smile_duchenne: .55, expr_brow_raise: .3, jaw_open: .1 }, { expr_smile_duchenne: .7 }, smiling, { expr_smile_social_l: .45, expr_smile_social_r: .5 },
  { expr_smile_duchenne: .5 }, { expr_smile_duchenne: .4, expr_brow_raise: .3, expr_lip_part: .2 }, { expr_smile_duchenne: .65, expr_brow_raise: .3 }];
scenes.street = { people: street.map((person, i) => ({ ...person, pose: { surfaceY: 0, morphs: moods[i] } })), outdoor: true, daylight: { side: 4, height: 38, sky: .95, brighter: .15 }, az: 22, el: 5, centre: [.11, .92, -.2], height: 2.74, width: 2560, pixels: 1440,
  prepare(figures, props) {
    const [mum, seven, aunt, four, ten, dad, small, teen] = figures;
    // Paving, kerb and road.
    paving(props, [-4.8, 4.8], [-4.8, 1.8]);
    props.push(part(new BoxGeometry(16, .02, 7), '#8f8b83', [0, -.055, -1.7], .95));
    for (let x = -4.5; x < 5; x += 1) props.push(part(new BoxGeometry(.994, .15, .16), '#bdb8ae', [x, -.075, 1.9], .8));
    props.push(part(new BoxGeometry(14, .04, 8), '#4b4d50', [0, -.14, 5.98], .95));
    // The house behind, with a plinth, windows and a door.
    props.push(part(new BoxGeometry(14, 5, .3), '#c8b79c', [0, 2.5, -3.95], .9), part(new BoxGeometry(14, .55, .36), '#8f867a', [0, .275, -3.93], .85));
    for (const x of [-3.4, -1.2, 3.3]) {
      props.push(part(new BoxGeometry(1.16, 1.5, .1), '#efe9dc', [x, 1.85, -3.80], .6), part(new BoxGeometry(1.0, 1.34, .1), '#2d3a44', [x, 1.85, -3.785], .08));
      props.push(part(new BoxGeometry(.05, 1.34, .1), '#efe9dc', [x, 1.85, -3.775], .6), part(new BoxGeometry(1.3, .07, .22), '#d8d0c0', [x, 1.075, -3.75], .7));
    }
    props.push(part(new BoxGeometry(1.2, 2.3, .1), '#efe9dc', [1.05, 1.15, -3.77], .6), part(new BoxGeometry(1.0, 2.2, .1), '#35594f', [1.05, 1.1, -3.755], .45));
    // A crossing pole. The girl presses its button and watches the road.
    const pole = [2.2, .95];
    props.push(part(new CylinderGeometry(.055, .055, 3.4, 40), '#4a5257', [pole[0], 1.7, pole[1]], .45, .5), part(new BoxGeometry(.13, .22, .10), '#e0a52e', [pole[0], 1.05, pole[1] - .085], .5));
    const button = part(new CylinderGeometry(.028, .028, .016, 40), '#e8e6df', [pole[0], 1.05, pole[1] - .141], .3);
    button.rotation.x = Math.PI / 2;
    props.push(button);
    const pressed = pressButton(ten, { target: new Vector3(pole[0], 1.05, pole[1] - .15), normal: new Vector3(0, 0, -1), side: 'right', lean: false,
      pose: { morphs: moods[4], root: { x: pole[0] + .19, z: pole[1] - .55, yaw: .12 }, joints: restOn(measureLegs(ten.skeleton), { on: 'left', shift: .035, foot: [.05, -.09], turn: 20 }), armOffset: { left: arm('l', 6, 22) } } });
    console.log('  button', pressed.reached, pressed.gap);
    lookTo(ten, new Vector3(-2, 1.1, 5), .7);
    // One pair walks and talks, the other comes to a stop at the kerb.
    const walk = planHandInHand({ left: mum, right: seven, points: [{ x: -1.08, z: -2.6 }, { x: -.18, z: 1.6 }], variability: { left: 1, right: 2 }, seed: 3 });
    evaluateHandInHand(walk, .49 * walk.duration);
    lookTo(mum, eyesOf(seven), .75);
    lookTo(seven, eyesOf(mum), .8);
    const kerb = planHandInHand({ left: aunt, right: four, points: [{ x: .9, z: -2.4 }, { x: .9, z: .75 }], variability: { left: 1, right: 2 }, seed: 6 });
    evaluateHandInHand(kerb, .76 * kerb.duration);
    lookTo(aunt, new Vector3(3.6, 1.5, 6), .7);
    lookTo(four, new Vector3(3.2, 1.5, 9), .7);
    // A father behind a pushchair. The toddler watches the boy go by.
    push(dad, small, props, [[-5, -1], [.4, -1]], .47);
    lookTo(small, eyesOf(seven), .7);
    lookTo(dad, eyesOf(mum).add(new Vector3(3, -.2, 0)), .5);
    // A boy comes out and waves to the girl at the crossing.
    wait(teen, { seed: 8, t: 5, root: { x: 1.13, z: -1.6, yaw: .1 }, morphs: moods[7], stance: { on: 'right', foot: [.05, .09], turn: 22, shift: .045 },
      armOffset: { right: arm('r', -6, 8) }, gaze: { target: eyesOf(ten), headShare: .8 } });
    solveHandChain(teen.skeleton, 'left', { position: teen.bones.upperarm_l.getWorldPosition(new Vector3()).add(new Vector3(.17, .10, .20)), palmNormal: new Vector3(.25, 0, 1).normalize(), fingerDir: new Vector3(.12, 1, 0).normalize() }, { spine: false });
    shapeHand(teen, 'left', 'open');
    for (const figure of figures) createHelperDriver(figure)();
  } };
