"""The head and hands of an infant, read vertex by vertex from the MakeHuman data.

An infant figure is always dressed. Its clothes are its body, and only a head, a
neck and two hands reach out of them. The source file also holds other vertices.
Their lines are skipped, so their positions are never parsed.
"""
import numpy as np

from ..child.cloth import monotone
from ..child.source import HAND, HEAD, HELPERS, MARKERS, ChildSource
from ..source import smooth

# Small features and full cheeks on top of the source's infant stage.
FEATURES = {
    'cheek/{s}-cheek-volume-incr': .20,
    'nose/nose-scale-vert-decr': .35, 'nose/nose-scale-depth-decr': .30, 'nose/nose-point-up': .25, 'nose/nose-scale-horiz-decr': .25,
    'mouth/mouth-scale-horiz-decr': .22, 'mouth/mouth-upperlip-height-incr': .25, 'mouth/mouth-upperlip-volume-incr': .12,
    'mouth/mouth-lowerlip-height-decr': .40, 'mouth/mouth-lowerlip-width-incr': .25,
    'chin/chin-prominent-decr': .30,
}
MOUTH = .0305       # height of the mouth over the chin, in metres
NOSE = .51, .42     # height of the base of the nose between mouth and eye, in the source and here
CROWN = .009        # how much lower the crown lies than on a skull stretched to the survey, in metres
BROAD = .060        # extra breadth over the temples, as a share
PLUMP = 1.16        # breadth and thickness of the hand against the source's
SLEEVE = .006       # how far the skin goes on inside a cuff, from the wrist, in metres


