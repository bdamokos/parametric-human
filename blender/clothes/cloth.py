"""Woven cloth in small steps of position based dynamics, on the CPU.

The threads of the weave resist stretch, the bias gives way and hinges between
triangles resist bending. The kernels run one after another over their items in
order, so every correction sees the ones before it and a run repeats itself.
"""
import numpy as np
import warp as wp

from mesh import half_edges

DEVICE = 'cpu'
vec3 = wp.vec3
Vectors = wp.array(dtype=wp.vec3)
Floats = wp.array(dtype=float)
Integers = wp.array(dtype=int)
Triangles = wp.array(dtype=wp.vec3i)
Places = wp.array(dtype=wp.vec2)
GRAVITY = 9.81

DENSITY = .125                 # kg/m2
WARP, WEFT, SHEAR = 1800., 1500., 70.   # N/m, resistance to stretch and to a skew of the weave
SQUASH = .25                   # share of it against compression
BENDING = 6e-6                 # N m
THICKNESS = .0018              # between two layers
FRICTION = .35
STIFF = 5                      # above this a triangle is lined
LINED_WEIGHT = 2.2             # times plain cloth
TIE = .0025                    # length of the thread under a button
REACH = THICKNESS+.0022        # how close layers come before they count as touching
MAX_TOUCHES = 400000
MAX_SPEED = 6.                 # m/s


@wp.func
def nearest(a: vec3, b: vec3, c: vec3, p: vec3):
    """Shares of the corners in the point of a triangle closest to p."""
    ab = b-a
    ac = c-a
    ap = p-a
    d1 = wp.dot(ab, ap)
    d2 = wp.dot(ac, ap)
    if d1 <= 0.0 and d2 <= 0.0:
        return vec3(1.0, 0.0, 0.0)
    bp = p-b
    d3 = wp.dot(ab, bp)
    d4 = wp.dot(ac, bp)
    if d3 >= 0.0 and d4 <= d3:
        return vec3(0.0, 1.0, 0.0)
    vc = d1*d4-d3*d2
    if vc <= 0.0 and d1 >= 0.0 and d3 <= 0.0:
        v = d1/(d1-d3)
        return vec3(1.0-v, v, 0.0)
    cp = p-c
    d5 = wp.dot(ab, cp)
    d6 = wp.dot(ac, cp)
    if d6 >= 0.0 and d5 <= d6:
        return vec3(0.0, 0.0, 1.0)
    vb = d5*d2-d1*d6
    if vb <= 0.0 and d2 >= 0.0 and d6 <= 0.0:
        w = d2/(d2-d6)
        return vec3(1.0-w, 0.0, w)
    va = d3*d6-d5*d4
    if va <= 0.0 and (d4-d3) >= 0.0 and (d5-d6) >= 0.0:
        w = (d4-d3)/((d4-d3)+(d5-d6))
        return vec3(0.0, 1.0-w, w)
    k = 1.0/(va+vb+vc)
    return vec3(1.0-(vb+vc)*k, vb*k, vc*k)


@wp.kernel
def predict(x: Vectors, before: Vectors, v: Vectors, w: Floats, dt: float, drag: float):
    i = wp.tid()
    before[i] = x[i]
    if w[i] > 0.0:
        v[i] = (v[i]+vec3(0.0, -GRAVITY*dt, 0.0))*(1.0-drag*dt)
        x[i] = x[i]+v[i]*dt


@wp.kernel
def speed(x: Vectors, before: Vectors, v: Vectors, dt: float, limit: float):
    i = wp.tid()
    u = (x[i]-before[i])/dt
    size = wp.length(u)
    if size > limit:
        u = u*(limit/size)
    v[i] = u


