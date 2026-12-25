"""Panels drawn in the plane, divided into triangles and sewn. Lengths in metres."""
import numpy as np
from matplotlib.path import Path as Outline
from scipy.spatial import Delaunay


def bezier(a, b, c, d, count=200):
    a, b, c, d = map(np.asarray, (a, b, c, d))
    t = np.linspace(0, 1, count)[:, None]
    return (1-t)**3*a+3*(1-t)**2*t*b+3*(1-t)*t*t*c+t**3*d


def line(*points):
    return np.array(points, float)


def backwards(curve):
    return np.asarray(curve)[::-1]


def mirrored(curve):
    return np.asarray(curve)*[-1, 1]


def lengths(curve):
    """Length along the curve up to each of its points."""
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(curve, axis=0), axis=1))]


def length(curve):
    return np.linalg.norm(np.diff(curve, axis=0), axis=1).sum()


def at_lengths(curve, where):
    known = lengths(curve)
    return np.stack([np.interp(where, known, curve[:, k]) for k in (0, 1)], 1)


def offset(curve, distance):
    """The curve moved to its left."""
    curve = np.asarray(curve, float)
    along = np.gradient(curve, axis=0)
    along /= np.linalg.norm(along, axis=1)[:, None]
    return curve+distance*np.stack([-along[:, 1], along[:, 0]], 1)


class Panel:
    """A piece of cloth. `edges` names the curves of its outline, end to end.
    `place` puts points of the pattern round the body, where the sewing starts.
    `stiffness` gives how many times stiffer than plain cloth it bends, for
    places on the pattern."""

    def __init__(self, name, edges, place, stiffness=lambda points: 1):
        self.name = name
        self.edges = edges
        self.place = place
        self.stiffness = stiffness


class Garment:
    """After `build`:

    uv, pattern_triangles   every panel on its own, on the pattern
    panel_of                the panel of each point of the pattern
    weld                    the sewn point that a point of the pattern became
    start, triangles        the sewn cloth before it falls
    stiffness               for each triangle
    fold                    sewn points along the pressed edge, in order
    """

    def __init__(self, spacing):
        self.spacing = spacing
        self.panels = {}
        self.seams = []
        self.pressed = None

    def add(self, panel):
        self.panels[panel.name] = panel

    def sew(self, panel, edge, other, other_edge):
        self.seams.append(((panel, edge), (other, other_edge)))

    def press(self, panel, edge):
        """Cloth is folded over sharply along this edge."""
        self.pressed = panel, edge

    def build(self):
        self.names = list(self.panels)
        steps = self._steps()
        uv, triangles, panel_of, self.edge_points = [], [], [], {}
        first = 0
        for number, panel in enumerate(self.panels.values()):
            points, faces, places = _fill(panel, {edge: steps[panel.name, edge] for edge in panel.edges}, self.spacing)
            for edge, ids in places.items():
                self.edge_points[panel.name, edge] = first+ids
            uv.append(points)
            triangles.append(faces+first)
            panel_of.append(np.full(len(points), number))
            first += len(points)
        self.uv = np.concatenate(uv)
        self.pattern_triangles = np.concatenate(triangles)
        self.panel_of = np.concatenate(panel_of)
        self._weld()
        self._face_out()
        self.stiffness = np.ones(len(self.triangles))
        middle = self.uv[self.pattern_triangles].mean(1)
        panel = self.panel_of[self.pattern_triangles[:, 0]]
        for number, piece in enumerate(self.panels.values()):
            here = panel == number
            self.stiffness[here] = piece.stiffness(middle[here])
        self.fold = self.weld[self.edge_points[self.pressed]]

    def nearest(self, panel, place):
        """The sewn point closest to a place on the pattern."""
        ids = np.where(self.panel_of == self.names.index(panel))[0]
        return self.weld[ids[np.linalg.norm(self.uv[ids]-place, axis=1).argmin()]]

    def _steps(self):
        """Edges that are sewn together get the same number of steps, chains of
        seams included."""
        group = {(name, edge): {(name, edge)} for name, panel in self.panels.items() for edge in panel.edges}
        for a, b in self.seams:
            joined = group[a] | group[b]
            for key in joined:
                group[key] = joined
        size = {(name, edge): length(curve) for name, panel in self.panels.items() for edge, curve in panel.edges.items()}
        return {key: max(1, round(max(size[k] for k in group[key])/self.spacing)) for key in group}

    def _weld(self):
        parent = np.arange(len(self.uv))

        def root(i):
            while parent[i] != i:
                i = parent[i]
            return i

        for (panel, edge), (other, other_edge) in self.seams:
            a, b = self.edge_points[panel, edge], self.edge_points[other, other_edge]
            here, there = self.panels[panel].place(self.uv[a]), self.panels[other].place(self.uv[b])
            # The outlines may run either way: take the one that lies closer.
            if np.linalg.norm(here-there[::-1], axis=1).sum() < np.linalg.norm(here-there, axis=1).sum():
                b = b[::-1]
            for i, j in zip(a, b):
                parent[root(i)] = root(j)
        roots, self.weld = np.unique([root(i) for i in range(len(parent))], return_inverse=True)
        placed = np.concatenate([panel.place(self.uv[self.panel_of == k]) for k, panel in enumerate(self.panels.values())])
        self.start = np.zeros((len(roots), 3))
        np.add.at(self.start, self.weld, placed)
        self.start /= np.bincount(self.weld)[:, None].astype(float)
        self.triangles = self.weld[self.pattern_triangles]
        a, b, c = self.triangles.T
        whole = (a != b) & (b != c) & (a != c)
        self.triangles, self.pattern_triangles = self.triangles[whole], self.pattern_triangles[whole]

    def _face_out(self):
        """Panels are drawn from either side of the cloth. Turn them so that
        neighbours agree and the first one faces away from the body."""
        panel = self.panel_of[self.pattern_triangles[:, 0]]
        sides = {}
        for number, corners in zip(panel, self.triangles):
            for a, b in zip(corners, np.roll(corners, -1)):
                sides.setdefault((min(a, b), max(a, b)), []).append((number, a < b))
        differ = {}
        for pair in sides.values():
            if len(pair) == 2 and pair[0][0] != pair[1][0]:
                (one, up), (two, other_up) = pair
                differ.setdefault(one, {})[two] = up == other_up
                differ.setdefault(two, {})[one] = up == other_up
        turned, waiting = {0: False}, [0]
        while waiting:
            one = waiting.pop()
            for two, differs in differ[one].items():
                if two not in turned:
                    turned[two] = turned[one] != differs
                    waiting.append(two)
        turn = np.array([turned[number] for number in panel])
        a, b, c = (self.start[self.triangles[:, k]] for k in range(3))
        faces = np.cross(b-a, c-a)*np.where(turn, -1, 1)[:, None]
        outwards = (a+b+c)/3-self.start.mean(0)
        if (faces*outwards)[panel == 0].sum() <= 0:
            turn = ~turn
        self.triangles[turn] = self.triangles[turn][:, ::-1]
        self.pattern_triangles[turn] = self.pattern_triangles[turn][:, ::-1]


