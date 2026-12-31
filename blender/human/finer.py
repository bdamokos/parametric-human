"""Finer skin where the source has too few points for a shape.

The builder shapes the resting body on the source and then splits chosen faces. Every
new point is a fixed mix of old ones, so one matrix carries the resting body and each
target over to the finer skin, and the old points stay where they are. Shapes that
need the new points are drawn after that. New points go to the end of the list, so
numbers stored for the source stay valid.

A strip is a row of quads. Splitting the edges that it crosses doubles the columns
there and leaves the rows alone. Where a strip ends, the last face becomes triangles.
Numbers are vertices of the MakeHuman base mesh, which all figures share.
"""
import copy

import numpy as np

# Where the lips meet, from the middle of the upper lip to the figure's left.
SEAM = 520, 7267
# The middle of the lower lip on the same line, and the next line outside it.
LOWER, BORDER = 523, (474, 7229)
# A line of edges round the left eye just outside the margin of the lids, the next one
# outside it, and which edges of it are long: those of the upper and of the lower lid.
MARGIN, COVER, LIDS = (11466, 11465), (6786, 6787), (-2, -1, 0, 1, 2, 3, 4, 11, 12, 13, 14, 15, 16)
# Two lines round the left nostril: its rim, and the last one before the closed end.
RIM, WALL = (7094, 7093), (7114, 7113)
# The cheek along the fold of a smile, from the wing of the nose to below the corner of the mouth.
FOLD = (11685, 6978, 6960, 11753, 11760, 11683, 11750, 11690, 11684, 11934, 11925, 11926, 11866, 7602, 11755, 11759, 11763, 11754,
        11758, 11769, 11828, 11757, 11770, 11818, 11756, 11777, 11822, 10367, 11776, 11826)


PATCHES = 'lips', 'lids', 'cheeks', 'nose'
YOUNG = 'lips',     # what children and the baby get


def pair(a, b):
    return (a, b) if a < b else (b, a)


def table(rows):
    """Mixes of a few points each as two arrays."""
    size = max((len(ids) for ids, _ in rows), default=1)
    ids, shares = np.zeros((len(rows), size), int), np.zeros((len(rows), size))
    for k, (i, w) in enumerate(rows):
        ids[k, :len(i)], shares[k, :len(w)] = i, w
    return ids, shares


