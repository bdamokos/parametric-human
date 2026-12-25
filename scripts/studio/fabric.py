"""What cloth is made of, for film.py: threads, stitches along the seams and
loose fibres. Sizes are in metres unless a comment says otherwise."""
import math

import numpy as np
from mathutils.kdtree import KDTree

# The texture coordinates of a garment count repeats of 64 mm, along the
# threads as the pieces were cut. `ends` and `picks` are the threads in one
# repeat, lengthwise and crosswise. Of `repeat` crossings the lengthwise thread
# lies on top in `floats`, and `group` threads go together. `uneven` is how much
# the threads differ in depth of colour, `weft` how light the crosswise ones
# are and `sunk` how deep they lie, `fuzz` the loose fibres per square millimetre and `hair` their length.
repeat = .064
plain = dict(repeat=2, floats=1, group=1, relief=.00012, uneven=.08, weft=1, sunk=0, shine=.35, fuzz=.6, hair=.0011)
weaves = {
    'canvas': plain | dict(ends=96, picks=84, relief=.00026, uneven=.16, weft=1.06, fuzz=.8),
    'twill': plain | dict(ends=140, picks=112, repeat=4, floats=3, relief=.00023, uneven=.16, weft=.87, sunk=.45, shine=.6),
}


def smooth(x, low, high):
    x = np.clip((x-low)/(high-low), 0, 1)
    return x*x*(3-2*x)


def wave(x, seed=0):
    """Smooth random numbers from -1 to 1 along a line, one for each whole number."""
    i = np.floor(x).astype(np.int64)
    f = smooth(x-i, 0, 1)
    values = np.random.default_rng(seed).uniform(-1, 1, 4096)
    return values[i % 4096]*(1-f)+values[(i+1) % 4096]*f


# --- Threads -----------------------------------------------------------------

def threads(graph, weave):
    """Height of the threads in metres, their shade and which way each one runs
    (1 lengthwise, 0 crosswise), as sockets of a shader. Every thread has a
    colour and a thickness of its own that change slowly along its length."""
    math_, noise = graph.math, graph.noise
    at = graph.node('UVMap', uv_map='uv0').outputs[0]
    # Cloth relaxes when it leaves the loom, and its threads wander.
    bow, skew = (math_('SUBTRACT', noise(graph.vector('ADD', at, (3.1*k, 7.7*k, 0)), 2.6, 3, .62), .5) for k in (1, 2))
    u, v, _ = graph.node('SeparateXYZ', {0: at}).outputs
    x = math_('MULTIPLY_ADD', u, weave['ends'], math_('MULTIPLY', bow, 2.6))
    y = math_('MULTIPLY_ADD', v, weave['picks'], math_('MULTIPLY', skew, 2.6))
    end, pick = math_('FLOOR', x), math_('FLOOR', y)
    share = 1-weave['floats']/weave['repeat']

    def arc(across, number, up):
        """The path of a thread over and under those it crosses, from -1 to 1."""
        group = weave['group']
        t = math_('FRACT', math_('DIVIDE', math_('ADD', math_('DIVIDE', across, group), math_('FLOOR', math_('DIVIDE', number, group))), weave['repeat']))
        short = math_('SINE', math_('MULTIPLY', t, math.pi/share))
        long = math_('POWER', math_('MAXIMUM', math_('SINE', math_('MULTIPLY', math_('SUBTRACT', t, share), math.pi/(1-share))), 0), .6)
        inside = math_('LESS_THAN', t, share)
        path = math_('SUBTRACT', math_('MULTIPLY', short, inside), long)
        return path if up else math_('MULTIPLY', path, -1)

    def strand(across, number, along, seed):
        """How round, thick and dark a thread is here."""
        name = math_('ADD', number, seed)
        own = graph.node('TexWhiteNoise', {'W': name}, noise_dimensions='1D').outputs['Value']
        place = graph.node('CombineXYZ', {'X': math_('MULTIPLY', name, 5.37), 'Y': along}).outputs[0]
        slow = noise(place, 1, 2, .6)
        fine = noise(place, 9, 1)
        middle = math_('SUBTRACT', math_('MULTIPLY', math_('SUBTRACT', across, number), 2), 1)
        full = math_('SQRT', math_('MAXIMUM', math_('SUBTRACT', 1, math_('MULTIPLY', math_('MULTIPLY', middle, middle), .96)), 0))
        thick = math_('MULTIPLY_ADD', math_('SUBTRACT', slow, .5), 1, 1)
        # The mean of the three is .5.
        dye = math_('ADD', math_('MULTIPLY', own, .3), math_('MULTIPLY_ADD', slow, .4, math_('MULTIPLY', fine, .3)))
        return math_('MULTIPLY', full, thick), dye

    warp, dark = strand(x, end, math_('MULTIPLY', v, 4.5), 0)
    weft, pale = strand(y, pick, math_('MULTIPLY', u, 4.5), 5000.5)
    warp = math_('ADD', warp, math_('MULTIPLY', arc(y, end, False), .7))
    weft = math_('ADD', weft, math_('MULTIPLY_ADD', arc(x, pick, True), .7, -weave['sunk']))
    top = math_('GREATER_THAN', warp, weft)
    height = math_('MAXIMUM', warp, weft)
    dye = math_('ADD', math_('MULTIPLY', dark, top), math_('MULTIPLY', pale, math_('SUBTRACT', 1, top)))
    shade = math_('EXPONENT', math_('MULTIPLY', math_('SUBTRACT', dye, .5), 5*weave['uneven']))
    shade = math_('MULTIPLY', shade, math_('MULTIPLY_ADD', top, 1-weave['weft'], weave['weft']))
    # Less light reaches the gaps between the threads.
    shade = math_('MULTIPLY', shade, graph.ramp(height, .2, 1.5, .3, 1.25))
    return math_('MULTIPLY', height, weave['relief']), shade, top


