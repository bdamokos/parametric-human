// Clothes sewn from flat patterns and simulated once on the body, when the base
// is built. The base brings the cloth as it hangs on a standing figure, in the
// bind pose. A few steps then move it with the joints.
import { BufferAttribute, BufferGeometry, Color } from 'three';
import { contract } from '../../contract.mjs';
import { bindGarment, fittedPositions, hideCovered } from '../../garment.mjs';
import { worldPoint } from '../../math.mjs';
import { motionStates } from '../../shared/cloth.mjs';
import { adultsOnly } from '../../shared/grown.mjs';
import { hangOver } from '../../shared/pocket-aside.mjs';
import { finish } from '../../shared/pose-grid.mjs';
import { trimColor } from '../../shared/trim.mjs';
import { slim } from '../cuff-rest.mjs';
import { adornedWrists, armTest, castWrists, hasCoat, waist } from '../patterns.mjs';
import { maternity } from '../maternity.mjs';
import { styling } from '../styling-hooks.mjs';
import { textileInSteps } from '../textiles.mjs';
import { trunkFit } from '../trunk-fit.mjs';
import { whole } from './armhole.mjs';
import { cuffs, drawBack } from './cuffs.mjs';
import { closeElbows } from './elbow.mjs';
import { refit } from './refit.mjs';
import { comeToRest } from './rest.mjs';
import { steps } from './steps.mjs';

const skinOf = (figure, level) => figure.lod[level].find(m => m.material.name === contract.asset.materials.skin);

// How far the body may differ from the one the cloth was simulated on, in metres.
const same = .002;

// Whether this figure has the body of its base wherever the cloth lies.
function fits(figure, cloth) {
  const body = skinOf(figure, 0), points = fittedPositions(body), { min, max } = cloth.boundingBox ?? (cloth.computeBoundingBox(), cloth.boundingBox);
  const { fullPosition, position } = { ...body.geometry.userData, ...body.geometry.attributes }, base = (fullPosition ?? position).array;
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [base[i], base[i + 1], base[i + 2]];
    if (x < min.x || x > max.x || y < min.y || y > max.y || z < min.z || z > max.z) continue;
    if (Math.hypot(points[i] - x, points[i + 1] - y, points[i + 2] - z) > same) return false;
  }
  return true;
}

// For each point of the body, how far it lies inside the garment, measured
// along the cloth above it from the nearest opening. A sleeve is looked into
// from its end, so there the skin goes on for longer.
function* covered(points, normals, { rest, inset, cloth }, sleeve) {
  const size = .02, cells = new Map(), key = (x, y, z) => (x + 512) + 1024 * (y + 512) + 1048576 * (z + 512), at = v => Math.floor(v / size);
  for (let i = 0; i < cloth; i++) {
    const k = key(at(rest[3 * i]), at(rest[3 * i + 1]), at(rest[3 * i + 2]));
    if (cells.has(k)) cells.get(k).push(i);
    else cells.set(k, [i]);
  }
  const depth = new Float32Array(points.length / 3);
  for (let i = 0; i < depth.length; i++) {
    if (!(i % 1024)) yield;
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
    let best = -1, distance = .055 ** 2;
    for (let ring = 0; ring < 4 && (best < 0 || (ring - 1) * size < Math.sqrt(distance)); ring++) for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) for (let c = -ring; c <= ring; c++) {
      if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== ring) continue;
      for (const j of cells.get(key(at(x) + a, at(y) + b, at(z) + c)) ?? []) {
        const dx = rest[3 * j] - x, dy = rest[3 * j + 1] - y, dz = rest[3 * j + 2] - z, d = dx * dx + dy * dy + dz * dz;
        // Only cloth on the outer side of the skin covers it.
        if (d < distance && dx * normals[3 * i] + dy * normals[3 * i + 1] + dz * normals[3 * i + 2] > -.1 * Math.sqrt(d)) [best, distance] = [j, d];
      }
    }
    if (best < 0) continue;
    depth[i] = Math.min(inset[3 * best], inset[3 * best + 1] - sleeve, inset[3 * best + 2]);
    // The skin round the edge of the collar counts as just inside, so that the
    // stiff edge does not cut into a wide neck.
    if (inset[3 * best] < .006) depth[i] = Math.max(depth[i], .006 - .5 * Math.sqrt(distance));
  }
  return depth;
}