class Skin:
    """Faces as lists of corners, with the texture coordinates of each corner."""

    def __init__(self, count, faces, uv, points):
        self.source = self.count = count
        self.faces, self.uv, self.points = faces, uv, points
        self.rounds = []    # of the new points of every split: (ids, shares) on a smooth curve, and on the straight line
        self.index()

    def carry(self, values, straight=False):
        """Values of the points of the source with those of the new points after them. Shares, such as
        weights of joints, go on the `straight` line, where none falls below 0."""
        for mixes in self.rounds:
            ids, shares = mixes[bool(straight)]
            values = np.concatenate((values, np.einsum('ij,ij...->i...', shares, values[ids])))
        return values

    def index(self):
        self.around = {}
        for k, face in enumerate(self.faces):
            for a, b in zip(face, face[1:]+face[:1]):
                self.around.setdefault(pair(a, b), []).append(k)
        self.links = {}
        for a, b in self.around:
            self.links.setdefault(a, []).append(b)
            self.links.setdefault(b, []).append(a)

    def ahead(self, a, b):
        """The point after b on a line of edges that comes from a, or None where the grid ends."""
        if len(self.links[b]) != 4:
            return None
        beside = {v for k in self.around[pair(a, b)] for v in self.faces[k]}
        on = [v for v in self.links[b] if v not in beside]
        return on[0] if len(on) == 1 else None

    def loop(self, a, b):
        """The closed line of edges through a and b."""
        line = [a, b]
        while line[-1] != a:
            line.append(self.ahead(*line[-2:]))
            if line[-1] is None or len(line) > 300:
                raise ValueError(f'No closed line of edges through {a} and {b}')
        return line[:-1]

    def near(self, edge):
        """The point next to the first one of an edge, which may have been split more than once."""
        a, b = edge
        if pair(a, b) in self.around:
            return b
        for first in self.links[a]:
            line = [a, first]
            while line[-1] is not None and len(line) < 9:
                line.append(self.ahead(*line[-2:]))
                if line[-1] == b:
                    return first
        raise ValueError(f'No line of edges from {a} to {b}')

    def across(self, edge, face):
        """The opposite edge of a quad."""
        f = self.faces[face]
        return pair(*(v for v in f if v not in edge)) if len(f) == 4 else None

    def strip(self, a, b, steps, face):
        """The edges that a strip crosses from the edge a-b on, `steps` quads far from this face on."""
        edge = pair(a, b)
        found = [edge]
        for _ in range(steps):
            following = self.across(edge, face)
            if following is None:
                break
            edge = following
            found.append(edge)
            beyond = [k for k in self.around[edge] if k != face]
            if len(beyond) != 1:
                break
            face = beyond[0]
        return found

    def mirror(self, a, b):
        """The same points on the other side of the body, from an edge a-b on the midline."""
        twin, stack, seen = {}, [(self.around[pair(a, b)], (a, b), (a, b))], set()
        while stack:
            (one, other), here, there = stack.pop()
            if one in seen:
                continue
            seen.add(one)
            ring = []
            for face, (u, v) in ((one, here), (other, there)):
                f = self.faces[face]
                k = f.index(u)
                ring.append(f[k:]+f[:k] if f[(k+1) % len(f)] == v else (f[k::-1]+f[:k:-1]))
            twin.update(zip(*ring))
            sides = [list(zip(r, r[1:]+r[:1])) for r in ring]
            for e, m in zip(*sides):
                on, by = ([k for k in self.around[pair(*edge)] if k != face] for edge, face in ((e, one), (m, other)))
                if on and by:
                    stack.append(((on[0], by[0]), e, m))
        return twin

    def middle(self, a, b):
        """The shares of the point halfway between a and b on a smooth curve through their neighbours."""
        ids = [self.ahead(b, a), a, b, self.ahead(a, b)]
        p = self.points
        step = [np.linalg.norm(p[u]-p[v])**.5 if u is not None and v is not None else None for u, v in zip(ids, ids[1:])]
        flat = step[1] < 1e-6
        # Next to an edge or a point without order, and where the points lie unevenly, half as much of the curve will do.
        if step[0] is None or step[2] is None or flat or not all(.4 < s/step[1] < 2.5 for s in (step[0], step[2])):
            return [a, b], [.5, .5]
        t = np.array([-step[0], 0, step[1], step[1]+step[2]])
        at = .5*step[1]
        shares = [np.prod([(at-t[j])/(t[i]-t[j]) for j in range(4) if j != i]) for i in range(4)]
        return ids, shares

    def split(self, edges, alike=False):
        """Split these edges and the faces beside them. Returns the new point of each edge. With `alike`
        the new quads fold the same way on both sides of the body."""
        edges = sorted(set(edges))
        new, rows, bent = {}, [], {}
        for k, (a, b) in enumerate(edges):
            new[a, b] = self.count+k
            bent[a, b] = self.middle(a, b)
            rows.append((*bent[a, b], [a, b], [.5, .5]))
        faces, uv, fresh = [], [], []
        for f, t in zip(self.faces, self.uv):
            n = len(f)
            sides = [pair(f[k], f[(k+1) % n]) for k in range(n)]
            marked = [k for k in range(n) if sides[k] in new]
            if not marked:
                faces.append(f)
                uv.append(t)
                continue
            if n > 4:
                raise ValueError('Only triangles and quads can be split')
            # Corners as (vertex, texture coordinates), those of the face first and the new ones after them.
            v = [(f[k], t[k]) for k in range(n)]
            e = {k: (new[sides[k]], .5*(t[k]+t[(k+1) % n])) for k in marked}
            at = lambda k: v[k % n]
            on = lambda k: e[k % n]
            if len(marked) == n == 4:
                centre = self.count+len(rows)
                shares = {}
                for k in range(4):
                    for i, w in zip(*bent[sides[k]]):
                        shares[i] = shares.get(i, 0)+.5*w
                    shares[f[k]] = shares.get(f[k], 0)-.25
                rows.append((list(shares), list(shares.values()), list(f), [.25]*4))
                c = centre, sum(t)/4
                parts = [[at(k), on(k), c, on(k-1)] for k in range(4)]
            elif len(marked) == n:
                parts = [[at(k), on(k), on(k-1)] for k in range(3)]+[[on(0), on(1), on(2)]]
            elif n == 3 and len(marked) == 2:
                k = next(k for k in marked if (k+1) % 3 in marked)
                parts = [[on(k), at(k+1), on(k+1)], [at(k), on(k), on(k+1), at(k+2)]]
            elif n == 3:
                k = marked[0]
                parts = [[at(k), on(k), at(k+2)], [on(k), at(k+1), at(k+2)]]
            elif len(marked) == 3:
                k = next(k for k in marked if (k-1) % 4 not in marked)
                parts = [[at(k), on(k), on(k+2), at(k+3)], [on(k), at(k+1), on(k+1)], [on(k+1), at(k+2), on(k+2)], [on(k), on(k+1), on(k+2)]]
            elif len(marked) == 1:
                k = marked[0]
                parts = [[at(k), on(k), at(k+3)], [on(k), at(k+2), at(k+3)], [on(k), at(k+1), at(k+2)]]
            elif (marked[1]-marked[0]) == 2:
                k = marked[0]
                parts = [[at(k), on(k), on(k+2), at(k+3)], [on(k), at(k+1), at(k+2), on(k+2)]]
            else:
                k = next(k for k in marked if (k+1) % 4 in marked)
                parts = [[on(k), at(k+1), on(k+1)], [at(k), on(k), at(k+3)], [on(k), on(k+1), at(k+3)], [on(k+1), at(k+2), at(k+3)]]
            for part in parts:
                fresh.append(len(faces))
                faces.append([i for i, _ in part])
                uv.append([c for _, c in part])
        self.faces, self.uv = faces, uv
        self.points = np.vstack((self.points, [np.dot(w, self.points[i]) for i, w, _, _ in rows]))
        self.rounds.append((table([r[:2] for r in rows]), table([r[2:] for r in rows])))
        self.count += len(rows)
        if alike:
            self.fold(fresh)
        self.index()
        return new

    def fold(self, chosen):
        """Turn the corners of these quads until the first and the third are the closer pair: a quad is
        drawn as two triangles that meet between them. Of two pairs alike it is the one
        closer to the middle of the body."""
        for k in chosen:
            f = self.faces[k]
            if len(f) == 4:
                p = self.points[f]
                one, two = (np.linalg.norm(p[i]-p[i+2]) for i in (0, 1))
                far = [np.linalg.norm(p[i]+p[i+2]) for i in (0, 1)]
                if two < .999*one or one > .999*two and far[1] < far[0]:
                    self.faces[k], self.uv[k] = f[1:]+f[:1], self.uv[k][1:]+self.uv[k][:1]