# --- Seams -------------------------------------------------------------------

def loops(faces):
    """The open edges of a mesh as closed chains of vertices."""
    edge = np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1)
    edge, uses = np.unique(edge, axis=0, return_counts=True)
    near = {}
    for a, b in edge[uses == 1].tolist():
        near.setdefault(a, []).append(b)
        near.setdefault(b, []).append(a)
    chains = []
    while near:
        chain = [next(iter(near))]
        while True:
            ahead = next((v for v in near.get(chain[-1], ()) if v not in chain[-2:]), None)
            for v in near.pop(chain[-1], ()):
                if chain[-1] in near.get(v, ()):
                    near[v].remove(chain[-1])
            if ahead is None or ahead not in near:
                break
            chain.append(ahead)
        if len(chain) > 2:
            chains.append(chain)
    return chains


def seams(shape, reach=.06):
    """Adds two layers to a sewn garment: how far each vertex is from the edge
    of its piece of cloth, up to `reach`, and how far along that edge. Both are
    measured on the pattern, so folds don't change them."""
    flat, faces = shape['layers']['uv0'].astype(np.float64)*repeat, shape['faces']
    away, along = np.full(len(flat), reach), np.zeros(len(flat))
    piece = np.arange(len(flat))
    while True:
        # Every vertex takes the lowest number of its triangle.
        low, before = piece[faces].min(1), piece.copy()
        for k in range(3):
            np.minimum.at(piece, faces[:, k], low)
        piece = piece[piece]
        if (piece == before).all():
            break
    number, size = np.unique(piece[faces[:, 0]], return_counts=True)
    start = 0
    for one in number[size > 60]:
        points, lengths = [], []
        own = faces[piece[faces[:, 0]] == one]
        if shape['layers']['seamed'][one, 0] < .5:
            continue
        for chain in loops(own):
            ring = flat[chain+chain[:1]]
            step = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]
            many = np.arange(0, step[-1], .0005)
            points.append(np.stack([np.interp(many, step, ring[:, k]) for k in (0, 1)], 1))
            lengths.append(many+start)
            start += step[-1]+1
        if not points:
            continue
        points, lengths = np.concatenate(points), np.concatenate(lengths)
        tree = KDTree(len(points))
        for i, (a, b) in enumerate(points.tolist()):
            tree.insert((a, b, 0), i)
        tree.balance()
        for i in np.unique(own).tolist():
            _, near, gap = tree.find((flat[i, 0], flat[i, 1], 0))
            if gap < reach:
                away[i], along[i] = gap, lengths[near]
    shape['layers']['seam'] = np.stack([away, along], 1).astype(np.float64)


