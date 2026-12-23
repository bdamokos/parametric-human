"""Turned, bent and lofted parts in plain Python. Millimetres, +X left, −Y forwards, Z up.

A Model holds parts, a part holds closed pieces by finish. A piece finds its
outward side from its signed volume.
"""
from math import acos, atan2, cos, dist, pi, radians, sin, sqrt, tan, tau

from .finishes import FINISHES, soft

SIDES = (1, 'left'), (-1, 'right')


def add(a, b):
    return a[0]+b[0], a[1]+b[1], a[2]+b[2]


def sub(a, b):
    return a[0]-b[0], a[1]-b[1], a[2]-b[2]


def mul(a, k):
    return a[0]*k, a[1]*k, a[2]*k


def dot(a, b):
    return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]


def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])


def unit(a):
    d = sqrt(dot(a, a))
    if d < 1e-10:
        raise ValueError(f"Zero length direction {a}")
    return mul(a, 1/d)


def between(a, b, t):
    return add(a, mul(sub(b, a), t))


def basis(normal):
    w = unit(normal)
    u = unit(cross((0, 0, 1) if abs(w[2]) < .8 else (0, 1, 0), w))
    return u, cross(w, u), w


def transform(centre, rot):
    a, b, c = map(radians, rot)
    ca, cb, cc = cos(a), cos(b), cos(c)
    sa, sb, sc = sin(a), sin(b), sin(c)

    def apply(x, y, z):
        y, z = ca*y - sa*z, sa*y + ca*z
        x, z = cb*x + sb*z, cb*z - sb*x
        return centre[0]+cc*x-sc*y, centre[1]+sc*x+cc*y, centre[2]+z

    return apply


def circle(n, power=2):
    """Sample a superellipse by ray angle, preserving its axial radii."""

    def sample(t):
        x, y = cos(t), sin(t)
        k = (abs(x)**power + abs(y)**power)**(-1/power)
        return x*k, y*k

    return tuple(sample(i*tau/n) for i in range(n))


def smooth_stations(stations, steps=3):
    """Hermite interpolation, keeping extrema and the specified contacts."""
    def tangents(axis):
        speeds = [(b[axis]-a[axis]) / (b[0]-a[0]) for a, b in zip(stations, stations[1:])]
        # Average in the interval of monotonicity only, flatten at local extrema.
        return [speeds[0], *(2*u*v/(u+v) if u*v > 0 else 0
                            for u, v in zip(speeds, speeds[1:])), speeds[-1]]

    slopes = list(zip(*(tangents(i) for i in range(len(stations[0])))))
    for i, (a, b) in enumerate(zip(stations, stations[1:])):
        span = b[0]-a[0]
        for j in range(steps):
            t = j / steps
            u = 1-t
            yield tuple(u*u*(1+2*t)*v + t*t*(1+2*u)*w + span*t*u*(u*m-t*n)
                        for v, w, m, n in zip(a, b, slopes[i], slopes[i+1]))
    yield stations[-1]


def fillets(points, radius, steps, closed):
    """Tangent circular arcs with an independent corner radius limit."""
    pts = list(points)
    out = [] if closed else [pts[0]]
    for i in range(0 if closed else 1, len(pts) if closed else len(pts)-1):
        a, b, c = pts[i-1], pts[i], pts[(i+1) % len(pts)]
        back, front = unit(sub(a, b)), unit(sub(c, b))
        angle = acos(min(1., max(-1., dot(back, front))))
        if angle > pi-1e-5 or radius <= 0:
            out.append(b)
            continue
        run = min(radius/tan(angle/2), .49*dist(a, b), .49*dist(c, b))
        r = run*tan(angle/2)
        centre = add(b, mul(unit(add(back, front)), r/sin(angle/2)))
        start = sub(add(b, mul(back, run)), centre)
        for j in range(steps+1):
            t = (pi-angle)*j/steps
            out.append(add(centre, sub(mul(start, cos(t)), mul(back, r*sin(t)))))
    if not closed:
        out.append(pts[-1])
    return out