// The arrays of a garment in the base: `rest` and `restNormal` the cloth as it
// hangs, `inset` how far each point lies from the neck, the end of its sleeve
// and the hem in metres, `seam` how far from the armhole in tenths of a
// millimetre, negative on the body side, `lift` how far what is sewn on lies
// above the cloth. The points of the cloth itself, `cloth` in number, come first.
function read({ geometry: { index, attributes }, userData: { parts } }) {
  const { position, normal, uv, _joints: joints, _weights: weights, _edge: edge, _lift: lift } = attributes, count = position.count;
  const seam = new Int16Array(count), inset = new Float32Array(3 * count), weight = new Float32Array(4 * count);
  for (let i = 0; i < count; i++) {
    seam[i] = edge.getW(i);
    for (let k = 0; k < 3; k++) inset[3 * i + k] = 1e-4 * edge.getComponent(i, k);
    for (let k = 0; k < 4; k++) weight[4 * i + k] = weights.getComponent(i, k);
  }
  let cloth = 0;
  for (let k = parts[0].start; k < parts[0].start + parts[0].count; k++) cloth = Math.max(cloth, index.array[k] + 1);
  return { parts, seam, inset, cloth, index: index.array, lift: lift.array, uv: uv.array, joints: joints.array, weights: weight, rest: position.array, restNormal: normal.array };
}

// Lets a hand into the pockets beneath: the hem rides up on the wrist. Returns
// what lays the cloth over the hands of the moment.
function overPockets(figure, { mesh, rest, seam, parts }) {
  const trunk = Uint8Array.from(seam, s => +(s < 0)), belt = waist(figure), centre = worldPoint(figure.bones.pelvis).z, held = new Map();
  let low = belt;
  for (let i = 0; i < seam.length; i++) if (trunk[i]) low = Math.min(low, rest[3 * i + 1]);
  // Laid with the sleeves, which start from the cloth as it hung.
  const hold = cloth => ({ ...cloth, lay(wrist, much) { held.set(cloth, [wrist.clone(), much]); }, lift() { held.delete(cloth); } });
  for (const level of [0, 1]) hangOver(figure, { level, mesh, faces: parts[0].count, belt, length: belt - low, centre, open: false, rest, trunk, hold });
  let laid = [];
  return {
    lift() { for (const cloth of laid) cloth.lift(); },
    lay() {
      laid = [...held.keys()];
      for (const [cloth, [wrist, much]] of held) cloth.lay(wrist, much);
    },
  };
}

