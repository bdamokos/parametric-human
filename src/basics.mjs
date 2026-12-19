// The built-in clothes share the wearer's fitted surface and skin weights.
import { Color, MathUtils, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { bindGarment, cutGarment, hideCovered } from './garment.mjs';
import { fabric, tailor } from './tailoring.mjs';
import { worldPoint } from './math.mjs';
import { panelFit } from './drape.mjs';
import { sleeveFit } from './sleeves.mjs';
import { shoes } from './shoes.mjs';

const has = (recipe, ...ids) => recipe.wardrobe.some(part => ids.includes(part.id ?? part));
const waist = figure => worldPoint(figure.bones.spine_01).y + .012;

// Tension across a shirt bridges the centre of the chest and lets the
// fabric fall towards the waist. Fit a sloping envelope to this particular
// torso, then relax the panel without moving its seams or sleeves.
function drapeFront(figure, geometry, inset, tension) {
  const { position } = geometry.attributes, index = geometry.index.array;
  const width = worldPoint(figure.bones.upperarm_l).x, { smoothstep } = MathUtils;
  const points = inset.map((_, i) => new Vector3().fromBufferAttribute(position, i));
  const strength = points.map(({ x, z }, i) => smoothstep(inset[i], .012, .075) * smoothstep(z, .024, .093)
    * (1 - smoothstep(Math.abs(x) / width, .69, 1.07)));
  const panel = points.flatMap((_, i) => strength[i] ? [i] : []);
  // A shallow convex section across the front, falling away faster
  // towards the sleeves. Round the transition over the chest.
  const curve = x => 1.25 * x ** 2 + 44 * x ** 4;
  const centre = panel.filter(j => Math.abs(points[j].x) <= .71 * width)
    .map(j => ({ y: points[j].y, z: points[j].z + curve(points[j].x) }));
  const heights = panel.map(i => {
    const p = points[i];
    let h = -Infinity;
    for (const q of centre) {
      const dy = (p.y - q.y) / .068;
      const fall = .024 * (Math.sqrt(1 + dy * dy) - 1);
      h = Math.max(h, q.z - fall);
    }
    return MathUtils.lerp(p.z, Math.max(h - curve(p.x), p.z), tension * strength[i]);
  });
  const neighbours = new Map(panel.map(i => [i, []]));
  panel.forEach((i, k) => { points[i].z = heights[k]; });
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    neighbours.get(index[k + j])?.push(points[index[k + (j + 1) % 3]]);
  }
  const average = new Vector3();
  for (let pass = 0; pass < 12; pass++) {
    for (const [i, ring] of neighbours) {
      average.setScalar(0);
      for (const p of ring) average.add(p);
      points[i].lerp(average.divideScalar(ring.length), .4 * strength[i]);
    }
  }
  for (const i of panel) position.setXYZ(i, ...points[i].toArray());
  geometry.computeVertexNormals();
}

function garment(slot, color, pattern, trim) {
  return {
    slots: [slot],
    install({ figure, recipe, options, own }) {
      // A zipped jacket covers the entire top. Avoid two independently
      // bending layers inside the elbow or shoulder.
      if (slot === 'top' && has(recipe, 'jacket')) {
        share(options.sleeve, .74);
        return;
      }
      const main = new Color(options.color ?? color);
      const simple = figure.detail.cloth === 'simple';
      const material = fabric(slot, own, simple, simple ? main : 0xffffff);
      const edging = trim ? new Color(options.trim ?? trim) : main.clone().multiplyScalar(.84);
      const restore = [], fits = [];
      for (const level of [0, 1]) {
        const body = figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
        const { cover, underBelt, atCollar, settle } = pattern(figure, body, options, recipe);
        const ease = slot === 'outerwear' ? .018 : slot === 'top' ? (trim ? .009 : .003) : .009;
        const { geometry, depth, inset } = cutGarment(body, cover, { thickness: .008, ease });
        if (slot !== 'bottom') drapeFront(figure, geometry, inset, slot === 'outerwear' ? 1 : .88);
        const interior = simple ? inset : tailor(figure, geometry, inset, level, slot, main, edging, Boolean(trim));
        const mesh = bindGarment(figure, own(geometry), material, { lod: level });
        if (slot !== 'bottom' && !simple) fits.push(sleeveFit(figure, mesh, interior));
        if (!simple && settle && figure.quality === 'studio') fits.push(panelFit(figure, mesh, interior, slot));
        const covered = i => (depth[i] > 0 && !atCollar?.[i]) || underBelt?.[i];
        restore.push(hideCovered(body, covered, {
          tuck: i => Math.max(0, Math.min(depth[i] * .5, .015)),
        }));
      }
      return {
        update() { for (const fit of fits) fit.update(); },
        afterPose(state) { for (const fit of fits) fit.afterPose(state); },
        dispose() { for (const undo of restore.reverse()) undo(); },
      };
    },
  };
}

