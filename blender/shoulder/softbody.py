"""Step 3 of the shoulder fit: soft tissue over the moving bones. Needs numpy and scipy.

    python blender/shoulder/softbody.py work female standard [cell size in metres]

A lattice of cubes fills the left half of the trunk and the upper arm. Nodes
inside the ribs, the neck, the collarbone, the blade and the humerus move with
them. The others settle so that each cube keeps its volume and shape
(projective dynamics, Bouaziz et al. 2014, with Anderson acceleration).
All lengths are metres, x to the body's left, y up, z ahead.
"""
import json
import sys
from pathlib import Path

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as linalg
from scipy.spatial import cKDTree

SHAPE, VOLUME = 1., 3.  # stiffness
SLACK = .2              # share of the shape stiffness left where muscle takes up its own slack
STRETCH = (.6, 1.45)    # how short and long muscle gets
CONTACT = 2e3
CORNERS = np.array([[a, b, c] for a in (0, 1) for b in (0, 1) for c in (0, 1)])
SIGNS = 2.*CORNERS-1


def load(folder, family, build):
    """Body and poses of one build, in the vertex order of the MPFB body."""
    body = np.load(folder/f'{family}.npz')
    data = json.loads((folder/f'{family}.json').read_text())
    builds = list(data['builds'])
    skins = np.fromfile(folder/f'{family}.bin', np.float32).reshape(len(builds), -1, 3).astype(float)
    distance, match = cKDTree(skins[0]).query(body['points'])
    if distance.max() > 2e-3:
        raise ValueError('The base and the body dump do not match. Build and dump again.')
    faces = body['faces']
    triangles = np.concatenate([faces[:, :3], faces[faces[:, 3] >= 0][:, [0, 2, 3]]])
    info = data['builds'][build]
    transforms = {k: np.array(info[k]).reshape(len(info[k]), -1, 3, 4) for k in ('training', 'test')}
    rest = {k: np.array(v) for k, v in info['rest'].items()}
    return body, data, skins[builds.index(build)][match], triangles, rest, transforms


def segment(x, a, b):
    """Distance to a segment and place along it."""
    t = np.clip((x-a) @ (b-a)/((b-a) @ (b-a)), 0, 1)
    return np.linalg.norm(x-a-t[:, None]*(b-a), axis=1), t


class Region:
    """The part of the body in the lattice."""

    def __init__(self, rest):
        self.shoulder, self.elbow, self.neck = rest['upperarm_l'], rest['lowerarm_l'], rest['neck_01']
        self.length = np.linalg.norm(self.elbow-self.shoulder)
        self.low, self.high = self.shoulder[1]-.40, self.neck[1]+.075

    def along(self, x):
        """0 at the shoulder joint, 1 at the elbow."""
        axis = (self.elbow-self.shoulder)/self.length
        return (x-self.shoulder) @ axis/self.length

    def __call__(self, x):
        beside = x[:, 0] > self.shoulder[0]
        return (x[:, 0] > -.05) & (x[:, 1] > self.low) & (x[:, 1] < self.high) & (~beside | (self.along(x) < 1.03))


