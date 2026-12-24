// Shares the picture between a figure and its double while one takes over from
// the other. The double leaves part of each pixel out on its own. A
// figure has dozens of materials, so a sheet that nobody sees stands before it
// instead, and hides it wherever the double is drawn.
import { AddEquation, BufferAttribute, BufferGeometry, CustomBlending, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3, ZeroFactor } from 'three';

// A pixel has several samples to smooth edges with. The coverage that the GPU
// makes of an alpha value is the same for everything drawn with it, so the
// double and the sheet agree on every sample. For most of the time all pixels
// leave out as many, or whatever only one of the two covers would be a rim of
// dots. Around each step interleaved gradient noise (Jimenez 2014) says which
// pixels are ahead of the others, and all the time where a pixel has one sample.
export const partOfPixel = /* glsl */`
uniform float samplesOfPixel;
float partOfPixel(float share) {
  float ahead = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  return floor(share * samplesOfPixel + (samplesOfPixel > 1. ? .35 + .3 * ahead : ahead)) / samplesOfPixel;
}
`;
// What a material needs to draw part of a pixel. The picture stays as opaque as
// it was.
export const partly = { alphaToCoverage: true, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor };
export function samplesOf(renderer) {
  const target = renderer.getRenderTarget();
  return Math.max(1, target ? target.samples : renderer.getContextAttributes().antialias ? 4 : 1);
}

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
${partOfPixel}
void main() {
  gl_FragColor = vec4(partOfPixel(share));
  if (gl_FragColor.a <= 0.) discard;
  #include <logdepthbuf_fragment>
}`;

export function createVeil() {
  const geometry = new BufferGeometry(), low = new Vector3(), high = new Vector3(), at = new Vector3();
  // All corners lie in one point, so nothing else that draws the scene sees it.
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const uniforms = { low: { value: low }, high: { value: high }, closest: { value: 0 }, share: { value: 0 }, samplesOfPixel: { value: 1 } };
  const mesh = new Mesh(geometry, new ShaderMaterial({ name: 'Crowd_veil', uniforms, vertexShader, fragmentShader, ...partly, colorWrite: false })), orders = new Map();
  mesh.name = 'Crowd_veil';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1e6;
  mesh.raycast = () => {};
  mesh.onBeforeRender = (renderer, scene, camera) => {
    uniforms.closest.value = 1.01 * camera.near;
    uniforms.samplesOfPixel.value = samplesOf(renderer);
  };
  return {
    mesh,
    // Leave `share` of the picture to the double. A veil hides whatever is drawn
    // after it, so figures come last. It also reaches before other figures that
    // stand beside its own. So among several the one that leaves least to its
    // double comes first: any veil drawn before a figure then hides only samples
    // that this figure leaves to its double, too.
    draw(share, group, { bones }) {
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
        each.renderOrder = 1e6 + share;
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
