import test from 'node:test';
import assert from 'node:assert/strict';
import { assessLoad, gripStrength, solveGrip, strengthReferences } from 'parametric-human/solvers';

const origin = [0, 0, 0],
  up = [0, 1, 0];
const slide = { type: 'linear', start: origin, end: [0, 0, 1] };
const hinge = { type: 'hinge', axis: [0, 0, 1], pivot: [0, 1, 0], endAngleDeg: 90 };
const palm = { point: [0.25, 0, 0], normal: [0, -1, 0], side: 'right' };
const panel = { half: [0.16, 0.009, 0.1] };
const anchor = { point: [0, 0, -0.1], normal: [0, 0, -1] };
const grip = solveGrip(panel, anchor);
const strength = { right: { pushN: 100, palmarN: 50, tipN: 25 }, workingFraction: 0.2, holdFraction: 0.1 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);

test('the thumb opposes one shared finger budget under Coulomb friction', () => {
  const pull = (contacts, friction) =>
    assessLoad({ motion: slide, contacts, strength, load: { massKg: 1, friction, resistanceN: 8 } });
  const dry = pull([grip], 0);
  assert.equal(dry.status, 'over-limit');
  near(dry.peak.available, 0);
  assert.equal(dry.peak.utilization, null);
  const rough = pull([grip], 0.5);
  assert.equal(rough.status, 'friction-dependent');
  near(rough.peak.available, (2 * 10 * 0.5) / Math.hypot(1, 0.5));
  near(rough.peak.direct, 0);
  const pinch = solveGrip(panel, { ...anchor, style: 'pinch' });
  const weak = pull([pinch], 0.5);
  near(weak.peak.available, rough.peak.available / 2);
  assert.equal(weak.firstOverload.t, 0);
  const other = solveGrip(panel, { ...anchor, side: 'left' });
  const both = pull([grip, other], 0.5);
  near(both.peak.available, rough.peak.available + pull([other], 0.5).peak.available);
  assert.throws(() => pull([grip, grip], 0.5), /Duplicate/);
});

test('gravity acts at the rotated centre of mass and pivot torque uses the pad lever arm', () => {
  const load = {
    massKg: 2,
    centerOfMass: [0.2, 0, 0],
    resistanceNm: 0.3,
    breakawayNm: 0.45,
    staticSupportNm: 1,
    friction: 0,
  };
  const r = assessLoad({ motion: hinge, load, strength, contacts: [palm] });
  const torque = 2 * 0.2 * 9.80665;
  near(r.at(0).required, torque + 0.45);
  near(r.at(0.5).required, torque * Math.SQRT1_2 + 0.3);
  near(r.at(1).gravity, 0);
  near(r.at(1).available, 20 * 0.25);
  near(r.at(0, 'hold').required, torque - 1);
  near(r.at(0, 'hold').available, 10 * 0.25);
  assert.equal(r.status, 'within-limit');
  assert.equal(r.at(0, 'hold').status, 'over-limit');
  assert.equal(r.at(1).unit, 'Nm');
  const lowering = assessLoad({ motion: { ...hinge, endAngleDeg: -90 }, load, strength, contacts: [palm] });
  near(lowering.at(0).effort, 0.45 - torque);
  near(lowering.at(0).direct, 5);
  near(lowering.at(1).available, 0);
});

test('a vertical rotor needs breakaway torque again at intermediate detents', () => {
  const motion = { type: 'rotor', pivot: origin, axis: up, endAngleDeg: -270, stepDeg: 90 };
  const rail = { type: 'cylinder', height: 0.2, radius: 0.016, center: [0.2, 0, 0] };
  const contact = solveGrip(rail, { point: [0.2, 0, -0.016], normal: anchor.normal });
  const report = assessLoad({
    motion,
    parts: [rail],
    contacts: [contact],
    steps: 5,
    strength: { right: { gripN: 40 } },
    load: { resistanceNm: 0.1, breakawayNm: 8 },
  });
  assert.equal(report.status, 'over-limit');
  assert.equal(report.peak.hands[0].kind, 'gripN');
  assert.deepEqual(
    report.loads.filter((l) => l.mode === 'start').map((l) => l.t),
    [0, 1 / 3, 2 / 3],
  );
  near(report.at(1 / 3).required, 8);
  near(report.at(0.5).gravity, 0);
  near(report.at(0.5).available, report.at(0).available);
  assert.ok(report.at(0.5).margin > 0);
});

