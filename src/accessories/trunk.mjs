// The neck, shoulders and chest with the clothes over them, as a contact for
// chains and what hangs from them. It is the field that hair falls on, in finer
// cells and only as far down as a necklace goes. The head above it is two balls,
// so that a loop can't slip off over it. One of each serves all of a figure.
import { MathUtils, Matrix4, Vector3 } from 'three';
import { createHairSurface } from '../shared/hair-surface.mjs';

const known = new WeakMap(), SKIN = 'Human_skin';

function headContact({ bones, skeleton }) {
  const bind = bone => skeleton.boneInverses[skeleton.bones.indexOf(bone)], eyes = new Vector3(), p = new Vector3(), centre = new Vector3();
  for (const bone of [bones.eye_l, bones.eye_r]) eyes.add(p.setFromMatrixPosition(new Matrix4().copy(bind(bone)).invert()));
  eyes.multiplyScalar(.5);
  // The skull and the jaw, a little inside the skin of a slim face.
  const balls = [[0, .012, -.07, .074], [0, -.055, -.045, .044]].map(([x, y, z, radius]) => ({ rest: new Vector3(x, y, z).add(eyes).applyMatrix4(bind(bones.head)), at: new Vector3(), radius }));
  return {
    gap: 0, follows: true,
    update() { for (const { rest, at } of balls) at.copy(rest).applyMatrix4(bones.head.matrixWorld); },
    push(point, radius, out) {
      this.gap = Infinity;
      for (const { at, radius: own } of balls) {
        const gap = at.distanceTo(point) - own - radius;
        if (gap < this.gap) { this.gap = gap; centre.copy(at); }
      }
      if (this.gap >= 0) return false;
      out.subVectors(point, centre).normalize().multiplyScalar(-this.gap);
      return true;
    },
  };
}

// Who lies on the back lies on something, which fills the hollow of the nape. A loose
// chain comes to rest there beside the neck and doesn't hang down into the air. It
// is a sheet as deep as the nape at each height. Above the shoulders it rises on both
// sides, as a pillow does round a neck, so that what lies there slides in.
const beds = new WeakMap();
export function napeContact(figure) {
  if (beds.has(figure)) return beds.get(figure);
  const [trunk] = trunkContact(figure), step = .005, p = new Vector3(), at = new Vector3(), way = new Vector3();
  // Room for a chain between the skin and the sheet.
  const slack = .008;
  let depths = null, low = 0, base = 0, share = 0;
  function measure() {
    const { skeleton, bones } = figure, neck = new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[skeleton.bones.indexOf(bones.neck_01)]).invert());
    base = neck.y;
    low = base - .12;
    depths = Array.from({ length: 41 }, (_, i) => {
      let z = neck.z - .16;
      for (let k = 0; k < 40; k++) {
        const far = trunk.rest(p.set(0, low + i * step, z));
        if (far < .0005) break;
        z += Math.min(far, .02);
      }
      return z;
    });
  }
  const contact = {
    gap: 0, follows: true,
    update() {
      trunk.update();
      if (!depths) measure();
      trunk.toRest(p.setFromMatrixPosition(figure.bones.neck_01.matrixWorld), at);
      share = MathUtils.smoothstep(trunk.toWorld(way.set(0, 0, 1)).y, .5, .85);
    },
    push(point, radius, out) {
      contact.gap = Infinity;
      if (!share) return false;
      trunk.toRest(point, at);
      const u = MathUtils.clamp((at.y - low) / step, 0, depths.length - 1.001), i = Math.floor(u);
      const side = Math.max(0, Math.abs(at.x) - .035), slope = side ? .9 * MathUtils.smoothstep(at.y, base - .01, base + .025) : 0, square = 1 / Math.hypot(1, slope);
      const distance = square * (at.z - MathUtils.lerp(depths[i], depths[i + 1], u - i) + slack + .12 * (1 - share) - slope * side);
      contact.gap = distance - radius;
      if (distance >= radius) return false;
      trunk.toWorld(out.set(-Math.sign(at.x) * slope * square, 0, square)).multiplyScalar(radius - distance);
      return true;
    },
  };
  beds.set(figure, contact);
  return contact;
}

export function trunkContact(figure) {
  if (known.has(figure)) return known.get(figure);
  let field = null;
  const at = [0, 0, 0], found = [0, 0, 0, 0], way = [0, 0, 0];
  // Measured when something first needs it, since upright necklaces never do.
  const surface = () => {
    if (field) return field;
    const meshes = figure.lod[0].filter(({ material }) => material?.name === SKIN || material?.name?.startsWith('Garment_'));
    field = createHairSurface(figure, { meshes, cell: .006, reach: .36, side: .04, behind: .19, deep: .43, closing: .009, whole: true });
    field.update();
    return field;
  };
  const contact = {
    gap: 0, follows: true,
    update() { surface().update(); },
    push(point, radius, out) {
      field.toRest(point.x, point.y, point.z, at);
      const distance = field.sample(at[0], at[1], at[2], found)[3];
      contact.gap = distance - radius;
      if (distance >= radius) return false;
      field.turn(found[0], found[1], found[2], way);
      out.set(way[0], way[1], way[2]).multiplyScalar(radius - distance);
      return true;
    },
    toRest: (point, out) => out.fromArray(field.toRest(point.x, point.y, point.z, at)),
    toWorld: out => out.fromArray(field.turn(out.x, out.y, out.z, way)),
    // How far a point of the bind pose is from the surface, and the way out there.
    rest({ x, y, z }, way) {
      const distance = surface().sample(x, y, z, found)[3];
      way?.fromArray(found);
      return distance;
    },
  };
  const both = [contact, headContact(figure)];
  known.set(figure, both);
  return both;
}