def columns(skin, edges, beyond, out, within):
    """The strips through these edges of a line, `out` quads far to the side of the line `beyond` and `within` to the other."""
    outer = set(skin.loop(*beyond))
    return [e for a, b in edges for k in skin.around[pair(a, b)] for e in skin.strip(a, b, out if outer & set(skin.faces[k]) else within, k)]


def both(skin, points):
    """These points on the left and their twins on the right."""
    return points, [skin.twin[i] for i in points]


def lips(skin):
    """The edges of the red and the skin around it: a point every 1.5 mm in the middle, every 3 mm beside it."""
    def beside(middle, places):
        """Edges of the line where the lips meet, counted from one of its points to both sides."""
        line = skin.loop(*SEAM)
        at, n = line.index(middle), len(line)
        return [(line[(at+s*k) % n], line[(at+s*(k+1)) % n]) for k in places for s in (1, -1)]

    skin.split(columns(skin, beside(LOWER, range(4)), BORDER, 13, 5))
    skin.split(columns(skin, beside(LOWER, range(4))+beside(SEAM[0], range(4)), BORDER, 9, 4))


def lids(skin):
    """Twice the columns on both lids, from the fold over the margin into the pocket behind."""
    marked = []
    for margin, cover in zip(both(skin, MARGIN), both(skin, COVER)):
        line = skin.loop(*margin)
        marked += columns(skin, [(line[k], line[(k+1) % len(line)]) for k in LIDS], cover, 7, 6)
    skin.split(marked, alike=True)


def cheeks(skin):
    """Quarter the faces along the fold of a smile."""
    marked = []
    for side in both(skin, FOLD):
        side = set(side)
        marked += [pair(a, b) for f in skin.faces if side.issuperset(f) for a, b in zip(f, f[1:]+f[:1])]
    skin.split(marked, alike=True)


def nose(skin):
    """Twice the columns round each nostril, and rows for a wall that goes up into the nose."""
    sides = list(zip(both(skin, RIM), both(skin, WALL)))
    marked = []
    for rim, wall in sides:
        line = skin.loop(*rim)
        # The strips start at the rim and go on past the wall to the closed end.
        marked += columns(skin, zip(line, line[1:]+line[:1]), wall, 2, 1)
    skin.split(marked, alike=True)
    rows = []
    for rim, wall in sides:
        outer, line = set(skin.loop(rim[0], skin.near(rim))), skin.loop(wall[0], skin.near(wall))
        for a, b in zip(line, line[1:]+line[:1]):
            face = next(skin.faces[k] for k in skin.around[pair(a, b)] if not outer & set(skin.faces[k]))
            rows += [pair(u, v) for u, v in zip(face, face[1:]+face[:1]) if (u in (a, b)) != (v in (a, b))]
    halves = skin.split(rows, alike=True)
    skin.split([pair(end, new) for edge, new in halves.items() for end in edge], alike=True)


