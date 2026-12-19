"""Small surface contours in joint-relative coordinates, in reference mm.

Only the skin moves. Markers, stature and measured segment lengths are fixed.
The same field is baked into the rest shape and modulated by identity keys.
"""
import numpy as np

from .source import smooth


def bump(x, width):
    return np.exp(-(x/width)**2)


def relief(source, rest):
    ids = source.body
    scale = source.height/1745
    skin = rest[ids]/scale
    x, front, z = abs(skin[:, 0]), -skin[:, 1], skin[:, 2]
    mirrored = np.stack([x, front, z], axis=1)
    upper = np.zeros_like(z)
    lower = np.zeros_like(z)
    for side, sign in (('l', 1), ('r', -1)):
        def joint(name):
            info = source.rig[name+'_'+side]['head']
            return source.joint(rest, info)*[sign, -1, 1]/scale

        shoulder, elbow, wrist = map(joint, ('upperarm', 'lowerarm', 'hand'))
        knee, ankle = map(joint, ('calf', 'foot'))
        same = skin[:, 0]*sign > 0

        def segment(start, end):
            axis = end-start
            length = np.linalg.norm(axis)
            along = (mirrored-start) @ axis/length
            delta = mirrored-start-np.outer(along, axis/length)
            return along/length, delta[:, 1], np.linalg.norm(delta, axis=1)

        # The collarbone rises towards the acromion. Keep the low front
        # chest clear, and model the spine and blade on the back only.
        out = x/shoulder[0]
        collar = z-shoulder[2]+20-28*out
        ridge = (2.6*bump(collar, 14)-1.4*bump(collar-20, 17))*bump(out-.52, .43)
        back = (2.8*bump(x-35, 29)-1.9*bump(x, 17))*bump(z-1240, 159)
        blade = x-91-.24*(z-1310)
        back += (3*bump(blade, 34)-1.4*bump(blade+36, 16))*bump(z-1320, 83)
        ribs = (2.4*bump(z-1210+.62*x, 22)-1.6*bump(z-1179+.62*x, 23))*bump(x-89, 49)
        trunk = (ridge+ribs)*smooth(34, 72, front)+back*smooth(-27, -60, front)
        trunk *= smooth(1470, 1430, z)*smooth(1000, 1070, z)
        upper += same*trunk

        # Deltoid insertion, biceps belly and triceps. The crease is
        # strongest at the front and fades towards the axilla.
        t, f, r = segment(shoulder, elbow)
        cap = 3.8*bump(t-.18, .19)-2.4*bump(t-.39, .075)
        belly = 4.2*bump(t-.60, .186)*bump(f-43, 26)+3.6*bump(t-.54, .23)*bump(f+45, 28)
        strip = smooth(shoulder[0]-12, shoulder[0]+37, x)*smooth(90, 55, r)
        upper += same*strip*(cap+belly)
        t, f, r = segment(elbow, wrist)
        forearm = (3.4*bump(t-.25, .20)*bump(f-17, 24)-1.6*bump(t-.08, .08)*bump(f-26, 22))
        tip = 3.6*bump(t, .088)*bump(f+32, 24)
        upper += same*(forearm+tip)*smooth(69, 43, r)

        # Patella, tendon and twin hollows beside the Achilles tendon.
        dx, depth, dz = (mirrored-knee).T
        patella = 4.3*bump(dx, 29)*bump(dz-6, 32)-1.7*bump(abs(dx)-32, 13)*bump(dz, 40)
        tendon = 2.3*bump(dx, 14)*bump(dz+42, 29)
        lower += same*(patella+tendon)*smooth(12, 40, depth)
        dx, depth, dz = (mirrored-ankle).T
        heel = 2.5*bump(dx, 11)-2*bump(abs(dx)-17, 9)
        lower += same*heel*bump(dz-69, 75)*smooth(0, -23, depth)*smooth(-20, 15, dz)

    # Area-weighted vertex normals computed before any displacement.
    triangles = np.array([(face[0], a, b) for face in source.faces for a, b in zip(face[1:], face[2:])])
    a, b, c = skin[triangles].transpose(1, 0, 2)
    normals = np.zeros_like(skin)
    np.add.at(normals, triangles.ravel(), np.repeat(np.cross(b-a, c-a), 3, axis=0))
    normals /= np.linalg.norm(normals, axis=1, keepdims=True).clip(1e-8)
    return [normals*(field*scale)[:, None] for field in (upper, lower)]


def round_achilles(source, rest):
    """Round the sharp back edge of each ankle before shaping the tendon."""
    skin = rest[source.body]
    strength = np.zeros(len(skin))
    for side in ('l', 'r'):
        centre = source.joint(rest, source.rig['foot_'+side]['head'])
        dx, back, dz = ((skin-centre)/(source.height/1745)).T
        patch = smooth(35, 18, abs(dx))*smooth(17, 39, back)
        strength += patch*smooth(-47, -6, dz)*smooth(157, 74, dz)
    # Relax only horizontal coordinates to keep the heel height fixed.
    i, j = np.concatenate((source.edges, source.edges[:, ::-1])).T
    active = strength[i] > 0
    i, j = i[active], j[active]
    degree = np.bincount(i, minlength=len(skin)).clip(1)
    for _ in range(2):
        delta = np.zeros_like(skin[:, :2])
        np.add.at(delta, i, skin[j, :2]-skin[i, :2])
        skin[:, :2] += delta*(.65*strength/degree)[:, None]
    rest[source.body] = skin


def apply(source, rest, targets):
    round_achilles(source, rest)
    ids = source.body
    upper, lower = relief(source, rest)
    total = upper+lower
    rest[ids] += .72*total
    for name, amount in {'muscle_upper': .46*upper, 'muscle_lower': .46*lower,
                         'muscle': .24*total, 'body_fat_soft': -.33*total}.items():
        if name in targets:
            targets[name][ids] += amount

    # Keep the inner arm clear of the trunk when build targets add bulk
    # to both sides of the fold. Preserve the stature target and all
    # marker offsets. Blend back to the full target over the outer arm.
    x, front, z = (rest[ids]/(source.height/1745)).T
    lateral = abs(x)
    fold = smooth(100, 160, lateral)*smooth(320, 240, lateral)
    fold *= smooth(1390, 1320, z)*smooth(1170, 1260, z)*smooth(95, 40, abs(front))
    for name in ('weight', 'muscle', 'muscle_upper', 'shoulder_width', 'body_fat_soft'):
        if name in targets:
            targets[name][ids] *= 1-.5*fold[:, None]
