// MIT code · CC0 1.0 procedural geometry. Fit the bridge, pads and temples
// to this face first. The reading segment sits below the forward sight line.
import { MathUtils, Vector3 } from 'three';
import { adultsOnly } from '../shared/grown.mjs';
import { parts } from './eyewear.mjs';

export const readers = {
  sockets: ['head'], options: ['color', 'lens'],
  * install(context) {
    const { figure, addMesh, options } = context;
    adultsOnly(figure, 'Half-moon reading glasses');
    const eye = figure.socket('head').worldToLocal(figure.bones.eye_l.getWorldPosition(new Vector3()));
    const k = MathUtils.clamp(Math.abs(eye.x) / .032, .85, 1.14);
    yield* parts.round_wire.install({ ...context, options: { color: '#86552b', ...options }, addMesh(mesh) {
      const g = mesh.geometry, p = g.attributes.position;
      mesh.name = mesh.name.replace('round_wire', 'half_moon');
      mesh.material.name = mesh.material.name.replace('round_wire', 'half_moon');
      // Keep the nose pads and the hooked ends at the original contact
      // points. The endpieces follow the lens edges and sweep up to the ear.
      if (!mesh.name.includes('pads')) {
        for (let i = 0; i < p.count; i++) {
          const x = Math.abs(p.getX(i)) / k, y = (p.getY(i) - eye.y) / k, z = p.getZ(i) - eye.z;
          const front = MathUtils.smoothstep(z, -.035, .012);
          const nearPad = (1 - MathUtils.smoothstep(x, .011, .016)) * (1 - MathUtils.smoothstep(y, -.008, .001));
          // Round the transition from the low rim to the temple hinge.
          const f = front * (1 - nearPad) * (1 - .27 * MathUtils.smoothstep(x, .059, .071));
          const u = Math.min(1, Math.abs(x - .034) / .0235);
          const low = MathUtils.smoothstep(-y, -.007, .019);
          const rise = .003 * low * u ** 3;
          const drop = -.009 + (y < 0 ? .57 : .27) * y + rise;
          const taper = MathUtils.smoothstep(x, .057, .072);
          p.setX(i, p.getX(i) - Math.sign(p.getX(i)) * front * taper * .004);
          p.setY(i, p.getY(i) + f * k * (drop - y));
          p.setZ(i, p.getZ(i) + f * .003);
        }
        g.computeVertexNormals();
      }
      addMesh(mesh);
    } });
  },
};