def chosen(text, allowed=PATCHES):
    """The patches named on a command line: `all`, `none` or names with commas."""
    names = {'all': allowed, 'none': ()}.get(text, tuple(text.split(',')))
    if not set(names) <= set(allowed):
        raise ValueError(f'Choose from {", ".join(allowed)}, all or none, not {text}')
    return tuple(names)


def split(skin, patches):
    """Split the faces of these patches in place."""
    skin.twin = skin.mirror(SEAM[0], BORDER[0]) if set(patches)-{'lips'} else {}
    for name in PATCHES:
        if name in patches:
            globals()[name](skin)


def refined(source, patches):
    """The source with these patches split. `plain` is the one it was made from, `grid` its faces."""
    import bpy
    mesh = source.object.data
    inside, uv = np.zeros(len(source.rest), bool), np.empty((len(mesh.loops), 2), np.float32)
    inside[source.body] = True
    mesh.uv_layers.active.uv.foreach_get('vector', uv.ravel())
    faces = [p for p in mesh.polygons if inside[list(p.vertices)].all()]
    skin = Skin(len(source.rest), [list(p.vertices) for p in faces], [list(uv[p.loop_start:p.loop_start+p.loop_total].astype(float)) for p in faces], source.rest)
    corners = np.concatenate(skin.uv)
    split(skin, patches)
    out = copy.copy(source)
    out.plain, out.grid, out.corners, out.rest = source, skin, corners, skin.carry(source.rest)
    # A new point belongs to what all points around it belong to.
    out.groups = {name: np.concatenate((ids, np.flatnonzero(skin.carry(np.isin(np.arange(skin.source), ids).astype(float), True)[skin.source:] > .999)+skin.source)) for name, ids in source.groups.items()}
    out.body = out.groups['body']
    lookup = np.full(skin.count, -1)
    lookup[out.body] = np.arange(len(out.body))
    out.faces = [lookup[f].tolist() for f in skin.faces]
    out.edges = np.array(sorted({tuple(sorted((f[i-1], f[i]))) for f in out.faces for i in range(len(f))}))
    data = bpy.data.meshes.new('Finer')
    data.from_pydata(out.rest.tolist(), [], skin.faces)
    data.uv_layers.new(name='UVMap').uv.foreach_set('vector', np.concatenate(skin.uv).astype(np.float32).ravel())
    out.object = bpy.data.objects.new('Finer', data)
    return out


def over(source, rows, straight=False):
    """Rows for the points of the body, made for the plain source, with those of the new points."""
    if not hasattr(source, 'plain'):
        return rows
    full = np.zeros((source.grid.source, *rows.shape[1:]))
    full[source.plain.body] = rows
    return source.grid.carry(full, straight)[source.body]


def refine(ctx, patches):
    """Split the skin under a shaped face: the resting body, all its shapes and the chart of the mouth."""
    if not patches:
        return
    ctx.source = refined(ctx.source, patches)
    carry = ctx.source.grid.carry
    ctx.rest, ctx.lowered = carry(ctx.rest), carry(ctx.lowered)
    for shapes in (ctx.identity, ctx.expression):
        for name, delta in shapes.items():
            shapes[name] = carry(delta)
    ctx.lips = ctx.lips.finer(ctx.source.grid)
    ctx.rest, ctx.expression = clear(ctx, np.arange(ctx.source.grid.source, len(ctx.rest)))


def lifted(eyes, points):
    """Points with those just under the surface of an eye lifted back onto it."""
    from . import lids
    out = points.copy()
    for centre, _ in eyes.values():
        q = points-centre
        r = np.linalg.norm(q, axis=1).clip(1e-9)
        limit = lids.reach(-q[:, 1]/r)+lids.CONTACT
        # Behind the globe and in its middle lies no skin.
        on = (r < limit) & (r > .8*limit) & (q[:, 1] < .002)
        out[on] = centre+(q*(limit/r)[:, None])[on]
    return out


def clear(ctx, new):
    """Skin between two points on the eye passes under its surface. Lift the new points back onto it."""
    rest, expression = ctx.rest.copy(), {}
    rest[new] = lifted(ctx.eyes, ctx.rest[new])
    for name, delta in ctx.expression.items():
        expression[name] = delta.copy()
        near = new[abs(delta[new]).max(axis=1) > 1e-7]
        end = ctx.rest[near]+delta[near]
        expression[name][near] = lifted(ctx.eyes, end)-rest[near]
    return rest, expression
