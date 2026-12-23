// The scenes that children-capture.mjs freezes. Metres, y up, z towards the viewer.
import { BoxGeometry, CylinderGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { createHelperDriver } from '../../src/index.mjs';
import { pressButton } from '../../src/children/reach.mjs';
import { evaluateHandInHand, planHandInHand } from '../../src/solvers/hand-holding.mjs';
import { createMeetingActor, describeWalker, measureOutline, planQueue } from '../../src/solvers/index.mjs';

const eyes = f => f.bones.eye_l.getWorldPosition(new Vector3()).lerp(f.bones.eye_r.getWorldPosition(new Vector3()), .5);
const stand = (x, extra = {}) => ({ surfaceY: 0, morphs: { smile: .22 }, root: { x, ...extra.root }, ...extra.pose });
const adult = { base: 'female', skinHex: '#c79071', hair: { id: 'lob', color: '#4b2f25' },
  wardrobe: [{ id: 'varsity_sweatshirt' }, { id: 'jeans' }, { id: 'court_sneaker' }] };
const seven = { base: '7', skinHex: '#cf9d7e', irisHex: '#5f6a55', hair: { id: 'textured_crop', color: '#6b4a32' } };
const ten = { base: '10', skinHex: '#8d5b41', irisHex: '#35261b', hair: { id: 'twin_braids', color: '#241815' },
  colors: { top: '#c7843f', trim: '#b87835', bottom: '#5b6470' } };

const portrait = (person, more = {}) => ({ people: [{ ...person, pose: stand(0) }], centre: ([f]) => eyes(f).add(new Vector3(0, -.03, -.03)),
  height: .36, width: 700, pixels: 800, el: 0, az: 18, ...more });

const lineup = base => ({ people: ['sweatshirt', 'hoodie', 'dress', 'jacket'].map((outfit, i) => ({ base, outfit,
  skinHex: ['#cf9d7e', '#6f4733', '#dba888', '#b07c58'][i], irisHex: ['#5f6a55', '#2c2019', '#5d7f95', '#3a2a1e'][i], hair: [{ id: 'textured_crop', color: '#6b4a32' }, { id: 'afro', color: '#1f1613' },
    { id: 'bob', color: '#b98b55' }, { id: 'side_part', color: '#241a16' }][i], pose: stand((i - 1.5) * .62) })),
centre: [0, .7, 0], height: 1.6, width: 2000, pixels: 1200 });

export const scenes = {
  'outfits-7': lineup('7'),
  'outfits-10': lineup('10'),
  'beside-adult': { people: [{ ...seven, pose: stand(-.60) }, { ...adult, pose: stand(0) }, { ...ten, pose: stand(.64) }],
    centre: [0, .86, 0], height: 1.95, width: 1300, pixels: 1300 },
  'face-7': portrait(seven),
  'face-10': portrait(ten),
  'face-adult': portrait(adult),
};

const looks = [['#dba888', 'french_bob', '#8a6038', 'dress', '#6b8a9c'], ['#cf9d7e', 'textured_crop', '#6b4a32', 'sweatshirt', '#5f6a55'],
  ['#8d5b41', 'twin_braids', '#241815', 'hoodie', '#35261b'], ['#b98560', 'side_part', '#2a1d18', 'jacket', '#3a2a1e']];
scenes.ages = { people: [...['4', '7', '10', '13'].map((base, i) => ({ base, skinHex: looks[i][0], hair: { id: looks[i][1], color: looks[i][2] }, outfit: looks[i][3], irisHex: looks[i][4],
  pose: stand([-1.12, -.62, -.06, .52][i]) })), { ...adult, pose: stand(1.16) }], centre: [0, .88, 0], height: 2, width: 2000, pixels: 1300 };
for (const [i, base] of ['4', '7', '10', '13'].entries()) scenes['portrait-' + base] = portrait({ base, skinHex: looks[i][0],
  hair: { id: looks[i][1], color: looks[i][2] }, outfit: looks[i][3], irisHex: looks[i][4] }, { height: .30 });

const part = (geometry, hex, at, roughness = .6, metalness = 0) => {
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: hex, roughness, metalness, name: 'Prop' }));
  mesh.position.set(...at);
  return mesh;
};
const child = i => ({ base: ['4', '7', '10', '13'][i], skinHex: looks[i][0], hair: { id: looks[i][1], color: looks[i][2] }, outfit: looks[i][3], irisHex: looks[i][4] });

