// How rain looks on a dressed figure. Drops mark cloth one by one until the
// patches run together, water darkens what soaks it up, stands in beads on
// what does not, and lies as a film on skin. Hair darkens and clumps. The
// shaders gain uniforms and one varying, no attributes and no textures.
import { Vector3, Vector4 } from 'three';

// Cloth that sheds water. Everything else that is woven or knitted soaks it up.
const SHEDS = new Set(['nylon', 'leather', 'calfskin']);

const head = `varying vec3 vWetPlace;
uniform float wetAmount, wetFloor;
uniform vec3 wetWay, wetAxis;
uniform vec4 wetCanopy;
`;

const pars = head + `
vec3 wetHash( vec3 p ) {
  p = fract( p * vec3( .1031, .1030, .0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.xxy + p.yxx ) * p.zyx );
}
float wetNoise( vec3 p ) {
  vec3 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 o = vec2( 0.0, 1.0 );
  return mix( mix( mix( wetHash( i ).x, wetHash( i + o.yxx ).x, f.x ), mix( wetHash( i + o.xyx ).x, wetHash( i + o.yyx ).x, f.x ), f.y ),
    mix( mix( wetHash( i + o.xxy ).x, wetHash( i + o.yxy ).x, f.x ), mix( wetHash( i + o.xyy ).x, wetHash( i + 1.0 ).x, f.x ), f.y ), f.z );
}
// One drop in some of the cells of a grid: its height in metres where it stands
// on the surface, round at its foot and up to \`size\` cells wide.
float wetDrop( vec3 p, float cell, float share, float size ) {
  // Turned and bent, so that no rows of the grid show.
  p = mat3( .64, .36, .68, -.77, .29, .57, .01, -.89, .46 ) * p + .3 * cell * sin( p.zxy * ( .9 / cell ) + 1.7 );
  vec3 i = floor( p / cell ), h = wetHash( i + 7.0 );
  if ( h.x > share ) return 0.0;
  float r = cell * size * ( .45 + .55 * h.y );
  vec3 d = p - ( i + .5 + ( .5 - size ) * 2.0 * ( wetHash( i + 19.0 ) - .5 ) ) * cell;
  return sqrt( max( 0.0, r * r - dot( d, d ) ) );
}
// How much rain a surface catches. An umbrella keeps dry what the slanted rain
// can only reach through its canopy, and drops splash up from the ground.
float wetCatch( vec3 at, vec3 out_ ) {
  // In the end water has crept to the places that no drop hits.
  float meets = mix( smoothstep( -.5, .65, - dot( out_, wetWay ) ), 1.0, smoothstep( .55, 1.0, wetAmount ) ), lean = - dot( wetWay, wetAxis );
  if ( wetCanopy.w > 0.0 && lean > .05 ) {
    float far = dot( wetCanopy.xyz - at, wetAxis ) / lean;
    float beside = distance( at - wetWay * far, wetCanopy.xyz );
    if ( far > 0.0 ) meets *= smoothstep( wetCanopy.w - .14, wetCanopy.w + .1, beside + .05 * wetNoise( vWetPlace * 14.0 ) );
  }
  return max( meets, .85 * ( 1.0 - smoothstep( .04, .34, at.y - wetFloor + .12 * wetNoise( vWetPlace * 19.0 ) ) ) );
}
// Tilts the normal by a height in metres.
vec3 wetTilt( vec3 n, float height ) {
  vec3 px = - dFdx( vViewPosition ), py = - dFdy( vViewPosition ), r1 = cross( py, n ), r2 = cross( n, px );
  float det = dot( px, r1 );
  vec3 slope = sign( det ) * ( dFdx( height ) * r1 + dFdy( height ) * r2 );
  return normalize( max( abs( det ), 1e-12 ) * n - slope );
}
// Light that water throws back into a wet surface is absorbed there again
// (Lekner & Dorf 1988). About .47 of it goes back at an index of 1.33, and
// fibres in water also scatter less of it out in the first place.
vec3 wetDark( vec3 dry, float back ) { return dry * ( 1.0 - back ) / ( 1.0 - back * dry ); }
`;

const start = `
  vec3 wetOut = normalize( vNormal ) * ( gl_FrontFacing ? 1.0 : -1.0 );
  float wetHere = wetAmount * wetCatch( cameraPosition - vViewPosition * mat3( viewMatrix ), wetOut * mat3( viewMatrix ) );
  float wetPixel = length( fwidth( vWetPlace ) );
`;
// The beads are too small to see from further off, where they only add shine.
const beads = (coarse, fine, most, tall) => `
  float wetNear = 1.0 - smoothstep( .0009, .0028, wetPixel );
  float wetShare = min( ${most}, 1.6 * wetHere );
  float wetBead = wetNear > 0.0 ? max( wetDrop( vWetPlace, ${coarse}, wetShare, .34 ), wetDrop( vWetPlace + .37, ${fine}, wetShare, .4 ) ) : 0.0;
  if ( wetNear > 0.0 ) normal = normalize( mix( normal, wetTilt( normal, wetBead ), ${tall} * wetNear ) );
  float wetOn = wetNear * smoothstep( 0.0, .0006, wetBead );
`;