class BabySource(ChildSource):
    """Stands in for ChildSource, from the infant stage of the source alone."""

    def _read(self):
        """Faces and groups first, then the positions of the vertices in use."""
        uv, polygons, members, group, count = [], [], {}, None, 0
        path = self.path/'data/3dobjs/base.obj'
        with open(path) as file:
            for line in file:
                key, *rest = line.split() or ['']
                if key == 'v':
                    count += 1
                elif key == 'vt':
                    uv.append(tuple(map(float, rest[:2])))
                elif key == 'g':
                    group = rest[0]
                elif key == 'f':
                    pairs = [tuple(int(v)-1 for v in corner.split('/')[:2]) for corner in rest]
                    ids = [a for a, _ in pairs]
                    members.setdefault(group, set()).update(ids)
                    if group == 'body':
                        polygons.append((ids, [b for _, b in pairs]))
        self._members = {name: np.array(sorted(ids), int) for name, ids in members.items()}
        self._edges = np.unique(np.sort([pair for ids, _ in polygons for pair in zip(ids, np.roll(ids, -1))], axis=1), axis=0)
        wanted = self._wanted(count)
        points = np.zeros((count, 3))
        with open(path) as file:
            lines = (line for line in file if line.startswith('v '))
            for i, line in enumerate(lines):
                if wanted[i]:
                    x, y, z = map(float, line.split()[1:4])
                    points[i] = x, -z, y
        return points*.1, polygons, np.array(uv, np.float32)

    def _wanted(self, count):
        """Skin of the head, neck and hands, with the helpers inside them."""
        share, wanted = np.zeros((count, 2)), np.zeros(count, bool)
        for name, pairs in self._rig_data('weights').items():
            part = 0 if name in HEAD else 1 if name.startswith(HAND) else None
            if pairs and part is not None:
                ids, values = np.array(pairs).T
                share[ids.astype(int), part] += values
        outer = self._members['body']
        wanted[outer] = (share[outer, 0] > .25) | (share[outer, 1] > .02)
        markers = tuple(m.replace('{s}', s) for m in MARKERS for s in 'lr')
        for name, ids in self._members.items():
            if name in HELPERS or name.startswith(markers):
                wanted[ids] = True
        return wanted

    def _stack(self, look):
        result = {}
        for sex, share in {'female': 1-look['gender'], 'male': look['gender']}.items():
            for origin, mix in look['origin'].items():
                result[f'macrodetails/{origin}-{sex}-baby'] = share*mix
            result[f'macrodetails/universal-{sex}-baby-averagemuscle-averageweight'] = share
        for name, weight in FEATURES.items():
            for side in 'lr' if '{s}' in name else ' ':
                result[name.replace('{s}', side)] = weight
        return result

    def _shape(self, hand):
        """A short face under a broad, round skull."""
        p, k = self.rest, 1/self.shrink
        near = self.keep & (abs(p[:, 0]) < .12) & (p[:, 2] > -.02) & ~self.hands['l'] & ~self.hands['r']
        eye, mouth = p[self.groups['helper-l-eye'], 2].mean(), p[self.groups['lips'], 2].mean()
        high = max(mouth, MOUTH*k)
        knots = np.array([-1, 0, mouth, mouth+NOSE[0]*(eye-mouth), eye, 2*eye, 1])
        level = lambda z: monotone(knots, np.array([-1, 0, high, high+NOSE[1]*(eye-high), eye, 2*eye, 1]), z)
        z = p[near, 2]
        ahead = smooth(.035, -.02, p[near, 1]-p[self.groups['helper-l-eye'], 1].mean()-.02)
        slope = (level(z+.001)-level(z-.001))/.002
        p[near, 2] = z+ahead*(level(z)-z)
        self.linear[near, 2] *= 1+ahead*(slope-1)
        wide = 1+BROAD*np.exp(-((z-eye-.034*k)/(.036*k))**2)
        x = abs(p[near, 0]*wide)
        # The ears lie closer to the head than an adult's.
        rim = .0545*k
        side = x-.38*np.maximum(0, x-rim)*smooth(eye+.032*k, eye+.018*k, z)
        p[near, 0] = np.sign(p[near, 0])*side
        # The crown is low and broad, and rounds off evenly.
        crown = near & (p[:, 2] > eye+.018*k)
        q = p[crown]
        q[:, 2] -= CROWN*k*((q[:, 2]-eye-.018*k)/(q[:, 2].max()-eye-.018*k))**2
        middle = np.array([0, .5*(q[:, 1].min()+q[:, 1].max()), eye+.012*k])
        half = np.array([abs(q[:, 0]).max(), .5*np.ptp(q[:, 1]), q[:, 2].max()-middle[2]])
        ball = middle+(q-middle)/((abs(q-middle)/half)**2.3).sum(axis=1, keepdims=True)**(1/2.3)
        p[crown] = q+.85*smooth(eye+.020*k, eye+.052*k, q[:, 2])[:, None]*(ball-q)
        self._soften(near, eye)

    def _soften(self, near, eye):
        """Full cheeks beside the mouth, a button nose and a short chin over a soft fold."""
        self._even(near, eye)
        p, k = self.rest, 1/self.shrink
        ids = np.flatnonzero(near)
        q = p[ids]/k
        x, z, eye = abs(q[:, 0]), q[:, 2], eye/k
        back = q[:, 1]-p[self.groups['helper-l-eye'], 1].mean()/k
        chin = back[(x < .004) & (abs(z) < .004)].min()
        bump = lambda value, middle, reach: np.exp(-((value-middle)/reach)**2)
        cheek = bump(x, .034, .017)*bump(z, .030, .016)*smooth(.014, .028, x)*smooth(.045, .020, back)
        under = bump(x, .030, .016)*bump(z, .048, .012)*smooth(.016, .026, x)*smooth(.040, .018, back)
        nose = smooth(.014, .003, x)*smooth(.040, .048, z)*smooth(-.004, -.012, back)
        tip = nose*smooth(eye-.004, .052, z)
        low = smooth(.026, .004, x)*smooth(-.009, .001, z)*smooth(.017, .006, z)*smooth(chin+.018, chin+.006, back)
        fold = smooth(.030, .006, x)*bump(back, chin+.014, .008)*smooth(.008, -.002, z)
        q[:, 0] += .0020*np.sign(q[:, 0])*cheek
        q[:, 1] += -.0028*cheek-.0010*under+.0014*tip+.0024*low-.0008*fold
        q[:, 2] += .0012*tip+.0016*low-.0018*fold
        # The lids lie in a shallow socket under a flat brow.
        brow = smooth(eye+.003, eye+.017, z)*smooth(eye+.050, eye+.014, z)*smooth(.048, .026, x)
        brow = brow+.4*bump(x, .010, .006)*bump(z, eye+.009, .006)
        # The soft, low bridge of the nose stays in front of it.
        q[:, 1] += .0036*brow*(1-smooth(.013, .004, x)*smooth(eye+.022, eye+.009, z))*smooth(.030, .012, back)
        # From the ears the cheeks run down to the chin in one round line.
        jowl = bump(z, .026, .017)*smooth(.022, .042, x)*smooth(.075, .045, back)
        temple = bump(z, eye+.012, .012)*smooth(.040, .052, x)*smooth(.062, .040, back)
        q[:, 0] += np.sign(q[:, 0])*(.0040*jowl+.0022*temple)
        p[ids] = q*k

    def _even(self, near, eye, passes=14):
        """Let the skin of the cheeks, the temples and the forehead run on without a ledge.

        The features and the ears keep their shape."""
        p, k = self.rest, 1/self.shrink
        x, z, back = abs(p[:, 0])/k, p[:, 2]/k, (p[:, 1]-p[self.groups['helper-l-eye'], 1].mean())/k
        eye = eye/k
        free = near*smooth(.008, .020, z)*smooth(eye+.030, eye+.012, z)*smooth(.055, .035, back)
        free = free*(1-smooth(.024, .016, np.hypot(x-.0217, 1.25*(z-eye-.001))))
        free = free*(1-smooth(.021, .013, x)*smooth(.066, .058, z)*smooth(.018, .026, z))
        free = free*(1-smooth(.022, .015, np.hypot(x, 1.6*(z-MOUTH-.001))))*(1-smooth(.015, .010, np.hypot(x, z-.050)))
        ears = np.zeros(len(p))
        ears[self.groups['ears']] = 1
        a, b = self._edges[near[self._edges].all(axis=1)].T
        count = np.bincount(np.r_[a, b], minlength=len(p)).clip(1)
        around = lambda f: np.column_stack([np.bincount(np.r_[a, b], np.r_[c[b], c[a]], len(p)) for c in f.T])/count[:, None]
        for _ in range(3):
            ears = np.maximum(ears, around(ears[:, None])[:, 0])
        free = (free*(1-ears.clip(0, 1)))[:, None]
        for _ in range(passes):
            p += .5*free*(around(p)-p)

    def _fit(self, head, hand, heights):
        super()._fit(head, hand, heights)
        self._shape(hand)
        # The skin ends at the base of the neck, inside the collar.
        p, k = self.rest, 1/self.shrink
        cut = head & (p[:, 2] < -.028*k)
        head[cut] = self.keep[cut] = False
        p[cut] = 0
        deep = head & (p[:, 2] < -.010*k)
        p[deep, 2] = -.010*k+(p[deep, 2]+.010*k)*.75
        # The skin of a hand ends just inside its cuff.
        for side, ids in self.hands.items():
            wrist = self.marker(self.rest, f'joint-{side}-hand')
            way = self.marker(self.rest, f'joint-{side}-finger-3-1')-wrist
            way /= np.linalg.norm(way)
            # Short plump fingers.
            far = (self.rest[ids]-wrist) @ way
            along, plump = np.outer(far, way), 1+(PLUMP-1)*smooth(0, .3*self.size['handLength']/self.shrink, far)[:, None]
            self.rest[ids] = wrist+along+plump*(self.rest[ids]-wrist-along)
            inside = (self.rest-wrist) @ way < -SLEEVE/self.shrink
            cut = ids & hand & inside
            hand[cut] = self.keep[cut] = ids[cut] = False
            self.rest[cut] = 0
        for name, ids in self.groups.items():
            self.groups[name] = ids[self.keep[ids]]
