"""Puts the sewn cloth on the figure and lets it hang."""
import numpy as np
import warp as wp
from scipy.spatial import cKDTree

from cloth import DEVICE, Cloth
from figure import ARM, HAND
from mesh import normals, unit

STEPS = 40             # of the cloth in a frame of 1/60 s
LOOSE, CLOSE = .006, .003   # room over the skin below the waist and above it
TURNED_DOWN = -2.95    # the fall of the collar against its stand, in radians
HIPS = ('stand', 'hips30', 'hips60', 'hips90')


@wp.kernel
def thickness(mesh: wp.uint64, start: wp.array(dtype=wp.vec3), way: wp.array(dtype=wp.vec3), out: wp.array(dtype=float)):
    """How far it is from the skin to the outer side of the trousers over it."""
    i = wp.tid()
    along = float(0.0)
    out[i] = 1.0
    # A ray may meet pockets and folds first. The first face seen from within counts.
    for k in range(4):
        q = wp.mesh_query_ray(mesh, start[i]+way[i]*along, way[i], 0.17-along)
        if not q.result:
            break
        along = along+q.t+0.0004
        if wp.dot(q.normal, way[i]) > 0.0:
            out[i] = along
            break


def hang(figure, garment, measures):
    """The points of the sewn cloth on the standing figure."""
    room = Room(figure, measures)
    rest = figure.skin('rest')
    cloth = Cloth(garment, rest, figure.triangles, room.standing)
    # The arms are held at 45 degrees while the shirt falls into place. The room
    # for the trousers opens slowly, then the collar is turned down.
    for frame in range(60):
        cloth.room.assign((np.minimum(room.standing, CLOSE)+np.maximum(room.standing-CLOSE, 0)*min(1, frame/25)).astype(np.float32))
        if frame >= 20:
            cloth.press(TURNED_DOWN*min(1, (frame-20)/20), 40)
        cloth.frame(rest, STEPS, 5, 8 if frame < 45 else 3)
    cloth.press(TURNED_DOWN, 6)
    still = [figure.lowering[-1]]*40
    for frames, drag in ((figure.lowering, 1.5), (still, 3)):
        for matrices in frames:
            cloth.room.assign(room.at(matrices))
            cloth.frame(figure.skin(matrices), STEPS, 10, drag)
    return cloth.points()


class Room:
    """How far the cloth stays off the skin: a little everywhere, and enough for
    the trousers, which a figure usually wears, as far as its hips are bent."""

    def __init__(self, figure, measures):
        self.figure = figure
        rest = figure.skin('rest')
        bare = np.where(rest[:, 1] < measures.waist_height-.02, LOOSE, CLOSE)
        waistband = figure.trousers['stand'][:, 1].max()
        standing = figure.skin('stand')
        covered = (standing[:, 1] < waistband+.004) & ~figure.owned_by(ARM+HAND)
        ids = np.where(covered)[0]
        around = cKDTree(standing[ids]).query(standing[ids], k=12)[1]
        self.levels, self.angles = [], []
        for stance in HIPS:
            far = self._over_trousers(stance)
            far = np.where(covered & (far < .045), np.clip(far, 0, .03)+.003, 0)
            far[ids] = far[ids][around].max(1)
            self.levels.append(np.maximum(bare, far).astype(np.float32))
            self.angles.append([self._hip(figure.stances[stance], side) for side in 'lr'])
        self.angles = np.array(self.angles)
        self.standing = self.levels[0]
        self.left = np.clip(rest[:, 0]/.06+.5, 0, 1).astype(np.float32)
        self.crook = self._crook(rest)
        self.is_left = rest[:, 0] > 0

    def at(self, matrices):
        sides = []
        for k, side in enumerate('lr'):
            level = np.interp(self._hip(matrices, side), self.angles[:, k], np.arange(len(HIPS)))
            i = min(int(level), len(HIPS)-2)
            sides.append(self.levels[i]*(1-level+i)+self.levels[i+1]*(level-i))
        room = sides[0]*self.left+sides[1]*(1-self.left)
        bent = np.where(self.is_left, self._bent(matrices, 'l'), self._bent(matrices, 'r'))
        return (room-(room+.006)*self.crook*bent).astype(np.float32)

    def _over_trousers(self, stance):
        figure = self.figure
        skin = figure.skin(stance)
        out = normals(skin, figure.triangles).astype(np.float32)
        corners = wp.array(figure.trousers_triangles, dtype=int, device=DEVICE)
        mesh = wp.Mesh(wp.array(figure.trousers[stance], dtype=wp.vec3, device=DEVICE), corners)
        far = wp.zeros(len(skin), dtype=float, device=DEVICE)
        # From just inside the skin, which may touch the trousers.
        start = wp.array(skin-out*.004, dtype=wp.vec3, device=DEVICE)
        wp.launch(thickness, len(skin), [mesh.id, start, wp.array(out, dtype=wp.vec3, device=DEVICE), far], device=DEVICE)
        return far.numpy()-.004

    def _hip(self, matrices, side):
        """Angle of a thigh to the pelvis, forwards, in degrees."""
        figure, pelvis = self.figure, self.figure.joints.index('pelvis')
        turn = matrices[pelvis][:3, :3] @ np.linalg.inv(figure.stances['stand'][pelvis][:3, :3])
        thigh = turn.T @ unit(figure.joint('calf_'+side, matrices)-figure.joint('thigh_'+side, matrices))
        return np.degrees(np.arctan2(thigh[2], -thigh[1]))

    def _bent(self, matrices, side):
        """0 up to 70 degrees at the elbow, 1 from 120 on."""
        shoulder, elbow, hand = (self.figure.joint(name+side, matrices) for name in ('upperarm_', 'lowerarm_', 'hand_'))
        cosine = np.clip(unit(elbow-shoulder) @ unit(hand-elbow), -1, 1)
        return np.clip((np.degrees(np.arccos(cosine))-70)/50, 0, 1)

    def _crook(self, rest):
        """The flesh inside a closed elbow gives way: 1 where the upper arm and
        the forearm meet."""
        figure = self.figure
        bent = figure.skin('elbow')
        out = np.zeros(len(rest))
        upper, lower = (np.where(figure.owned_by((part,)) & np.char.endswith(figure.owner, '_l'))[0] for part in ARM)
        for one, other in ((upper, lower), (lower, upper)):
            out[one] = np.clip((.035-cKDTree(bent[other]).query(bent[one])[0])/.02, 0, 1)
        shoulder, elbow, hand = (figure.joint(name, 'elbow') for name in ('upperarm_l', 'lowerarm_l', 'hand_l'))
        inwards = unit(unit(shoulder-elbow)+unit(hand-elbow))
        out *= np.clip(((bent-elbow) @ inwards-.004)/.02, 0, 1)
        out[np.linalg.norm(rest-figure.joint('lowerarm_l', 'rest'), axis=1) < .034] = 0
        mirror = cKDTree(rest).query(rest*[-1, 1, 1])[1]
        return np.maximum(out, out[mirror]*(rest[:, 0] < 0))
