// What the graphics card does to the hair of a moving figure, and the same in
// JavaScript for tools that read vertices. Hair on the head sways on two
// springs, and hair that hangs lies on the surface below it.
import { Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3 } from 'three';

const { min, max, exp, PI, ceil } = Math;
const ramp = (x, lo, hi) => {
  const u = min(1, max(0, (x - lo) / (hi - lo)));
  return u * u * (3 - 2 * u);
};

// Each vertex carries `hairMove`: how far it stays off the surface in metres,
// below 0 where it never comes near, its share of the sway, and how high the
// middle of its lock lies. `hairCore` is that middle.
// Strands and their backing turn over each other as a head turns. The backing of
// hair that hangs is drawn as if it lay this much deeper, in metres, so that it
// stays behind them without sinking into the surface `room` below it.
const deepest = .006, share = .7;
export const backingDepth = room => room < 0 ? deepest : min(deepest, share * room);
// `hairNear`: How far a point of the world is from the surface, and the way out of it.
// `sunk`: Over a ridge the lock rests on its middle.
// `deep`: A side of the lock that has turned into the body lies down beside it.
export const motionShader = `
attribute vec3 hairMove;
#ifdef USE_SKINNING
  attribute vec3 hairCore;
#endif
uniform highp sampler3D hairField, hairCarriers[ 2 ];
uniform mat4 hairBack[ 8 ], hairSkull;
uniform vec3 hairOrigin, hairScale, hairWideOrigin, hairWideScale, hairHead, hairShift, hairTurn;
uniform float hairSize, hairLoose;
uniform int hairRounds;
float hairW[ 8 ];
void hairCarry( vec3 p ) {
  vec3 uv = ( p - hairWideOrigin ) * hairWideScale;
  vec4 a = textureLod( hairCarriers[ 0 ], uv, 0.0 ), b = textureLod( hairCarriers[ 1 ], uv, 0.0 );
  hairW[ 0 ] = a.x; hairW[ 1 ] = a.y; hairW[ 2 ] = a.z; hairW[ 3 ] = a.w;
  hairW[ 4 ] = b.x; hairW[ 5 ] = b.y; hairW[ 6 ] = b.z; hairW[ 7 ] = b.w;
}
float hairNear( vec3 world, out vec3 away ) {
  vec4 w = vec4( world, 1.0 );
  vec3 q = ( hairBack[ 7 ] * w ).xyz;
  for ( int k = 0; k < hairRounds; k ++ ) {
    hairCarry( q );
    q = vec3( 0.0 );
    for ( int i = 0; i < 8; i ++ ) if ( hairW[ i ] > 0.0 ) q += hairW[ i ] * ( hairBack[ i ] * w ).xyz;
  }
  vec3 uv = ( q - hairOrigin ) * hairScale;
  away = vec3( 0.0 );
  if ( any( lessThan( uv, vec3( 0.0 ) ) ) || any( greaterThan( uv, vec3( 1.0 ) ) ) ) return 1.0;
  vec4 here = textureLod( hairField, uv, 0.0 );
  for ( int i = 0; i < 8; i ++ ) if ( hairW[ i ] > 0.0 ) away += hairW[ i ] * ( here.xyz * mat3( hairBack[ i ] ) );
  away = normalize( away );
  return here.w;
}
float hairSink() { return hairSize * ( hairMove.x < 0.0 ? ${ deepest } : min( ${ deepest }, ${ share } * hairMove.x ) ); }
vec3 hairMoved( vec3 at, vec3 middle ) {
  vec3 world = ( modelMatrix * vec4( at, 1.0 ) ).xyz, begin = world, away;
  if ( hairMove.y > 0.0 ) {
    vec3 r = world - hairHead, u = hairMove.y * ( hairShift + cross( hairTurn, r ) ), out_ = normalize( r );
    world += u - out_ * min( 0.0, dot( u, out_ ) );
  }
  if ( hairMove.x >= 0.0 ) {
    vec3 heart = ( modelMatrix * vec4( middle, 1.0 ) ).xyz, up;
    if ( middle != at ) {
      float sunk = hairMove.z - hairNear( heart, up );
      if ( sunk > 0.0 ) {
        world += up * sunk * hairSize;
        heart += up * sunk * hairSize;
      }
    }
    float push = hairMove.x - hairNear( world, away ), deep = 0.0;
    if ( push > .008 && middle != at ) {
      deep = smoothstep( .008, .024, push );
      if ( hairNear( heart, up ) < 1.0 ) world -= up * deep * min( 0.0, dot( world - heart, up ) );
      push = hairMove.x - hairNear( world, away );
    }
    for ( int pass = 0; pass < 3; pass ++ ) {
      if ( push < 0.0 ) push *= deep;
      world += away * push * hairSize;
      if ( push == 0.0 || pass == 2 ) break;
      push = hairMove.x - hairNear( world, away );
    }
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
  const unit = new Matrix4(), { grid: { origin, size, cell }, wide } = surface;
  // Node i of the field lies in the middle of texel i.
  const scale = ({ size, cell }) => new Vector3(...size.map(n => 1 / (n * cell))), corner = ({ cell }) => origin.clone().subScalar(.5 * cell);
  const shift = new Vector3(), turn = new Vector3(), head = new Vector3();
  const uniforms = {
    hairField: { get value() { return surface.texture; } },
    hairBack: { value: Array.from({ length: 8 }, (_, k) => surface.frames[k]?.back ?? unit) },
    // Back to where the head was when the hair was cut.
    hairSkull: { value: surface.frames.find(frame => frame.bone?.name === 'head')?.back ?? unit },
    hairCarriers: { get value() { return surface.carriers; } },
    hairOrigin: { value: corner({ cell }) }, hairScale: { value: scale({ size, cell }) },
    hairWideOrigin: { value: corner(wide) }, hairWideScale: { value: scale(wide) },
    hairHead: { value: head }, hairShift: { value: shift }, hairTurn: { value: turn }, hairSize: { value: 1 }, hairLoose: { value: +!/tail|braid/.test(structure) }, hairRounds: { value: surface.rounds },
  };

  // The lag of the hair behind the head, as a shift and a turn about its
  // centre. It answers to changes of speed, not to where the head is.
  const last = { at: new Vector3(), q: new Quaternion(), v: new Vector3(), w: new Vector3(), known: 0 };
  const speed = new Vector3(), spin = new Vector3(), q = new Quaternion(), rates = [new Vector3(), new Vector3()];
  function rest(lean) {
    last.known = 0;
    for (const a of [shift, turn, ...rates]) a.set(0, 0, 0);
    if (lean) shift.copy(lean);
  }
  // `lean`, when given, is where the wind holds the hair, as a shift in metres.
  function sway(centre, orientation, size, dt, lean) {
    head.copy(centre);
    uniforms.hairSize.value = size;
    if (!(dt > 0)) return rest(lean);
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
          v.add(kick).addScaledVector(x, -omega * omega * h);
          if (lean && x === shift) v.addScaledVector(lean, omega * omega * h);
          v.multiplyScalar(exp(-2 * damping * omega * h));
          x.addScaledVector(v, h);
        }
      }
      shift.clampLength(0, .035 * size);
      turn.clampLength(0, .4);
    }
    if (jump) rest(lean);
    last.v.copy(speed);
    last.w.copy(spin);
    if (jump) { last.v.set(0, 0, 0); last.w.set(0, 0, 0); }
    last.at.copy(centre);
    last.q.copy(orientation);
    last.known = min(2, last.known + 1);
  }

  const r = new Vector3(), u = new Vector3(), at = [0, 0, 0], field = [0, 0, 0, 1], away = [0, 0, 0], up = [0, 0, 0];
  function near(p, out) {
    surface.toRest(p.x, p.y, p.z, at);
    surface.sample(at[0], at[1], at[2], field);
    if (field[3] < 1) surface.turn(field[0], field[1], field[2], out);
    else out.fill(0);
    return field[3];
  }
  function displace(p, [room, share, level], middle) {
    if (share > 0) {
      r.subVectors(p, head);
      u.copy(turn).cross(r).add(shift).multiplyScalar(share);
      r.normalize();
      p.add(u.addScaledVector(r, -min(0, u.dot(r))));
    }
    if (room >= 0) {
      let deep = 0;
      if (middle) {
        const sunk = level - near(middle, up);
        if (sunk > 0) for (const q of [p, middle]) {
          q.x += up[0] * sunk * uniforms.hairSize.value; q.y += up[1] * sunk * uniforms.hairSize.value; q.z += up[2] * sunk * uniforms.hairSize.value;
        }
      }
      let push = room - near(p, away);
      if (push > .008 && middle) {
        deep = ramp(push, .008, .024);
        if (near(middle, up) < 1) {
          const inside = min(0, (p.x - middle.x) * up[0] + (p.y - middle.y) * up[1] + (p.z - middle.z) * up[2]);
          p.x -= up[0] * deep * inside; p.y -= up[1] * deep * inside; p.z -= up[2] * deep * inside;
        }
        push = room - near(p, away);
      }
      for (let pass = 0; pass < 3; pass++) {
        if (push < 0) push *= deep;
        const amount = push * uniforms.hairSize.value;
        p.x += away[0] * amount; p.y += away[1] * amount; p.z += away[2] * amount;
        if (!push || pass === 2) break;
        push = room - near(p, away);
      }
    }
    return p;
  }

  // Puts a mesh on the springs and the surface, with `move` as its
  // `hairMove` attribute, until the returned function is called.
  function attach(mesh) {
    const { material } = mesh, base = mesh.isSkinnedMesh ? SkinnedMesh.prototype : Mesh.prototype, toLocal = new Matrix4(), styled = new Vector3(), middle = new Vector3();
    mesh.getVertexPosition = (i, target) => {
      const { hairMove, hairCore } = mesh.geometry.attributes;
      base.getVertexPosition.call(mesh, i, target);
      if (!hairMove) return target;
      // The middle of a lock that a chain carries as a whole.
      const chained = hairCore && !middle.fromBufferAttribute(hairCore, i).equals(styled.fromBufferAttribute(mesh.geometry.attributes.position, i));
      if (chained) mesh.applyBoneTransform(i, middle).applyMatrix4(mesh.matrixWorld);
      return displace(target.applyMatrix4(mesh.matrixWorld), [hairMove.getX(i), hairMove.getY(i), hairMove.getZ(i)], chained ? middle : null).applyMatrix4(toLocal.copy(mesh.matrixWorld).invert());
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