@wp.kernel
def stretch(
        x: Vectors, w: Floats, triangles: Triangles, inverse: wp.array(dtype=wp.vec4), area: Floats, warp: float, weft: float,
        shear: float, squash: float, dt: float):
    """Along the warp, along the weft, then their angle."""
    t = wp.tid()
    corners = triangles[t]
    a = corners[0]
    b = corners[1]
    c = corners[2]
    m = inverse[t]
    wa = w[a]
    wb = w[b]
    wc = w[c]
    r = 1.0/(area[t]*dt*dt)
    for k in range(3):
        d1 = x[b]-x[a]
        d2 = x[c]-x[a]
        fu = d1*m[0]+d2*m[2]
        fv = d1*m[1]+d2*m[3]
        error = 0.0
        g1 = vec3(0.0, 0.0, 0.0)
        g2 = vec3(0.0, 0.0, 0.0)
        stiffness = 1.0
        if k == 0:
            size = wp.length(fu)
            error = size-1.0
            n = fu/wp.max(size, 1.0e-9)
            g1 = n*m[0]
            g2 = n*m[2]
            stiffness = warp
        elif k == 1:
            size = wp.length(fv)
            error = size-1.0
            n = fv/wp.max(size, 1.0e-9)
            g1 = n*m[1]
            g2 = n*m[3]
            stiffness = weft
        else:
            lu = wp.max(wp.length(fu), 0.2)
            lv = wp.max(wp.length(fv), 0.2)
            nu = fu/lu
            nv = fv/lv
            error = wp.dot(nu, nv)
            g1 = nv*m[0]/lu+nu*m[1]/lv
            g2 = nv*m[2]/lu+nu*m[3]/lv
            stiffness = shear
        if k < 2 and error < 0.0:
            stiffness = stiffness*squash
        g0 = -(g1+g2)
        s = wa*wp.dot(g0, g0)+wb*wp.dot(g1, g1)+wc*wp.dot(g2, g2)
        if s < 1.0e-12:
            continue
        step = -error/(s+r/stiffness)
        x[a] = x[a]+g0*(wa*step)
        x[b] = x[b]+g1*(wb*step)
        x[c] = x[c]+g2*(wc*step)


@wp.kernel
def bend(x: Vectors, w: Floats, hinges: wp.array(dtype=wp.vec4i), rest: Floats, stiffness: Floats, dt: float):
    """A hinge is an edge a-b and the far corners c and d of its two triangles."""
    t = wp.tid()
    h = hinges[t]
    a = h[0]
    b = h[1]
    c = h[2]
    d = h[3]
    e = x[b]-x[a]
    size = wp.length(e)
    if size < 1.0e-6:
        return
    m1 = wp.cross(e, x[c]-x[a])
    m2 = wp.cross(x[d]-x[a], e)
    s1 = wp.dot(m1, m1)
    s2 = wp.dot(m2, m2)
    if s1 < 1.0e-14 or s2 < 1.0e-14:
        return
    n1 = m1/wp.sqrt(s1)
    n2 = m2/wp.sqrt(s2)
    angle = wp.atan2(wp.dot(wp.cross(n1, n2), e)/size, wp.dot(n1, n2))
    error = angle-rest[t]
    if error > 3.14159:
        error = error-6.28318
    if error < -3.14159:
        error = error+6.28318
    u1 = m1/s1
    u2 = m2/s2
    gc = -u1*size
    gd = -u2*size
    ga = -(u1*(wp.dot(x[c]-x[b], e)/size)+u2*(wp.dot(x[d]-x[b], e)/size))
    gb = u1*(wp.dot(x[c]-x[a], e)/size)+u2*(wp.dot(x[d]-x[a], e)/size)
    s = w[a]*wp.dot(ga, ga)+w[b]*wp.dot(gb, gb)+w[c]*wp.dot(gc, gc)+w[d]*wp.dot(gd, gd)
    step = -error/(s+1.0/(stiffness[t]*dt*dt))
    x[a] = x[a]+ga*(w[a]*step)
    x[b] = x[b]+gb*(w[b]*step)
    x[c] = x[c]+gc*(w[c]*step)
    x[d] = x[d]+gd*(w[d]*step)


@wp.kernel
def tie(x: Vectors, w: Floats, pairs: wp.array(dtype=wp.vec2i), rest: float):
    t = wp.tid()
    a = pairs[t][0]
    b = pairs[t][1]
    d = x[b]-x[a]
    size = wp.length(d)
    s = w[a]+w[b]
    if size > 1.0e-7 and s > 0.0:
        g = d*((size-rest)/(size*s))
        x[a] = x[a]+g*w[a]
        x[b] = x[b]-g*w[b]


