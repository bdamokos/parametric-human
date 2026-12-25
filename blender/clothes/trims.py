"""The hung cloth made ready to draw: the collar's soft roll, layers that clear
each other, rows of stitches, the pocket and the buttons."""
import numpy as np
import warp as wp
from matplotlib.tri import LinearTriInterpolator, Triangulation

from cloth import DEVICE, STIFF
from mesh import degree, distance, edges, half_edges, normals, smoothstep, sum_of_neighbours
from pattern import at_lengths, lengths

HALF = .00035          # of the thickness of the cloth
LINED = .0006          # how much higher a lined part lies
PROUD = .0004          # stitches above the cloth
STITCH, GAP, THREAD = .0050, .0018, .0009   # length, distance and width of a stitch
SEAM = .0010           # width of the shadow line where two panels meet
PATCH = .0016          # height of the pocket
CLOSED = .0014         # between the two layers of the front
EVEN = .012            # over which width it is made even
BESIDE = .08           # how far the cloth beside them follows


@wp.kernel
def closest(mesh: wp.uint64, x: wp.array(dtype=wp.vec3), reach: float, face: wp.array(dtype=int), place: wp.array(dtype=wp.vec2)):
    i = wp.tid()
    q = wp.mesh_query_point_no_sign(mesh, x[i], reach)
    face[i] = -1
    if q.result:
        face[i] = q.face
        place[i] = wp.vec2(q.u, q.v)