class Lattice:
    def __init__(self, skin, triangles, region, h):
        self.h, self.region = h, region
        faces = skin[triangles]
        near = faces[region(faces.reshape(-1, 3)).reshape(-1, 3).any(axis=1)]
        steps = [(i/6, j/6) for i in range(7) for j in range(7-i)]
        samples = np.concatenate([near[:, 0]*(1-a-b)+near[:, 1]*a+near[:, 2]*b for a, b in steps])
        normal = np.cross(near[:, 1]-near[:, 0], near[:, 2]-near[:, 0])
        normal /= np.linalg.norm(normal, axis=1)[:, None]
        self.samples, self.normals, self.tree = samples, np.tile(normal, (len(steps), 1)), cKDTree(samples)
        # A small offset keeps mesh edges off the grid lines.
        self.origin = np.array([-.05, region.low, skin[:, 2].min()-.02])+[1.3e-4, 2.1e-4, .7e-4]
        end = np.array([region.elbow[0]+.08, region.high+.005, .25])
        self.size = np.ceil((end-self.origin)/h).astype(int)
        filled = self._inside(faces)
        cell = np.floor((samples[region(samples)]-self.origin)/h).astype(int)
        filled[tuple(cell[((cell >= 0) & (cell < self.size)).all(axis=1)].T)] = True
        cells = np.argwhere(filled)
        self.used, ids = np.unique(self._key(cells[:, None]+CORNERS), return_inverse=True)
        self.cells = ids.reshape(-1, 8)
        nx, ny, nz = self.size+1
        self.nodes = self.origin+h*np.stack([self.used//(ny*nz), self.used//nz % ny, self.used % nz], 1)
        self.centres = self.origin+h*(cells+.5)

    def _key(self, i):
        _, ny, nz = self.size+1
        return (i[..., 0]*ny+i[..., 1])*nz+i[..., 2]

    def _inside(self, faces):
        """Cells with their centre in the body, by counting crossings along z."""
        xs, ys, zs = (self.origin[k]+self.h*(np.arange(self.size[k])+.5) for k in range(3))
        crossings = np.zeros((*self.size[:2], self.size[2]+1), int)
        for t, low, high in zip(faces, faces.min(axis=1), faces.max(axis=1)):
            i0, i1 = np.searchsorted(xs, [low[0], high[0]])
            j0, j1 = np.searchsorted(ys, [low[1], high[1]])
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t
            area = (bx-ax)*(cy-ay)-(cx-ax)*(by-ay)
            if i0 == i1 or j0 == j1 or abs(area) < 1e-14:
                continue
            x, y = np.meshgrid(xs[i0:i1], ys[j0:j1], indexing='ij')
            u = ((x-ax)*(cy-ay)-(cx-ax)*(y-ay))/area
            v = ((bx-ax)*(y-ay)-(x-ax)*(by-ay))/area
            hit = (u >= 0) & (v >= 0) & (u+v <= 1)
            level = np.searchsorted(zs, (az+u*(bz-az)+v*(cz-az))[hit])
            i, j = np.nonzero(hit)
            np.add.at(crossings, (i+i0, j+j0, level), 1)
        inside = np.cumsum(crossings, axis=2)[:, :, :-1] % 2 == 1
        centres = np.stack(np.meshgrid(xs, ys, zs, indexing='ij'), -1)
        return inside & self.region(centres.reshape(-1, 3)).reshape(self.size)

    def depth(self, x):
        """Signed distance below the skin and the normal of the skin there."""
        distance, i = self.tree.query(x)
        return distance*np.where(((self.samples[i]-x)*self.normals[i]).sum(axis=1) > 0, 1, -1), self.normals[i]

    def embed(self, x):
        """Matrix from nodes to points, and which points lie in the lattice."""
        cell = np.floor((x-self.origin)/self.h).astype(int)
        f = (x-self.origin)/self.h-cell
        weight = np.prod(np.where(CORNERS == 1, f[:, None], 1-f[:, None]), axis=2)
        key = self._key(cell[:, None]+CORNERS)
        node = np.minimum(np.searchsorted(self.used, key), len(self.used)-1)
        ok = (self.used[node] == key).all(axis=1)
        rows = np.repeat(np.arange(ok.sum()), 8)
        return sp.csr_matrix((weight[ok].ravel(), (rows, node[ok].ravel())), shape=(ok.sum(), len(self.used))), ok


class Blade:
    """Outline of a shoulder blade in its own plane, from the tip of the shoulder."""
    OUTLINE = np.array([[.028, -.030], [.045, -.055], [.085, -.150], [.098, -.150], [.112, -.050], [.105, .000], [.085, .015], [.050, -.012]])

    def __init__(self, tip, scale):
        self.tip, self.outline = tip, self.OUTLINE*scale
        turn, tilt = np.radians([41.1, 13.5])
        self.inner = np.array([-np.cos(turn), 0, -np.sin(turn)])
        behind = np.array([np.sin(turn), 0, -np.cos(turn)])
        self.up = np.array([0, np.cos(tilt), 0])-behind*np.sin(tilt)
        self.spine = tip+scale*(.105*self.inner-.028*self.up)

    def covers(self, x):
        u, v = (x-self.tip) @ self.inner, (x-self.tip) @ self.up
        inside = np.zeros(len(x), bool)
        for a, b in zip(np.roll(self.outline, 1, axis=0), self.outline):
            inside ^= ((a[1] > v) != (b[1] > v)) & (u < (b[0]-a[0])*(v-a[1])/(b[1]-a[1]+1e-12)+a[0])
        return inside


def attach(lattice, rest, skin, joints, family):
    """The joint that holds each node, or -1 for soft tissue."""
    x = lattice.nodes
    depth, normal = lattice.depth(x)
    shoulder, tip, inner, elbow, neck = (rest[k] for k in ('upperarm_l', 'scapula_l', 'clavicle_l', 'lowerarm_l', 'neck_01'))
    owner = np.full(len(x), -1)
    scale = .94 if family == 'female' else 1.02

    def hold(mask, joint):
        owner[mask] = joints.index(joint)

    # The ribs: a rounded cage under the measured trunk that closes at the neck.
    level = shoulder[1]-.17
    ring = skin[(abs(skin[:, 1]-level) < .02) & (abs(skin[:, 0]) < shoulder[0]-.005)]
    middle = ring[abs(ring[:, 0]) < .05][:, 2]
    wide = min(abs(ring[:, 0]).max(), shoulder[0]-.02)-.022
    deep, centre = .5*np.ptp(middle)-.02, .5*(middle.max()+middle.min())
    height = (x[:, 1]-level)/(neck[1]-.015-level)
    above = np.clip(height, 0, None)
    narrow = np.clip(1-above**2.4, 0, 1)**(1/2.4)+1e-6
    cage = (abs(x[:, 0])/(wide*narrow))**2.3+(abs(x[:, 2]-centre+.03*above)/(deep*narrow))**2.3
    hold((cage < 1) & (height < 1) & (depth > .014), 'spine_03')
    away, _ = segment(x, neck, rest['head'])
    hold((away < .034) & (x[:, 1] > neck[1]-.01) & (depth > .01), 'neck_01')

    # The blade: a slab at an even depth below the skin of the back, its spine and its socket.
    blade = Blade(tip, scale)
    hold(blade.covers(x) & (normal[:, 2] < -.05) & (depth > .011) & (depth < .024) & (x[:, 0] > .02), 'scapula_l')
    away, _ = segment(x, tip, blade.spine)
    hold((away < .009) & (depth > .007), 'scapula_l')
    hold(np.linalg.norm(x-shoulder-.020*blade.inner, axis=1) < .014, 'scapula_l')

    away, t = segment(x, inner, tip)
    hold((away < .0085) & (depth > .0045) & (t > .02), 'clavicle_l')
    away, _ = segment(x, shoulder, elbow)
    hold(((away < .0125*scale) | (np.linalg.norm(x-shoulder, axis=1) < .022*scale)) & (depth > .006), 'upperarm_l')
    # Towards the elbow the bone takes the flesh along, up to the skin at the cut.
    along = lattice.region.along(x)
    hold((along > .86) & (x[:, 0] > shoulder[0]) & (away < .075) & (depth > .016*np.clip((1-along)/.14, 0, 1)), 'upperarm_l')
    hold((x[:, 0] < -.035) | ((x[:, 1] < shoulder[1]-.375) & (x[:, 0] < shoulder[0]+.03) & (away > .07)), 'spine_03')
    hold(x[:, 1] > neck[1]+.055, 'neck_01')

    # Loose tissue lets the blade glide on the ribs. Skin is a little stiffer.
    c = lattice.centres
    cell_depth, _ = lattice.depth(c)
    stiff = np.ones(len(c))
    stiff[blade.covers(c) & (c[:, 2] < centre) & (cell_depth > .022)] = .04
    stiff[cell_depth < .008] = 1.6
    stiff[(np.linalg.norm(c-shoulder, axis=1) < .04) & (cell_depth > .02)] = .3
    return owner, stiff


def matrices(q):
    x, y, z, w = q.T
    return np.stack([1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), 2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w),
                     2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)], 1).reshape(-1, 3, 3)


