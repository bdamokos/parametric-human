"""The whole face of a felt smile and of a laugh.

Both are designed as finished expressions, from the hairline to the neck, and
turned into two targets. `expr_smile_duchenne` alone is the open smile.
`expr_laugh` is what a laugh has beyond that smile and the open jaw. So the sum
that the runtime draws is the expression that was designed.

Everything here is in millimetres: x to the left of the figure from the midline,
y back and z up from the point halfway between the eyes.
"""
import numpy as np

from .rounded import poses as round_lips
from .sculpt import poses

SMILE = {'expr_smile_duchenne': 1.}
LAUGH = {'expr_smile_duchenne': 1., 'expr_laugh': 1., 'expr_jaw_drop': .5}
SPAN = 60.
SIDE = .85  # each half of the polite smile at full strength


def smooth(a, b, value):
    t = np.clip((np.asarray(value, float)-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


class Face:
    """The skin of the head at rest.

    `p` are its points and `tri` its triangles. `d`, `across` and `up` are the
    chart of the mouth: millimetres along the skin from the line where the lips
    meet (positive on the face, negative on the lining, 99 out of reach), and the
    cosine and sine of the angle round the opening. `eye` is the distance of an
    eye from the midline, `ball` its radius, `eye_y` its depth. `upper` and
    `lower` are points of the teeth and gums, `jaw(weights, points)` carries points
    of the lower jaw along, and `moves` holds the other targets. `scale` is the
    size of the mouth against an adult's. The cheek is `fine` where the skin along
    the fold of a smile has been split."""
    fine = False

    def __init__(self, p, tri, d, across, up, eye, ball, upper, lower, jaw, moves, scale=1.):
        self.scale = scale
        self.p, self.tri, self.d, self.across, self.up = p, tri, d, across, up
        self.eye, self.ball, self.upper, self.lower, self.jaw, self.moves = eye, ball, upper, lower, jaw, moves
        self.x, self.y, self.z = p.T
        self.side = np.where(self.x < 0, -1., 1.)
        ends = np.sort(np.concatenate((tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]])), axis=1)
        self.edges = np.unique(ends, axis=0)
        self.outer = d > 0
        middle = (abs(self.x) < 4) & (self.z < -70) & (self.z > -150)
        self.chin = -self.z[middle & (self.y < np.quantile(self.y[middle], .4))].min()
        ring = abs(d) < 1.5
        self.corner = np.array([(p[ring & (across*s > .97)]*[s, 1, 1]).mean(axis=0) for s in (1, -1)]).mean(axis=0)
        self.normal = self.normals(p)

    def normals(self, p):
        """Unit normals, each corner weighted with its angle."""
        a, b, c = (p[self.tri[:, i]] for i in range(3))
        face = np.cross(b-a, c-a)
        face /= np.linalg.norm(face, axis=1, keepdims=True).clip(1e-12)
        out = np.zeros_like(p)
        for i, (u, v, w) in enumerate(((a, b, c), (b, c, a), (c, a, b))):
            e, f = v-u, w-u
            angle = np.arccos(np.clip((e*f).sum(axis=1)/(np.linalg.norm(e, axis=1)*np.linalg.norm(f, axis=1)).clip(1e-12), -1, 1))
            np.add.at(out, self.tri[:, i], face*angle[:, None])
        return out/np.linalg.norm(out, axis=1, keepdims=True).clip(1e-12)

    def even(self, values, share, rounds=8):
        """Average values with their neighbours on the skin where `share` is above 0."""
        a, b = self.edges.T
        count = np.bincount(self.edges.ravel(), minlength=len(self.p)).clip(1)
        values = np.array(values, float)
        flat = values.reshape(len(values), -1)
        for _ in range(rounds):
            total = np.zeros_like(flat)
            np.add.at(total, a, flat[b])
            np.add.at(total, b, flat[a])
            flat += .5*np.reshape(share, (-1, 1))*(total/count[:, None]-flat)
        return values


def busy(face, weights):
    """What src/mouth/smile.mjs adds to these weights, in millimetres. Keep both alike."""
    w = lambda name: weights.get(name, 0)
    out = np.zeros_like(face.p)
    both = w('smile')+w('expr_smile_duchenne')
    a, d, moves = abs(face.across), face.d, face.moves
    reach = (d > -45) & (d < SPAN)
    top = smooth(-.15, .15, face.up)
    low, inner, edge = 1-top, smooth(-26, -8, d), smooth(-16, -2, d)
    lip = low*smooth(26, 6, d)
    hold = .8*smooth(.0, 1, (a-(.3+.35*lip))/(.65-.3*lip))*smooth(58, 30, d)*inner*reach
    rise = 2.7*face.scale*edge*top*(1-.65*smooth(0, 12, d)-.35*smooth(12, 26, d))*np.clip(1-a*a, 0, 1)**1.5*reach
    stay = 5*face.scale*edge*low*smooth(26, 5, d)*(1-a**3)*reach
    k = min(1., both)
    jaws = {'jaw_open': 1, 'expr_jaw_drop': .55, 'expr_lip_part': .14}
    open_ = float(smooth(0, .25, sum(s*w(n) for n, s in jaws.items())))
    felt = float(smooth(.2, .95, w('expr_smile_duchenne')))
    for name in jaws:
        if w(name):
            out -= (k*w(name)*hold)[:, None]*moves[name]
    spread = np.sign(face.across)*1.3*face.scale*hold/.8
    out[:, 0] += k*open_*spread
    out[:, 1] += k*open_*abs(spread)
    up = 1-.8*max(w('expr_upper_lip_raise_l'), w('expr_upper_lip_raise_r'))
    # The chart of the runtime is tilted with the mouth by six degrees.
    lift = max(felt, k*open_)*(up*rise-(1-w('expr_lower_lip_depress'))*stay)
    out[:, 2] += np.cos(.10472)*lift
    out[:, 1] -= np.sin(.10472)*lift
    return out