class Batch:
    """The pieces of one finish. Pieces share no vertices."""

    def __init__(self):
        self.verts = []
        self.faces = []
        self.smooth = []
        self.flat = []

    def append(self, verts, faces, smooth, flat):
        first = verts[0]
        volume = 0.
        for f in faces:
            x, y, z = sub(verts[f[0]], first)
            a, b, c = sub(verts[f[1]], first)
            for i in f[2:]:
                d, e, h = sub(verts[i], first)
                volume += x*(b*h-c*e) + y*(c*d-a*h) + z*(a*e-b*d)
                a, b, c = d, e, h
        offset = len(self.verts)
        self.verts.extend(verts)
        if volume < 0:
            faces = (f[::-1] for f in faces)
        before = len(self.faces)
        self.faces.extend(tuple(offset+i for i in f) for f in faces)
        self.smooth.extend([smooth]*(len(self.faces)-before))
        self.flat.extend([flat]*(len(self.faces)-before))

    def extend(self, other):
        start = len(self.verts)
        self.verts.extend(other.verts)
        self.faces.extend(tuple(start+i for i in f) for f in other.faces)
        self.smooth.extend(other.smooth)
        self.flat.extend(other.flat)


class Model:
    """Named parts. One with a pivot moves by itself; the others belong to their parent.

    `rake` leans the Y axis that a part turns about back, as run over rise.
    """

    def __init__(self):
        self.parts = {}

    def part(self, name, pivot=None, parent='frame', rake=0):
        if name in self.parts:
            raise ValueError(f'Duplicate part {name}')
        part = self.parts[name] = Part(name, pivot, None if name == 'frame' else parent, rake)
        return part

    def carrier(self, part):
        """The part that this one moves with: itself, or the nearest parent that moves."""
        while part.pivot is None and part.parent:
            part = self.parts[part.parent]
        return part