@wp.kernel
def find_skin(mesh: wp.uint64, x: Vectors, reach: float, face: Integers, place: Places, out: Vectors):
    """The closest skin and the way out of it."""
    i = wp.tid()
    q = wp.mesh_query_point_sign_normal(mesh, x[i], reach)
    face[i] = -1
    if q.result:
        c = wp.mesh_eval_position(mesh, q.face, q.u, q.v)
        d = x[i]-c
        size = wp.length(d)
        face[i] = q.face
        place[i] = wp.vec2(q.u, q.v)
        out[i] = d*(q.sign/size) if size > 5.0e-4 else wp.mesh_eval_face_normal(mesh, q.face)


@wp.kernel
def stay_outside(
        x: Vectors, before: Vectors, face: Integers, place: Places, out: Vectors, corners: Integers, skin0: Vectors, skin1: Vectors,
        room: Floats, start: float, end: float, friction: float):
    """The skin moves from skin0 to skin1 during a frame, this step covers the
    part from start to end of it."""
    i = wp.tid()
    f = face[i]
    if f < 0:
        return
    a = corners[3*f]
    b = corners[3*f+1]
    c = corners[3*f+2]
    u = place[i][0]
    v = place[i][1]
    k = 1.0-u-v
    first = skin0[a]*u+skin0[b]*v+skin0[c]*k
    last = skin1[a]*u+skin1[b]*v+skin1[c]*k
    now = first+(last-first)*end
    was = first+(last-first)*start
    height = room[a]*u+room[b]*v+room[c]*k
    error = wp.dot(x[i]-now, out[i])-height
    if error < 0.0:
        push = wp.min(-error, 0.0025)
        y = x[i]+out[i]*push
        slide = (y-before[i])-(now-was)
        slide = slide-out[i]*wp.dot(slide, out[i])
        size = wp.length(slide)
        if size > 1.0e-9:
            y = y-slide*wp.min(1.0, friction*push/size)
        x[i] = y


@wp.kernel
def find_layers(
        tree: wp.uint64, x: Vectors, triangles: Triangles, neighbours: wp.array2d(dtype=int), reach: float, count: Integers,
        points: Integers, faces: Integers, sides: Floats, limit: int):
    """Points close to a triangle of the same cloth that isn't next to them."""
    i = wp.tid()
    r = vec3(reach, reach, reach)
    q = wp.bvh_query_aabb(tree, x[i]-r, x[i]+r)
    t = int(0)
    while wp.bvh_query_next(q, t):
        f = triangles[t]
        shared = int(0)
        if f[0] == i or f[1] == i or f[2] == i:
            continue
        for k in range(neighbours.shape[1]):
            n = neighbours[i, k]
            if n >= 0 and (n == f[0] or n == f[1] or n == f[2]):
                shared = shared+1
        if shared > 0:
            continue
        a = x[f[0]]
        b = x[f[1]]
        c = x[f[2]]
        share = nearest(a, b, c, x[i])
        e = x[i]-(a*share[0]+b*share[1]+c*share[2])
        if wp.length(e) > reach:
            continue
        normal = wp.cross(b-a, c-a)
        j = count[0]
        if j < limit:
            points[j] = i
            faces[j] = t
            sides[j] = 1.0 if wp.dot(e, normal) >= 0.0 else -1.0
            count[0] = j+1


@wp.kernel
def keep_apart(
        x: Vectors, before: Vectors, w: Floats, triangles: Triangles, points: Integers, faces: Integers, sides: Floats, thickness: float,
        friction: float):
    j = wp.tid()
    i = points[j]
    f = triangles[faces[j]]
    a = x[f[0]]
    b = x[f[1]]
    c = x[f[2]]
    share = nearest(a, b, c, x[i])
    n = wp.cross(b-a, c-a)
    size = wp.length(n)
    if size < 1.0e-10:
        return
    n = n*(sides[j]/size)
    e = x[i]-(a*share[0]+b*share[1]+c*share[2])
    error = wp.dot(e, n)-thickness
    # Beside the triangle, not above it.
    if error >= 0.0 or wp.length(e-n*wp.dot(e, n)) > 0.002:
        return
    s = w[i]+w[f[0]]*share[0]*share[0]+w[f[1]]*share[1]*share[1]+w[f[2]]*share[2]*share[2]
    if s <= 0.0:
        return
    push = wp.min(-error, 0.002)
    step = push/s
    slide = (x[i]-before[i])-((a-before[f[0]])*share[0]+(b-before[f[1]])*share[1]+(c-before[f[2]])*share[2])
    slide = slide-n*wp.dot(slide, n)
    slid = wp.length(slide)
    g = n*step
    if slid > 1.0e-9:
        g = g-slide*(wp.min(1.0, friction*push/slid)/s)
    x[i] = x[i]+g*w[i]
    x[f[0]] = a-g*(w[f[0]]*share[0])
    x[f[1]] = b-g*(w[f[1]]*share[1])
    x[f[2]] = c-g*(w[f[2]]*share[2])