def pulled(away, along, rows, stitch=.003):
    """How far the cloth stands out beside a stitched seam. A second layer lies
    under the edge, the thread cuts in, and the cloth gathers between."""
    edge = away < .05
    height = .0005*(1-smooth(away, .010, .0125))-.0008*np.clip(1-away/.0014, 0, 1)**2
    for row in rows:
        cut = np.exp(-((away-row)/.0008)**2)
        height -= cut*(.00022+.00016*np.cos(2*math.pi*along/stitch))
    slant = along+.45*away
    gather = .6*wave(slant/.0052, 1)+.6*wave(slant/.0093, 2)
    gather = gather*(.55+.45*wave(along/.05, 3))*smooth(away, 0, .004)*(1-smooth(away, .007, .0135))
    return np.where(edge, height+.00042*gather, 0).astype(np.float32)


def stitched(shape, row, stitch=.003, gap=.0005, thick=.00017, pieces=None):
    """The stitches of one row as short curves of five points on the surface:
    points and the radius of each."""
    away, along = shape['layers']['seam'].T
    faces, xyz, normal = shape['faces'], shape['position'], shape['normal']
    side = away[faces] > row
    cut = side.any(1) & ~side.all(1) & (away[faces].max(1) < .05) & (np.ptp(along[faces], axis=1) < .02)
    places = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        use = cut & (side[:, a] != side[:, b])
        i, j = faces[use, a], faces[use, b]
        t = ((row-away[i])/(away[j]-away[i]))[:, None]
        places.append(np.c_[along[i]+t[:, 0]*(along[j]-along[i]), xyz[i]*(1-t)+xyz[j]*t, normal[i]*(1-t)+normal[j]*t])
    if not places or not sum(map(len, places)):
        return np.zeros((0, 5, 3)), np.zeros((0, 5))
    places = np.concatenate(places)
    places = places[np.argsort(places[:, 0])]
    random = np.random.default_rng(round(row*1e6))
    begin = np.arange(places[0, 0], places[-1, 0], stitch)
    s = begin[:, None]+gap/2+(stitch-gap)*np.linspace(0, 1, 5)
    points, up = (np.stack([np.interp(s, places[:, 0], places[:, k+c]) for k in range(3)], 2) for c in (1, 4))
    up /= np.linalg.norm(up, axis=2, keepdims=True).clip(1e-9)
    ways = points[:, -1]-points[:, 0]
    chord = np.linalg.norm(ways, axis=1)
    # Leave out what would bridge a corner or a piece without this row.
    near = np.abs(places[np.searchsorted(places[:, 0], s.ravel()).clip(0, len(places)-1), 0]-s.ravel()).reshape(s.shape).max(1)
    keep = (chord > .75*(stitch-gap)) & (chord < 1.2*(stitch-gap)) & (near < .002)
    points, up, ways, chord = points[keep], up[keep], ways[keep], chord[keep]
    across = np.cross(up[:, 2], ways/chord[:, None])
    # No seam runs quite straight, and each stitch lies a little askew.
    skew = random.normal(0, .00009, (len(points), 1))+random.normal(0, .00016, (len(points), 1))*np.linspace(-1, 1, 5)
    points = points+across[:, None]*skew[:, :, None]
    rise = np.array([-1.3, .35, .75, .35, -1.3])*thick
    return points+up*rise[None, :, None], np.tile(np.array([.8, 1, 1, 1, .8])*thick, (len(points), 1))*random.uniform(.9, 1.1, (len(points), 1))