def rotations(F, q, steps):
    """Rotation in each F, from the last one (Müller et al. 2016)."""
    for _ in range(steps):
        R = matrices(q)
        turn = np.cross(R, F, axis=1).sum(axis=2)/(abs((R*F).sum(axis=(1, 2)))+1e-9)[:, None]
        angle = np.linalg.norm(turn, axis=1)
        half = np.where(angle > 1e-9, np.sin(angle/2)/np.maximum(angle, 1e-9), .5)
        (a, b, c), d = (turn*half[:, None]).T, np.cos(angle/2)
        x, y, z, w = q.T
        q = np.stack([d*x+a*w+b*z-c*y, d*y-a*z+b*w+c*x, d*z+a*y-b*x+c*w, d*w-a*x-b*y-c*z], 1)
        q /= np.linalg.norm(q, axis=1)[:, None]
    return matrices(q), q


def shaped(F, R):
    """The nearest shape a cube is content with: turned, and longer or shorter within the reach of muscle."""
    stretch = R.transpose(0, 2, 1) @ F
    length, axes = np.linalg.eigh(.5*(stretch+stretch.transpose(0, 2, 1)))
    return R @ (axes*((1-SLACK)*np.clip(length, *STRETCH)+SLACK)[:, None]) @ axes.transpose(0, 2, 1)


