// Make-up and the care of lips for adults: a plugin that paints a look over the living
// skin. Without a product nothing of it exists, and when a look is taken off the figure
// is what it was before.
import { BufferAttribute, Vector3, Vector4 } from 'three';
import { contract } from '../contract.mjs';
import { plain, releaseShared, shareGeometry } from '../geometry.mjs';
import { definePlugin } from '../plugins.mjs';
import { readTexture } from '../shared/read.mjs';
import { chartAt, onHead } from '../skin/chart.mjs';
import { pigments } from '../skin/tone.mjs';
import { eyePainter, facePainter } from './face.mjs';
import { COVER, SIZE } from './film.mjs';
import { faceGuides, lidded, restOf } from './guides.mjs';
import { lipPainter } from './lips.mjs';
import { linear, readMakeup, worn } from './look.mjs';
import { addHeights, lookTexture, paintOver, WINDOWS } from './picture.mjs';
import { lookShader } from './shader.mjs';

export { finishes, makeupProducts, readMakeup } from './look.mjs';

const { abs, max, min } = Math, KEY = '+makeup', ADULT = 18, COAT = .0011;
const broad = ['foundation', 'concealer', 'blush', 'bronzer', 'highlighter'], onLips = ['chapped', 'balm', 'lipTint', 'lipstick', 'lipGloss'], onEyes = ['eyeshadow', 'eyeliner', 'browFill'];

// Children and teenagers never get it, whatever brings them here.
function expectAdult(meta, recipe) {
  if (meta.stage !== 'adult' || meta.kind !== 'body' || recipe?.age < ADULT) throw new RangeError('Makeup is for figures of ' + ADULT + ' years and older');
}

// The colour of the bare skin as it is drawn, linear, averaged over a part of the flat map.
function bareColour(mesh, inside) {
  const { attributes: { uv, color } } = mesh.geometry, { material } = mesh, sum = [0, 0, 0], own = material.color.toArray();
  const map = material.map && readTexture(material.map), size = map && map.channels.length;
  const decode = c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  let count = 0;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = uv.getY(i);
    if (!onHead(u, v)) continue;
    const [s, y] = chartAt(u, v);
    if (!inside(abs(s), y)) continue;
    const at = map && size * (min(map.height - 1, Math.floor(v * map.height)) * map.width + min(map.width - 1, Math.floor(u * map.width)));
    for (let c = 0; c < 3; c++) sum[c] += own[c] * (color && material.vertexColors ? color.getComponent(i, c) : 1) * (map ? decode(map.data[at + c]) : 1);
    count++;
  }
  return count ? sum.map(c => c / count) : own;
}

/**
 * The plugin. Give it to `assembleHuman` in `plugins`. The look it takes is worn until a
 * pose brings a `makeup` of its own.
 */
