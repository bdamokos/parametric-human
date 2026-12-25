// A bonded retainer: a twisted wire behind the front teeth, held to each of them
// by a drop of resin.
import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Vector3 } from 'three';
import { around } from './crowns.mjs';

const MM = .001;
// A .0195 inch wire of strands that make one turn in 1.6 mm.
const RADIUS = .25, PITCH = 1.6, SIDES = 9, STEP = .16;
const PAD = { rings: 5, sides: 14, wide: 1.45, tall: 1.05, thick: .7 };

function build(points, index, flip = false) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  if (flip) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function wire(teeth) {
  const path = new CatmullRomCurve3(teeth.map(({ crown, high }) => {
    const back = crown.out.clone().negate();
    return around(crown, high, .75).addScaledVector(back, (RADIUS + .08) * MM);
  }), false, 'centripetal');
  const length = path.getLength(), count = Math.ceil(length / (STEP * MM)), points = [], index = [], up = teeth[0].crown.up;
  for (let i = 0; i <= count; i++) {
    const at = path.getPointAt(i / count), ahead = path.getTangentAt(i / count), side = new Vector3().crossVectors(ahead, up).normalize(), top = new Vector3().crossVectors(side, ahead);
    const turn = 2 * Math.PI * i * length / count / (PITCH * MM);
    for (let k = 0; k < SIDES; k++) {
      // Three strands leave three furrows that wind along the wire.
      const angle = 2 * Math.PI * k / SIDES, r = RADIUS * MM * (.84 + .16 * Math.cos(3 * (angle - turn / 3)));
      at.clone().addScaledVector(side, r * Math.cos(angle)).addScaledVector(top, r * Math.sin(angle)).toArray(points, points.length);
      if (i < count) {
        const a = i * SIDES + k, b = i * SIDES + (k + 1) % SIDES;
        index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
  }
  return build(points, index);
}

function pads(teeth) {
  const points = [], index = [];
  for (const { crown, high } of teeth) {
    const start = points.length / 3, back = crown.out.clone().negate();
    const mirrored = new Vector3().crossVectors(crown.along, crown.up).dot(back) < 0;
    for (let ring = 0; ring <= PAD.rings; ring++) for (let k = 0; k < PAD.sides; k++) {
      const r = ring / PAD.rings, angle = 2 * Math.PI * k / PAD.sides;
      const across = Math.min(PAD.wide, .36 * crown.width / MM) * r * Math.cos(angle), tall = PAD.tall * r * Math.sin(angle);
      // The drop lies on the enamel and is highest over the wire.
      const p = around(crown, high + tall * MM / crown.height, .75 - .25 * across * MM / (.5 * crown.width));
      p.addScaledVector(back, MM * (PAD.thick * Math.sqrt(1 - r * r) - (ring === PAD.rings ? .08 : 0)));
      p.toArray(points, points.length);
      if (ring < PAD.rings) {
        const a = start + ring * PAD.sides + k, b = start + ring * PAD.sides + (k + 1) % PAD.sides, face = [a, a + PAD.sides, b, b, a + PAD.sides, b + PAD.sides];
        if (mirrored) face.reverse();
        index.push(...face);
      }
    }
  }
  return build(points, index);
}

/** `tone` is the colour of the teeth as a factor on that of the base. */
export function addRetainer(crowns, jaw, tone, { addMesh, own }) {
  const teeth = crowns.filter(crown => crown.jaw === jaw && crown.number % 10 < 4 && !crown.missing)
    .map(crown => ({ crown, high: crown.kind === 'canine' ? .42 : .5, at: (crown.side === 'l' ? 1 : -1) * (crown.number % 10) })).sort((a, b) => a.at - b.at);
  if (teeth.length < 2) return [];
  const steel = own(new MeshStandardMaterial({ name: 'Dental_wire', color: '#c9c8c4', metalness: 1, roughness: .3 }));
  const resin = own(new MeshPhysicalMaterial({ name: 'Dental_resin', color: '#c3b495', roughness: .42, clearcoat: .6, clearcoatRoughness: .12 }));
  resin.color.multiply(tone);
  steel.userData.mouthPart = resin.userData.mouthPart = 'lining';
  return [[wire(teeth), steel, 'wire'], [pads(teeth), resin, 'pads']].map(([geometry, material, name]) => {
    const mesh = new Mesh(own(geometry), material);
    mesh.name = 'retainer_' + name + (jaw > 0 ? '_upper' : '_lower');
    mesh.castShadow = mesh.receiveShadow = true;
    return addMesh(mesh, { bone: jaw > 0 ? 'head' : 'jaw', space: 'fitted', lod: 0 });
  });
}