def incompressible(F):
    """F with its volume restored, by Newton steps along the gradient of the determinant."""
    F = F.copy()
    for _ in range(3):
        gradient = np.stack([np.cross(F[:, 1], F[:, 2]), np.cross(F[:, 2], F[:, 0]), np.cross(F[:, 0], F[:, 1])], 1)
        missing = 1-(F[:, 0]*gradient[:, 0]).sum(axis=1)
        F += (np.clip(missing, -.6, .6)/((gradient**2).sum(axis=(1, 2))+.3))[:, None, None]*gradient
    return F


def vertex_normals(x, triangles):
    face = np.cross(x[triangles[:, 1]]-x[triangles[:, 0]], x[triangles[:, 2]]-x[triangles[:, 0]])
    out = np.zeros_like(x)
    for k in range(3):
        np.add.at(out, triangles[:, k], face)
    return out/(np.linalg.norm(out, axis=1)[:, None]+1e-12)


class Contact:
    """Pushes the skin of the arm and the skin of the trunk apart."""

    def __init__(self, lattice, embedding, points, triangles):
        region = lattice.region
        away, _ = segment(points, region.shoulder, region.elbow)
        arm = (region.along(points) > .12) & (points[:, 0] > region.shoulder[0]-.01) & (away < .085)
        trunk = ~arm & (points[:, 1] < region.shoulder[1]-.045)
        # The armpit joins the two, so its own surroundings stay out of it.
        self.arm = np.flatnonzero(arm & (cKDTree(points[trunk]).query(points)[0] > .02))
        self.trunk = np.flatnonzero(trunk & (cKDTree(points[arm]).query(points)[0] > .02))
        self.embedding, self.triangles = embedding, triangles
        self.share = np.asarray(embedding.sum(axis=0)).ravel()+1e-9
        touched = np.asarray(embedding[np.concatenate([self.arm, self.trunk])].sum(axis=0)).ravel()
        self.stiffness = CONTACT*(touched > 1e-6)

    def push(self, nodes):
        x = self.embedding @ nodes
        normal = vertex_normals(x, self.triangles)
        distance, i = cKDTree(x[self.trunk]).query(x[self.arm])
        across = normal[self.trunk][i]
        above = ((x[self.arm]-x[self.trunk][i])*across).sum(axis=1)
        inside = (above < 0) & (distance < .05) & ((normal[self.arm]*across).sum(axis=1) < .3)
        apart, count, move = -above[inside][:, None]*across[inside], np.zeros(len(x)), np.zeros_like(x)
        move[self.arm[inside]] += .5*apart
        np.add.at(move, self.trunk[i[inside]], -.5*apart)
        np.add.at(count, self.trunk[i[inside]], 1)
        return 2*(self.embedding.T @ (move/np.maximum(count, 1)[:, None]))/self.share[:, None]


