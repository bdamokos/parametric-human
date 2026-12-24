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
    'cheek/{s}-cheek-volume-incr': .28, 'cheek/{s}-cheek-inner-incr': .15,
    'nose/nose-scale-vert-decr': .35, 'nose/nose-scale-depth-decr': .30, 'nose/nose-point-up': .25, 'nose/nose-scale-horiz-decr': .25,
    'mouth/mouth-scale-horiz-decr': .15,
    'chin/chin-prominent-decr': .20,
}
MOUTH = .0305       # height of the mouth over the chin, in metres
NOSE = .51, .42     # height of the base of the nose between mouth and eye, in the source and here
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
        wide = 1+.040*np.exp(-((z-eye-.050*k)/(.036*k))**2)-.05*smooth(eye-.005*k, .012*k, z)*smooth(-.01*k, .012*k, z)
        x = abs(p[near, 0]*wide)
        # The ears lie closer to the head than an adult's.
        rim = .0545*k
        side = np.where((x > rim) & (z < eye+.022*k), rim+.62*(x-rim), x)
        p[near, 0] = np.sign(p[near, 0])*side
        # The crown rounds off like an egg.
        crown = near & (p[:, 2] > eye+.018*k)
        q = p[crown]
        middle = np.array([0, .5*(q[:, 1].min()+q[:, 1].max()), eye+.012*k])
        half = np.array([abs(q[:, 0]).max(), .5*np.ptp(q[:, 1]), q[:, 2].max()-middle[2]])
        egg = middle+(q-middle)/((abs(q-middle)/half)**2.5).sum(axis=1, keepdims=True)**.4
        p[crown] = q+.6*smooth(eye+.020*k, eye+.052*k, q[:, 2])[:, None]*(egg-q)

    def _fit(self, head, hand, look):
        super()._fit(head, hand, look)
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