def _fill(panel, steps, spacing):
    """Points and triangles of one panel, and which points lie on each edge."""
    rim, places, count = [], {}, 0
    for edge, curve in panel.edges.items():
        curve = np.asarray(curve, float)
        points = at_lengths(curve, np.linspace(0, lengths(curve)[-1], steps[edge]+1))
        places[edge] = np.arange(count, count+len(points))
        rim.append(points[:-1])
        count += len(points)-1
    rim = np.concatenate(rim)
    # The last edge ends where the first one starts.
    places = {edge: ids % count for edge, ids in places.items()}
    # Rows of equal triangles inside, every other row moved by half a step.
    low, high = rim.min(0), rim.max(0)
    pitch = spacing*np.sqrt(3)/2
    rows = []
    for j, y in enumerate(np.arange(low[1]+pitch/2, high[1], pitch)):
        x = np.arange(low[0]+(j % 2)*spacing/2, high[0], spacing)
        rows.append(np.stack([x, np.full(len(x), y)], 1))
    inner = np.concatenate(rows)
    outline = Outline(np.r_[rim, rim[:1]])
    inner = inner[outline.contains_points(inner)]
    # Not too close to the outline, where triangles would become slivers.
    side = np.roll(rim, -1, 0)-rim
    along = np.clip(((inner[:, None]-rim)*side).sum(2)/(side*side).sum(1), 0, 1)
    gap = np.linalg.norm(inner[:, None]-(rim+along[..., None]*side), axis=2).min(1)
    points = np.r_[rim, inner[gap > .55*spacing]]
    triangles = Delaunay(points, qhull_options='QJ Pp').simplices
    triangles = triangles[outline.contains_points(points[triangles].mean(1))]
    u = points[triangles[:, 1]]-points[triangles[:, 0]]
    v = points[triangles[:, 2]]-points[triangles[:, 0]]
    area = u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0]
    triangles, area = triangles[abs(area) > 1e-9], area[abs(area) > 1e-9]
    triangles[area < 0] = triangles[area < 0][:, ::-1]
    return points, triangles, places