class Sheet:
    """The cloth as one layer without thickness, with its pattern."""

    def __init__(self, garment, points):
        self.garment = garment
        self.names = garment.names
        self.uv = garment.uv
        self.points = points.astype(float)
        self.triangles = garment.triangles.copy()
        self.pattern_triangles = garment.pattern_triangles.copy()
        self.panel = garment.panel_of[garment.pattern_triangles[:, 0]]
        self.lined = garment.stiffness > STIFF
        self._refresh()
        self._button_up()
        self._roll()
        self._refresh()
        self._lift([garment.upper], [garment.under], .0010, where=lambda places: abs(places[:, 0]) < .05)
        self._lift(['fall'], ['stand', 'back', 'frontL', 'frontR'], .0012)
        # A collar that is folded over shows the other side of its cloth.
        over = self.of('fall')
        self.triangles[over] = self.triangles[over][:, ::-1]
        self.pattern_triangles[over] = self.pattern_triangles[over][:, ::-1]
        # The end of the band goes on under the collar.
        self._lift(['stand'], ['fall'], -.0015, where=garment.end)

    def of(self, *names):
        """Triangles of these panels."""
        return np.isin(np.array(self.names)[self.panel], names)

    def at(self, panel, places):
        """Points and normals of the cloth at places on the pattern, not a
        number outside the panel."""
        if panel not in self._maps:
            here = self.of(panel)
            ids, corners = np.unique(self.pattern_triangles[here], return_inverse=True)
            sewn = np.zeros(len(ids), int)
            sewn[corners.ravel()] = self.triangles[here].ravel()
            self._maps[panel] = Triangulation(*self.uv[ids].T, corners.reshape(-1, 3)), sewn
        pattern, sewn = self._maps[panel]
        x, y = np.asarray(places, float).reshape(-1, 2).T
        between = lambda values: np.stack([LinearTriInterpolator(pattern, column)(x, y).filled(np.nan) for column in values[sewn].T], 1)
        out = between(self.normals)
        return between(self.points), out/np.linalg.norm(out, axis=1)[:, None]

    def _refresh(self):
        self.normals = normals(self.points, self.triangles)
        self._maps = {}

    def _roll(self):
        """A pressed edge is a soft roll: even it out along with its neighbours."""
        count, sides = len(self.points), edges(self.triangles)
        on_fold = np.zeros(count, bool)
        on_fold[self.garment.fold] = True
        # Of the points beside the fold only those count whose last edge in the
        # list, up or down in number, leads to it. The others stay as they hung.
        beside = np.zeros(count, bool)
        beside[sides[:, 0]] = on_fold[sides[:, 1]]
        beside[sides[:, 1]] |= on_fold[sides[:, 0]]
        beside &= ~on_fold
        along = sides[on_fold[sides].all(1)]
        middle = on_fold & (np.bincount(along.ravel(), minlength=count) > 1)
        for _ in range(6):
            mean = sum_of_neighbours(self.points, along)/degree(along, count)[:, None]
            self.points[middle] = .5*self.points[middle]+.5*mean[middle]
            mean = sum_of_neighbours(self.points, sides)/degree(sides, count)[:, None]
            self.points[beside] = .6*self.points[beside]+.4*mean[beside]

    def _button_up(self):
        """The simulation holds the front only at its buttons and leaves it open
        between them. Here both layers go half of the way to each other, all the
        way down, and the cloth beside them follows."""
        count, sides = len(self.points), edges(self.triangles)
        held, move = np.zeros(count, bool), np.zeros((count, 3))
        for panel, strip, other, place, above in self.garment.laps:
            here = self.of(panel)
            ids, first = np.unique(self.triangles[here], return_index=True)
            places = self.uv[self.pattern_triangles[here].ravel()[first]]
            ids, places = ids[strip(places)], places[strip(places)]
            middle = (self.points[ids]+self.at(other, place(places))[0])/2
            smooth, out = _surface(places, middle, self.normals[ids])
            move[ids] = smooth+above*CLOSED/2*out-self.points[ids]
            held[ids] = True
        known = held.astype(float)[:, None]
        far = distance(self.points, sides, np.where(held)[0], BESIDE)
        spread = move.copy()
        for _ in range(200):
            total = sum_of_neighbours(known, sides)
            spread = np.where(held[:, None], move, sum_of_neighbours(spread*known, sides)/np.maximum(total, 1))
            known = np.maximum(known, total > 0)
        self.points += spread*(1-smoothstep(far/BESIDE))[:, None]

    def _lift(self, upper, lower, gap, where=None):
        """Where two layers touch, the first one lies on the other, never in it,
        or under it when `gap` is below 0. `where` limits this to a part of the
        pattern."""
        above, below = self.of(*upper), self.triangles[self.of(*lower)]
        count = len(self.points)
        shared = np.intersect1d(self.triangles[above], below)
        ids = np.setdiff1d(self.triangles[above], shared)
        if where:
            places = np.zeros((count, 2))
            places[self.triangles[above].ravel()] = self.uv[self.pattern_triangles[above].ravel()]
            ids = ids[where(places[ids])]
        sides = edges(self.triangles[above])
        neighbours = degree(sides, count)[:, None]
        for _ in range(2):
            face, shares = _closest(self.points, below, self.points[ids], .009)
            corners = below[face]
            foot = (self.points[corners]*shares).sum(1)
            out = (normals(self.points, below)[corners]*shares).sum(1)
            out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
            height = ((self.points[ids]-foot)*out).sum(1)
            beside = np.linalg.norm(self.points[ids]-foot-height[:, None]*out, axis=1)
            low = (face >= 0) & (beside < .0025) & (height < gap if gap > 0 else height > gap)
            push = np.zeros((count, 3))
            push[ids[low]] = (out*(gap-height)[:, None])[low]
            # The cloth around comes along, but nothing sinks back.
            wanted, least = push.copy(), np.linalg.norm(push, axis=1)
            for _ in range(5):
                push = .4*push+.6*sum_of_neighbours(push, sides)/neighbours
                push[shared] = 0
                short = np.linalg.norm(push, axis=1) < least
                push[short] = wanted[short]
            self.points += push
        self._refresh()


def _surface(places, points, normals):
    """A smooth surface through points at places on the pattern, some of them not
    a number: at each place the plane that fits the points around it best."""
    there = np.isfinite(points).all(1)
    away = places[there]-places[:, None]
    share = np.exp(-(away**2).sum(2)/2/EVEN**2)[:, :, None]
    terms = np.concatenate([np.ones(away.shape[:2]+(1,)), away/EVEN], 2)
    level, along, up = np.linalg.solve((terms*share).transpose(0, 2, 1) @ terms, (terms*share).transpose(0, 2, 1) @ points[there]).transpose(1, 0, 2)
    out = np.cross(along, up)
    out /= np.linalg.norm(out, axis=1)[:, None]
    return level, out*np.sign((out*normals).sum())


def _closest(points, triangles, where, reach):
    """The closest triangle to each place, -1 beyond reach, and the shares of
    its corners."""
    corners = wp.array(triangles.ravel().astype(np.int32), dtype=int, device=DEVICE)
    mesh = wp.Mesh(wp.array(points.astype(np.float32), dtype=wp.vec3, device=DEVICE), corners)
    face = wp.zeros(len(where), dtype=int, device=DEVICE)
    place = wp.zeros(len(where), dtype=wp.vec2, device=DEVICE)
    wp.launch(closest, len(where), [mesh.id, wp.array(where.astype(np.float32), dtype=wp.vec3, device=DEVICE), reach, face, place], device=DEVICE)
    place = place.numpy()
    return face.numpy(), np.c_[place, 1-place.sum(1)][:, :, None]


