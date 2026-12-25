"""The fine hair of an infant: a down painted on the scalp, with loose wisps over it.

Everything is drawn here from the shape of the head. The wisps are a mesh of
their own, so a cap can take their place. Lengths are real metres and `k` takes
them to the working size.
"""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .. import mesh
from ..child.cloth import lerp, noise, unit
from ..source import smooth

MATERIAL, COLOUR = 'Hair_baby', (.20, .12, .07)
MIDDLE = .053                   # depth of the middle of the head behind the eyes
WHORL = unit([.12, .50, .86])   # the hair grows away from here
FRONT = unit([0, -.25, 1.])     # the longest wisps stand here
# Directions tried over the head, points along a wisp and half its width.
LEVELS = {'LOD0_hair': (2600, 4, .00026), 'LOD1_hair': (560, 2, .00060)}


def cover(source, points):
    """How thick the hair grows at these points, from 0 to 1: high on the forehead,
    close above the ears and down to the nape."""
    k, eye = 1/source.shrink, source.marker(source.rest, 'joint-l-eye')
    q = (points-[0, eye[1]+MIDDLE*k, eye[2]])/k
    behind = .5+.5*q[:, 1]/np.hypot(q[:, 0], q[:, 1]).clip(1e-6)
    line = lerp(.046, -.022, smooth(.22, .66, behind))
    return smooth(-.003, .017, q[:, 2]-line+.003*noise(q, 11, .030))


def wisps(source, rest):
    """Both levels of detail, on the head."""
    k = 1/source.shrink
    eye = source.marker(source.rest, 'joint-l-eye')
    centre = np.array([0, eye[1]+MIDDLE*k, eye[2]+.020*k])
    ears = np.isin(source.body, source.groups['ears'])
    tree = BVHTree.FromPolygons([Vector(p) for p in rest[source.body]], [f for f in source.faces if not ears[f].any()])
    mat = mesh.material(MATERIAL, COLOUR, .62)
    mat.use_backface_culling = False
    objects = []
    for name, (tries, steps, half) in LEVELS.items():
        points, faces = [], []
        for spine, out in strands(source, tree, centre, tries, steps, k):
            along = np.gradient(spine, axis=0)
            side = np.cross(out, along)
            side /= np.linalg.norm(side, axis=1, keepdims=True).clip(1e-12)
            wide = half*k*(1-np.linspace(0, 1, steps+1))[:, None]**.6
            first = len(points)
            points += [p for pair in zip((spine-side*wide)[:-1], (spine+side*wide)[:-1]) for p in pair]
            points.append(spine[-1])
            faces += [[i+1, i, i+2, i+3] for i in range(first, first+2*steps-2, 2)]
            faces.append([first+2*steps-1, first+2*steps-2, first+2*steps])
        obj = mesh.create(name, np.array(points), faces)
        obj.data.materials.append(mat)
        obj.vertex_groups.new(name='head').add(list(range(len(points))), 1, 'REPLACE')
        objects.append(obj)
    return objects


def strands(source, tree, centre, tries, steps, k):
    """Each wisp as its points and the way out of the skin at each of them."""
    rng = np.random.default_rng(47)
    up = np.linspace(1, -.6, tries)
    turn = np.pi*(3-5**.5)*np.arange(tries)
    ways = np.column_stack((np.cos(turn)*np.sqrt(1-up*up), np.sin(turn)*np.sqrt(1-up*up), up))+rng.normal(0, .02, (tries, 3))
    for way in ways:
        way = unit(way)
        chance, long, tall, stray, bend = rng.random(5)
        root = tree.ray_cast(Vector(centre), Vector(way))[0]
        if root is None or cover(source, np.array([root]))[0] < .08+.9*chance:
            continue
        top = smooth(.55, .95, way @ FRONT)
        length = lerp(.010, .021, top)*lerp(.65, 1.3, long)*k
        rise = lerp(.0007, .0042, top*tall)*k
        # Away from the whorl with a slight swirl, and never quite side by side.
        flow = way*(way @ WHORL)-WHORL
        flow = unit(flow+1e-6)
        flow = unit(flow+(.40+1.1*(stray-.5))*np.cross(way, flow))
        spine, out = [], []
        for t in np.linspace(0, 1, steps+1):
            point, normal, _, far = tree.ray_cast(Vector(centre), Vector(way))
            if point is None:
                break
            point, normal = np.array(point), np.array(normal)
            normal *= np.sign(normal @ way)
            spine.append(point+normal*(-.0003*k+(rise+.0006*k)*t**.7))
            out.append(normal)
            flow = unit(flow+.5*(bend-.5)*np.cross(way, flow))
            way = unit(way+flow*length/(steps*far))
            flow = unit(flow-way*(flow @ way))
        if len(spine) == steps+1:
            yield np.array(spine), np.array(out)
