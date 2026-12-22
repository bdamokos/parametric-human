"""Step 4 of the shoulder fit: weights for ordinary skinning from the soft bodies.

    python blender/shoulder/fit.py work blender/human/shoulder_weights.npz

One set of weights serves both families and all builds. Each vertex follows at
most four of seven moving parts. The fit weighs the distance to the soft body,
the difference between neighbours, which is what an eye sees as a dent, and
the smoothness of the weights. Then it pushes apart whatever still folds
through itself in the test poses.
"""
import json
import sys
from pathlib import Path

import numpy as np
import scipy.sparse as sp
from scipy.spatial import cKDTree

from softbody import load, vertex_normals

PARTS = ('trunk', 'clavicle', 'scapula', 'upperarm_half', 'upperarm_twist_01', 'upperarm_twist_02', 'arm')
LEADS = ('spine_03', 'clavicle_l', 'scapula_l', 'upperarm_half_l', 'upperarm_twist_01_l', 'upperarm_twist_02_l', 'upperarm_l')
FAMILIES = ('female', 'male')
NEIGHBOURS, SMOOTH, STAY = 2.5, 1.5, .05  # against the squared distance in mm
DEPTH, PRESSURE, ROUNDS, PLAIN = .002, .012, 30, 10  # of the unfolding


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def common(pose):
    """How much a fold counts: most in a plain raise forwards or sideways, least with extra twist."""
    raised, aside, twist = pose[:3]
    return 1 if twist else PLAIN if raised == 0 or raised > 0 and 0 <= aside <= 13 else 3


def parts_of(names, matrix):
    """Current weights summed by moving part, left side."""
    names = [str(n) for n in names]
    pick = lambda test: matrix[:, [i for i, n in enumerate(names) if test(n)]].sum(axis=1)
    trunk = pick(lambda n: not n.endswith(('_l', '_r')))
    arm = pick(lambda n: n == 'upperarm_l' or n.endswith('_l') and n.startswith(('lowerarm', 'hand')))
    w = np.stack([trunk, *(pick(lambda n, lead=lead: n == lead) for lead in LEADS[1:-1]), arm], 1)
    return w/np.maximum(w.sum(axis=1), 1e-9)[:, None]


def crossings(x, triangles):
    """Pairs of faces without a shared corner where an edge of one passes through the other."""
    P = x[triangles]
    centre = P.mean(axis=1)
    radius = np.linalg.norm(P-centre[:, None], axis=2).max(axis=1)
    i, j = cKDTree(centre).query_pairs(2*np.percentile(radius, 99), output_type='ndarray').T
    low, high = P.min(axis=1), P.max(axis=1)
    ok = ((low[i] <= high[j]) & (low[j] <= high[i])).all(axis=1)
    i, j = i[ok], j[ok]
    ok = ~(triangles[i][:, :, None] == triangles[j][:, None]).any(axis=(1, 2))
    i, j = i[ok], j[ok]

    def through(i, j):
        a, b, hit = P[i], P[j], np.zeros(len(i), bool)
        e1, e2 = b[:, 1]-b[:, 0], b[:, 2]-b[:, 0]
        for k in range(3):
            along = a[:, (k+1) % 3]-a[:, k]
            h, s = np.cross(along, e2), a[:, k]-b[:, 0]
            d = (e1*h).sum(axis=1)
            d = np.where(abs(d) < 1e-14, 1e-14, d)
            q = np.cross(s, e1)
            u, v, t = (s*h).sum(axis=1)/d, (along*q).sum(axis=1)/d, (e2*q).sum(axis=1)/d
            hit |= (u >= 0) & (v >= 0) & (u+v <= 1) & (t >= 0) & (t <= 1)
        return hit
    ok = through(i, j) | through(j, i)
    return np.stack([i[ok], j[ok]], 1)