def _floats(values):
    return wp.array(np.asarray(values, np.float32), dtype=float, device=DEVICE)


def _vectors(values):
    return wp.array(np.asarray(values, np.float32), dtype=vec3, device=DEVICE)


def _integers(values, dtype=int):
    return wp.array(np.asarray(values, np.int32), dtype=dtype, device=DEVICE)


def _empty(count, dtype):
    return wp.zeros(count, dtype=dtype, device=DEVICE)


class Cloth:
    """A sewn garment on a moving skin. `room` is how far the cloth stays off
    each point of the skin; it can be changed between frames."""

    def __init__(self, garment, skin, skin_triangles, room):
        triangles, pattern = garment.triangles, garment.uv[garment.pattern_triangles]
        self.count = len(garment.start)
        e1, e2 = pattern[:, 1]-pattern[:, 0], pattern[:, 2]-pattern[:, 0]
        determinant = e1[:, 0]*e2[:, 1]-e1[:, 1]*e2[:, 0]
        area = abs(determinant)/2
        # Takes the sides of a triangle in space back to the pattern.
        inverse = np.stack([e2[:, 1], -e2[:, 0], -e1[:, 1], e1[:, 0]], 1)/determinant[:, None]
        mass = np.zeros(self.count)
        weight = np.where(garment.stiffness > STIFF, LINED_WEIGHT, 1)
        np.add.at(mass, triangles.ravel(), np.repeat(DENSITY*area/3*weight, 3))
        hinges, stiffness, pressed = _hinges(garment, area)

        self.x, self.before, self.v = _vectors(garment.start), _vectors(garment.start), _vectors(0*garment.start)
        self.inverse_mass = _floats(1/mass)
        self.triangles = _integers(triangles, wp.vec3i)
        # In mixed order, so that corrections don't run through the cloth in one direction.
        mixed = np.random.default_rng(0).permutation
        order = mixed(len(triangles))
        self.mixed_triangles = _integers(triangles[order], wp.vec3i)
        self.inverse = wp.array(inverse[order].astype(np.float32), dtype=wp.vec4, device=DEVICE)
        self.area = _floats(area[order])
        order = mixed(len(hinges))
        self.hinges = _integers(hinges[order], wp.vec4i)
        self.pressed = pressed[order]
        self.plain_stiffness = stiffness[order].astype(np.float32)
        self.stiffness = _floats(self.plain_stiffness)
        self.rest_angle = _floats(np.zeros(len(hinges)))
        self.ties = _integers(garment.ties, wp.vec2i)

        self.skin = skin.astype(np.float32)
        self.skin_corners = _integers(skin_triangles.ravel())
        self.skin_mesh = wp.Mesh(_vectors(skin), self.skin_corners)
        self.room = _floats(room)
        self.face, self.place, self.out = _empty(self.count, int), _empty(self.count, wp.vec2), _empty(self.count, vec3)

        self.neighbours = wp.array(_neighbours(triangles, self.count), dtype=int, device=DEVICE)
        self.touch_count = _empty(1, int)
        # Points, the triangles they touch and the side they lie on.
        self.touching = [_empty(MAX_TOUCHES, dtype) for dtype in (int, int, float)]
        self.low, self.high = _empty(len(triangles), vec3), _empty(len(triangles), vec3)
        self._boxes()
        self.tree = wp.Bvh(self.low, self.high)

    def points(self):
        return self.x.numpy().copy()

    def press(self, angle, harder):
        """Turn the cloth over along its pressed edge, to an angle in radians."""
        angles, stiffness = self.rest_angle.numpy().copy(), self.plain_stiffness.copy()
        angles[self.pressed] = angle
        stiffness[self.pressed] *= harder
        self.rest_angle.assign(angles)
        self.stiffness.assign(stiffness)

    def frame(self, skin, steps, search_every, drag, duration=1/60):
        """Move on while the skin goes to these points."""
        dt = duration/steps
        skin0, skin1 = _vectors(self.skin), _vectors(skin)
        run = lambda kernel, count, *inputs: wp.launch(kernel, count, inputs, device=DEVICE)
        for k in range(steps):
            if k % search_every == 0:
                self.skin_mesh.points.assign(self.skin+(skin-self.skin)*((k+search_every/2)/steps))
                self.skin_mesh.refit()
                run(find_skin, self.count, self.skin_mesh.id, self.x, .08, self.face, self.place, self.out)
                self._boxes()
                self.tree.refit()
                self.touch_count.zero_()
                run(find_layers, self.count, self.tree.id, self.x, self.triangles, self.neighbours, REACH,
                    self.touch_count, *self.touching, MAX_TOUCHES)
                touches = int(self.touch_count.numpy()[0])
            run(predict, self.count, self.x, self.before, self.v, self.inverse_mass, dt, drag)
            run(stretch, len(self.mixed_triangles), self.x, self.inverse_mass, self.mixed_triangles, self.inverse, self.area, WARP, WEFT, SHEAR, SQUASH, dt)
            run(bend, len(self.hinges), self.x, self.inverse_mass, self.hinges, self.rest_angle, self.stiffness, dt)
            run(tie, len(self.ties), self.x, self.inverse_mass, self.ties, TIE)
            if touches:
                run(keep_apart, touches, self.x, self.before, self.inverse_mass, self.triangles, *self.touching, THICKNESS, FRICTION)
            run(stay_outside, self.count, self.x, self.before, self.face, self.place, self.out, self.skin_corners,
                skin0, skin1, self.room, k/steps, (k+1)/steps, FRICTION)
            run(speed, self.count, self.x, self.before, self.v, dt, MAX_SPEED)
        self.skin = skin.astype(np.float32)

    def _boxes(self):
        corners = self.x.numpy()[self.triangles.numpy()]
        self.low.assign(corners.min(1))
        self.high.assign(corners.max(1))


