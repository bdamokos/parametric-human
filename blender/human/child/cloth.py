"""The outside of clothes, drawn straight from survey dimensions and ease.

A garment is a set of sewing panels, laid out as grids with a seam where a
sleeve meets the armhole or two legs meet the crotch. The grids are pulled onto
an implicit surface: rounded sections and tapered tubes around the joints, wide
enough for the child of that age plus the ease of the garment. Nothing lies
underneath.
"""
import numpy as np

from ..source import smooth


def lerp(a, b, t):
    return a+(b-a)*t


SQUARE = 2.35       # roundness of a section of the trunk: 2 is an ellipse


def section_depth(half_width, girth):
    """Half depth of the rounded section with this half width and girth."""
    t = np.linspace(0, 2*np.pi, 721)
    c, s = abs(np.cos(t)/half_width)**SQUARE, abs(np.sin(t))**SQUARE
    lo, hi = .2*half_width, 3*half_width
    for _ in range(40):
        b = .5*(lo+hi)
        r = (c+s/b**SQUARE)**(-1/SQUARE)
        length = np.hypot(np.diff(r*np.cos(t)), np.diff(r*np.sin(t))).sum()
        lo, hi = (b, hi) if length < girth else (lo, b)
    return b


class Trunk:
    """Rounded sections stacked by height: z, half width, half depth, middle y."""

    def __init__(self, rows, square=SQUARE):
        self.z, self.a, self.b, self.y = np.array(sorted(rows)).T
        self.n = square

    def at(self, z):
        return tuple(monotone(self.z, v, z) for v in (self.a, self.b, self.y))

    def __call__(self, p):
        a, b, y = self.at(p[:, 2])
        rho = (np.abs(p[:, 0]/a)**self.n+np.abs((p[:, 1]-y)/b)**self.n)**(1/self.n)
        side = (rho-1)*np.minimum(a, b)*1.05
        over = np.maximum(p[:, 2]-self.z[-1], self.z[0]-p[:, 2])
        return np.where(over > 0, np.maximum(side, 0)+over, side)

    def ring(self, z, angle, grow=1.):
        a, b, y = self.at(np.full(len(angle), z))
        c, s = np.sin(angle), -np.cos(angle)
        r = (np.abs(c/a)**self.n+np.abs(s/b)**self.n)**(-1/self.n)*grow
        return np.column_stack((c*r, y+s*r, np.full(len(angle), z)))


def monotone(x, y, at):
    """Smooth interpolation through the rows without overshoot."""
    h = np.diff(x)
    slope = np.diff(y)/h
    m = np.concatenate(([slope[0]], np.where(slope[:-1]*slope[1:] > 0, 2*slope[:-1]*slope[1:]/np.where(slope[:-1]+slope[1:] == 0, 1, slope[:-1]+slope[1:]), 0), [slope[-1]]))
    at = np.clip(at, x[0], x[-1])
    k = np.clip(np.searchsorted(x, at, side='right')-1, 0, len(h)-1)
    t = (at-x[k])/h[k]
    return ((1+2*t)*(1-t)**2*y[k]+t*(1-t)**2*h[k]*m[k]+t*t*(3-2*t)*y[k+1]+t*t*(t-1)*h[k]*m[k+1])


