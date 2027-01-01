"""The hung cloth with everything on it as one mesh in the bind pose, bound to
the joints. docs/building.md lists the arrays."""
import json

import numpy as np
from scipy.spatial import cKDTree

import forearm
import trims
from figure import ARM, HAND
from mesh import degree, distance, edges, half_edges, normals, open_edges, smoothstep, sum_of_neighbours, unit

WEAVE = .064           # metres of cloth in one unit of uv
BUTTON = [.90, .85, .72]
SLEEVES = dict(l=('sleeveL', 'cuffL'), r=('sleeveR', 'cuffR'))
TURNED = .016          # how far the inside of an open edge is drawn
INSIDE = -.0013        # height of that inside
FAR = 9                # metres, for cloth that no opening leads to
# How far the turn of the arm spreads over the cloth on either side of the
# armhole seam.
SPREAD = .075


class Drawn:
    """Points that lie on the cloth: the triangle under each, the shares of its
    corners, the height above it and, for buttons, an offset that stays as it is."""

    def __init__(self):
        self.count = 0
        self.columns = dict(triangle=[], shares=[], height=[], offset=[], uv=[], index=[])
        self.parts = []

    def add(self, name, triangle, shares, height, index, uv=None, offset=None, dye=None):
        count, blank = len(triangle), np.zeros((len(triangle), 3))
        columns = dict(triangle=triangle, shares=shares, height=np.broadcast_to(height, count), index=np.asarray(index)+self.count)
        columns['uv'] = blank[:, :2] if uv is None else uv/WEAVE
        columns['offset'] = blank if offset is None else offset
        start = 3*sum(map(len, self.columns['index']))
        for key, values in columns.items():
            self.columns[key].append(values)
        self.count += count
        if self.parts and self.parts[-1]['name'] == name:
            self.parts[-1]['count'] += 3*len(index)
        else:
            self.parts.append(dict(name=name, start=start, count=3*len(index), **({'dye': dye} if dye else {})))

    def join(self):
        for key, values in self.columns.items():
            setattr(self, key, np.concatenate(values))


