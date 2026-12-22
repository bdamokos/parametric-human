// What the graphics card does to the hair of a moving figure, and the same in
// JavaScript for tools that read vertices. Hair on the head sways on two
// springs, and hair that hangs lies on the surface below it.
import { Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3, Vector4 } from 'three';

const { min, exp, PI, ceil } = Math;

// Each vertex carries `hairMove`: how far it stays off the surface in metres,
// below 0 where it never comes near, and its share of the sway.
export const motionShader = `
attribute vec2 hairMove;
uniform highp sampler3D hairField;
uniform mat4 hairBack[ 7 ];
uniform vec3 hairOrigin, hairScale, hairNeck, hairHead, hairShift, hairTurn;
uniform vec4 hairLimits;
uniform float hairSize;
float hairW[ 7 ];
void hairCarry( vec3 p ) {
  float pack = 1.0 - smoothstep( hairNeck.z - .02, hairNeck.z + .01, p.z );
  float neck = ( 1.0 - pack ) * smoothstep( hairLimits.x - .035, hairLimits.x + .045, p.y ) * ( 1.0 - smoothstep( .09, .15, length( p.xz - hairNeck.xy ) ) );
  float side = ( 1.0 - pack - neck ) * smoothstep( .03, .13, abs( p.x ) ) * smoothstep( hairLimits.y - .2, hairLimits.y - .04, p.y );
  float spine = 1.0 - pack - neck - side;
  float a = 1.0 - smoothstep( hairLimits.z - .06, hairLimits.z + .06, p.y ), b = 1.0 - smoothstep( hairLimits.w - .04, hairLimits.w + .04, p.y );
  hairW[ 0 ] = spine * ( 1.0 - a ); hairW[ 1 ] = neck; hairW[ 2 ] = p.x > 0.0 ? side : 0.0; hairW[ 3 ] = p.x > 0.0 ? 0.0 : side;
  hairW[ 4 ] = spine * a * ( 1.0 - b ); hairW[ 5 ] = spine * a * b; hairW[ 6 ] = pack;
}
vec3 hairMoved( vec3 at ) {
  vec3 world = ( modelMatrix * vec4( at, 1.0 ) ).xyz, begin = world;
  if ( hairMove.y > 0.0 ) {
    vec3 r = world - hairHead, u = hairMove.y * ( hairShift + cross( hairTurn, r ) ), out_ = normalize( r );
    world += u - out_ * min( 0.0, dot( u, out_ ) );
  }
  if ( hairMove.x >= 0.0 ) for ( int pass = 0; pass < 2; pass ++ ) {
    vec4 w = vec4( world, 1.0 );
    vec3 q = ( hairBack[ 0 ] * w ).xyz;
    for ( int k = 0; k < 2; k ++ ) {
      hairCarry( q );
      q = vec3( 0.0 );
      for ( int i = 0; i < 7; i ++ ) if ( hairW[ i ] > 0.0 ) q += hairW[ i ] * ( hairBack[ i ] * w ).xyz;
    }
    vec3 uv = ( q - hairOrigin ) * hairScale;
    if ( any( lessThan( uv, vec3( 0.0 ) ) ) || any( greaterThan( uv, vec3( 1.0 ) ) ) ) break;
    vec4 here = textureLod( hairField, uv, 0.0 );
    float push = hairMove.x - here.w;
    if ( push <= 0.0 ) break;
    vec3 away = vec3( 0.0 );
    for ( int i = 0; i < 7; i ++ ) if ( hairW[ i ] > 0.0 ) away += hairW[ i ] * ( here.xyz * mat3( hairBack[ i ] ) );
    world += normalize( away ) * push * hairSize;
  }
  vec3 shift = world - begin;
  return at + shift * mat3( modelMatrix ) / dot( modelMatrix[ 0 ].xyz, modelMatrix[ 0 ].xyz );
}
`;

// How the hair of the crown sways: cycles per second and the share of a swing
// that is lost in one cycle over two pi.
const springs = { straight: [2.3, .34], wavy: [2.6, .34], curly: [3, .3], coily: [3.6, .28], tail: [3.4, .5], braid: [3.4, .5] };

