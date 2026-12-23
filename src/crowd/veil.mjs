// Shares the pixels of the picture between a figure and its double while one
// takes over from the other. The double leaves its pixels out on its own. A
// figure has dozens of materials, so a sheet that nobody sees stands before it
// instead, and hides it wherever the double is drawn.
import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Vector3 } from 'three';

// Interleaved gradient noise (Jimenez 2014): from which share on a pixel is drawn.
export const turnOfPixel = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))';

// Metres that skin, clothes and hair may reach beyond the joints.
const reach = .5;

const vertexShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 low, high;
uniform float closest;
// The part of the picture that the box takes up, at its nearest point.
void main() {
  vec2 from = vec2(1e9), to = -from;
  float front = -1e9;
  for (int i = 0; i < 8; i++) {
    vec4 corner = viewMatrix * vec4(mix(low, high, vec3(i & 1, i >> 1 & 1, i >> 2)), 1.);
    front = max(front, corner.z);
    corner = projectionMatrix * corner;
    from = min(from, corner.xy / corner.w);
    to = max(to, corner.xy / corner.w);
  }
  if (front > -closest) {
    front = -closest;
    from = vec2(-1.);
    to = vec2(1.);
  }
  vec4 at = projectionMatrix * vec4(0., 0., front, 1.);
  gl_Position = vec4(mix(max(from, -1.), min(to, 1.), uv) * at.w, at.zw);
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float share;
void main() {
  if (${turnOfPixel} >= share) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(1.);
}`;

export function createVeil() {
  const geometry = new BufferGeometry(), low = new Vector3(), high = new Vector3(), at = new Vector3();
  // All corners lie in one point, so nothing else that draws the scene sees it.
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const uniforms = { low: { value: low }, high: { value: high }, closest: { value: 0 }, share: { value: 0 } };
  const mesh = new Mesh(geometry, new ShaderMaterial({ name: 'Crowd_veil', uniforms, vertexShader, fragmentShader, colorWrite: false })), orders = new Map();
  mesh.name = 'Crowd_veil';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1e6;
  mesh.raycast = () => {};
  mesh.onBeforeRender = (renderer, scene, camera) => { uniforms.closest.value = 1.01 * camera.near; };
  return {
    mesh,
    // Leave `share` of the pixels to the double. Whatever stands before a veil
    // has to be drawn already, so the figure comes last, and the nearest of
    // several last of all: `order` grows towards the camera.
    draw(share, group, { bones }, order) {
      mesh.visible = share > 0 && share < 1;
      uniforms.share.value = share;
      if (!mesh.visible) {
        for (const [each, order] of orders) each.renderOrder = order;
        orders.clear();
        return;
      }
      group.traverse(each => {
        if (!each.isGroup) return;
        if (!orders.has(each)) orders.set(each, each.renderOrder);
        each.renderOrder = 1e6 + order;
      });
      low.setScalar(Infinity);
      high.setScalar(-Infinity);
      const include = (point, margin) => { for (const k of ['x', 'y', 'z']) {
        low[k] = Math.min(low[k], point[k] - margin);
        high[k] = Math.max(high[k], point[k] + margin);
      } }, scale = group.parent?.matrixWorld.getMaxScaleOnAxis() ?? 1;
      for (const bone of bones) include(at.setFromMatrixPosition(bone.matrixWorld), reach * scale);
      group.traverseVisible(each => {
        if (!each.isMesh || each.isSkinnedMesh || each === mesh) return;
        if (!each.geometry.boundingSphere) each.geometry.computeBoundingSphere();
        const { center, radius } = each.geometry.boundingSphere;
        include(at.copy(center).applyMatrix4(each.matrixWorld), radius * each.matrixWorld.getMaxScaleOnAxis());
      });
    },
    dispose() {
      geometry.dispose();
      mesh.material.dispose();
    },
  };
}