export function makeup(look = {}) {
  const usual = readMakeup(look);
  return definePlugin({
    // Colour on the lids, lashes and brows goes on the eyes that `optics` draws.
    id: 'makeup', needs: [...onEyes, 'mascara'].some(name => usual[name]) ? ['optics'] : [],
    recipe(recipe, { meta }) {
      expectAdult(meta, recipe);
      return recipe;
    },
    install({ figure, meta, recipe }) {
      expectAdult(meta, recipe);
      const bodies = () => [...new Set(figure.lod.flat())].filter(mesh => mesh.material.name === contract.asset.materials.skin && mesh.geometry.attributes.uv);
      const rich = mesh => Boolean(mesh.material.userData.skin), part = name => figure.lod[0].find(mesh => mesh.material.name === name);
      const drawn = new Map(), faded = new Map();
      let now = '', known, undo = [];

      // What a look needs to know about the face. It is measured once.
      function face() {
        if (known) return known;
        const mesh = bodies().find(rich) ?? bodies()[0], hairs = part('Human_brow_fibres');
        const skin = bareColour(mesh, (d, y) => d < .2 && ((y > .15 && y < .25) || (d > .09 && y > .42 && y < .5))), red = bareColour(mesh, (d, y) => d < .045 && ((y > .555 && y < .566) || (y > .6 && y < .61)));
        return known = { guides: faceGuides(mesh, meta, hairs), skin, red, melanin: pigments(skin).melanin, seed: figure.skin?.traits.seed % 9973 || 1, hair: hairs?.material.color.toArray() };
      }

      // Everything a look paints, as a list of windows with their painters.
      function painters(look, on, thin = true) {
        const { guides, ...bare } = face(), list = [], given = { ...bare, lips: guides.lips }, has = names => names.some(name => on.has(name));
        if (has(broad)) {
          const paint = facePainter(look, given);
          list.push({ window: WINDOWS.face, paint });
        }
        if (guides.eyes && (has(onEyes) || (on.has('mascara') && look.smudge))) for (const [e, name] of ['eye_l', 'eye_r'].entries()) {
          const paint = eyePainter(look, { ...given, get brows() { return guides.brows; } }, guides.eyes[e], thin);
          if (paint) list.push({ window: WINDOWS[name], eyes: true, paint: (s, y, p, out) => paint(p, out, y) });
        }
        if (guides.lips && has(onLips)) {
          const paint = lipPainter(look, given);
          list.push({ window: WINDOWS.lips, lips: true, paint: (s, y, p, out) => paint(p, y, out) });
        }
        return list;
      }

      // The skin shader reads its look from here. The wrapper stays on the material and does nothing while no look is worn.
      function shade(mesh) {
        const { material } = mesh, state = { parts: 0, uniforms: { skinFace: { value: null }, makeParts: { value: [] }, makeSkin: { value: new Vector3() } } };
        let before;
        state.hold = () => {
          state.held = false;
          material.customProgramCacheKey();
          if (state.held) return;
          const { onBeforeCompile, customProgramCacheKey } = material;
          material.onBeforeCompile = (shader, renderer) => {
            onBeforeCompile.call(material, shader, renderer);
            // Three.js keeps one set of uniforms for all programs of a material, the last one it was given.
            // So each brings those of the others, also of other plugins.
            Object.assign(shader.uniforms, { ...before, ...shader.uniforms, ...state.uniforms });
            before = shader.uniforms;
            if (!state.parts) return;
            const { value: heights } = shader.uniforms.skinHeights, { value: texture } = state.uniforms.skinFace;
            state.heights = heights;
            if (!texture.userData.heights) {
              addHeights(texture, heights);
              texture.userData.heights = true;
            }
            lookShader(shader, state.parts);
          };
          material.customProgramCacheKey = () => {
            state.held = true;
            return customProgramCacheKey.call(material) + (state.parts ? KEY + state.parts : '');
          };
          material.needsUpdate = true;
        };
        return state;
      }
      function paintRich(mesh, list) {
        if (!drawn.has(mesh)) {
          if (!list.length) return;
          drawn.set(mesh, shade(mesh));
        }
        const state = drawn.get(mesh), { material } = mesh, { uniforms } = state, before = state.parts;
        uniforms.skinFace.value?.dispose();
        uniforms.skinFace.value = list.length ? lookTexture(mesh, list, figure.atLeast('skin', 'layered') ? 1024 : 512) : null;
        uniforms.makeParts.value = list.map(({ window: { u, v, size }, lips, eyes }) => new Vector4(u, v, 1 / size, lips ? 1 : eyes ? .5 : 0));
        uniforms.makeSkin.value.fromArray(face().skin);
        state.parts = list.length;
        if (state.heights && list.length) {
          addHeights(uniforms.skinFace.value, state.heights);
          uniforms.skinFace.value.userData.heights = true;
        }
        // Three.js leaves the clear coat out of a material without a trace of it.
        if (material.isMeshPhysicalMaterial && list.some(({ lips }) => lips) && !material.clearcoat) material.clearcoat = COAT;
        else if (material.clearcoat === COAT && !list.some(({ lips }) => lips) && !/\+(sweat|tears)/.test(material.customProgramCacheKey())) material.clearcoat = 0;
        if (state.parts !== before) material.needsUpdate = true;
        state.hold();
      }

      // A body without the skin shader takes the colours into its vertices.
      function paintPlain(mesh, list) {
        const source = mesh.geometry, { uv, color } = source.attributes, had = mesh.material.vertexColors, rest = plain(restOf(mesh)), lids = list.some(({ eyes }) => eyes) && lidded(mesh), film = new Float64Array(SIZE), own = mesh.material.color.toArray(), colour = new Float32Array(3 * uv.count);
        if (!faded.has(mesh)) faded.set(mesh, color);
        for (let i = 0; i < uv.count; i++) {
          const u = uv.getX(i), v = uv.getY(i);
          film.fill(0);
          if (onHead(u, v)) {
            const [s, y] = chartAt(u, v), at = [rest, lids].map(points => points && points.subarray(3 * i, 3 * i + 3));
            for (const { window, paint, eyes } of list) if (u > window.u && u < window.u + window.size && v > window.v && v < window.v + window.size) paint(s, y, at[eyes ? 1 : 0], film);
          }
          for (let c = 0; c < 3; c++) {
            const bare = color && had ? color.getComponent(i, c) : 1;
            colour[3 * i + c] = bare * (1 - film[COVER]) + film[c] / max(.004, own[c]);
          }
        }
        const geometry = mesh.geometry = shareGeometry(source);
        geometry.setAttribute('color', new BufferAttribute(colour, 3));
        if (!had) Object.assign(mesh.material, { vertexColors: true, needsUpdate: true });
        undo.push(() => {
          if (mesh.geometry === geometry) mesh.geometry = source;
          releaseShared(geometry, source);
          if (!had) Object.assign(mesh.material, { vertexColors: had, needsUpdate: true });
        });
      }

      // Exports and crowds ask the skin for one map with all of its colours.
      function paintWhole(mesh, list) {
        const { wholeColour } = mesh.userData, texture = [...drawn.values()][0]?.uniforms.skinFace.value;
        if (!wholeColour || !texture) return;
        let under, over;
        mesh.userData.wholeColour = width => {
          const map = wholeColour(width);
          if (map !== under) [under, over] = [map, paintOver(map, texture, list, face().skin)];
          return over;
        };
        undo.push(() => { mesh.userData.wholeColour &&= wholeColour; });
      }

      // Lashes and brow hairs are meshes of their own and take the colour themselves.
      function paintHairs(look, on) {
        const lashes = part('Human_lash_fibres'), brows = part('Human_brow_fibres');
        if (on.has('mascara') && lashes?.userData.coat) {
          const { color, amount, length } = look.mascara, much = amount * (1 - .35 * look.wear);
          lashes.userData.coat({ color: linear(color), cover: .94 * much, long: (lash, i) => 1 + .3 * length * much * (.7 + .6 * ((i * .618) % 1)), thick: (lash, i, t) => 1 + much * (.75 + .85 * Math.sin(Math.PI * min(1, t + .1))) });
          undo.push(() => lashes.userData.coat());
        }
        if (on.has('browFill') && brows) {
          const { material } = brows, was = material.color.clone(), { color, amount } = look.browFill;
          if (color) material.color.lerp(was.clone().fromArray(linear(color)), .6 * amount);
          undo.push(() => material.color.copy(was));
        }
      }

      function clear() {
        for (const release of undo.splice(0).reverse()) release();
      }
      function draw(look, on) {
        clear();
        const list = on.size && bodies().length ? painters(look, on) : [];
        for (const mesh of bodies()) if (rich(mesh)) paintRich(mesh, list);
        const plain = bodies().filter(mesh => !rich(mesh));
        if (list.length && plain.length) {
          const wide = painters(look, on, false);
          for (const mesh of plain) paintPlain(mesh, wide);
        }
        paintHairs(look, on);
        if (list.length) for (const mesh of bodies()) paintWhole(mesh, list);
      }
      // Another plugin may put the material back to how it found it.
      const hold = () => {
        for (const state of drawn.values()) state.hold();
      };
      return {
        update(entry) {
          const look = entry?.makeup ? readMakeup(entry.makeup) : usual, on = worn(look), key = on.size ? JSON.stringify(look) : '';
          const lost = key && [...faded].some(([mesh, bare]) => mesh.geometry.attributes.color === bare);
          if (key !== now || lost) {
            now = key;
            draw(look, on);
          }
          hold();
        },
        afterPose: hold,
        dispose() {
          clear();
          for (const { uniforms } of drawn.values()) uniforms.skinFace.value?.dispose();
        },
      };
    },
  });
}