def sew(shape, true_normals, welded):
    """Presses the seams into the cloth and returns the rows of stitches."""
    away, along = shape['layers']['seam'].T
    kind = shape['layers']['seamed'][:, 0]
    rows = (.0055,)
    height = np.where(kind > 1.5, pulled(away, along, rows), np.where(kind > .5, pulled(away, along, ()), 0))
    # The turned edge between the two faces of the cloth goes with the outer one.
    place = welded(shape['position'])
    most = np.zeros(place.max()+1)
    np.add.at(most, place, height)
    count = np.bincount(place, height != 0).clip(1)
    height = np.where(kind > .5, height, np.where(away >= .06, (most/count)[place], 0))
    soft, before = shape['normal'], dict(shape)
    true_normals(before)
    shape['position'] = (shape['position']+height[:, None]*soft).astype(np.float32)
    true_normals(shape)
    shape['normal'] = soft+shape['normal']-before['normal']
    shape['normal'] = (shape['normal']/np.linalg.norm(shape['normal'], axis=1, keepdims=True).clip(1e-9)).astype(np.float32)
    away[kind < 1.5] = .06
    lines = [stitched(shape, row) for row in rows]
    del shape['layers']['seam'], shape['layers']['seamed']
    return lines


# --- Fibres ------------------------------------------------------------------

def fibres(shape, weave, sight, woven, most=400000):
    """Loose ends of fibres that stand off the threads and catch the light
    along an edge: points, five for each, their radius and a vertex nearby.
    None grow outside the picture, on the far side or where `woven`, a flag
    for each vertex, says no."""
    corner = shape['position'][shape['faces']]
    seen = woven[shape['faces'][:, 0]]
    if sight.camera:
        middle = corner.mean(1)
        ahead = sight.turn[:, 2] if sight.flat else sight.at-middle
        ahead = (ahead*shape['normal'][shape['faces'][:, 0]]).sum(1)/np.linalg.norm(ahead, axis=-1)
        seen = seen & sight.seen(middle, .02) & (ahead > -.15)
    corner = corner[seen]
    area = np.linalg.norm(np.cross(corner[:, 1]-corner[:, 0], corner[:, 2]-corner[:, 0]), axis=1)/2
    if not area.sum():
        return np.zeros((0, 5, 3)), np.zeros((0, 5)), np.zeros(0, int)
    count = int(min(most, area.sum()*1e6*weave['fuzz']))
    random = np.random.default_rng(11)
    pick = np.searchsorted(np.cumsum(area)/area.sum(), random.random(count)).clip(0, len(area)-1)
    a, b = random.random((2, count, 1))
    a, b = np.where(a+b > 1, 1-a, a), np.where(a+b > 1, 1-b, b)
    corner = corner[pick]
    root = corner[:, 0]+a*(corner[:, 1]-corner[:, 0])+b*(corner[:, 2]-corner[:, 0])
    first = shape['faces'][seen][pick, 0]
    up = shape['normal'][first]
    way = random.normal(size=(count, 3))
    way -= (way*up).sum(1, keepdims=True)*up
    way /= np.linalg.norm(way, axis=1, keepdims=True).clip(1e-9)
    side = np.cross(up, way)
    # Most lie flat, a few stand up. A fibre curls once or twice.
    lean = random.beta(1.4, 2.6, count)*1.35
    long = weave['hair']*random.lognormal(0, .45, count).clip(.3, 2.6)
    curl, turn = random.normal(0, 1.1, (2, count))
    t = np.linspace(0, 1, 5)
    rise, bend = lean[:, None]+curl[:, None]*(t-.3), turn[:, None]*t
    step = np.cos(rise)[..., None]*(np.cos(bend)[..., None]*way[:, None]+np.sin(bend)[..., None]*side[:, None])+np.abs(np.sin(rise))[..., None]*up[:, None]
    points = root[:, None]+np.cumsum(step, axis=1)*(long/5)[:, None, None]
    return points, np.tile(np.array([1, 1, .9, .7, .4])*8e-6, (count, 1)), first