export function hairMotion(surface, structure = 'straight', stiff = 1) {
  const [cycles, damping] = springs[structure] ?? springs.straight, omega = 2 * PI * cycles * stiff;
  const unit = new Matrix4(), { grid: { origin, size, cell }, limits, neck } = surface;
  // Node i of the field lies in the middle of texel i.
  const scale = size.map(n => 1 / (n * cell));
  const shift = new Vector3(), turn = new Vector3(), head = new Vector3();
  const uniforms = {
    hairField: { get value() { return surface.texture; } },
    hairBack: { value: Array.from({ length: 7 }, (_, k) => surface.frames[k]?.back ?? unit) },
    hairOrigin: { value: new Vector3(origin.x - .5 * cell, origin.y - .5 * cell, origin.z - .5 * cell) },
    hairScale: { value: new Vector3(...scale) },
    hairNeck: { value: new Vector3(neck.x, neck.z, limits.back) },
    hairLimits: { value: new Vector4(limits.neck, limits.shoulder, limits.high, limits.middle) },
    hairHead: { value: head }, hairShift: { value: shift }, hairTurn: { value: turn }, hairSize: { value: 1 },
  };

  // The lag of the hair behind the head, as a shift and a turn about its
  // centre. It answers to changes of speed, not to where the head is.
  const last = { at: new Vector3(), q: new Quaternion(), v: new Vector3(), w: new Vector3(), known: 0 };
  const speed = new Vector3(), spin = new Vector3(), q = new Quaternion(), rates = [new Vector3(), new Vector3()];
  function rest() {
    last.known = 0;
    for (const a of [shift, turn, ...rates]) a.set(0, 0, 0);
  }
  function sway(centre, orientation, size, dt) {
    head.copy(centre);
    uniforms.hairSize.value = size;
    if (!(dt > 0)) return rest();
    speed.subVectors(centre, last.at).divideScalar(dt);
    q.copy(last.q).conjugate().premultiply(orientation);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    spin.set(q.x, q.y, q.z).multiplyScalar(2 / dt);
    // A cut has no speed.
    const jump = speed.length() > 6 * size || spin.length() > 20;
    if (last.known > 1 && !jump) {
      const n = ceil(dt / .009 - 1e-6), h = dt / n;
      for (const [x, v, now, before] of [[shift, rates[0], speed, last.v], [turn, rates[1], spin, last.w]]) {
        // The change of speed arrives over the step.
        const kick = before.sub(now).divideScalar(n);
        for (let k = 0; k < n; k++) {
          v.add(kick).addScaledVector(x, -omega * omega * h).multiplyScalar(exp(-2 * damping * omega * h));
          x.addScaledVector(v, h);
        }
      }
      shift.clampLength(0, .035 * size);
      turn.clampLength(0, .4);
    }
    if (jump) rest();
    last.v.copy(speed);
    last.w.copy(spin);
    if (jump) { last.v.set(0, 0, 0); last.w.set(0, 0, 0); }
    last.at.copy(centre);
    last.q.copy(orientation);
    last.known = min(2, last.known + 1);
  }

  const r = new Vector3(), u = new Vector3(), at = [0, 0, 0], field = [0, 0, 0, 1], away = [0, 0, 0];
  function displace(p, room, share) {
    if (share > 0) {
      r.subVectors(p, head);
      u.copy(turn).cross(r).add(shift).multiplyScalar(share);
      r.normalize();
      p.add(u.addScaledVector(r, -min(0, u.dot(r))));
    }
    if (room >= 0) for (let pass = 0; pass < 2; pass++) {
      surface.toRest(p.x, p.y, p.z, at);
      surface.sample(at[0], at[1], at[2], field);
      const push = room - field[3];
      if (push <= 0) break;
      surface.turn(field[0], field[1], field[2], away);
      const amount = push * uniforms.hairSize.value;
      p.x += away[0] * amount; p.y += away[1] * amount; p.z += away[2] * amount;
    }
    return p;
  }

  // Puts a mesh on the springs and the surface, with `move` as its
  // `hairMove` attribute, until the returned function is called.
  function attach(mesh) {
    const { material } = mesh, base = mesh.isSkinnedMesh ? SkinnedMesh.prototype : Mesh.prototype, toLocal = new Matrix4();
    mesh.getVertexPosition = (i, target) => {
      const { hairMove } = mesh.geometry.attributes;
      base.getVertexPosition.call(mesh, i, target);
      if (!hairMove) return target;
      return displace(target.applyMatrix4(mesh.matrixWorld), hairMove.getX(i), hairMove.getY(i)).applyMatrix4(toLocal.copy(mesh.matrixWorld).invert());
    };
    if (material.userData.hair) {
      material.userData.hair.motion = uniforms;
      material.needsUpdate = true;
    }
    return () => {
      delete mesh.getVertexPosition;
      if (material.userData.hair) delete material.userData.hair.motion;
      material.needsUpdate = true;
    };
  }
  return { uniforms, sway, rest, displace, attach };
}