class Part:
    def __init__(self, name, pivot, parent, rake):
        self.name = name
        self.pivot = pivot
        self.parent = parent
        self.rake = rake
        self.batches = {}

    def mesh(self, mat, verts, faces, smooth=True, flat=None):
        """The sides of a `flat` shape stay flat up to its rounded edges. Padding, cloth and painted shells are not."""
        if mat not in FINISHES:
            raise KeyError(f'Unknown finish {mat} on {self.name}')
        verts = list(verts)
        self.batches.setdefault(mat, Batch()).append(verts, list(faces), smooth, not soft(mat) if flat is None else flat)

    def _skin(self, mat, sections, closed=False, smooth=True, flat=None):
        """Connect equal rings. One-point rings are true poles, never tiny holes."""
        verts, rows, faces = [], [], []
        for section in sections:
            start = len(verts)
            verts.extend(section)
            rows.append(list(range(start, len(verts))))
        for a, b in zip(rows, rows[1:] + (rows[:1] if closed else [])):
            if len(a) == len(b) == 1:
                continue
            if len(a) == 1:
                faces.extend((a[0], b[i], b[i-1]) for i in range(len(b)))
            elif len(b) == 1:
                faces.extend((a[i-1], a[i], b[0]) for i in range(len(a)))
            elif len(a) != len(b):
                raise ValueError(f'Inconsistent station sizes in {self.name}')
            else:
                faces.extend((a[i-1], a[i], b[i], b[i-1]) for i in range(len(a)))
        if not closed:
            if len(rows[0]) > 1:
                faces.append(rows[0][::-1])
            if len(rows[-1]) > 1:
                faces.append(rows[-1])
        self.mesh(mat, verts, faces, smooth, flat)

    def oval(self, mat, centre, radii, n=32, rings=16, rot=(0, 0, 0)):
        to_world = transform(centre, rot)
        rx, ry, rz = radii
        rows = [[to_world(0, 0, -rz)]]
        for j in range(1, rings):
            a = pi*(j/rings-.5)
            rows.append([to_world(rx*x*cos(a), ry*y*cos(a), rz*sin(a))
                         for x, y in circle(n)])
        rows.append([to_world(0, 0, rz)])
        self._skin(mat, rows)

    def box(self, mat, centre, size, bevel=0, steps=4, rot=(0, 0, 0)):
        """Constant-radius edge rolls with spherical corner patches."""
        to_world = transform(centre, rot)
        hx, hy, hz = mul(size, .5)
        r = min(bevel, min(hx, hy, hz)*.999)
        corners = [(1, 1), (-1, 1), (-1, -1), (1, -1)]
        if r <= 0:
            self._skin(mat, [[to_world(x*hx, y*hy, z) for x, y in corners]
                             for z in (-hz, hz)], smooth=False)
            return
        verts, faces, rows = [], [], []
        for sign in (-1, 1):
            for j in range(steps+1):
                k = steps-j if sign < 0 else j
                a = pi*k/(2*steps)
                z = sign*(hz-r+r*sin(a))
                row = []
                for i, (sx, sy) in enumerate(corners):
                    for t in range(steps+1):
                        if k == steps and t:
                            row.append(row[-1])
                            continue
                        b = pi*(i+t/steps)/2
                        row.append(len(verts))
                        verts.append(to_world(sx*(hx-r)+r*cos(a)*cos(b),
                                              sy*(hy-r)+r*cos(a)*sin(b), z))
                rows.append(row)
        for a, b in zip(rows, rows[1:]):
            for i in range(len(a)):
                faces.append(tuple(dict.fromkeys((a[i-1], a[i], b[i], b[i-1]))))
        faces.extend([tuple(dict.fromkeys(rows[0]))[::-1], tuple(dict.fromkeys(rows[-1]))])
        self.mesh(mat, verts, faces, flat=True)

    def lathe(self, mat, origin, axis, profile, n=48):
        u, v, w = basis(axis)
        rows = []
        for axial, radius in profile:
            c = add(origin, mul(w, axial))
            if radius == 0:
                rows.append([c])
            else:
                rows.append([add(c, add(mul(u, radius*x), mul(v, radius*y)))
                             for x, y in circle(n)])
        self._skin(mat, rows, closed=True)

    def rod(self, mat, a, b, r, n=24, bevel=0):
        length = dist(a, b)
        edge = min(bevel, .99*r, .49*length)
        if edge > 0:
            arc = [(edge*(1-cos(t*pi/6)), r-edge*(1-sin(t*pi/6))) for t in range(4)]
            profile = [(0, 0), *arc, *((length-z, d) for z, d in reversed(arc)), (length, 0)]
        else:
            profile = [(0, 0), (0, r), (length, r), (length, 0)]
        self.lathe(mat, a, sub(b, a), profile, n)

    def ring(self, mat, centre, axis, radius, r, n=64, sides=10):
        self.lathe(mat, centre, axis, [(x*r, radius+y*r) for x, y in circle(sides)], n)

    def tube(self, mat, points, r, n=12, closed=False):
        pts = list(points)
        if closed and dist(pts[0], pts[-1]) < 1e-7:
            pts.pop()
        dirs = [unit(sub(b, a)) for a, b in zip(pts, pts[1:] + (pts[:1] if closed else []))]
        tangents = [unit(add(dirs[i-1], dirs[i])) for i in range(1, len(dirs))]
        if closed:
            tangents.insert(0, unit(add(dirs[-1], dirs[0])))
        else:
            tangents = [dirs[0], *tangents, dirs[-1]]
        # Rotate a normal with the centreline. A closed path distributes its
        # holonomy evenly to avoid a single twisted seam on a bent handle.
        frame = [basis(tangents[0])[0]]
        for a, b in zip(tangents, tangents[1:] + (tangents[:1] if closed else [])):
            frame.append(unit(sub(frame[-1], mul(add(a, b), dot(frame[-1], b)/(1+dot(a, b))))))
        twist = 0
        if closed:
            twist = atan2(dot(cross(frame[-1], frame[0]), tangents[0]),
                          dot(frame[-1], frame[0]))/len(pts)
        rows = []
        for i, (c, a, u) in enumerate(zip(pts, tangents, frame)):
            v = cross(a, u)
            ca, sa = r*cos(twist*i), r*sin(twist*i)
            rows.append([add(c, add(mul(u, ca*x-sa*y), mul(v, sa*x+ca*y)))
                         for x, y in circle(n)])
        self._skin(mat, rows, closed)

    def bend(self, mat, points, r, fillet=15, n=16, steps=6, closed=False):
        self.tube(mat, fillets(points, fillet, steps, closed), r, n, closed)

    def loft(self, mat, sections, axis='z', power=3.5, n=48, flat=None):
        axes = {'x': (1, 2), 'y': (0, 2), 'z': (0, 1)}
        a, b = axes[axis]
        rows = []
        for x, y, z, width, depth, *exponent in sections:
            row = []
            for u, v in circle(n, exponent[0] if exponent else power):
                p = [x, y, z]
                p[a] += width*u
                p[b] += depth*v
                row.append(tuple(p))
            rows.append(row)
        self._skin(mat, rows, flat=flat)

    def bolt(self, centre, axis, r=5, mat='alloy'):
        """Flanged socket cap, chamfered lip and inset six-sided drive."""
        self.lathe(mat, centre, axis, [(a*r, b*r) for a, b in
                   [(-.1, 0), (-.1, 1.10), (.10, 1.10), (.14, .96), (.48, .96),
                    (.62, .83), (.66, .53), (.65, 0)]], n=16)
        self.lathe('dark_metal', centre, axis,
                   [(.645*r, 0), (.645*r, .49*r), (.67*r, .42*r), (.67*r, 0)], n=6)