const looks = {
  cloth: `${start}
  // Every drop marks a spot, more and more of them, and the patches join.
  float wetPatch = wetNoise( vWetPlace * 9.0 ) * .6 + wetNoise( vWetPlace * 31.0 ) * .4;
  float wetSoaked = smoothstep( .1, .58, wetHere + .3 * ( wetPatch - .5 ) );
  // Yarns draw the water out, so that a spot has a frayed edge and is darkest in the middle.
  vec3 wetFray = .0011 * ( vec3( wetNoise( vWetPlace * 900.0 ), wetNoise( vWetPlace * 900.0 + 31.0 ), wetNoise( vWetPlace * 900.0 + 67.0 ) ) - .5 );
  float wetSpots = max( wetDrop( vWetPlace + wetFray, .017, 5.0 * wetHere, .3 ), wetDrop( vWetPlace + wetFray + .53, .0105, 4.0 * wetHere, .34 ) );
  float wetEven = smoothstep( .0022, .007, wetPixel );
  float wetIn = max( wetSoaked, mix( ( .25 * smoothstep( 0.0, .0009, wetSpots ) + .7 * smoothstep( .0004, .0036, wetSpots ) ), min( 1.0, .9 * wetHere ), wetEven ) * smoothstep( 0.0, .02, wetHere ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, wetDark( diffuseColor.rgb, .62 ), wetIn );
  // Water fills the valleys between the yarns.
  roughnessFactor = mix( roughnessFactor, .36, .72 * wetIn * smoothstep( .35, 1.0, wetHere ) );
`,
  sheds: `${start}${beads('.0085', '.0048', '.85', '.8')}
  float wetFilm = smoothstep( .1, .8, wetHere );
  diffuseColor.rgb = mix( diffuseColor.rgb, wetDark( diffuseColor.rgb, .47 ), .3 * wetFilm + .25 * wetOn );
  roughnessFactor = mix( mix( roughnessFactor, min( roughnessFactor, .42 ), .7 * wetFilm ), .07, wetOn );
`,
  // A few drops stand on it, and some have run down.
  skin: `${start}
  float wetNear = 1.0 - smoothstep( .0009, .0028, wetPixel ), wetBead = 0.0;
  if ( wetNear > 0.0 ) {
    vec3 wetLow = vWetPlace + vec3( .0016 * sin( vWetPlace.y * 160.0 + 40.0 * vWetPlace.x ), 0.0, 0.0 );
    wetBead = max( wetDrop( vWetPlace, .0105, .24 * wetHere, .2 ), wetDrop( vWetPlace + .37, .0052, .3 * wetHere, .24 ) );
    wetBead = max( wetBead, .55 * wetDrop( wetLow * vec3( 1.0, .1, 1.0 ) + .81, .0068, .16 * smoothstep( .4, .9, wetHere ), .24 ) );
    // A drop is a lens: its glint faces the light, and the light that it lets
    // through gathers on the far side.
    vec3 wetFlat = normal;
    normal = normalize( mix( normal, wetTilt( normal, wetBead ), .6 * wetNear ) );
    diffuseColor.rgb *= clamp( 1.0 - 1.3 * dot( normal - wetFlat, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ), .45, 1.5 );
  }
  float wetOn = wetNear * smoothstep( 0.0, .0004, wetBead );
  float wetFilm = smoothstep( .04, .55, wetHere );
  diffuseColor.rgb *= 1.0 - .07 * wetFilm;
  roughnessFactor = mix( mix( roughnessFactor, .3, .78 * wetFilm ), .05, wetOn );
`,
  hair: `${start}
  float wetFilm = smoothstep( .05, .7, wetHere );
  diffuseColor.rgb = mix( diffuseColor.rgb, wetDark( diffuseColor.rgb, .47 ), wetFilm );
  hairWidth = hairWidthDry * mix( 1.0, .62, wetFilm );
`,
};

const kindOf = material => {
  const { name = '', userData: { textile, finish, hair } } = material;
  if (hair) return 'hair';
  if (name === 'Human_skin') return 'skin';
  if (name === 'Thing_canopy' || SHEDS.has(textile)) return 'sheds';
  if (name === 'Garment_feet') return 'sheds';
  if (name.startsWith('Garment_') && !/metal|button/i.test(name) || finish === 'knit' || finish === 'cloth') return 'cloth';
  return null;
};

