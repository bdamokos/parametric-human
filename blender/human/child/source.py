"""Heads and hands of children and teenagers, read vertex by vertex from the MakeHuman data.

A child figure is a dressed figure: a head, a neck and two hands that reach into
a collar and two cuffs. Only those vertices are ever read. Every other entry of
the arrays stays zero, so no body exists here at any step.

Work happens at the size of an adult head, because the lids, lips and teeth are
built in millimetres of an adult face. `shrink` takes the result to its real size.
"""
import gzip
import runpy
from functools import cached_property

import bpy
import numpy as np

from ..source import Source, mpfb, smooth
from .cloth import monotone

# MakeHuman's macro ages: one year at 0, ten years at .1875, 25 years at .5.
STAGES = (('baby', 1.), ('child', 10.), ('young', 25.))
HEAD = ('head', 'neck_01')
HAND = ('hand_', 'thumb_', 'index_', 'middle_', 'ring_', 'pinky_')
HELPERS = ('helper-l-eye', 'helper-r-eye', 'helper-upper-teeth', 'helper-lower-teeth', 'helper-tongue',
           *(f'helper-{s}-eyelashes-{k}' for s in 'lr' for k in (1, 2)))
MARKERS = ('joint-head', 'joint-neck', 'joint-jaw', 'joint-mouth', 'joint-tongue', 'joint-{s}-eye', 'joint-{s}-hand',
           'joint-{s}-finger', 'joint-{s}-upperlid', 'joint-{s}-lowerlid')
# Which age to read for a teenager: the face matures faster than before 13 years, and most between 15 and 17.
TEENS = (13, 15, 17), (10.36, 14.2, 20.5)
ADULT_HEAD = .555        # head circumference that the shared face code expects


def stages(age):
    """The two source stages around an age, with their shares."""
    names, years = zip(*STAGES)
    k = 0 if age < years[1] else 1
    t = (age-years[k])/(years[k+1]-years[k])
    return {names[k]: 1-t, names[k+1]: t}


