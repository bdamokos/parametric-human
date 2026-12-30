// A picture that gets better while nothing moves. Once a scene has stood still
// for a moment, it is drawn again and again: each time a part of a pixel aside
// and with its lamps at another point of their area. The running mean has smooth
// edges and the half shadows of real lamps. It is kept in linear light and goes
// through the tone mapping of the renderer when it is shown.
//
// Nothing of this exists or runs while the scene moves. Between two samples
// everything in the scene is as the page left it.
import {
  AddEquation, AdditiveBlending, Color, CustomBlending, DepthTexture, HalfFloatType, Mesh, NearestFilter, NormalBlending, OneFactor, OneMinusSrcAlphaFactor,
  OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, SrcAlphaFactor, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, ZeroFactor,
} from 'three';
import { averageMaterial, passVertex, resolveMaterial } from './resolve.mjs';
import { discPoint, halton, MiB, pictureChange, shadowTier } from './sampling.mjs';

const PROBE = 32;

// Values that differ while a sample is drawn: [object, key, value]. Putting them
// in keeps what was there, so putting them in once more takes them out.
const exchange = list => { for (const entry of list) [entry[0][entry[1]], entry[2]] = [entry[2], entry[0][entry[1]]]; };

const showMaterial = () => new ShaderMaterial({
  name: 'Studio_show', depthTest: false, depthWrite: false, toneMapped: true, vertexShader: passVertex,
  uniforms: { map: { value: null }, behind: { value: new Color() } },
  // The last lines hide the steps of eight bits in an even background.
  fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec3 behind;
    void main() {
      vec4 seen = texture2D( map, vUv );
      float cover = min( 1.0, seen.a );
      gl_FragColor = vec4( seen.rgb / max( cover, 1e-5 ), 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb = mix( behind, gl_FragColor.rgb, cover );
      gl_FragColor.rgb += ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0;
    }`,
});

/**
 * Refines a still of `scene`. Call `render(now)` instead of drawing while nothing
 * moves, and `reset(now)` with everything that moves.
 *
 * - `lamps`: [{ light, size }], directional lights and the radius of their area
 *   in metres. Without it, each that casts a shadow has 0.25 m.
 * - `budget`: bytes of graphics memory for pictures and finer shadow maps.
 * - `wait`: milliseconds of rest before it starts. `samples` and `seconds` end it.
 * - `stage`: what a studio adds, see studio.mjs.
 */
export class PausedRefinement {
  constructor(renderer, scene, camera, { lamps, budget = 192 * MiB, wait = 300, samples = 128, seconds = 15, stage = null, onStatus = () => {} } = {}) {
    for (const [name, value] of Object.entries({ budget, wait, samples, seconds })) if (!(Number.isFinite(value) && value >= 0)) throw new RangeError(`Expected ${name} as a number from 0`);
    Object.assign(this, { renderer, scene, camera, lamps, budget, wait, most: samples, seconds, stage, onStatus });
    this.enabled = !!renderer.extensions?.get('EXT_color_buffer_float');
    this.targets = [];
    this.moved = -Infinity;
    this.status = { phase: this.enabled ? 'live' : 'unavailable', samples: 0, tier: 0, tiers: 0, bytes: 0, ratio: 0, shadowSize: 0, change: null };
  }

  /** True while the canvas shows a refined still. */
  get active() { return !!this.tiers; }

  #tell(values) {
    Object.assign(this.status, values);
    this.onStatus(this.status);
  }

  /** Something moved: back to live drawing. Costs nothing if no still was begun. */
  reset(now = performance.now()) {
    this.moved = now;
    if (!this.active) {
      if (this.status.phase === 'budget') this.#tell({ phase: 'live' });
      return;
    }
    this.#free();
    this.stage?.end?.();
    this.tiers = null;
    this.#tell({ phase: 'live', samples: 0, tier: 0, tiers: 0, bytes: 0, change: null });
  }

  #free() {
    for (const target of this.targets.splice(0)) target.dispose();
    this.#freeMaps();
    this.probe?.dispose();
    this.probe = this.sample = this.mean = this.next = this.kept = null;
  }

  #freeMaps() {
    for (const { shadow, map } of this.areas ?? []) {
      map?.[2]?.dispose();
      if (shadow) shadow.needsUpdate = true;
    }
    this.areas = [];
  }

  #begin(now) {
    const { renderer, scene, camera, stage } = this, size = renderer.getSize(new Vector2()), { maxTextureSize } = renderer.capabilities;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const lamps = this.lamps ?? [];
    if (!this.lamps) scene.traverseVisible(light => { if (light.isDirectionalLight && light.castShadow) lamps.push({ light, size: .25 }); });
    const casting = renderer.shadowMap.enabled ? lamps.filter(({ light }) => light.castShadow && light.visible) : [];
    const screen = { width: size.x, height: size.y, ratio: renderer.getPixelRatio(), budget: this.budget, maxSize: maxTextureSize, now: Math.max(0, ...casting.map(({ light }) => light.shadow.mapSize.x)), lamps: casting.length };
    let fixed = stage?.bytes ?? 0;
    let plan = shadowTier({ ...screen, fixed });
    // A small budget loses the extras of the studio before it loses the still.
    if (!plan.tiers.length && fixed) plan = shadowTier({ ...screen, fixed: fixed = 0 });
    if (!plan.tiers.length) {
      this.#tell({ phase: 'budget' });
      return false;
    }
    stage?.begin?.({ camera, extras: fixed > 0 });
    this.tiers = plan.tiers;
    this.areas = lamps.map(({ light, size: radius }) => {
      const at = new Vector3().setFromMatrixPosition(light.matrixWorld), to = new Vector3().setFromMatrixPosition(light.target.matrixWorld);
      const way = at.clone().sub(to).normalize(), side = new Vector3(Math.abs(way.y) > .99 ? 1 : 0, Math.abs(way.y) > .99 ? 0 : 1, 0).cross(way).normalize(), up = way.clone().cross(side);
      const { shadow } = light, own = casting.some(lamp => lamp.light === light), fit = stage?.fit?.(light);
      const area = { light, radius, at, side, up, swaps: [] };
      if (own) {
        area.shadow = shadow;
        // A finer map is one of its own. At the same size the still borrows the live one.
        if (plan.size > shadow.mapSize.x) area.swaps.push(area.map = [shadow, 'map', null], [shadow, 'mapSize', new Vector2(plan.size, plan.size)]);
        area.swaps.push([shadow, 'autoUpdate', false]);
        // The slack against self-shadowing follows the size of a texel.
        const finer = (fit ? fit.span / (shadow.camera.right - shadow.camera.left) : 1) * shadow.mapSize.x / Math.max(plan.size, shadow.mapSize.x);
        area.swaps.push([shadow, 'normalBias', Math.max(.0007, shadow.normalBias * finer)], [shadow, 'bias', shadow.bias * finer]);
        if (fit) for (const edge of ['left', 'right', 'bottom', 'top']) area.swaps.push([shadow.camera, edge, fit[edge]]);
      }
      return area;
    });
    this.blends = [];
    if (stage) scene.traverseVisible(({ material }) => { for (const each of [material ?? []].flat()) if (each.transparent) this.blends.push(...keepAlpha(each)); });
    this.show ??= showMaterial();
    this.resolve ??= stage ? resolveMaterial() : averageMaterial();
    if (!this.pass) {
      this.pass = new Mesh(new PlaneGeometry(2, 2), this.show);
      this.pass.frustumCulled = false;
      this.passScene = new Scene().add(this.pass);
      this.passCamera = new OrthographicCamera();
    }
    this.probe = new WebGLRenderTarget(PROBE, PROBE, { depthBuffer: false });
    this.started = now;
    this.#tell({ phase: 'refining', tier: 0, tiers: this.tiers.length, shadowSize: plan.size });
    this.#tier(0);
    return true;
  }

  #tier(index) {
    const { width, height, ratio, bytes } = this.tiers[index], of = more => new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false, ...more });
    // The finished picture stays until the finer one has caught up.
    this.kept = index ? { mean: this.mean, index: this.index, count: this.count } : null;
    this.#drop(this.mean);
    this.sample = of({ depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter });
    if (this.stage) this.sample.depthTexture = new DepthTexture(width, height, UnsignedIntType);
    this.mean = of();
    this.next = of();
    this.targets.push(this.sample, this.mean, this.next);
    Object.assign(this, { index, count: 0, stable: 0, before: null });
    this.#tell({ tier: index + 1, samples: 0, ratio, bytes });
  }

  // Dispose of every picture but this one.
  #drop(keep) {
    for (const target of this.targets) if (target !== keep) target.dispose();
    this.targets = this.targets.filter(target => target === keep);
  }

  #draw(material, target) {
    this.pass.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.passScene, this.passCamera);
  }

  #sample() {
    const { renderer, scene, camera, stage, sample, areas } = this, k = this.count, { background } = scene;
    const clear = renderer.getClearColor(new Color()), clearAlpha = renderer.getClearAlpha(), { view, aspect } = camera, whole = view && { ...view };
    // A plain colour behind the scene goes past the tone mapping, so it comes in at the end.
    const plain = background === null || background.isColor;
    this.show.uniforms.behind.value.copy(background?.isColor ? background : clear).convertLinearToSRGB();
    const swaps = [...this.blends, ...areas.flatMap(area => area.swaps), ...plain ? [[scene, 'background', null]] : []];
    const [x, y] = discPoint(k);
    exchange(swaps);
    try {
      for (const { light, radius, at, side, up, shadow } of areas) {
        light.position.copy(at).addScaledVector(side, radius * x).addScaledVector(up, radius * y);
        light.parent?.worldToLocal(light.position);
        if (!shadow) continue;
        shadow.camera.updateProjectionMatrix();
        shadow.needsUpdate = true;
      }
      const { width, height } = sample, frame = whole?.enabled ? whole : { fullWidth: width, fullHeight: height, offsetX: 0, offsetY: 0, width, height };
      camera.setViewOffset(frame.fullWidth, frame.fullHeight, frame.offsetX + (halton(k + 1, 2) - .5) * frame.width / width, frame.offsetY + (halton(k + 1, 3) - .5) * frame.height / height, frame.width, frame.height);
      stage?.sample?.(k, camera);
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(sample);
      renderer.clear();
      renderer.render(scene, camera);
      const { uniforms } = this.resolve;
      if (stage) {
        uniforms.depth.value = sample.depthTexture;
        uniforms.unproject.value.copy(camera.projectionMatrixInverse);
        uniforms.texel.value.set(1 / width, 1 / height);
        uniforms.turn.value = halton(k + 1, 11);
      }
    } finally {
      stage?.sampled?.();
      exchange(swaps.reverse());
      for (const { light, at, shadow } of areas) {
        light.position.copy(at);
        light.parent?.worldToLocal(light.position);
        shadow?.camera.updateProjectionMatrix();
      }
      if (aspect) camera.aspect = aspect;
      if (whole) {
        camera.view = whole;
        camera.updateProjectionMatrix();
      } else camera.clearViewOffset();
      renderer.setClearColor(clear, clearAlpha);
    }
  }

  /**
   * Take the next sample, if the scene has rested long enough. Returns whether
   * the canvas belongs to the still: if not, draw the scene as usual.
   */
  render(now = performance.now()) {
    if (!this.enabled || this.status.phase === 'budget' || now - this.moved < this.wait) return false;
    const { renderer } = this, target = renderer.getRenderTarget();
    try {
      if (!this.active && !this.#begin(now)) return false;
      if (this.status.phase !== 'refining') return true;
      this.#sample();
      this.count++;
      const { uniforms } = this.resolve;
      Object.assign(uniforms.sampled, { value: this.sample.texture });
      uniforms.mean.value = this.mean.texture;
      uniforms.share.value = 1 / this.count;
      this.#draw(this.resolve, this.next);
      [this.mean, this.next] = [this.next, this.mean];
      if (this.kept && this.count >= Math.min(24, this.most)) {
        this.kept.mean.dispose();
        this.targets.splice(this.targets.indexOf(this.kept.mean), 1);
        this.kept = null;
      }
      if (!this.kept) this.present();
      if (this.count % 8 === 0) this.#judge(now);
      this.#tell({ samples: this.count });
      return true;
    } catch (error) {
      this.reset(now);
      this.enabled = false;
      this.#tell({ phase: 'unavailable', error: String(error) });
      return false;
    } finally {
      renderer.setRenderTarget(target);
    }
  }

  /** Show the best picture so far once more, for a page that has drawn over it. */
  present(target = null) {
    const best = this.kept?.mean ?? this.mean;
    if (!best) return false;
    this.#show(best, target);
    return true;
  }

  #show(mean, target) {
    this.show.uniforms.map.value = mean.texture;
    this.#draw(this.show, target);
  }

  // Compare small pictures, eight samples apart. Three equal ones in a row will do.
  #judge(now) {
    const bytes = new Uint8Array(4 * PROBE * PROBE), late = now - this.started > 1000 * this.seconds, full = this.count >= this.most;
    this.#show(this.mean, this.probe);
    this.renderer.readRenderTargetPixels(this.probe, 0, 0, PROBE, PROBE, bytes);
    const change = this.before ? pictureChange(bytes, this.before) : 1;
    this.before = bytes;
    this.stable = this.count >= 32 && change < .0012 ? this.stable + 1 : 0;
    this.status.change = change;
    if (!full && !late && this.stable < 3) return;
    if (!late && this.index + 1 < this.tiers.length) this.#tier(this.index + 1);
    else this.#settle();
  }

  // Keep the picture alone: the one before, if time ran out on the finer one.
  #settle() {
    if (this.kept) Object.assign(this, this.kept);
    const { mean, index } = this;
    this.#drop(mean);
    this.sample = this.next = this.kept = null;
    this.#freeMaps();
    this.probe.dispose();
    this.probe = null;
    this.stage?.settle?.();
    this.#tell({ phase: 'settled', tier: index + 1, ratio: this.tiers[index].ratio, samples: this.count, bytes: 8 * mean.width * mean.height });
  }

  dispose() {
    this.reset();
    this.pass?.geometry.dispose();
    this.show?.dispose();
    this.resolve?.dispose();
    this.enabled = false;
  }
}

// Alpha tells skin from the rest, so what is blended over it leaves it alone.
function keepAlpha(material) {
  if (material.blending === NormalBlending || material.blending === AdditiveBlending) return [[material, 'blending', CustomBlending], [material, 'blendEquation', AddEquation],
    [material, 'blendSrc', material.premultipliedAlpha ? OneFactor : SrcAlphaFactor], [material, 'blendDst', material.blending === AdditiveBlending ? OneFactor : OneMinusSrcAlphaFactor], [material, 'blendSrcAlpha', ZeroFactor], [material, 'blendDstAlpha', OneFactor]];
  return material.blending === CustomBlending ? [[material, 'blendSrcAlpha', ZeroFactor], [material, 'blendDstAlpha', OneFactor]] : [];
}