def _hinges(garment, area):
    """Where two triangles meet: the edge and the two far corners, how stiff it
    bends, and whether it lies on the pressed edge."""
    triangles, pattern = garment.triangles, garment.uv[garment.pattern_triangles]
    sides = {}
    for t, corners in enumerate(triangles):
        for k in range(3):
            a, b, far = corners[k], corners[(k+1) % 3], corners[(k+2) % 3]
            sides.setdefault((min(a, b), max(a, b)), []).append((t, k, far, a < b))
    fold = {(min(a, b), max(a, b)) for a, b in zip(garment.fold[:-1], garment.fold[1:])}
    hinges, stiffness, pressed = [], [], []
    for (a, b), pair in sides.items():
        if len(pair) != 2 or pair[0][3] == pair[1][3]:
            continue
        (one, k, c, _), (two, _, d, _) = pair if pair[0][3] else pair[::-1]
        size = np.linalg.norm(pattern[one, k]-pattern[one, (k+1) % 3])
        hinges.append((a, b, c, d))
        stiffness.append(3*size*size*BENDING*max(garment.stiffness[one], garment.stiffness[two])/(area[one]+area[two]))
        pressed.append((a, b) in fold)
    return np.array(hinges), np.array(stiffness), np.array(pressed)


def _neighbours(triangles, count):
    """The points joined to each point by an edge, filled up with -1."""
    found = [set() for _ in range(count)]
    for a, b in half_edges(triangles):
        found[a].add(b)
        found[b].add(a)
    table = np.full((count, max(map(len, found))), -1, np.int32)
    for i, ids in enumerate(found):
        table[i, :len(ids)] = sorted(ids)
    return table