// A lift panel with its lowest button at 0.90 m and its highest at 1.20 m.
scenes.button = { people: [child(1), child(2)], az: 128, centre: [0, .78, .1], height: 1.75, width: 1500, pixels: 1200,
  prepare([seven, ten], props) {
    const face = .42;
    props.push(part(new BoxGeometry(1.9, 1.7, .04), '#c9c4ba', [0, .85, face + .034], .8));
    for (const [x, figure, height] of [[-.42, seven, 1.2], [.42, ten, 1.1]]) {
      props.push(part(new BoxGeometry(.11, .46, .012), '#8d9296', [x, 1.05, face + .010], .35, .9));
      for (const y of [.9, 1.0, 1.1, 1.2]) {
        const button = part(new CylinderGeometry(.017, .017, .012, 40), y === height ? '#e8a13a' : '#e9e7e1', [x, y, face], .4);
        button.rotation.x = Math.PI / 2;
        props.push(button);
      }
      const target = new Vector3(x, height, face - .006);
      const result = pressButton(figure, { target, normal: new Vector3(0, 0, -1), side: 'right', pose: { root: { x: x + .12 } } });
      console.log('  button at', height, result.reached, result.gap.toFixed(4));
    }
  } };

const sit = (x, height, more = {}) => ({ seat: true, surfaceY: height, root: { x }, morphs: { smile: .25 },
  joints: { hip_l: { raise: 88, abduct: 3 }, hip_r: { raise: 88, abduct: 3 }, knee_l: { flex: 84 }, knee_r: { flex: 88 },
    shoulder_l: { raise: 13, twist: -12 }, shoulder_r: { raise: 13, twist: -12 }, elbow_l: { flex: 56 }, elbow_r: { flex: 56 }, wrist_l: { flex: -8 }, wrist_r: { flex: -8 } }, ...more });
scenes.bench = { people: [0, 1, 2, 3].map(i => ({ ...child(i), pose: sit([-.78, -.28, .25, .82][i], .45) })), az: 24, centre: [0, .62, .1], height: 1.5, width: 1700, pixels: 1200,
  prepare(_, props) {
    for (const z of [-.10, .02, .14]) props.push(part(new BoxGeometry(2.3, .035, .105), '#b98a5a', [0, .4325, z]));
    for (const x of [-.95, .95]) props.push(part(new BoxGeometry(.05, .415, .34), '#3b4146', [x, .2075, .02], .5, .6));
  } };

// A parent and a child on the pavement, and the clasp from close by.
const together = (small, at, view) => ({ people: [{ ...adult, pose: stand(0) }, { ...small, pose: stand(0) }], ...view,
  prepare([left, right]) {
    const plan = planHandInHand({ left, right, points: [{ x: 0, z: -3 }, { x: 0, z: 3 }] });
    scenes.hold = evaluateHandInHand(plan, at * plan.duration).hold;
    for (const figure of [left, right]) createHelperDriver(figure)();
  } });
const held = () => scenes.hold;
scenes['walk-7'] = together(child(1), .47, { az: 32, centre: () => new Vector3(held().x, .86, held().z), height: 1.95, width: 1100, pixels: 1200 });
scenes['walk-4'] = together(child(0), .52, { az: 32, centre: () => new Vector3(held().x, .86, held().z), height: 1.95, width: 1100, pixels: 1200 });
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