def targets(face, smile, laugh, polite):
    """The targets whose sums are these finished expressions. `smile`, `laugh`
    and `polite` move every point of the face from rest."""
    out = {'expr_smile_duchenne': smile-busy(face, SMILE)}
    rest = LAUGH['expr_jaw_drop']*face.moves['expr_jaw_drop']+busy(face, {**LAUGH, 'expr_laugh': 0})
    out['expr_laugh'] = laugh-out['expr_smile_duchenne']-rest
    # Skin that moves by less than anyone can see stays where it is.
    size = np.linalg.norm(out['expr_laugh'], axis=1)
    out['expr_laugh'] *= smooth(.03, .08, size)[:, None]
    out['smile'] = polite
    left = smooth(-10*face.scale, 10*face.scale, face.x)[:, None]
    out['expr_smile_social_l'], out['expr_smile_social_r'] = SIDE*left*polite, SIDE*(1-left)*polite
    return out


def posed(face, weights, moves=None):
    """Every point under these weights, before the lips meet the teeth."""
    moves = {**face.moves, **(moves or {})}
    out = face.p+busy(face, weights)
    for name, w in weights.items():
        if w:
            out = out+w*moves[name]
    return out


def design(face):
    """The finished smile, laugh and polite smile as movements from rest."""
    return poses(face)


def turns(face, smile, laugh):
    """Normals of the two targets. The runtime moves the lips further than the
    targets do, and adds up the normals of the targets alone, so these add up to
    the true normals of the finished smile and laugh."""
    rest, moves = face.normal, face.moves
    first = face.normals(face.p+smile)-rest
    jaw = face.normals(face.p+moves['expr_jaw_drop'])-rest
    return {'expr_smile_duchenne': first, 'expr_laugh': face.normals(face.p+laugh)-rest-first-LAUGH['expr_jaw_drop']*jaw}


def draw(source, rest, start, eyes, chart, expression, bite, swing, scale, size=1., patches=(), rounding='finer'):
    """Replace the smiles and, where the lips are finer, the rounded lips, add the laugh, and return the normals of the felt smile
    and the laugh for the vertices of the body. The smiles are designed on the face
    `start` and lead there from `rest`. `bite` holds the points of the upper and the lower
    teeth and gums, `swing(weights, points)` moves the lower ones, and `size` is
    the real size of a head that is built larger. With the `rounding` of the source the
    rounded lips stay as MakeHuman has them."""
    mm = 1000*size
    middle = np.array([0, *eyes['l'][0][1:]])
    place = lambda q: (q-middle)*mm
    skin = place(start[source.body])
    near = (skin[:, 2] > -210) & (abs(skin[:, 0]) < 105)
    ids = np.flatnonzero(near)
    order = np.full(len(skin), -1)
    order[ids] = np.arange(len(ids))
    tri = np.array([(f[0], f[i], f[i+1]) for f in source.faces for i in range(1, len(f)-1)])
    tri = order[tri]
    tri = tri[(tri >= 0).all(axis=1)]
    known = chart.known & (chart.d < 58)
    d, across, up = np.full(len(rest), 99.), np.zeros(len(rest)), np.zeros(len(rest))
    d[chart.ids[known]] = np.maximum(chart.d[known], -.9*SPAN)
    across[chart.ids[known]], up[chart.ids[known]] = chart.across[known], chart.upper[known]
    d, across, up = (values[source.body][ids] for values in (d, across, up))
    moves = {name: delta[source.body][ids]*mm for name, delta in expression.items()}
    jaw = lambda weights, points: place(swing(weights, points/mm+middle))
    face = Face(skin[ids], tri, d, across, up, eyes['l'][0][0]*mm, eyes['l'][1]*mm, *map(place, bite), jaw, moves, scale*mm)
    face.fine = 'cheeks' in patches
    smile, laugh, polite = design(face)
    made = targets(face, smile, laugh, polite)
    if 'lips' in patches and rounding == 'finer':
        made.update(round_lips(face))
    for name, move in made.items():
        whole = np.zeros_like(rest)
        whole[source.body[ids]] = move/mm
        expression[name] = whole
    half = smooth(-10*face.scale, 10*face.scale, rest[:, :1]*mm)
    for name, share in {'smile': 1, 'expr_smile_duchenne': 1, 'expr_smile_social_l': half, 'expr_smile_social_r': 1-half}.items():
        expression[name] += share*(start-rest)
    first = face.normal-face.normals(place(rest[source.body])[ids])
    out = {}
    for name, turn in turns(face, smile, laugh).items():
        still = (abs(expression[name][source.body[ids]]).max(axis=1) < 1e-7) & (np.linalg.norm(turn, axis=1) < .02)
        out[name] = np.zeros((len(skin), 3))
        out[name][ids] = np.where(still[:, None], 0, turn+first*(name == 'expr_smile_duchenne'))
    return out
