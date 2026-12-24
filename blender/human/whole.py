"""The whole face of a felt smile and of a laugh.

Both are designed as finished expressions, from the hairline to the neck, and
turned into two targets. `expr_smile_duchenne` alone is the open smile.
`expr_laugh` is what a laugh has beyond that smile and the open jaw. So the sum
that the runtime draws is the expression that was designed.

Everything here is in millimetres: x to the left of the figure from the midline,
y back and z up from the point halfway between the eyes.
"""
import numpy as np

SMILE = {'expr_smile_duchenne': 1.}
LAUGH = {'expr_smile_duchenne': 1., 'expr_laugh': 1., 'expr_jaw_drop': .5}
SPAN = 60.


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
    `lower` are points of the teeth and gums. `moves` holds the other targets."""

    def __init__(self, p, tri, d, across, up, eye, ball, upper, lower, jaw, moves):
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
    rise = 2.7*edge*top*(1-.65*smooth(0, 12, d)-.35*smooth(12, 26, d))*np.clip(1-a*a, 0, 1)**1.5*reach
    stay = 5*edge*low*smooth(26, 5, d)*(1-a**3)*reach
    k = min(1., both)
    jaws = {'jaw_open': 1, 'expr_jaw_drop': .55, 'expr_lip_part': .14}
    open_ = float(smooth(0, .25, sum(s*w(n) for n, s in jaws.items())))
    felt = float(smooth(.2, .95, w('expr_smile_duchenne')))
    for name in jaws:
        if w(name):
            out -= (k*w(name)*hold)[:, None]*moves[name]
    spread = np.sign(face.across)*1.3*hold/.8
    out[:, 0] += k*open_*spread
    out[:, 1] += k*open_*abs(spread)
    up = 1-.8*max(w('expr_upper_lip_raise_l'), w('expr_upper_lip_raise_r'))
    # The chart of the runtime is tilted with the mouth by six degrees.
    lift = max(felt, k*open_)*(up*rise-(1-w('expr_lower_lip_depress'))*stay)
    out[:, 2] += np.cos(.10472)*lift
    out[:, 1] -= np.sin(.10472)*lift
    return out


def targets(face, smile, laugh):
    """The two targets whose sums are these finished expressions. `smile` and
    `laugh` move every point of the face from rest."""
    out = {'expr_smile_duchenne': smile-busy(face, SMILE)}
    rest = LAUGH['expr_jaw_drop']*face.moves['expr_jaw_drop']+busy(face, {**LAUGH, 'expr_laugh': 0})
    out['expr_laugh'] = laugh-out['expr_smile_duchenne']-rest
    # Skin that moves by less than anyone can see stays where it is.
    size = np.linalg.norm(out['expr_laugh'], axis=1)
    out['expr_laugh'] *= smooth(.03, .08, size)[:, None]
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
    """The finished smile and laugh as movements from rest. This is the present
    smile and a laugh put together from the other targets, as a place to start."""
    moves = face.moves
    smile = moves['expr_smile_duchenne']+busy(face, SMILE)
    old = {'expr_smile_duchenne': .92, 'expr_nostril_flare': .15, 'expr_upper_lip_raise_l': .37, 'expr_upper_lip_raise_r': .4,
           'expr_nose_wrinkle': .25, 'expr_jaw_drop': .5, 'expr_lower_lip_depress': .72, 'expr_lip_part': .33}
    return smile, posed(face, old)-face.p