class ChildSource(Source):
    """Stands in for Source in the code that builds eyes, lips, teeth and hands."""

    def __init__(self, age, size, look, sex=None):
        self.services, self.path = mpfb()
        self.age, self.size, self.sex = age, size, sex
        self.skin = 'young_caucasian_female'
        self.macro = {'gender': look['gender'], 'age': 0}
        self.height, self.scale, self.lift = 1.745, 1., {}
        self.shrink = size['headCircumference']/ADULT_HEAD
        points, polygons, self.uv = self._read()
        weights = {name: np.array(pairs) for name, pairs in self._rig_data('weights').items() if pairs}
        share = np.zeros((len(points), 2))
        for name, pairs in weights.items():
            part = 0 if name in HEAD else 1 if name.startswith(HAND) else None
            if part is not None:
                share[pairs[:, 0].astype(int), part] += pairs[:, 1]
        outer = np.zeros(len(points), bool)
        outer[self._members['body']] = True
        head = (share[:, 0] > .25) & outer
        hand = (share[:, 1] > .02) & outer
        markers = [m.replace('{s}', s) for m in MARKERS for s in 'lr']
        extra = np.unique(np.concatenate([ids for name, ids in self._members.items()
                                          if name in HELPERS or name.startswith(tuple(markers))]))
        self.keep = np.zeros(len(points), bool)
        self.keep[extra] = True
        self.keep |= head | hand
        self.rest = np.where(self.keep[:, None], points, 0)
        for name, weight in self._stack(look).items():
            self.rest += weight*self.target(name)
        # MPFB stores a tenth of a metre. Give the head its survey size.
        self._groups(head, hand)
        self._fit(head, hand, look)
        whole = [np.array(f) for f, _ in polygons]
        inside = self.head | self.hand
        chosen = [k for k, f in enumerate(whole) if inside[f].all()]
        self.polygons = [whole[k].tolist() for k in chosen]
        self.corners = np.concatenate([polygons[k][1] for k in chosen])
        self.body = np.unique(np.concatenate([whole[k] for k in chosen]))
        self.groups['body'] = self.body
        for name in ('ears', 'lips', 'fingernails'):
            self.groups[name] = np.intersect1d(self.groups[name], self.body)

    def _read(self):
        """Base mesh as (positions, [(vertices, uv indices)], uv)."""
        points, uv, polygons, members, group = [], [], [], {}, None
        with open(self.path/'data/3dobjs/base.obj') as file:
            for line in file:
                key, *rest = line.split() or ['']
                if key == 'v':
                    x, y, z = map(float, rest[:3])
                    points.append((x, -z, y))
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
        return np.array(points)*.1, polygons, np.array(uv, np.float32)

    def _stack(self, look):
        """Macro targets for this age, as {name: weight}.

        Between its stages the source looks older than its label, so read it a
        little younger."""
        sexes = {'female': 1-look['gender'], 'male': look['gender']}
        result, age = {}, 1+.78*(self.age-1) if self.sex is None else float(np.interp(self.age, *TEENS))
        for stage, part in stages(age).items():
            for sex, share in sexes.items():
                for origin, mix in look['origin'].items():
                    result[f'macrodetails/{origin}-{sex}-{stage}'] = part*share*mix
                result[f'macrodetails/universal-{sex}-{stage}-averagemuscle-averageweight'] = part*share
        return {name: weight for name, weight in result.items() if weight > 1e-6}

    def target(self, name):
        """Offsets of one target for the vertices that are kept, zero elsewhere."""
        out = np.zeros((len(self.keep), 3))
        with gzip.open(self.path/'data/targets'/(name+'.target.gz'), 'rt') as file:
            for line in file:
                if line.strip() and not line.startswith('#'):
                    index, x, y, z = line.split()
                    if self.keep[int(index)]:
                        out[int(index)] = float(x), -float(z), float(y)
        return out*.1*self.scale

    def _groups(self, head, hand):
        self.head, self.hand = head, hand
        self.groups = {name: ids[self.keep[ids]] for name, ids in self._members.items() if self.keep[ids].any()}
        table = runpy.run_path(str(self.path/'entities/socketobject/_extra_vertex_groups.py'))['vertex_group_information']['basemesh']
        for name in ('ears', 'lips', 'fingernails'):
            ids = np.array(sorted(table[name]))
            self.groups[name] = ids[self.keep[ids]]

    def _fit(self, head, hand, look):
        """Scale head, neck and hands to the survey and set the head upright at the origin."""
        d, k = self.size, 1/self.shrink
        p = self.rest
        palm = hand.copy()
        for name, ids in self._members.items():
            if name.startswith(('joint-l-', 'joint-r-')) and ('hand' in name or 'finger' in name):
                palm[ids] = True
        near = self.keep & ~palm
        skull = head & ~np.isin(np.arange(len(p)), self.groups['ears'])
        chin = self._chin(p, skull)
        top, back = p[skull, 2].max(), p[skull & (p[:, 2] > chin[2]+.05), 1]
        measure = lambda axis, mask: np.ptp(p[mask, axis])
        upper = skull & (p[:, 2] > chin[2]+.6*(top-chin[2]))
        factor = np.array([d['headBreadth']*k/measure(0, upper), d['headLength']*k/np.ptp(back), d['headHeight']*k/(top-chin[2])])
        self.factor = factor
        origin = np.array([0, .5*(back.min()+back.max()), chin[2]])
        q = (p-origin)*factor
        # The eyes of a child sit low in the head. Move their level to the survey's:
        # the face below gets shorter and the forehead above taller.
        top = d['headHeight']*k
        eye = q[self.groups['helper-l-eye'], 2].mean()
        aim = (d['headHeight']-(d['sittingHeight']-d['eyeHeightSitting'])+.002)*k
        # The neck reaches down into the collar, to the notch of the breastbone.
        low = q[head, 2].min()
        base = min(low, -(d['stature']-d['headHeight']-d['suprasternaleHeight']+.012)*k)
        knots, levels = np.array([low-1, low, 0, eye, top, top+1]), np.array([base-1, base, 0, aim, top, top+1])
        level = lambda z: monotone(knots, levels, z)
        slope = np.where(abs(q[:, 2]-.5*top) < .75*top, (level(q[:, 2]+.002)-level(q[:, 2]-.002))/.004, 1)
        q[:, 2] = level(q[:, 2])
        # The neck has its own girth.
        down = smooth(.004, -.018, q[:, 2])
        ring = head & (abs(q[:, 2]-.72*base) < .16*abs(base))
        middle = np.array([0, .5*(q[ring, 1].min()+q[ring, 1].max())])
        a, b = np.ptp(q[ring, 0])/2, np.ptp(q[ring, 1])/2
        girth = np.pi*(3*(a+b)-np.sqrt((3*a+b)*(a+3*b)))
        slim = 1+down*(d['neckCircumference']*k/girth-1)
        # Below the seam of a collar it draws in, so that it stays under the cloth.
        seam = d['suprasternaleHeight']+.0153*d['stature']-(d['stature']-d['headHeight'])
        if self.sex:
            # A teenager's collar lies close, so the neck keeps its width down past the rim and
            # spreads there as a grown one does. Then it draws in, clear of a sinking shoulder.
            wide = 1+.10*smooth(.45*base, (seam-.004)*k, q[:, 2])
            ahead = (middle[1]-q[:, 1])/np.hypot(q[:, 0], q[:, 1]-middle[1]).clip(1e-9)
            rim = (seam+.020-.020*(.5+.5*ahead)**1.4)*k          # the neckline is lower in front
            slim *= 1-.42*smooth(0, .020*k, rim-q[:, 2])
        else:
            wide = 1
            slim *= 1-.30*smooth((seam+.002)*k, (seam-.018)*k, q[:, 2])
        q[:, 0] *= slim*wide
        q[:, 1] = middle[1]+(q[:, 1]-middle[1])*slim
        self.neck = np.array([0, middle[1], -.045])
        self.linear = np.where(near[:, None], factor*np.column_stack((slope**0, slope**0, slope)), 1.)
        p[near] = q[near]
        if self.sex:
            # The neck of a teenager is longer. Under the collar it ends 57 mm below its joint.
            neck = d['stature']-d['headHeight']-d['suprasternaleHeight']
            self.head = head & (q[:, 2] > -(.47*neck+.057)*k)
        # Hands keep their shape. Length and breadth follow the survey.
        self.hands = {side: self.keep & palm & (np.sign(p[:, 0]) == sign) for side, sign in (('l', 1), ('r', -1))}
        for side, ids in self.hands.items():
            wrist = self.marker(p, f'joint-{side}-hand')
            marks = [self.marker(p, f'joint-{side}-finger-3-{j}') for j in (1, 2, 3, 4)]
            length = np.linalg.norm(np.diff([wrist, *marks], axis=0), axis=1).sum()
            scale = d['handLength']*k/length
            p[ids] = (p[ids]-wrist)*scale
            self.linear[ids] = scale
        self.top = d['headHeight']*k

    def _chin(self, p, skull):
        """The point of the chin: the lowest and foremost skin under the lips."""
        line = np.flatnonzero(skull & (abs(p[:, 0]) < .003))
        lip = p[self.groups['lips'], 2].min()
        reach = .26*(p[skull, 2].max()-lip)
        line = line[(p[line, 2] < lip) & (p[line, 2] > lip-reach)]
        return p[line[np.argmax(p[line] @ [0, -.75, -.66])]]

    def place(self, head, chin, wrists):
        """Move the head and both hands to where the skeleton has them."""
        move = np.zeros_like(self.rest)
        move[self.keep] = [0, head[1]-self.marker(self.rest, 'joint-head')[1], chin]
        for side, ids in self.hands.items():
            move[ids] = wrists[side]
        self.rest = self.rest+np.where(self.keep[:, None], move, 0)

    def marker(self, xyz, cube):
        if cube.endswith('-elbow'):
            # No arm exists. The skin baker asks only for the direction of the wrist.
            side = cube.split('-')[1]
            wrist = super().marker(xyz, f'joint-{side}-hand')
            return 2*wrist-super().marker(xyz, f'joint-{side}-finger-3-1')
        return super().marker(xyz, cube)

    def mix(self, parts):
        return super().mix(parts)*self.linear

    @cached_property
    def faces(self):
        lookup = np.full(len(self.rest), -1)
        lookup[self.body] = np.arange(len(self.body))
        return [lookup[f].tolist() for f in self.polygons]

    @cached_property
    def object(self):
        """Carries the texture coordinates of the same faces for the skin baker."""
        mesh = bpy.data.meshes.new('HeadAndHands')
        mesh.from_pydata(self.rest.tolist(), [], self.polygons)
        mesh.uv_layers.new(name='UVMap').uv.foreach_set('vector', self.uv[self.corners].ravel())
        return bpy.data.objects.new('HeadAndHands', mesh)
