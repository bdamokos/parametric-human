"""Loose staple fibres on the exposed yarns of close-up stills."""
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree


# Ends per square millimetre, median length and lift in mm, radius in µm.
# Only the tips and loops standing clear of the spun yarn need geometry.
nap = {
    'hopsack': (2.8, .91, .128, 13),
    'cashmere': (5.4, 1.22, .245, 10),
    'crepe': (1.25, .79, .10, 10),
    'oxford': (.68, .68, .072, 9),
}


def panels(faces, area, size, metal):
    # A single sewn mesh includes lapels, buttons, cords and pick stitches.
    # Label the connected pieces before clipping to the camera. A sliver
    # of lapel at the edge of a shot is still part of a large panel.
    parent = np.arange(size)
    while True:
        roots = parent[faces]
        low = roots.min(axis=1)
        if (roots == low[:, None]).all():
            break
        np.minimum.at(parent, roots, low[:, None])
        parent = parent[parent]
    cloth = np.bincount(low, weights=area) > .0012
    if metal is not None:
        # A cord and its ferrule share vertices. Exclude the whole braid,
        # including the cotton between the metal tip and its eyelet.
        cloth[low[(np.asarray(metal)[faces] > 0).any(axis=1)]] = False
    return cloth[low]


def candidates(scene, obj, maps):
    camera = scene.camera
    lens = camera.data
    w, h = scene.render.resolution_x, scene.render.resolution_y
    # render.py stores the span at the focus plane in both camera modes.
    pixels_per_mm = max(w, h) / (1000 * lens.ortho_scale)
    if pixels_per_mm < 1.2:
        return
    data = maps['textile']
    mesh = obj.data
    pos = np.empty((len(mesh.vertices), 3), np.float32)
    mesh.vertices.foreach_get('co', pos.ravel())
    faces = np.empty((len(mesh.polygons), 3), np.int32)
    mesh.loops.foreach_get('vertex_index', faces.ravel())
    # Keep triangles that intersect the frustum, with room for stray ends.
    # The captured coordinates are already in world space.
    view = (pos - np.asarray(camera.location)) @ np.asarray(camera.rotation_euler.to_matrix())
    span = lens.ortho_scale if lens.type == 'ORTHO' else -view[:, 2] * lens.sensor_width / lens.lens
    keep = np.ones(len(faces), dtype=bool)
    for axis, pixels in enumerate((w, h)):
        limit = .5 * span * pixels / max(w, h) + .003
        for side in (-1, 1):
            keep &= (side * view[:, axis] < limit)[faces].any(axis=1)
    if not keep.any():
        return
    a, b, c = pos[faces].transpose(1, 0, 2)
    area = .5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    keep &= panels(faces, area, len(pos), data.get('metalness')) & (area > 1e-10)
    if not keep.any():
        return
    # Reduce count as individual fibres approach the pixel footprint.
    density = nap[data['weave']][0] * min(1, (pixels_per_mm / 8) ** 2)
    weights = area[keep].astype(float) * 1e6 * density
    return obj, maps, pos, faces[keep], weights


def visible(camera, batches):
    # A portrait lens also sees the back panel in its frustum. Test one
    # ray per triangle before spending the curve budget on buried layers.
    # Retain close overlaps so the nap continues around folded edges.
    points, triangles, offset = [], [], 0
    for _, _, pos, faces, _ in batches:
        points.extend(pos.tolist())
        triangles.extend((faces + offset).tolist())
        offset += len(pos)
    tree = BVHTree.FromPolygons(points, triangles, all_triangles=True)
    for obj, maps, pos, faces, weights in batches:
        centre = pos[faces].mean(axis=1)
        if camera.data.type == 'ORTHO':
            direction = np.broadcast_to(np.asarray(camera.rotation_euler.to_matrix())[:, 2], centre.shape)
        else:
            direction = np.asarray(camera.location) - centre
            direction /= np.linalg.norm(direction, axis=1, keepdims=True).clip(1e-12)
        rays = zip((centre + .012 * direction).tolist(), direction.tolist())
        keep = np.fromiter((tree.ray_cast(p, d)[2] is None for p, d in rays), bool, len(faces))
        if keep.any():
            yield obj, maps, pos, faces[keep], weights[keep]


def sample_yarn(image, uv, cache):
    # PNG rows count down from the top. Blender stores the bottom row
    # first. Read the packed height and angle directly, once per swatch.
    w, h = image.size
    if image not in cache:
        pixels = np.empty((h, w, 4), np.float32)
        image.pixels.foreach_get(pixels.ravel())
        cache[image] = pixels[::-1, :, ::2].copy()
    x, y = np.floor(uv * [w, h]).astype(int).T
    height, angle = cache[image][y % h, x % w].T
    return height, (angle - .25) * np.pi


def yarn_shader():
    mat = bpy.data.materials.new('Spun fibre')
    mat.use_nodes = True
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    dye = nodes.new('ShaderNodeAttribute')
    dye.attribute_name = 'fibre_dye'
    hair = nodes.new('ShaderNodeBsdfHairPrincipled')
    hair.parametrization = 'COLOR'
    hair.inputs['Roughness'].default_value = .395
    hair.inputs['Radial Roughness'].default_value = .54
    hair.inputs['Random Roughness'].default_value = .17
    hair.inputs['IOR'].default_value = 1.53
    link(dye.outputs['Color'], hair.inputs['Color'])
    link(hair.outputs[0], nodes['Material Output'].inputs['Surface'])
    return mat