class Tube:
    """A tapered tube along a bent line. `radii` are (share of the length, width, depth)."""

    def __init__(self, line, radii, front=(0, -1, 0), open_start=False):
        self.line = np.array(line, float)
        steps = np.diff(self.line, axis=0)
        self.length = np.linalg.norm(steps, axis=1)
        self.dirs = steps/self.length[:, None]
        self.start = np.concatenate(([0], np.cumsum(self.length)))
        self.share, self.wide, self.deep = np.array(radii, float).T
        front = np.array(front, float)
        self.front = np.array([unit(front-(front @ d)*d) for d in self.dirs])
        self.side = np.cross(self.front, self.dirs)
        self.open = open_start

    def station(self, p):
        """Share along the line, and coordinates across it, at the nearest point."""
        best = None
        for k, (o, d, n) in enumerate(zip(self.line, self.dirs, self.length)):
            t = (p-o) @ d
            t = np.clip(t, 0, n)
            r = p-o-t[:, None]*d
            dist = np.linalg.norm(r, axis=1)
            row = (dist, (self.start[k]+t)/self.start[-1], r @ self.side[k], r @ self.front[k])
            best = row if best is None else tuple(np.where(dist < best[0], new, old) for new, old in zip(row, best))
        return best

    def radius(self, share):
        return monotone(self.share, self.wide, share), monotone(self.share, self.deep, share)

    def __call__(self, p):
        dist, share, x, y = self.station(p)
        a, b = self.radius(share)
        flat = np.hypot(x, y)
        local = np.where(flat > 1e-9, flat/np.sqrt((x/a)**2+(y/b)**2).clip(1e-9), np.minimum(a, b))
        return dist-local

    def centre(self, share):
        s = share*self.start[-1]
        k = int(np.clip(np.searchsorted(self.start, s, side='right')-1, 0, len(self.length)-1))
        # Round the bend a little.
        near, width = None, .18*self.length.min()
        if k+1 < len(self.length) and self.start[k+1]-s < width:
            near = k+1, .5+.5*(s-self.start[k+1])/width
        elif k > 0 and s-self.start[k] < width:
            near = k, .5+.5*(s-self.start[k])/width
        point = self.line[k]+(s-self.start[k])*self.dirs[k]
        if near is None:
            return point, self.dirs[k], self.side[k], self.front[k]
        j, t = near
        mix = lambda v: unit(lerp(v[j-1], v[j], t))
        return point, mix(self.dirs), mix(self.side), mix(self.front)

    def ring(self, share, angle):
        point, _, side, front = self.centre(share)
        a, b = self.radius(np.array([share]))
        return point+np.outer(np.sin(angle)*a, side)+np.outer(np.cos(angle)*b, front)


def unit(v):
    return v/np.linalg.norm(v)


def join(shapes, soft):
    """Union with a rounded seam `soft` metres wide."""
    def field(p):
        total = shapes[0](p)
        for shape in shapes[1:]:
            other = shape(p)
            h = np.clip(.5+.5*(other-total)/soft, 0, 1)
            total = other+(total-other)*h-soft*h*(1-h)
        return total
    return field


