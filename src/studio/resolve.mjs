// The one pass over each sample of a still. It reads the colour and the depth
// that the sample has anyway and adds what lamps and shadow maps leave out:
// surfaces that nearly touch keep light from each other, and light that enters
// skin leaves it a millimetre or two further on, red the furthest.
//
// Skin writes 2 plus the light it receives into alpha. That tells it from
// everything else, and lets light spread without its pores and its shine.
import { Matrix4, ShaderMaterial, Vector2 } from 'three';

export const passVertex = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
export const SKIN = 2;
const TAPS = 10;

export function resolveMaterial() {
  return new ShaderMaterial({
    name: 'Studio_resolve', depthTest: false, depthWrite: false, toneMapped: false, vertexShader: passVertex,
    uniforms: {
      sampled: { value: null }, mean: { value: null }, depth: { value: null }, share: { value: 1 },
      unproject: { value: new Matrix4() }, texel: { value: new Vector2() }, turn: { value: 0 }, near: { value: 1 }, scatter: { value: 1 },
    },
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform sampler2D sampled, mean, depth;
      uniform mat4 unproject;
      uniform vec2 texel;
      uniform float share, turn, near, scatter;
      const vec3 EYE = vec3( 0.2126, 0.7152, 0.0722 );
      // From one tap to the next by the golden angle.
      const mat2 NEXT = mat2( -0.73737, 0.67549, -0.67549, -0.73737 );

      vec3 place( vec2 uv ) {
        vec4 p = unproject * vec4( vec3( uv, texture2D( depth, uv ).r ) * 2.0 - 1.0, 1.0 );
        return p.xyz / p.w;
      }
      // Of the two neighbours take the one on the same surface, or both.
      vec3 along( vec3 p, vec2 by ) {
        vec3 a = place( vUv + by ) - p, b = p - place( vUv - by );
        float da = abs( a.z ), db = abs( b.z );
        return max( da, db ) < 2.0 * min( da, db ) + 1e-4 ? 0.5 * ( a + b ) : da < db ? a : b;
      }
      float inside( vec2 uv ) { vec2 e = step( vec2( 0.0 ), uv ) * step( uv, vec2( 1.0 ) ); return e.x * e.y; }

      // What stands over the surface close by, and the colour it sends back.
      vec4 contact( vec3 p, vec3 n, float metres, vec2 dir ) {
        float reach = clamp( 90.0 * metres, 0.004, 0.07 ), sum = 0.0;
        vec3 back = vec3( 0.0 );
        for ( int i = 0; i < ${TAPS}; i ++, dir = NEXT * dir ) {
          float t = ( float( i ) + 0.5 ) / ${TAPS}.0;
          vec2 uv = vUv + dir * texel * ( 1.75 + t * t * reach / metres );
          vec3 q = place( uv ) - p;
          float d = length( q ), over = inside( uv ) * max( 0.0, dot( n, q ) / max( d, 1e-6 ) - 0.12 ) * ( 1.0 - smoothstep( 0.2 * reach, 1.3 * reach, d ) );
          sum += over;
          if ( over > 0.0 ) back += over * min( texture2D( sampled, uv ).rgb, vec3( 0.7 ) );
        }
        return vec4( back / max( sum, 1e-4 ), min( 0.6, 0.19 * sum ) );
      }

      // How much more or less light leaves the skin here than falls on it, by
      // colour. The taps lie closer near the middle; each stands for its ring.
      // Skin of another fold, further off than its place on the picture, is out.
      vec3 spread( vec3 p, vec3 n, float metres, float light, float fair, vec2 dir ) {
        float mm = 1000.0 * metres;
        vec3 width = mix( vec3( 1.7, 0.80, 0.52 ), vec3( 2.4, 0.95, 0.58 ), fair ), k = 0.5 / ( width * width ), sum = vec3( 0.0 ), all = vec3( 1e-3 );
        for ( int i = 0; i < ${TAPS}; i ++, dir = NEXT * dir ) {
          float t = ( float( i ) + 0.5 ) / ${TAPS}.0, radius = 6.7 * t * t;
          vec2 uv = ( floor( ( vUv + dir * radius / mm * texel ) / texel ) + 0.5 ) * texel;
          vec4 other = texture2D( sampled, uv );
          vec3 q = 1000.0 * ( place( uv ) - p );
          float same = step( ${SKIN}.0, other.a ) * inside( uv ) * ( 1.0 - smoothstep( 0.85 + 0.42 * radius, 1.35 + radius, abs( dot( n, q ) ) ) );
          vec3 lobe = exp( - dot( q, q ) * k ), w = ( lobe + 2.2 * lobe * lobe * lobe * lobe ) * same * radius * t;
          all += w;
          sum += w * ( other.a - ${SKIN}.0 - light );
        }
        return mix( 0.36, 0.52, fair ) * mix( 0.55, 1.0, smoothstep( 0.02, 0.12, mm ) ) * ( 1.0 - smoothstep( 1.4, 3.4, mm ) ) * sum / all;
      }

      void main() {
        vec4 s = texture2D( sampled, vUv );
        s.rgb = min( s.rgb, vec3( 24.0 ) );
        vec3 p = place( vUv );
        bool skin = s.a >= ${SKIN}.0;
        float metres = max( 1e-7, -2.0 * p.z * unproject[ 1 ][ 1 ] * texel.y );
        vec2 by = texel * clamp( 5e-5 / metres, 1.0, 8.0 );
        // The surface as the depth has it.
        vec3 n = cross( along( p, vec2( by.x, 0.0 ) ), along( p, vec2( 0.0, by.y ) ) );
        n /= max( length( n ), 1e-14 );
        float a = 6.2831853 * ( turn + fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) );
        vec2 dir = vec2( cos( a ), sin( a ) );
        if ( p.z > -14.0 ) {
          vec4 shade = contact( p, n, metres, dir );
          shade.a *= near;
          if ( skin ) {
            float light = s.a - ${SKIN}.0;
            vec3 own = min( s.rgb / max( 0.12, light ), vec3( 0.95 ) );
            float fair = smoothstep( 0.10, 0.51, dot( own, EYE ) );
            if ( metres < 0.0034 ) s.rgb = max( vec3( 0.0 ), s.rgb + scatter * own * spread( p, n, metres, light, fair, dir ) );
            // In a fold of skin most of the light bounces on, red more than the rest.
            s.rgb *= 1.0 - shade.a * mix( vec3( 0.80, 0.86, 0.88 ), vec3( 0.44, 0.60, 0.66 ), fair );
            s.rgb += 0.4 * shade.a * own * shade.rgb;
          } else s.rgb = s.rgb * ( 1.0 - 0.92 * shade.a ) + 0.05 * shade.a * shade.rgb;
        }
        s.a = min( 1.0, s.a );
        gl_FragColor = share == 1.0 ? s : mix( texture2D( mean, vUv ), s, share );
      }`,
  });
}

/** The mean of the samples alone, for scenes without a studio around them. */
export function averageMaterial() {
  return new ShaderMaterial({
    name: 'Studio_mean', depthTest: false, depthWrite: false, toneMapped: false, vertexShader: passVertex,
    uniforms: { sampled: { value: null }, mean: { value: null }, share: { value: 1 } },
    fragmentShader: 'varying vec2 vUv; uniform sampler2D sampled, mean; uniform float share; void main() { vec4 s = min( texture2D( sampled, vUv ), vec4( 24.0 ) ); gl_FragColor = share == 1.0 ? s : mix( texture2D( mean, vUv ), s, share ); }',
  });
}