def pack(figure, garment, hung):
    """The arrays of the file, from the points of the cloth as it hung."""
    sheet = trims.Sheet(garment, hung)
    points, triangles = sheet.points, sheet.triangles
    joints, weights = cloth_weights(sheet, figure)
    stand = figure.stances['stand'] @ figure.bind_inverse
    turn = np.einsum('vk,vkij->vij', weights, stand[joints])
    bind = np.einsum('vij,vj->vi', np.linalg.inv(turn[:, :3, :3]), points-turn[:, :3, 3])
    bind_normals = normals(bind, triangles)
    openings = to_openings(sheet)
    drawn = draw(sheet, openings.min(0), bind_normals)

    corners, shares = triangles[drawn.triangle], drawn.shares[:, :, None]
    out = (bind_normals[corners]*shares).sum(1)
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    position = (bind[corners]*shares).sum(1)+out*drawn.height[:, None]+drawn.offset
    normal = out.copy()
    for part in drawn.parts:
        # These have a shape of their own.
        if part['name'] in ('rim', 'button', 'flap'):
            faces = drawn.index[part['start']//3:(part['start']+part['count'])//3]
            ids = np.unique(faces)
            normal[ids] = normals(position, faces)[ids]

    dense = np.zeros((drawn.count, len(figure.joints)), np.float32)
    rows = np.arange(drawn.count)
    for k in range(3):
        for j in range(4):
            np.add.at(dense, (rows, joints[corners[:, k], j]), drawn.shares[:, k]*weights[corners[:, k], j])
    skin_joints, skin_weights = strongest(dense)
    seam = tenths((from_armhole(sheet, hung)[corners]*drawn.shares).sum(1))
    new_joints, new_weights = shirt_weights(figure, position, skin_joints, skin_weights, seam*1e-4)
    whole = whole_shares(new_weights)
    position, normal = rebind(position, normal, stand, (skin_joints, skin_weights), (new_joints, whole/65535))
    along = (openings[:, corners]*drawn.shares).sum(2)
    return dict(
        position=position.astype('<f4'), normal=normal.astype('<f4'), uv=drawn.uv.astype('<f4'),
        joints=new_joints.astype('u1'), weights=whole.astype('<u2'), names=np.array(figure.joints),
        edge=np.c_[tenths(along).T, seam].astype('<i2'),
        lift=(drawn.height+(drawn.offset*out).sum(1)).astype('<f4'),
        index=drawn.index.astype('<u2'), parts=np.array(json.dumps(drawn.parts)),
    )


def tenths(metres):
    """Tenths of a millimetre, as far as 16 bits reach."""
    return np.round(metres*1e4).clip(-32000, 32000)


def strongest(dense):
    """The four strongest joints of each row and their shares."""
    joints = np.argsort(-dense, 1)[:, :4]
    weights = np.take_along_axis(dense, joints, 1)
    return joints, weights/weights.sum(1)[:, None]


def whole_shares(weights):
    """Shares of 65535 in whole numbers. The first one, the largest, takes what
    rounding leaves."""
    whole = np.round(weights*65535).astype(int)
    whole[:, 0] += 65535-whole.sum(1)
    return whole


def cloth_weights(sheet, figure):
    """Weights of the nearest skin: the body of the shirt asks the trunk, a
    sleeve asks its own arm, however close the two hang. They meet around the
    armhole, further into the body than into the sleeve."""
    points, triangles, sides = sheet.points, sheet.triangles, edges(sheet.triangles)
    skin = figure.skin('stand')
    limb, hand = figure.owned_by(ARM+HAND), figure.owned_by(HAND)
    dense = np.zeros((len(skin), len(figure.joints)), np.float32)
    for j in range(4):
        np.add.at(dense, (np.arange(len(skin)), figure.skin_index[:, j]), figure.skin_weight[:, j])

    def nearest(mask):
        ids = np.where(mask)[0]
        far, found = cKDTree(skin[ids]).query(points, k=12)
        share = 1/(far+.004)**2
        share /= share.sum(1)[:, None]
        return np.einsum('vk,vkb->vb', share, dense[ids[found]])

    weights, taken = np.zeros((len(points), len(figure.joints))), np.zeros(len(points))
    for side, panels in SLEEVES.items():
        sleeve = sheet.of(*panels)
        inside = np.zeros(len(points), bool)
        inside[triangles[sleeve]] = True
        far = distance(points, sides, np.intersect1d(triangles[sleeve], triangles[~sleeve]), FAR)
        share = np.where(inside, .6+.4*smoothstep(far/.06), .6-.6*smoothstep(far/.10))
        weights += share[:, None]*nearest(limb & ~hand & np.char.endswith(figure.owner, '_'+side))
        taken += share
    weights += np.maximum(1-taken, 0)[:, None]*nearest(~limb)
    weights /= weights.sum(1)[:, None]
    # Evened out along the cloth.
    neighbours = degree(sides, len(points))[:, None]
    for _ in range(15):
        weights = .5*weights+.5*sum_of_neighbours(weights, sides)/neighbours
    on_body = np.unique(triangles[~sheet.of(*SLEEVES['l'], *SLEEVES['r'])])
    return strongest(_across_the_lap(points, weights, figure.joints, on_body))


def _across_the_lap(points, weights, joints, on_body):
    """The skin between the thighs belongs to the pelvis, but the front of a hem
    lies across both thighs. There it follows them as much as at either side."""
    legs = [np.array([name.startswith(('thigh', 'calf')) and name.endswith(side) for name in joints]) for side in ('_l', '_r')]
    both = legs[0] | legs[1]
    own = weights[:, both].sum(1)
    x, y, z = points.T
    body = np.zeros(len(points), bool)
    body[on_body] = True
    middle = np.median(z[body & (y < np.quantile(y[body], .3))])
    beside = body & (abs(x) > .06) & (abs(x) < .11) & (z > middle+.04)
    heights = np.arange(y[body].min(), y[body].max(), .01)
    rows = [own[beside & (abs(y-height) < .012)] for height in heights]
    known = np.array([len(row) > 0 for row in rows])
    share = np.interp(heights, heights[known], [row.mean() for row in rows if len(row)])
    # Never more higher up.
    share = np.maximum.accumulate(share[::-1])[::-1]
    wanted = np.interp(y, heights, share)
    more = body*smoothstep((z-middle)/.05)*(1-smoothstep((abs(x)-.06)/.04))*np.maximum(wanted-own, 0)
    out = weights*((1-own-more)/np.maximum(1-own, 1e-6))[:, None]
    out[:, both] = weights[:, both]
    left = smoothstep((x+.05)/.10)
    for leg, part in zip(legs, (left, 1-left)):
        out[:, np.where(leg)[0][0]] += more*part
    return out/out.sum(1)[:, None]


def to_openings(sheet):
    """For each point the way along the cloth to the neck, to the end of the
    sleeve and to the hem."""
    points, triangles = sheet.points, sheet.triangles
    panel, place = np.zeros(len(points), int), np.zeros((len(points), 2))
    panel[triangles.ravel()] = np.repeat(sheet.panel, 3)
    place[triangles.ravel()] = sheet.uv[sheet.pattern_triangles.ravel()]
    rim = np.unique(open_edges(triangles))
    name, (x, y) = np.array(sheet.names)[panel[rim]], place[rim].T
    lowest = np.array([place[panel == panel[i], 1].min() for i in rim])
    sleeve = np.isin(name, SLEEVES['l']+SLEEVES['r'])
    collar = np.isin(name, ['stand', 'fall'])
    # The edge of the button band is not an opening.
    band = np.isin(name, ['frontL', 'frontR']) & (abs(x) < .04) & (y > lowest+.012)
    rest = ~sleeve & ~collar & ~band
    # The neck comes out at the fold of the collar.
    fold = sheet.garment.fold
    sources = [np.union1d(rim[collar | rest & (y >= 0)], fold), np.setdiff1d(rim[sleeve], fold), np.setdiff1d(rim[rest & (y < 0)], fold)]
    return np.array([distance(points, edges(triangles), ids, FAR) for ids in sources])


def from_armhole(sheet, hung):
    """The way along the cloth to the armhole seam, below 0 on the body."""
    triangles, sleeve = sheet.triangles, sheet.of(*SLEEVES['l'], *SLEEVES['r'])
    seam = np.intersect1d(triangles[sleeve], triangles[~sleeve])
    out = distance(hung.astype(float), edges(triangles), seam, 3)
    out[np.setdiff1d(triangles[~sleeve], seam)] *= -1
    return out


def draw(sheet, opening, bind_normals):
    """Everything that is drawn, laid on the cloth. `opening` is the way to the
    nearest open edge."""
    triangles, garment, drawn = sheet.triangles, sheet.garment, Drawn()
    # One of the triangles at each point of the cloth, and which corner it is.
    host, corner = np.zeros(len(sheet.points), int), np.zeros(len(sheet.points), int)
    host[triangles.ravel()] = np.repeat(np.arange(len(triangles)), 3)
    corner[triangles.ravel()] = np.tile([0, 1, 2], len(triangles))
    lined = np.zeros(len(sheet.points), bool)
    lined[triangles[sheet.lined]] = True
    height = np.where(lined, trims.LINED, 0.)
    # A seam has one point for each panel, since their weave differs.
    pairs, index = np.unique(np.stack([triangles.ravel(), sheet.pattern_triangles.ravel()], 1), axis=0, return_inverse=True)
    index = index.reshape(-1, 3)
    sewn, uv = pairs[:, 0], sheet.uv[pairs[:, 1]]

    def on_points(name, ids, heights, faces):
        at = sewn[ids]
        drawn.add(name, host[at], np.eye(3)[corner[at]], heights, faces, uv[ids])

    on_points('cloth', np.arange(len(pairs)), height[sewn], index)

    # Open edges are turned in: the inside near them, and the thickness between.
    near = index[opening[triangles].max(1) < TURNED]
    ids, inner = np.unique(near, return_inverse=True)
    inside = INSIDE+.0011*np.clip(opening[sewn[ids]]/.014, 0, 1)
    ends = half_edges(near)
    is_open = {tuple(edge) for edge in open_edges(triangles)}
    a, b = np.array([(a, b) for a, b in ends if tuple(sorted((sewn[a], sewn[b]))) in is_open]).T
    count = len(a)
    outer_a, outer_b, inner_a, inner_b = len(ids)+np.arange(4*count).reshape(4, count)
    faces = np.r_[inner.reshape(-1, 3)[:, ::-1], np.stack([outer_a, inner_a, outer_b], 1), np.stack([outer_b, inner_a, inner_b], 1)]
    on_points('rim', np.r_[ids, a, b, a, b], np.r_[inside, height[sewn[a]], height[sewn[b]], np.full(2*count, INSIDE)], faces)

    # All the rest is sewn on and sits on the triangle beneath it.
    corners = sheet.points[triangles]
    tree = cKDTree(corners.mean(1))

    def beneath(points):
        found = tree.query(points, k=16)[1]
        p, q, r = (corners[found, k] for k in range(3))
        e1, e2, d = q-p, r-p, points[:, None]-p
        normal = np.cross(e1, e2)
        square = (normal*normal).sum(2)
        v = (np.cross(d, e2)*normal).sum(2)/square
        w = (np.cross(e1, d)*normal).sum(2)/square
        shares = np.stack([1-v-w, v, w], 2)
        above = (d*normal).sum(2)/np.sqrt(square)
        best = (np.maximum(-shares.min(2), 0)*.01+abs(above)).argmin(1)
        rows = np.arange(len(points))
        chosen = np.clip(shares[rows, best], 0, 1)
        return found[rows, best], chosen/chosen.sum(1)[:, None], above[rows, best]

    rows = [trims.stitches(sheet, *row) for row in garment.stitches]
    points, faces = trims.strips(np.concatenate([*rows, trims.seams(sheet)]))
    drawn.add('stitch', *beneath(points), faces)
    points, places, faces = trims.pocket(sheet, 'frontL', garment.pocket)
    drawn.add('flap', *beneath(points), faces, places)
    for panel, place, radius in garment.buttons:
        triangle, shares, above = beneath(sheet.at(panel, place)[0])
        points, faces = trims.button(radius)
        out = unit((bind_normals[triangles[triangle[0]]]*shares[0][:, None]).sum(0))
        across = unit(np.cross(out, [.1, 1, .2]))
        turn = np.stack([across, np.cross(out, across), out], 1)
        count = len(points)
        drawn.add('button', np.repeat(triangle, count), np.repeat(shares, count, 0), above[0]+.0014, faces, offset=points @ turn.T, dye=BUTTON)
    drawn.join()
    return drawn


def shirt_weights(figure, position, joints, weights, seam):
    """Skin carries the side of the chest along with a raised arm, cloth doesn't.
    Here the armhole seam divides them, and the helper with half of the turn
    takes most of the cloth along it. `seam` is the way to that seam in metres."""
    names = figure.joints
    dense = np.zeros((len(position), len(names)))
    rows = np.arange(len(position))
    of_arm = np.array([name.startswith(tuple(part+'_' for part in ARM+HAND)) for name in names])
    across = smoothstep(seam, -SPREAD, SPREAD)
    body, limb = (1-across)**3, across**3
    trunk = np.where(of_arm[joints], 0, weights)
    total = .1+trunk.sum(1)
    for j in range(4):
        np.add.at(dense, (rows, joints[:, j]), body*trunk[:, j]/total)
    # Neither shoulder has a part in the middle of the back.
    beside = smoothstep(abs(position[:, 0]), .02, .12)
    dense[:, names.index('spine_03')] += body*(.1-.05*beside)/total
    bind = np.linalg.inv(figure.bind_inverse)
    for side, here in (('_l', position[:, 0] >= 0), ('_r', position[:, 0] < 0)):
        def add(name, share):
            dense[here, names.index(name+side)] += share[here]

        add('scapula', body*.03*beside/total)
        add('clavicle', body*.02*beside/total)
        add('upperarm_half', 1-body-limb)
        # The sleeve takes up the roll of the arm below its cap.
        shoulder, elbow, hand = (figure.joint(name+side, bind) for name in ('upperarm', 'lowerarm', 'hand'))
        length = np.linalg.norm(elbow-shoulder)
        along = (position-elbow) @ unit(elbow-shoulder)
        run = 1+along/length
        bent = np.clip((along+(position-elbow) @ unit(hand-elbow))/2/.085, -1, 1)
        flex = .5+bent*(.625-.125*bent**4)
        early, late = smoothstep(run, .15, .55), smoothstep(run, .4, .85)
        add('upperarm_twist_01', limb*(1-flex)*(1-early))
        add('upperarm_twist_02', limb*(1-flex)*(early-late))
        add('upperarm', limb*(1-flex)*late)
        for name, part in zip(forearm.STATIONS, forearm.cloth(forearm.along(position, elbow, hand)).T):
            add(name, limb*flex*part)
    # Four joints a point. What the fifth would have had comes off all of them,
    # so that no share jumps from one point to the next.
    order = np.argsort(-dense, 1, kind='stable')[:, :5]
    top = np.take_along_axis(dense, order, 1)
    kept = top[:, :4]-top[:, 4:]
    return order[:, :4], kept/kept.sum(1)[:, None]


def rebind(position, normal, stand, before, after):
    """The cloth keeps its place on the standing figure under the new weights."""
    old, new = (np.einsum('vk,vkij->vij', weights, stand[joints]) for joints, weights in (before, after))
    move = np.linalg.inv(new) @ old
    position = np.einsum('vij,vj->vi', move[:, :3, :3], position)+move[:, :3, 3]
    normal = np.einsum('vji,vj->vi', np.linalg.inv(move[:, :3, :3]), normal)
    return position, normal/np.linalg.norm(normal, axis=1)[:, None]
