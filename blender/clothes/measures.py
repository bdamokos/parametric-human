"""The measures a tailor would take, from the bare figure standing, and where
its arms are when it is dressed."""
from types import SimpleNamespace

import numpy as np
from scipy.spatial import ConvexHull

from figure import ARM, HAND
from mesh import unit

ACROSS = np.array([1., 0, 0])
UP = np.array([0, 1., 0])


def section(points, triangles, origin, normal):
    """Where a plane cuts the sides of the triangles."""
    height = (points-origin) @ normal
    out = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        i, j = triangles[:, a], triangles[:, b]
        cut = (height[i] > 0) != (height[j] > 0)
        i, j = i[cut], j[cut]
        share = height[i]/(height[i]-height[j])
        out.append(points[i]+share[:, None]*(points[j]-points[i]))
    return np.concatenate(out)


def tape(points):
    """Length of a tape round points in a plane, and the points it touches."""
    hull = ConvexHull(points)
    return hull.area, points[hull.vertices]


def measure(figure):
    skin, triangles = figure.skin('stand'), figure.triangles
    joint = lambda name: figure.joint(name, 'stand')
    arm = figure.owned_by(ARM+HAND)
    head = np.isin(figure.owner, ['head', 'jaw'])
    trunk = triangles[~(arm | head)[triangles].any(1)]
    shoulder, elbow, wrist = joint('upperarm_l'), joint('lowerarm_l'), joint('hand_l')
    m = SimpleNamespace(shoulder_x=shoulder[0])
    # The left arm as the figure is dressed, 45 degrees to the side.
    m.shoulder, m.elbow, m.wrist = (figure.joint(name, 'rest') for name in ('upperarm_l', 'lowerarm_l', 'hand_l'))

    # Outline of the trunk by height: half its width, front and back.
    m.heights = np.arange(.70, shoulder[1]-.03, .01)
    girths, rings = zip(*(tape(section(skin, trunk, np.array([0, y, 0]), UP)[:, [0, 2]]) for y in m.heights))
    girths = np.array(girths)
    m.side = np.array([ring[:, 0].max() for ring in rings])
    m.front = np.array([ring[:, 1].max() for ring in rings])
    m.back = np.array([ring[:, 1].min() for ring in rings])
    at_chest = (m.heights > shoulder[1]-.17) & (m.heights < shoulder[1]-.09)
    at_waist = (m.heights > 1.0) & (m.heights < 1.25)
    at_hips = m.heights < 1.0
    m.chest = girths[at_chest].max()
    m.waist = girths[at_waist].min()
    m.waist_height = m.heights[at_waist][girths[at_waist].argmin()]
    m.hips = girths[at_hips].max()
    # The bottom of the armhole, and the hem below the seat.
    m.armpit_height = shoulder[1]-.092
    m.hem_height = joint('pelvis')[1]-.092

    _neck(m, skin, triangles, trunk, arm, joint)

    near = skin[(abs(skin[:, 0]-shoulder[0]) < .012) & (abs(skin[:, 2]-shoulder[2]) < .03)]
    m.shoulder_tip = near[near[:, 1].argmax()]
    m.arm_length = np.linalg.norm(m.shoulder_tip-elbow)+np.linalg.norm(elbow-wrist)
    along = unit(wrist-elbow)
    ring = section(skin, triangles[arm[triangles].all(1)], wrist-.015*along, along)
    ring = ring[np.linalg.norm(ring-(wrist-.015*along), axis=1) < .1]
    one = unit(np.cross(along, [0, 0, 1.]))
    m.wrist_girth = tape(np.stack([ring @ one, ring @ np.cross(along, one)], 1))[0]
    return m


def _neck(m, skin, triangles, trunk, arm, joint):
    """The base of the neck: a tilted ring from the nape to the pit between the
    collarbones."""
    middle = (abs(skin[:, 0]) < .01) & ~arm
    depth = joint('neck_01')[2]
    behind = skin[middle & (skin[:, 2] < depth)]
    behind = behind[abs(behind[:, 1]-(joint('neck_01')[1]+.012)) < .012]
    nape = behind[behind[:, 2].argmin()]
    before = skin[middle & (skin[:, 2] > depth+.02)]
    before = before[abs(before[:, 1]-(joint('clavicle_l')[1]+.012)) < .008]
    pit = before[before[:, 2].argmax()]
    m.nape = nape
    m.neck = (nape+pit)/2
    normal = np.cross(pit-nape, ACROSS)
    normal /= np.linalg.norm(normal)
    normal *= np.sign(normal[1])
    m.neck_up = normal
    m.neck_forward = (pit-nape)/np.linalg.norm(pit-nape)

    ring = section(skin, triangles[~arm[triangles].any(1)], m.neck, normal)
    ring = ring[np.linalg.norm(ring-m.neck, axis=1) < .13]
    flat = np.stack([ring[:, 0], (ring-m.neck) @ m.neck_forward], 1)
    m.neck_base, touched = tape(flat[abs(flat[:, 0]) < .095])
    # Higher up, where a collar closes.
    above = m.neck+.045*normal
    ring = section(skin, trunk, above, normal)
    ring = ring[np.linalg.norm(ring-above, axis=1) < .12]
    m.neck_narrow = tape(np.stack([ring[:, 0], ring @ m.neck_forward], 1))[0]
    # A collar sits between the two.
    share = (.4*m.neck_base+.6*m.neck_narrow)/m.neck_base
    m.neck_girth = m.neck_base*share
    m.neck_half_width = touched[:, 0].max()*share
    m.neck_half_depth = np.linalg.norm(pit-nape)/2