def strips(corners):
    """Four corners each to points and triangles that face the way the strip does."""
    first = np.arange(len(corners))[:, None]*4
    return corners.reshape(-1, 3), np.r_[first+[0, 2, 1], first+[0, 3, 2]]


def _half_width(start, end, out, width):
    """From the middle of a flat strip to its edge. The strip faces `out`."""
    across = np.cross(out, end-start)
    return across*(width/2/np.maximum(np.linalg.norm(across, axis=1), 1e-9)[:, None])


def stitches(sheet, panel, curve, above):
    """A row of stitches along a curve on the pattern."""
    if above is None:
        above = (2*HALF if sheet.lined[sheet.of(panel)].mean() > .5 else HALF)+PROUD
    starts = np.arange(.001, lengths(curve)[-1]-STITCH, STITCH+GAP)
    a, a_out = sheet.at(panel, at_lengths(curve, starts))
    b, b_out = sheet.at(panel, at_lengths(curve, starts+STITCH))
    across = _half_width(a, b, a_out, THREAD)
    a, b = a+a_out*above, b+b_out*above
    corners = np.stack([a-across, a+across, b+across, b-across], 1)
    return corners[np.isfinite(corners).all((1, 2))]


def seams(sheet):
    """A fine shadow line where two panels meet."""
    sides, panel = np.sort(half_edges(sheet.triangles), 1), np.tile(sheet.panel, 3)
    order = np.lexsort((sides[:, 1], sides[:, 0]))
    sides, panel = sides[order], panel[order]
    meet = (sides[1:] == sides[:-1]).all(1) & (panel[1:] != panel[:-1])
    a, b = sides[1:][meet].T
    above = np.full(len(sheet.points), HALF+PROUD)
    above[np.unique(sheet.triangles[sheet.lined])] = 2*HALF+PROUD
    across = _half_width(sheet.points[a], sheet.points[b], sheet.normals[a], SEAM)
    a, b = (sheet.points[i]+sheet.normals[i]*above[i][:, None] for i in (a, b))
    return np.stack([a-across, a+across, b+across, b-across], 1)


def pocket(sheet, panel, corners, cells=12):
    """A piece laid on the cloth, its corners on the pattern clockwise from the
    upper one near the front. Returns points, places on the pattern, triangles."""
    a, b, c, d = corners
    # Its border goes down into the cloth steeply: the outermost inner row
    # stands right next to it.
    u = np.linspace(0, 1, cells+1)
    v = u.copy()
    u[[1, -2]] = .004, .996
    v[[1, -2]] = .012, .988
    u, v = (grid.ravel()[:, None] for grid in np.meshgrid(u, v))
    places = (a*(1-u)+b*u)*(1-v)+(d*(1-u)+c*u)*v
    border = ((u == 0) | (u == 1) | (v == 0) | (v == 1)).ravel()
    points, out = sheet.at(panel, places)
    points = points+out*np.where(border, -.0006, PATCH)[:, None]
    i = np.arange((cells+1)**2).reshape(cells+1, cells+1)
    one, two, three, four = (x.ravel() for x in (i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]))
    triangles = np.concatenate([np.stack([one, two, three], 1), np.stack([one, three, four], 1)])
    p, q, r = (points[triangles[:, k]] for k in range(3))
    if (np.cross(q-p, r-p)*out[triangles[:, 0]]).sum() < 0:
        triangles = triangles[:, ::-1]
    return points, places, triangles


def button(radius, around=14):
    """A flat disc with a raised rim, turned about Z."""
    rings = [(radius*.55, .0004), (radius*.72, .0010), (radius*.92, .0011), (radius, .0006), (radius, -.0008)]
    turn = np.arange(around)/around*2*np.pi
    points = [[0, 0, .0004]]
    for r, z in rings:
        points += [[r*np.cos(t), r*np.sin(t), z] for t in turn]
    after = (np.arange(around)+1) % around
    triangles = [[0, 1+k, 1+after[k]] for k in range(around)]
    for j in range(len(rings)-1):
        inner, outer = 1+j*around, 1+(j+1)*around
        for k in range(around):
            triangles += [[inner+k, outer+k, outer+after[k]], [inner+k, outer+after[k], inner+after[k]]]
    return np.array(points), np.array(triangles)