function* install({ figure, options, own }, source, { slot, weave, color, long, worn, wear = 0 }) {
  const cut = { ...read(source), long }, hung = fits(figure, source.geometry) ? cut : yield* refit(figure, cut, worn === 'relaxed'), garment = whole(long ? closeElbows(figure, drawBack(figure, hung)) : hung);
  const dye = new Color(options.color ?? color), edge = trimColor(dye, options, { tone: .7 });
  const geometry = own(new BufferGeometry()), colors = new Float32Array(garment.rest.length);
  for (let i = 0; i < colors.length; i += 3) dye.toArray(colors, i);
  for (const part of garment.parts) {
    const tint = part.dye ? new Color(...part.dye) : part.name === 'stitch' ? edge : null;
    if (tint) for (let k = part.start; k < part.start + part.count; k++) tint.toArray(colors, 3 * garment.index[k]);
  }
  if (wear) styling.wearSewn(figure, garment, wear, weave, colors);
  const { rest, restNormal, index, parts } = garment;
  geometry.setIndex(new BufferAttribute(index, 1));
  for (const [name, array, size] of [['position', rest.slice(), 3], ['normal', restNormal.slice(), 3], ['uv', garment.uv, 2], ['color', colors, 3], ['skinIndex', garment.joints, 4], ['skinWeight', garment.weights, 4]]) {
    geometry.setAttribute(name, new BufferAttribute(array, size));
  }
  yield;
  const mesh = garment.mesh = bindGarment(figure, geometry, yield* textileInSteps(slot, own, false, weave), { lod: [0, 1] }), restore = [];
  // The contact of the tailored layers leaves it alone: it has its own. And
  // nobody is lifted off a seat by its tail.
  mesh.userData.sewn = true;
  yield;
  for (const level of [0, 1]) {
    const body = skinOf(figure, level), onArm = armTest(figure, body), reserve = long ? .045 : .075, depth = yield* covered(fittedPositions(body), body.geometry.attributes.normal.array, garment, reserve);
    restore.push(hideCovered(body, i => depth[i] > .03, { tuck: i => Math.min(.012, .5 * depth[i]), beneath: i => depth[i] > 0 }));
    if (long) slim(body, i => depth[i] && onArm(i) ? depth[i] + reserve : 0);
    yield;
  }
  const motion = yield* steps(figure, garment), wrists = long ? yield* cuffs(figure, garment, [0, 1].map(level => skinOf(figure, level))) : [], { position, normal } = geometry.attributes, posed = [position, normal].map(({ array }) => array.slice()), state = motionStates.get(figure);
  const belt = waist(figure), hands = overPockets(figure, garment);
  // As the trunk bends, the short side slides down over the trousers in soft folds.
  const trunk = yield* trunkFit(figure, [[mesh]], {
    belt, top: belt + .23, grips: 0, stiff: .06, calmed: .5, heavy: 0, shares: Object.values(contract.pose.trunkShares),
    beneath: figure.lod[0].filter(m => /^(Human_skin|Garment_bottom)$/.test(m.material.name)),
  });
  let settle, laid = false;
  function comeDown() {
    (settle ??= comeToRest(figure, garment, belt))();
    position.needsUpdate = normal.needsUpdate = true;
  }
  state.swing = () => {
    // The other hand may have pressed a sleeve in since the arms were laid.
    if (laid) for (const [k, { array }] of [position, normal].entries()) posed[k].set(array);
    laid = false;
    position.array.set(posed[0]);
    normal.array.set(posed[1]);
    comeDown();
  };
  const asSewn = () => {
    position.array.set(rest);
    normal.array.set(restNormal);
    finish(trunk.hang(0));
  };
  return {
    drape() {},
    ask() { trunk.ask(0); },
    ahead: () => trunk.ahead(0),
    // What the arms find when they come to rest on it, whatever pose it lay in.
    rest() {
      asSewn();
      comeDown();
    },
    sleeves: {
      // Runs when the arms are in place. In motion the trousers still move
      // after that, and the cloth comes to rest on them at the end of the step.
      hang() {
        hands.lift();
        asSewn();
        motion.pose();
        for (const cuff of wrists) cuff.hang();
        hands.lay();
        posed[0].set(position.array);
        posed[1].set(normal.array);
        laid = !!state.owner;
        if (!laid) comeDown();
      },
      release: asSewn,
    },
    dispose() {
      for (const undo of restore.reverse()) undo();
    },
  };
}

// `tailored` with the garment `name` of the base in its place on every figure
// that can wear it. Under a coat, open, over wristwear or a cast and in the distance it stays
// as it is, and so it does gathered at the sides or from above a belly.
export const sewn = (name, spec, tailored) => ({
  ...tailored,
  install: Object.assign(context => {
    const { figure, recipe, options, sewn } = context, source = sewn(name);
    if (options.collar !== undefined || options.cuff !== undefined || options.wear !== undefined) {
      adultsOnly(figure, 'Wardrobe styling');
      if (!styling.wearSewn) throw new RangeError('Call enableWardrobeStyling() from parametric-human/wardrobe/styling');
    }
    const collar = options.collar !== undefined ? styling.readCollar(options) : 'down';
    const cuff = options.cuff !== undefined ? styling.readCuff(options) : 'buttoned';
    const wear = options.wear !== undefined ? styling.readWear(options) : 0;
    const slot = tailored.slots[0], worn = maternity(figure, slot, options.maternity, { usual: 'relaxed' });
    const hangs = source && worn !== 'ruched' && worn !== 'empire' && options.buttoned !== false && !options.cut && options.sleeves === undefined && (options.tuck ?? 'out') === 'out' && collar === 'down' && cuff === 'buttoned' && !hasCoat(recipe) && !adornedWrists(recipe).size && !castWrists(recipe).size && figure.atLeast('cloth', 'woven');
    return hangs ? install(context, source, { slot, ...spec, worn, wear }) : tailored.install(context);
  }, { dye: spec.color }),
});