function patch(shader, kind, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader.replace('void main() {', `varying vec3 vWetPlace;\n${kind === 'hair' ? 'uniform float wetAmount;\n' : ''}void main() {\n  vWetPlace = position;`);
  let own = pars;
  if (kind === 'hair') {
    // Wet strands cling: every lock draws in to its middle, and the hair on the
    // head sinks by up to two fifths of its height.
    shader.vertexShader = shader.vertexShader
      .replace('transformed = hairMoved( transformed, hairMiddle );', 'transformed = hairMoved( mix( transformed, hairMiddle, .5 * wetAmount ), hairMiddle );')
      .replace('float hairNear( vec3 world', 'uniform float wetAmount;\nfloat hairNear( vec3 world')
      .replace('    world += u - out_ * min( 0.0, dot( u, out_ ) );', '    world += u - out_ * min( 0.0, dot( u, out_ ) ) - out_ * ( .016 * wetAmount * min( 1.0, hairMove.y ) * hairSize );');
    if (shader.vertexShader.split('uniform float wetAmount;').length > 2) shader.vertexShader = shader.vertexShader.replace('varying vec3 vWetPlace;\nuniform float wetAmount;\n', 'varying vec3 vWetPlace;\n');
    shader.uniforms.hairWidthDry = shader.uniforms.hairWidth;
    shader.fragmentShader = shader.fragmentShader.replace('uniform float hairWidth, hairSheen;', 'uniform float hairWidthDry, hairSheen;\n      float hairWidth;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', own + 'void main() {')
    .replace('#include <lights_physical_fragment>', `${looks[kind]}
  #include <lights_physical_fragment>
  #ifdef USE_SHEEN
    material.sheenColor *= 1.0 - .8 * ${kind === 'cloth' ? 'wetIn' : 'wetHere'};
  #endif`);
}

/**
 * Makes a figure, and `things` such as an umbrella, look as wet as `weather`
 * says. Call `update()` before drawing. With `umbrella`, whatever its canopy
 * shields from the slanted rain stays dry. `floor` is the height that drops
 * splash up from. `dispose()` puts every material back.
 */
export function createWetLook(figure, weather, { umbrella, things = umbrella ? [umbrella] : [], floor = 0 } = {}) {
  const uniforms = { wetAmount: { value: 0 }, wetFloor: { value: floor }, wetWay: { value: new Vector3(0, -1, 0) }, wetAxis: { value: new Vector3(0, 1, 0) }, wetCanopy: { value: new Vector4() } };
  // The canopy itself is out in the rain.
  const open = { ...uniforms, wetCanopy: { value: new Vector4() } };
  const undo = [], seen = new Set();
  const dress = (mesh, uniforms) => {
    for (const material of [mesh.material].flat()) {
      const kind = material?.isMeshStandardMaterial && !seen.has(material) && kindOf(material);
      if (!kind) continue;
      seen.add(material);
      const { onBeforeCompile, customProgramCacheKey } = material, compiles = Object.hasOwn(material, 'onBeforeCompile'), keyed = Object.hasOwn(material, 'customProgramCacheKey'), text = keyed ? null : material.customProgramCacheKey();
      let live = true;
      const wrapped = material.onBeforeCompile = (shader, renderer) => {
        onBeforeCompile.call(material, shader, renderer);
        if (live) patch(shader, kind, uniforms);
      };
      const key = material.customProgramCacheKey = () => (keyed ? customProgramCacheKey.call(material) : text) + (live ? ' wet ' + kind : '');
      material.needsUpdate = true;
      undo.push(() => {
        live = false;
        // Something may have been wrapped round it since.
        if (material.onBeforeCompile === wrapped) { if (compiles) material.onBeforeCompile = onBeforeCompile; else delete material.onBeforeCompile; }
        if (material.customProgramCacheKey === key) { if (keyed) material.customProgramCacheKey = customProgramCacheKey; else delete material.customProgramCacheKey; }
        material.needsUpdate = true;
      });
    }
  };
  for (const mesh of new Set(figure.lod.flat())) dress(mesh, uniforms);
  for (const thing of things) thing.traverse(mesh => { if (mesh.isMesh) dress(mesh, open); });
  const p = new Vector3();
  return {
    update() {
      uniforms.wetAmount.value = weather.wetness;
      weather.drops(uniforms.wetWay.value).normalize();
      if (!umbrella) return;
      const { state } = umbrella.userData, { wetCanopy, wetAxis } = uniforms;
      umbrella.updateWorldMatrix(true, false);
      wetAxis.value.set(0, 1, 0).transformDirection(umbrella.matrixWorld);
      p.set(0, state.crown - state.depth, 0).applyMatrix4(umbrella.matrixWorld);
      wetCanopy.value.set(p.x, p.y, p.z, state.open > .8 ? state.radius : 0);
    },
    dispose() {
      for (const back of undo.splice(0)) back();
    },
  };
}
