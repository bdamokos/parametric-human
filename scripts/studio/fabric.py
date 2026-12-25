"""What woven cloth is made of, for film.py: threads and loose fibres. Sizes are
in metres unless a comment says otherwise."""
import math

import numpy as np

# The texture coordinates of a garment count repeats of 64 mm, along the
# threads as the pieces were cut. `ends` and `picks` are the threads in one
# repeat, lengthwise and crosswise. Of `repeat` crossings the lengthwise thread
# lies on top in `floats`. `uneven` is how much the threads differ in depth of
# colour, `weft` how light the crosswise ones are and `sunk` how deep they lie,
# `fuzz` the loose fibres per square millimetre and `hair` their length.
repeat = .064
plain = dict(repeat=2, floats=1, relief=.00012, uneven=.08, weft=1, sunk=0, shine=.35, fuzz=.6, hair=.0011)
weaves = {
    'canvas': plain | dict(ends=96, picks=84, relief=.00026, uneven=.16, weft=1.06, fuzz=.8),
    'twill': plain | dict(ends=140, picks=112, repeat=4, floats=3, relief=.00023, uneven=.16, weft=.87, sunk=.45, shine=.6),
}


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
        t = math_('FRACT', math_('DIVIDE', math_('ADD', across, number), weave['repeat']))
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