def main(folder, out):
    runs, tests, prior = [], [], []
    for family in FAMILIES:
        builds = json.loads((folder/f'{family}.json').read_text())['builds']
        for build in builds:
            body, data, skin, triangles, rest, transforms = load(folder, family, build)
            lead = [data['joints'].index(name) for name in LEADS]
            tests.append((f'{family} {build}', skin, transforms['test'][:, lead], data['test']))
            path = folder/f'{family}_{build}.npz'
            if path.exists():
                runs.append((f'{family} {build}', np.load(path), rest, transforms['training'][:, lead], data['training']))
        prior.append(parts_of(body['names'], body['weights']))
    vertices = np.arange(len(prior[0]))
    for _, run, *_ in runs:
        vertices = np.intersect1d(vertices, run['vertices'])
    n, parts = len(vertices), len(PARTS)
    prior = np.mean(prior, axis=0)[vertices]
    prior /= prior.sum(axis=1, keepdims=True)
    lookup = np.full(len(body['points']), -1)
    lookup[vertices] = np.arange(n)
    edges, triangles = lookup[body['edges']], lookup[triangles]
    a, b = edges[(edges >= 0).all(axis=1)].T
    triangles = triangles[(triangles >= 0).all(axis=1)]
    degree = np.bincount(np.concatenate([a, b]), minlength=n)
    ring = sp.csr_matrix((np.ones(2*len(a), np.float32), (np.r_[a, b], np.r_[b, a])), shape=(n, n))
    laplace = (sp.diags(degree.astype(np.float32))-ring).tocsr()

    # What each part alone would miss by, in millimetres: vertices × parts × samples.
    misses, places, alongs = [], [], []
    for _, run, rest, transforms, poses in runs:
        at = np.searchsorted(run['vertices'], vertices)
        points = run['rest'][at].astype(float)
        homogeneous = np.concatenate([points, np.ones((n, 1))], axis=1)
        places.append(points)
        axis = rest['lowerarm_l']-rest['upperarm_l']
        alongs.append((points-rest['upperarm_l']) @ axis/(axis @ axis))
        for transform, pose, posed in zip(transforms, poses, run['posed']):
            rare = .6 if abs(pose[2]) > 50 or len(pose) > 3 else 1
            weight = np.sqrt(rare*(.8 if pose[0] > 140 else 1))*1e3
            misses.append((weight*(np.einsum('jab,nb->nja', transform, homogeneous)-posed[at][:, None])).astype(np.float32))
    misses = np.concatenate(misses, axis=2)
    samples = misses.shape[2]
    place, along = np.mean(places, axis=0), np.mean(alongs, axis=0)
    # Near the elbow the skin keeps its weights, and no arm reaches over the middle.
    hold = np.where((place[:, 0] > .15) & (along > .1), smooth(.68, .85, along), 0)
    room = np.where(place[:, 0] < .035, smooth(0, .035, place[:, 0]), 1)
    stay = samples*(STAY+400*hold)[:, None]
    squares = np.einsum('njm,njm->n', misses, misses)*(1+2*NEIGHBOURS*degree)*.7+2*SMOOTH*samples*degree+stay[:, 0]
    push = np.zeros((n, parts, parts))

    def allowed(w):
        """The nearest weights that are positive, sum to one and leave the middle alone."""
        ordered = np.sort(w, axis=1)[:, ::-1]
        spare = np.cumsum(ordered, axis=1)-1
        last = (ordered-spare/np.arange(1, parts+1) > 0).sum(axis=1)
        w = np.maximum(w-(spare[np.arange(n), last-1]/last)[:, None], 0)
        moving = w[:, 1:].sum(axis=1)
        w[:, 1:] *= np.minimum(1, room/np.maximum(moving, 1e-9))[:, None]
        w[:, 0] = 1-w[:, 1:].sum(axis=1)
        return w

    def solve(w, steps, support=None):
        """Accelerated projected gradient descent."""
        size = 1/(squares+np.einsum('njj->n', push))[:, None]
        ahead, t = w.copy(), 1.
        for _ in range(steps):
            miss = np.einsum('nj,njm->nm', ahead, misses)
            slope = np.einsum('nm,njm->nj', miss+NEIGHBOURS*(laplace @ miss), misses)
            slope += SMOOTH*samples*(laplace @ ahead)+stay*(ahead-prior)+np.einsum('njk,nk->nj', push, ahead)
            new = ahead-size*slope
            if support is not None:
                new[~support] = -1e3
            new = allowed(new)
            if ((ahead-new)*(new-w)).sum() > 0:
                t = 1.
            faster = (1+np.sqrt(1+4*t*t))/2
            ahead, w, t = new+(t-1)/faster*(new-w), new, faster
        return w

    def sparse(w, steps):
        """At most four parts per vertex. Subtracting the fifth weight leaves no jump where one drops out."""
        w = np.maximum(w-np.partition(w, -5, axis=1)[:, [-5]], 0)
        w[w < .004] = 0
        w /= w.sum(axis=1, keepdims=True)
        return solve(w, steps, w > 0)

    def report(w, stage):
        miss = np.linalg.norm(np.einsum('nj,njm->nm', w, misses).reshape(n, -1, 3), axis=2)[hold < .5]
        print(f'{stage}: {np.sqrt((miss**2).mean()):.2f} mm rms, {np.percentile(miss, 95):.1f} mm at the 95th percentile', flush=True)

    report(prior, 'before')
    w = solve(prior, 500)
    for _ in range(3):
        w = sparse(w, 120)
    report(w, 'fitted')

    patch = triangles[(w[triangles, 1:].sum(axis=2) > .01).any(axis=1) & (hold[triangles] < .9).any(axis=1)]
    trials = []
    for name, skin, transforms, poses in tests:
        homogeneous = np.concatenate([skin[vertices], np.ones((n, 1))], axis=1)
        normals = vertex_normals(skin[vertices], triangles)
        trials += [(name, pose, m[:, :, :3], normals, np.einsum('jab,nb->nja', m, homogeneous).astype(np.float32)) for m, pose in zip(transforms, poses)]
    best = None
    for turn in range(2*ROUNDS):
        folded, score = {}, 0
        for name, pose, rotation, normals, moved in trials:
            x = np.einsum('nj,nja->na', w, moved)
            hit = crossings(x, patch)
            # An arm pressed into the chest is contact, not a fold.
            middle = place[patch].mean(axis=1)
            hit = hit[np.linalg.norm(middle[hit[:, 0]]-middle[hit[:, 1]], axis=1) < .06]
            # The last rounds are for the plain raises alone, with growing pressure.
            if not len(hit) or turn > ROUNDS and common(pose) < PLAIN:
                continue
            folded[name, *np.round(pose).astype(int).tolist()] = len(hit)
            score += common(pose)*len(hit)
            # Both sides of the fold back into their own body and take their neighbours along.
            mark = np.zeros(n)
            mark[np.unique(patch[hit])] = 1
            mark = np.maximum(mark, .5*np.minimum(ring @ mark, 1))
            v = np.flatnonzero(mark)
            # A pinched face can point anywhere, so turn the resting normals.
            outward = np.einsum('nj,jab,nb->na', w[v], rotation, normals[v])
            outward /= np.linalg.norm(outward, axis=1)[:, None]+1e-9
            goal = x[v]-DEPTH*mark[v, None]*outward
            d = (moved[v]-goal[:, None])*1e3
            push[v] += common(pose)*max(1, turn-ROUNDS)*PRESSURE*samples*mark[v, None, None]*np.einsum('nja,nka->njk', d, d)
        total = sum(folded.values())
        print(f'round {turn}: score {score}, {total} faces cross in {len(folded)} of {len(trials)} poses', sorted(folded.items(), key=lambda f: -f[1])[:4], flush=True)
        if best is None or score < best[0] or turn == ROUNDS+1:
            best = score, w, turn
        if not total or turn > ROUNDS and turn-best[2] > 8:
            break
        w = sparse(solve(w, 80), 60)
    w = best[1]
    report(w, 'unfolded')

    left = np.flatnonzero((place[:, 0] > -1e-6) & ((place[:, 0] < .15) | (along < .97)))
    np.savez_compressed(out, vertices=body['vertices'][vertices[left]].astype(np.uint16),
                        weights=np.round(w[left]*65535).astype(np.uint16), parts=np.array(PARTS))
    print('Wrote', out, len(left), 'vertices')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