// Distinguish the arms from the torso by joint influence, regardless of bind angles.
function armTest(figure, { geometry: { attributes: { skinIndex, skinWeight } } }) {
  const arm = figure.skeleton.bones.map(bone => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(bone.name));
  return i => [0, 1, 2, 3].reduce((sum, j) => sum + (arm[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .5;
}

// Metres left to the end of a sleeve or leg that reaches a share of the limb.
function limbLength({ bones }, from, to, share) {
  const limbs = ['l', 'r'].map(s => {
    const start = worldPoint(bones[from + s]), along = worldPoint(bones[to + s]).sub(start), length = along.length();
    return { start, along: along.normalize(), length };
  });
  const p = new Vector3();
  return point => {
    const { start, along, length } = limbs[point.x > 0 ? 0 : 1];
    return share * length - p.subVectors(point, start).dot(along);
  };
}

const share = (value, fallback) => {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= .2 || value > 1) throw new RangeError('Expected a length above 0.2 and up to 1');
  return value;
};

function bottom(full) {
  return (figure, body, { leg }, recipe) => {
    const onArm = armTest(figure, body);
    const length = full ? limbLength(figure, 'calf_', 'foot_', .895)
      : limbLength(figure, 'thigh_', 'calf_', share(leg, .6));
    const belt = waist(figure);
    // The top and bottom meet on the very same edges. A skin triangle
    // straddling this line lies under the outfit but neither part alone.
    const paired = has(recipe, 'basic_top', 'long_sleeve', 'jacket');
    const underBelt = new Uint8Array(body.geometry.attributes.position.count);
    function cover(p, i) {
      if (onArm(i)) return -1;
      if (paired && Math.abs(belt - p.y) < .08) underBelt[i] = 1;
      // Give the front of the short hem a little extra length where
      // the thigh meets a leaning trunk. Leave room behind the knee.
      const drop = full ? 0 : .012 * MathUtils.smoothstep(p.z, .04, .13);
      return Math.min(belt - p.y, length(p) + drop);
    }
    return { cover, underBelt, settle: full };
  };
}

function top(full, jacket = false) {
  return (figure, body, { sleeve }) => {
    const onArm = armTest(figure, body);
    const length = full ? limbLength(figure, 'lowerarm_', 'hand_', .83)
      : limbLength(figure, 'upperarm_', 'lowerarm_', share(sleeve, .74));
    const hem = waist(figure), neck = worldPoint(figure.bones.neck_01);
    // Give the neck band an elliptical outline on the sloping shoulders.
    const collar = p => {
      const radius = Math.hypot(p.x, p.z - neck.z);
      return neck.y + (jacket ? .02 : .012) * figure.nativeHeight - p.y - .35 * (p.z - neck.z)
        + .58 * Math.max(0, radius - .065);
    };
    // Keep 6 mm of fitted skin under the neckline. Otherwise a coarse
    // triangle can end above the fabric when the neck turns.
    const atCollar = new Uint8Array(body.geometry.attributes.position.count);
    function cover(p, i) {
      if (onArm(i)) return length(p);
      const depth = collar(p);
      atCollar[i] = depth <= .006;
      return Math.min(p.y - hem, depth);
    }
    return { cover, atCollar, settle: !jacket };
  };
}

export const basics = {
  wardrobe: {
    shoes,
    basic_shorts: garment('bottom', '#2f3b4c', bottom(false)),
    basic_top: garment('top', '#8fa3b5', top(false)),
    long_sleeve: garment('top', '#90402e', top(true), '#382932'),
    trousers: garment('bottom', '#24334c', bottom(true), '#172135'),
    jacket: garment('outerwear', '#1d5052', top(true, true), '#0e2931'),
  },
};