def grow(scene, obj, maps, pos, faces, weights, fraction, rng, cache, mat):
    data = maps['textile']
    _, length, lift, radius = nap[data['weave']]
    n = round(fraction * weights.sum())
    if not n:
        return 0
    # Uniform on surface area, independent of the pattern's tessellation.
    ids = faces[rng.choice(len(faces), n, p=weights / weights.sum())]
    r, s = rng.random((2, n))
    r = np.sqrt(r)
    bary = np.stack((1 - r, r * (1 - s), r * s), axis=1)
    # A few fibres escape the same twist together. Keep the two roots
    # close, letting the free ends fan out and catch light independently.
    pairs = n // 12
    if pairs:
        ids[-pairs:] = ids[:pairs]
        bary[-pairs:] = .99 * bary[:pairs] + .01 * bary[-pairs:]

    def interpolate(values):
        return np.einsum('ij,ijk->ik', bary, values[ids])

    uv = np.asarray(maps['uv']).reshape(-1, 2)
    bs = obj.active_material.node_tree.nodes['Principled BSDF']
    channels = bs.inputs['Roughness'].links[0].from_node
    image = channels.inputs[0].links[0].from_node.image
    height, angle = sample_yarn(image, interpolate(uv), cache)
    a, b, c = pos[ids].transpose(1, 0, 2)
    e, f = b - a, c - a
    normal = np.cross(e, f)
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    root = interpolate(pos)
    # Two-sided panels can have opposite winding across the front.
    eye = np.asarray(scene.camera.location) - root
    facing = (eye * normal).sum(axis=1) / np.linalg.norm(eye, axis=1).clip(1e-12)
    normal[facing < 0] *= -1
    # Short loops run with the ply. Resolve more of the raised, curling
    # ends in silhouette, where they stand clear of the surface.
    stray = rng.random(n) < .061 + .16 * (1 - np.abs(facing)) ** 2
    loose = (rng.random(n) < .18) | stray
    angle += rng.normal(size=n) * np.where(loose, 1.2, .28) + np.pi * rng.integers(2, size=n)
    if pairs:
        angle[-pairs:] = angle[:pairs] + rng.normal(0, .11, pairs)
    p, q, t = uv[ids].transpose(1, 0, 2)
    axis = np.stack((-np.sin(angle), np.cos(angle)), axis=1)
    tangent = e * ((t - p) * axis).sum(axis=1)[:, None] - f * ((q - p) * axis).sum(axis=1)[:, None]
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True).clip(1e-12)
    across = np.cross(normal, tangent)

    reach = .001 * length * rng.lognormal(0, .39, n).clip(.34, 2.5)
    rise = .001 * lift * (.45 + .85 * height) * rng.uniform(.53, 1.54, n)
    reach[stray] *= 1.38
    rise[stray] *= 1.85
    bend = rng.normal(0, .133, n)
    if pairs:
        bend[-pairs:] = bend[:pairs] + rng.normal(0, .044, pairs)
    width = 1e-6 * radius * rng.uniform(.75, 1.27, n)
    points = np.empty((n, 4, 3), np.float32)
    # Bury both feet of each loop. A broken end rises over the crest
    # instead and tapers to a point as it leaves the cloth.
    points[:, 0] = root - normal * width[:, None]
    for i, u in enumerate((.31, .69, 1), 1):
        arc = 4 * u * (1 - u)
        curl = bend * arc + rng.normal(0, .031, n)
        z = rise * (arc + loose * u ** 2) - width * u ** 4
        points[:, i] = root + (u * tangent + curl[:, None] * across) * reach[:, None] + normal * z[:, None]

    paint = obj.data.color_attributes.get('Color')
    if paint:
        colors = np.empty((len(pos), 4), np.float32)
        paint.data.foreach_get('color', colors.ravel())
        dye = interpolate(colors[:, :3])
    else:
        dye = np.asarray(bs.inputs['Base Color'].default_value[:3])
    tone = rng.lognormal(.09, .47, n) * (.77 + .55 * height)
    tone[stray] *= 1.42
    colors = np.clip(dye * tone[:, None], .001, .98).astype(np.float32)

    hair = bpy.data.hair_curves.new(data['weave'] + ' fibres')
    hair.add_curves([4] * n)
    hair.position_data.foreach_set('vector', points.ravel())
    radii = width[:, None] * [1, .97, .81, .58]
    radii[loose, 3] *= .16
    hair.attributes.new('radius', 'FLOAT', 'POINT').data.foreach_set('value', radii.astype(np.float32).ravel())
    color = hair.attributes.new('fibre_dye', 'FLOAT_VECTOR', 'POINT')
    color.data.foreach_set('vector', np.repeat(colors, 4, axis=0).ravel())
    hair.materials.append(mat)
    scene.collection.objects.link(bpy.data.objects.new(hair.name, hair))
    return n


def dress(scene, garments):
    batches = [batch for obj, maps in garments if (batch := candidates(scene, obj, maps))]
    if batches:
        batches = list(visible(scene.camera, batches))
    if not batches:
        return
    # Bound curve memory even on a highly foreshortened crop with layers.
    fraction = min(1, 225000 / sum(batch[-1].sum() for batch in batches))
    rng, cache, mat = np.random.default_rng(7723), {}, yarn_shader()
    count = sum(grow(scene, *batch, fraction, rng, cache, mat) for batch in batches)
    print('Loose textile fibres:', count, flush=True)