class Surface:
    """Vertices, quads and what each vertex knows about its place in the garment."""

    def __init__(self):
        self.p, self.quads, self.slots, self.cells = [], [], [], []
        self.panels = {}        # name: (rows of vertex numbers, middle column)
        self.fields = {}
        self.fixed = set()

    def add(self, points, **fields):
        first = len(self.p)
        self.p.extend(np.atleast_2d(points))
        for name, value in fields.items():
            store = self.fields.setdefault(name, {})
            for i, v in enumerate(np.broadcast_to(value, (len(self.p)-first,))):
                store[first+i] = float(v)
        return np.arange(first, len(self.p))

    def field(self, name, default=0.):
        out = np.full(len(self.p), default)
        for i, v in self.fields.get(name, {}).items():
            out[i] = v
        return out

    def quad(self, a, b, c, d, slot=0, cell=None):
        """One face. `cell` is its panel, row and column, for the grain of the cloth."""
        self.quads.append((int(a), int(b), int(c), int(d)))
        self.slots.append(slot)
        self.cells.append(cell)

    def strip(self, last, row, slot=0, flip=False, panel=None, middle=0):
        """Quads between a closed row and the next one."""
        n = len(last)
        if panel:
            rows, _ = self.panels.setdefault(panel, ([[*last, last[0]]], middle))
            rows.append([*row, row[0]])
        for k in range(n):
            j = (k+1) % n
            quad = (last[k], last[j], row[j], row[k])
            self.quad(*(quad[::-1] if flip else quad), slot, (panel, len(rows)-2, k) if panel else None)

    def chart(self):
        """Texture coordinates per corner of each quad. One unit is 64 mm of cloth,
        the size of a woven swatch.

        Cloth is cut flat, so a panel is measured from its middle along each row
        and from its first row upwards. Faces without a panel take the plane that
        they face most."""
        p, quads = np.array(self.p), np.array(self.quads)
        a, b, c, d = p[quads].transpose(1, 0, 2)
        axis = abs(np.cross(c-a, d-b)).argmax(axis=1)
        keep = np.array([[1, 2], [0, 2], [0, 1]])[axis]
        out = np.take_along_axis(p[quads], keep[:, None, :].repeat(4, axis=1), axis=2)
        flat = {}
        for name, (rows, middle) in self.panels.items():
            ids = np.array(rows, int)
            u, rise = np.full(ids.shape, np.nan), np.zeros(len(ids))
            for i, row in enumerate(ids):
                there = np.flatnonzero(row >= 0)
                step = np.linalg.norm(np.diff(p[row[there]], axis=0), axis=1)
                along = np.concatenate(([0], np.cumsum(step)))
                u[i, there] = along-np.interp(middle, there, along)
                if i:
                    both = (row >= 0) & (ids[i-1] >= 0)
                    rise[i] = np.linalg.norm(p[row[both]]-p[ids[i-1][both]], axis=1).mean()
            flat[name] = ids, u, np.cumsum(rise)
        for k, cell in enumerate(self.cells):
            if cell and cell[0]:
                ids, u, v = flat[cell[0]]
                i, j = cell[1:]
                corners = {int(ids[y, x]): (u[y, x], v[y]) for y in (i, i+1) for x in (j, j+1)}
                out[k] = [corners[v_] for v_ in quads[k]]
        return out/.064

    def edges(self):
        q = np.array(self.quads)
        pairs = np.sort(np.concatenate([q[:, [0, 1]], q[:, [1, 2]], q[:, [2, 3]], q[:, [3, 0]]]), axis=1)
        return np.unique(pairs, axis=0)

    def settle(self, implicit, passes=40, pull=.5, hold=None):
        """Spread the vertices evenly over the implicit surface."""
        p = np.array(self.p)
        e = self.edges()
        free = np.ones(len(p), bool)
        free[list(self.fixed)] = False
        if hold is not None:
            free &= ~hold
        degree = np.bincount(e.ravel(), minlength=len(p)).clip(1)[:, None]
        for i in range(passes):
            total = np.zeros_like(p)
            np.add.at(total, e[:, 0], p[e[:, 1]])
            np.add.at(total, e[:, 1], p[e[:, 0]])
            p[free] += pull*(total/degree-p)[free]
            p[free] = onto(implicit, p[free], 3)
        self.p = list(p)
        return p

    def relax(self, where, passes=60, pull=.5):
        """Stretch part of the cloth smoothly between its surroundings. `where`
        holds shares from 0 to 1, so that the part can fade out at its border."""
        start, e = np.array(self.p), self.edges()
        p, where = start.copy(), where.astype(float)
        free = where > 0
        free[list(self.fixed)] = False
        degree = np.bincount(e.ravel(), minlength=len(p)).clip(1)[:, None]
        for _ in range(passes):
            total = np.zeros_like(p)
            np.add.at(total, e[:, 0], p[e[:, 1]])
            np.add.at(total, e[:, 1], p[e[:, 0]])
            p[free] += pull*(total/degree-p)[free]
        self.p = list(lerp(start, p, where[:, None]))


def gradient(implicit, p, h=5e-4):
    g = np.stack([implicit(p+h*e)-implicit(p-h*e) for e in np.eye(3)], axis=1)/(2*h)
    return g


def onto(implicit, p, steps=3):
    for _ in range(steps):
        g = gradient(implicit, p)
        p = p-(implicit(p)/(g*g).sum(axis=1).clip(.2))[:, None]*g
    return p


def normals(p, quads):
    q = np.array(quads)
    n = np.cross(p[q[:, 2]]-p[q[:, 0]], p[q[:, 3]]-p[q[:, 1]])
    out = np.zeros_like(p)
    for k in range(4):
        np.add.at(out, q[:, k], n)
    return out/np.linalg.norm(out, axis=1, keepdims=True).clip(1e-12)