test('compound paths combine translation and rotation per radian and check both tangents at a turn', () => {
  const motion = {
    type: 'waypoints',
    waypoints: [
      origin,
      { position: up, rotation: [0, 0, 1, 1] },
      { position: [1, 1, 0], rotation: [0, 0, -1, -1] },
    ],
  };
  const r = assessLoad({
    motion,
    load: { massKg: 2, centerOfMass: [0.5, 0, 0], resistanceN: 3, resistanceNm: 0.4 },
  });
  near(r.at(0).gravity, -2 * 9.80665 * (2 / Math.PI + 0.5));
  near(r.at(0).resistance, 0.4 + 6 / Math.PI);
  assert.deepEqual(
    r.loads.filter((m) => m.t === 0.5).map((m) => m.unit),
    ['Nm', 'N'],
  );
  near(r.at(0.5).required, 3);
  near(r.at(1).gravity, 0);
});

test('mass and centre use the relative solid volumes, including round and prism sections', () => {
  const parts = [
    { half: [0.5, 0.5, 0.5] },
    { type: 'prism', height: 1, radius: 1, sides: 4, center: [1, 0, 0] },
    { type: 'cylinder', height: 1, radius: 1, center: [0, 1, 0] },
  ];
  const r = assessLoad({ motion: slide, parts, load: { densityKgM3: 2 } });
  near(r.settings.massKg, 2 * (3 + Math.PI));
  near(r.settings.centerOfMass[0], 2 / (3 + Math.PI));
  near(r.settings.centerOfMass[1], Math.PI / (3 + Math.PI));
});

test('reference forces convert pounds-force to newtons and allow unilateral measured maxima', () => {
  near(strengthReferences.women.right.gripN, 62.8 * 4.4482216152605);
  near(strengthReferences.men.left.tipN, 16.4 * 4.4482216152605);
  const result = gripStrength({ ...strength, reference: 'men' });
  near(result.working.left.gripN, 93.1 * 4.4482216152605 * 0.2);
  near(result.hold.right.tipN, 2.5);
  near(result.working.right.palmarN, 10);
  assert.throws(() => gripStrength({ left: { gripN: -1 } }), /gripN/);
  assert.throws(() => gripStrength({ holdFraction: 0.4 }), /holdFraction/);
});

test('invalid force budgets, axes and resistance inputs fail before reporting a load', () => {
  const run = (load) => assessLoad({ motion: slide, load: { massKg: 1, ...load } });
  assert.throws(() => run({ resistanceNm: 0.3 }), /path component/);
  assert.throws(() => run({ resistanceN: 3, breakawayN: 1 }), /below/);
  assert.throws(() => run({ friction: -0.1 }), /friction/);
  assert.throws(() => run({ massKg: NaN }), /massKg/);
  assert.throws(() => assessLoad({ motion: hinge, parts: [panel], contacts: [palm] }), /pushN/);
  assert.throws(
    () => assessLoad({ motion: hinge, parts: [panel], contacts: [{ ...palm, normal: origin }], strength }),
    /direction/,
  );
});

test('fractional rotor steps exclude the end stop from breakaway', () => {
  const motion = { type: 'rotor', pivot: origin, axis: up, endAngleDeg: 67.2, stepDeg: 22.4 };
  const r = assessLoad({ motion, load: { massKg: 1, resistanceNm: 0.1, breakawayNm: 2 } });
  assert.equal(r.loads.filter((l) => l.mode === 'start').length, 3);
  near(r.at(2 / 3).required, 2);
  near(r.at(1).required, 0.1);
});

test('a vertical lever at rest needs no braking force even without a hand', () => {
  const r = assessLoad({ motion: hinge, load: { massKg: 1, centerOfMass: [1, 0, 0], resistanceNm: 0 } });
  const end = r.at(1, 'hold');
  assert.equal(end.utilization, 0);
  assert.equal(end.status, 'within-limit');
});
