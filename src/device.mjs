// How fast a machine draws and poses figures, from a short synthetic scene.
// Pass the result to a level: { ms: 8, pixels: 1080, device }.
import {
  Bone, BufferAttribute, DataTexture, DirectionalLight, Matrix4, Mesh, MeshPhysicalMaterial, OrthographicCamera, PlaneGeometry, Scene, Skeleton, SkinnedMesh, WebGLRenderTarget,
} from 'three';
import costs from './ladder-costs.mjs';
import { needWebGL } from './shared/shader-edit.mjs';

const middle = list => list.sort((a, b) => a - b)[list.length >> 1];

// Milliseconds on the GPU for each of a few draws. Browsers without a timer
// wait for the last pixel instead, which adds the way there and back.
export function gpuClock(gl) {
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), pixel = new Uint8Array(4);
  const drain = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return async (draw, times = 9) => {
    const out = [];
    for (let i = 0; i < times * 2 && out.length < times; i++) {
      if (!timer) {
        drain();
        const start = performance.now();
        draw();
        drain();
        out.push(performance.now() - start);
        await new Promise(resolve => setTimeout(resolve));
        continue;
      }
      const query = gl.createQuery();
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      draw();
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      gl.flush();
      while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await new Promise(resolve => setTimeout(resolve, 1));
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) out.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
    return middle(out);
  };
}

// A fixed piece of work like the one posing does: blended joint matrices
// moving points.
export function loopTime() {
  const points = new Float32Array(3 * 20000).map((_, i) => Math.sin(i)), matrices = new Float32Array(16 * 64).map((_, i) => Math.cos(i)), out = new Float32Array(points.length), times = [];
  for (let turn = 0; turn < 40; turn++) {
    const start = performance.now();
    for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 4; k++) {
      const m = 16 * ((i + 7 * k) & 63), x = points[i], y = points[i + 1], z = points[i + 2];
      out[i] += .25 * (matrices[m] * x + matrices[m + 4] * y + matrices[m + 8] * z + matrices[m + 12]);
      out[i + 1] += .25 * (matrices[m + 1] * x + matrices[m + 5] * y + matrices[m + 9] * z + matrices[m + 13]);
      out[i + 2] += .25 * (matrices[m + 2] * x + matrices[m + 6] * y + matrices[m + 10] * z + matrices[m + 14]);
    }
    times.push(performance.now() - start);
  }
  return Math.min(...times);
}

// Takes under a second and leaves the renderer as it was.
export async function measureDevice(renderer) {
  needWebGL(renderer, 'measureDevice');
  const gl = renderer.getContext(), clock = gpuClock(gl), size = 1024, own = [];
  const keep = thing => { own.push(thing); return thing; };
  const target = keep(new WebGLRenderTarget(size, size)), before = renderer.getRenderTarget(), shadows = renderer.shadowMap.enabled;
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 10), scene = new Scene(), sun = new DirectionalLight(0xffffff, 2);
  camera.position.z = 5;
  sun.position.set(1, 2, 3);
  scene.add(sun);
  const noise = keep(new DataTexture(new Uint8Array(4 * 256 * 256).map((_, i) => (i % 4 === 3 ? 255 : 110 + 37 * i % 40)), 256, 256));
  noise.needsUpdate = true;
  const material = () => keep(new MeshPhysicalMaterial({ map: noise, normalMap: noise, roughnessMap: noise, sheen: .1, depthTest: false }));
  const draw = () => renderer.render(scene, camera);
  const time = async (meshes, times) => {
    for (const mesh of meshes) scene.add(mesh);
    draw();
    const ms = await clock(draw, times);
    for (const mesh of meshes) scene.remove(mesh);
    return ms;
  };
  try {
    renderer.setRenderTarget(target);
    renderer.shadowMap.enabled = false;
    const surface = material(), empty = await time([]);
    // A dense skinned sheet on a few pixels, then many pixels on a few vertices.
    const across = 400, count = across * across, dense = keep(new PlaneGeometry(.01, .01, across - 1, across - 1)), bone = new Bone(), skeleton = keep(new Skeleton([bone], [new Matrix4()]));
    dense.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(4 * count), 4));
    dense.setAttribute('skinWeight', new BufferAttribute(new Float32Array(4 * count).fill(.25), 4));
    const skinned = new SkinnedMesh(dense, surface);
    skinned.bind(skeleton, new Matrix4());
    const vertex = Math.max(1e-6, await time([skinned]) - empty) / (count / 1000);
    const sheet = keep(new PlaneGeometry(2, 2)), layers = 8;
    const pixel = Math.max(1e-6, await time(Array.from({ length: layers }, () => new Mesh(sheet, surface))) - empty) / (layers * size * size / 1e6);
    // What handing over one draw call takes on the CPU.
    const crumb = keep(new PlaneGeometry(.001, .001)), kinds = Array.from({ length: 8 }, material), many = Array.from({ length: 400 }, (_, i) => new Mesh(crumb, kinds[i % 8])), handing = [];
    scene.add(...many);
    draw();
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      draw();
      handing.push(performance.now() - start);
      await new Promise(resolve => setTimeout(resolve));
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { name: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown', draw: middle(handing) / many.length, vertex, pixel, hook: loopTime() / costs.loop };
  } finally {
    renderer.setRenderTarget(before);
    renderer.shadowMap.enabled = shadows;
    for (const thing of own) thing.dispose();
  }
}