def graph_distance(p, edges, seeds, limit=1.):
    """Distance along the cloth from a set of vertices."""
    import heapq
    links = [[] for _ in p]
    size = np.linalg.norm(p[edges[:, 0]]-p[edges[:, 1]], axis=1)
    for (a, b), s in zip(edges, size):
        links[a].append((b, s))
        links[b].append((a, s))
    out = np.full(len(p), limit)
    queue = [(0., int(i)) for i in seeds]
    while queue:
        d, i = heapq.heappop(queue)
        if d >= out[i]:
            continue
        out[i] = d
        for j, s in links[i]:
            if d+s < out[j]:
                heapq.heappush(queue, (d+s, j))
    return out


def noise(p, seed, size):
    """Smooth noise from a few plane waves, about -1 to 1."""
    rng = np.random.default_rng(seed)
    total = np.zeros(len(p))
    for _ in range(9):
        d = unit(rng.standard_normal(3))
        total += np.sin(2*np.pi*(p @ d)/(size*rng.uniform(.7, 1.6))+rng.uniform(0, 2*np.pi))
    return total/4.2


# --- Panels -------------------------------------------------------------------

def shirt(shape, *, columns=80, rows=(22, 11, 9), arm=7, sleeve_rows=42):
    """A closed top: a tube with two armholes that ends in the neckline, and sleeves.

    `shape` has trunk, sleeves {'l','r'}, hem, armpit, tip and the neck ring as a
    function of angle. Fields: v (height share), s (share along the sleeve, 0 on
    the trunk), side (1 left, -1 right).
    """
    s = Surface()
    angle = 2*np.pi*np.arange(columns)/columns
    low, mid, high = rows
    neck = shape['neck'](angle)
    grid = {}
    quarter = columns//4
    blocks = {'l': quarter, 'r': 3*quarter}

    def removed(i, j):
        if not low < i < low+mid:
            return False
        return any(abs((j-c+columns//2) % columns-columns//2) < arm for c in blocks.values())

    count = low+mid+high+1
    for i in range(count):
        if i <= low:
            z = lerp(shape['hem'], shape['armpit'], i/low)
            ring = shape['trunk'].ring(z, angle)
        elif i <= low+mid:
            t = (i-low)/mid
            ring = shape['trunk'].ring(lerp(shape['armpit'], shape['tip'], t), angle)
        else:
            t = (i-low-mid)/high
            ring = lerp(shape['trunk'].ring(shape['tip'], angle), neck, t)
            ring[:, 2] = lerp(shape['tip'], neck[:, 2], t**.8)
        for j in range(columns):
            if not removed(i, j):
                grid[i, j] = s.add(ring[j], v=i/(count-1), u=j/columns)[0]
    for i in range(count-1):
        for j in range(columns):
            corners = [(i, j), (i, (j+1) % columns), (i+1, (j+1) % columns), (i+1, j)]
            centre = min(blocks.values(), key=lambda c: abs((j+.5-c+columns/2) % columns-columns/2))
            inside = low <= i < low+mid and abs((j+.5-centre+columns/2) % columns-columns/2) < arm
            if not inside:
                front = (j+quarter) % columns < 2*quarter
                s.quad(*(grid[c] for c in corners), 0, ('front', i, (j+quarter) % columns) if front else ('back', i, j-quarter))
    for name, first in (('front', -quarter), ('back', quarter)):
        s.panels[name] = [[grid.get((i, (first+j) % columns), -1) for j in range(2*quarter+1)] for i in range(count)], quarter
    s.rings = {'hem': [grid[0, j] for j in range(columns)], 'neck': [grid[count-1, j] for j in range(columns)]}
    for side, c in blocks.items():
        sign = 1 if side == 'l' else -1
        js = [(c-arm+k) % columns for k in range(2*arm+1)]
        loop = [grid[low, j] for j in js]+[grid[i, js[-1]] for i in range(low+1, low+mid)]
        loop += [grid[low+mid, j] for j in js[::-1]]+[grid[i, js[0]] for i in range(low+mid-1, low, -1)]
        tube = shape['sleeves'][side]
        p = np.array([s.p[i] for i in loop])
        _, _, side_axis, front = tube.centre(.02)
        rel = p-p.mean(axis=0)
        turn = np.unwrap(np.arctan2(rel @ side_axis, rel @ front))
        way = np.sign(turn[-1]-turn[0])
        even = turn.mean()+way*2*np.pi*(np.arange(len(loop))/len(loop)-.5+.5/len(loop))
        previous = loop
        for k in range(1, sleeve_rows+1):
            t = k/sleeve_rows
            ring = tube.ring(.03+.97*t, lerp(turn, even, min(1, 3*t)))
            blend = smooth(0, .12, t)
            ids = s.add(lerp(p+(ring.mean(axis=0)-p.mean(axis=0)), ring, blend), v=.75, s=t, side=sign, u=np.arange(len(loop))/len(loop))
            s.strip(previous, ids, panel='sleeve_'+side, middle=3*arm+mid)
            previous = ids
        for i in loop:
            s.fields.setdefault('edge', {})[int(i)] = sign
        s.rings['cuff_'+side] = list(previous)
        s.rings['armhole_'+side] = loop
    return s


def trousers(shape, *, columns=72, top=12, bridge=7, leg_rows=52):
    """Two legs that meet along the seam from front to back. Fields as for a shirt,
    with s along the leg."""
    s = Surface()
    angle = 2*np.pi*np.arange(columns)/columns
    grid = {}
    for i in range(top+1):
        ring = shape['trunk'].ring(lerp(shape['waist'], shape['crotch']+shape['rise'], i/top), angle)
        for j in range(columns):
            grid[i, j] = s.add(ring[j], u=j/columns, v=i/top)[0]
    for i in range(top):
        for j in range(columns):
            half = columns//2
            s.quad(grid[i+1, j], grid[i+1, (j+1) % columns], grid[i, (j+1) % columns], grid[i, j], 0,
                   ('left', i, j) if j < half else ('right', i, j-half))
    for name, first in (('left', 0), ('right', columns//2)):
        s.panels[name] = [[grid[i, (first+j) % columns] for j in range(columns//2+1)] for i in range(top+1)], columns//4
    front, back = grid[top, 0], grid[top, columns//2]
    a, b = np.array(s.p[front]), np.array(s.p[back])
    seam = []
    for k in range(1, bridge+1):
        t = k/(bridge+1)
        point = lerp(a, b, t)
        point[2] -= shape['rise']*np.sin(np.pi*t)**.6
        seam.append(s.add(point, v=1, seam=1)[0])
    s.rings = {'waist': [grid[0, j] for j in range(columns)]}
    half = columns//2
    for side, sign in (('l', 1), ('r', -1)):
        if sign > 0:
            loop = [grid[top, j] for j in range(half+1)]+seam[::-1]
        else:
            loop = [grid[top, (half+j) % columns] for j in range(half+1)]+seam
        tube = shape['legs'][side]
        p = np.array([s.p[i] for i in loop])
        _, _, side_axis, front_axis = tube.centre(.1)
        rel = p-p.mean(axis=0)
        turn = np.unwrap(np.arctan2(rel @ side_axis, rel @ front_axis))
        way = np.sign(turn[-1]-turn[0])
        even = turn.mean()+way*2*np.pi*(np.arange(len(loop))/len(loop)-.5+.5/len(loop))
        previous = loop
        for k in range(1, leg_rows+1):
            t = k/leg_rows
            ring = tube.ring(lerp(shape['start'], 1, t), lerp(turn, even, min(1, 4*t)))
            blend = smooth(0, .15, t)
            ids = s.add(lerp(p+(ring.mean(axis=0)-p.mean(axis=0)), ring, blend), v=1, s=t, side=sign, u=np.arange(len(loop))/len(loop))
            s.strip(previous, ids, flip=True, panel='leg_'+side, middle=columns//4)
            previous = ids
        s.rings['cuff_'+side] = list(previous)
        s.rings['leg_'+side] = loop
    return s