def solve(folder, family, build, h=.008):
    body, data, skin, triangles, rest, transforms = load(folder, family, build)
    region, joints = Region(rest), data['joints']
    lattice = Lattice(skin, triangles, region, h)
    owner, stiff = attach(lattice, rest, skin, joints, family)
    nodes, cells = len(lattice.nodes), len(lattice.cells)
    free, fixed = np.flatnonzero(owner < 0), np.flatnonzero(owner >= 0)

    # Deformation gradient of every cube, and what an affine map leaves of its corners.
    rows, columns = np.repeat(np.arange(3*cells), 8), np.repeat(lattice.cells[:, None], 3, axis=1).ravel()
    gradient = sp.csr_matrix((np.tile((SIGNS.T/(4*h)).ravel(), cells), (rows, columns)), shape=(3*cells, nodes))
    affine = np.concatenate([np.ones((8, 1)), SIGNS], axis=1)/np.sqrt(8)
    bend = (np.eye(8)-affine @ affine.T)/(2*h*h)
    pairs = np.repeat(lattice.cells, 8, axis=1).ravel(), np.tile(lattice.cells, (1, 8)).ravel()
    bending = sp.csr_matrix(((stiff[:, None, None]*bend).ravel(), pairs), shape=(nodes, nodes))
    weighted = (gradient.T @ sp.diags(np.repeat(stiff, 3))).tocsr()

    vertices = np.flatnonzero(region(skin))
    embedding, ok = lattice.embed(skin[vertices])
    vertices = vertices[ok]
    lookup = np.full(len(skin), -1)
    lookup[vertices] = np.arange(len(vertices))
    faces = lookup[triangles]
    contact = Contact(lattice, embedding, skin[vertices], faces[(faces >= 0).all(axis=1)])

    system = (SHAPE*bending+(SHAPE+VOLUME)*(weighted @ gradient)+sp.diags(contact.stiffness)).tocsc()
    solver = linalg.splu(system[free][:, free], permc_spec='MMD_AT_PLUS_A', diag_pivot_thresh=0, options=dict(SymmetricMode=True))
    coupling = system[free][:, fixed]

    # Start from the skin of the last build of the base.
    names = [str(n) for n in body['names']]
    skinned = body['weights'][:, [names.index(j) for j in joints]]+1e-6
    _, close = cKDTree(skin).query(lattice.nodes, k=6)
    start = skinned[close].mean(axis=1)
    start /= start.sum(axis=1, keepdims=True)
    homogeneous = np.concatenate([lattice.nodes, np.ones((nodes, 1))], axis=1)
    posed = []
    for pose, transform in zip(data['training'], transforms['training']):
        moved = np.einsum('jab,nb->nja', transform, homogeneous)
        x = np.einsum('nj,nja->na', start, moved)
        x[fixed] = moved[fixed, owner[fixed]]
        turn, push, history = np.tile([0., 0, 0, 1], (cells, 1)), np.zeros_like(x), []
        for step in range(260):
            F = (gradient @ x).reshape(cells, 3, 3).transpose(0, 2, 1)
            R, turn = rotations(F, turn, 4 if step else 28)
            target = SHAPE*shaped(F, R)+VOLUME*incompressible(F)
            if step % 8 == 0:
                history = []
                if step >= 16:
                    push = .6*push+contact.push(x)
            force = weighted @ target.transpose(0, 2, 1).reshape(-1, 3)+contact.stiffness[:, None]*(x+push)
            y = solver.solve(np.ascontiguousarray(force[free]-coupling @ x[fixed]))
            change = y-x[free]
            history = [*history, (y, change)][-5:]
            if len(history) > 1:
                older = np.stack([(c-change).ravel() for _, c in history[:-1]], axis=1)
                square = older.T @ older
                mix = np.linalg.lstsq(square+1e-14*np.trace(square)*np.eye(len(square)), -older.T @ change.ravel(), rcond=None)[0]
                if abs(mix).max() < 4:
                    y = y+sum(m*(p-history[-1][0]) for m, (p, _) in zip(mix, history))
            x[free] = y
            error = np.sqrt((change**2).sum(axis=1).mean())
            if error < 2e-5 and step > 40:
                break
        posed.append((embedding @ x).astype(np.float32))
        print(family, build, pose, step, f'{error*1e3:.3f} mm', flush=True)
    np.savez_compressed(folder/f'{family}_{build}.npz', vertices=vertices, rest=skin[vertices].astype(np.float32), posed=np.array(posed))


if __name__ == '__main__':
    solve(Path(sys.argv[1]), *sys.argv[2:4], *map(float, sys.argv[4:5]))
