import { DynamicDrawUsage, MathUtils, MeshPhysicalMaterial, Vector3 } from 'three';
import { finite } from '../math.mjs';
import { createSurfaceReader } from '../shared/worn-surface.mjs';
import { edit } from '../shared/shader-edit.mjs';

export function legwearMaterial(id, options, defaults) {
  const denier = options.denier === undefined ? defaults.denier : finite(options.denier, 'legwear.denier');
  if (denier < 10 || denier > 120) throw new RangeError('Expected legwear.denier from 10 to 120');
  const color = options.color === undefined ? defaults.color : options.color;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected legwear.color as #rrggbb');
  const sheen = options.sheen === undefined ? 'matte' : options.sheen;
  if (sheen !== 'matte' && sheen !== 'satin') throw new RangeError('Expected legwear.sheen as matte or satin');
  const satin = sheen === 'satin';
  const material = new MeshPhysicalMaterial({
    name: 'Garment_legwear_' + id, color, roughness: satin ? .42 : .68, specularIntensity: satin ? .46 : .23,
    sheen: satin ? .28 : .13, sheenRoughness: satin ? .47 : .74, sheenColor: satin ? 0x716966 : 0x5c5653,
    vertexColors: true, transparent: true, depthWrite: false,
  });
  const cosineFloor = .24;
  material.userData.hosieryCosineFloor = cosineFloor;
  material.onBeforeCompile = shader => {
    const varyings = 'varying vec3 vKnitRest;\nvarying vec2 vKnitRadial;\n';
    shader.vertexShader = varyings + edit('legwear', shader.vertexShader).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vKnitRest = position;
      vKnitRadial = uv;
    `);
    // The waves live in the resting cloth and stretch along with it. Fade
    // unresolved yarn instead of drawing moiré when the legs are far away.
    shader.fragmentShader = varyings + shader.fragmentShader;
    shader.fragmentShader = '' + edit('legwear', shader.fragmentShader).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec3 knitAt = vKnitRest;
      float phase = atan(vKnitRadial.y, vKnitRadial.x);
      float wale = cos(320.0 * phase);
      float course = cos(3500.0 * knitAt.y + 0.72 * wale);
      float thread = wale * course;
      float grain = cos(dot(knitAt, vec3(725.0, 1030.0, 815.0)))
                  * cos(dot(knitAt, vec3(1210.0, -610.0, 440.0)));
      float welt = smoothstep(0.018, 0.135, 1.0 - vColor.r);
      float rib = cos(248.0 * phase);
      vec3 footprint = fwidth(knitAt);
      float span = max(max(footprint.x, footprint.y), footprint.z);
      vec2 phaseGradient = vec2(-vKnitRadial.y, vKnitRadial.x) / max(0.0001, dot(vKnitRadial, vKnitRadial));
      float phaseWidth = abs(dot(phaseGradient, dFdx(vKnitRadial))) + abs(dot(phaseGradient, dFdy(vKnitRadial)));
      float yarnFilter = 1.0 - smoothstep(1.2, 3.14, max(320.0 * phaseWidth, 3500.0 * footprint.y));
      float grainFilter = 1.0 - smoothstep(1.2, 3.14, 1400.0 * span);
      float loops = mix(0.77 * thread, rib, welt), fleck = 0.23 * grain * (1.0 - welt);
      float knit = yarnFilter * loops + grainFilter * fleck;
      diffuseColor.rgb *= 1.0 + 0.12 * knit;
      roughnessFactor = clamp(roughnessFactor + 0.09 * knit, 0.0, 1.0);
      vec3 hosieryFacing = normal;
      vec3 across = dFdx(-vViewPosition), down = dFdy(-vViewPosition);
      vec3 right = cross(down, normal), up = cross(normal, across);
      float area = dot(across, right);
      float riseX = yarnFilter * dFdx(loops) + grainFilter * dFdx(fleck);
      float riseY = yarnFilter * dFdy(loops) + grainFilter * dFdy(fleck);
      if (abs(area) > 1e-10) {
        vec3 gradient = sign(area) * (riseX * right + riseY * up);
        normal = normalize(abs(area) * normal - 0.000075 * gradient);
      }
      vec3 hosieryView = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
      float cosine = clamp(dot(hosieryFacing, hosieryView), ${cosineFloor}, 1.0);
      float yarnAlpha = diffuseColor.a + 0.24 * knit * diffuseColor.a * (1.0 - diffuseColor.a);
      diffuseColor.a = 1.0 - pow(1.0 - clamp(yarnAlpha, 0.0, 1.0), 1.0 / cosine);
    `);
  };
  material.customProgramCacheKey = () => 'hosiery-cylindrical-knit';
  return { material, denier };
}

// Sum the areas of the triangles around each stitch. Area growth spreads the
// same yarn over more skin. The welt is knitted more densely and gives less.
export function stretchOf(figure, mesh, denier, welt) {
  const { position, color } = mesh.geometry.attributes, { array: faces } = mesh.geometry.index;
  const reader = createSurfaceReader(figure), a = new Vector3(), b = new Vector3(), c = new Vector3();
  const bind = position.array, rest = new Float32Array(position.count), now = new Float32Array(position.count);
  const area = (points, out) => {
    out.fill(0);
    for (let k = 0; k < faces.length; k += 3) {
      const i = faces[k], j = faces[k + 1], l = faces[k + 2];
      a.fromArray(points, 3 * i);
      b.fromArray(points, 3 * j).sub(a);
      c.fromArray(points, 3 * l).sub(a);
      const size = b.cross(c).length();
      out[i] += size;
      out[j] += size;
      out[l] += size;
    }
  };
  color.setUsage(DynamicDrawUsage);
  area(bind, rest);
  const into = figure.root.matrixWorld.clone();
  function write(points) {
    area(points, now);
    for (let i = 0; i < now.length; i++) {
      const strain = now[i] / Math.max(rest[i], 1e-10) - 1;
      const extension = MathUtils.smoothstep(strain, .015, .62), contraction = MathUtils.smoothstep(-strain, .04, .52);
      const yarn = denier * (1 + .17 * contraction) / (1 + .70 * extension);
      const cloth = -Math.expm1(-(.0168 + .00016 * yarn) * yarn);
      color.setW(i, MathUtils.lerp(cloth, .985, welt[i]));
    }
    color.needsUpdate = true;
  }
  write(bind);
  return () => write(reader.points(mesh, into.copy(figure.root.matrixWorld).invert()));
}
