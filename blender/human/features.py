"""Fit the MakeHuman system brows and lashes at LOD0."""
import json

import bpy
import numpy as np

from . import brows, mesh
from .source import smooth


def parts(ctx):
    brow = getattr(ctx, 'brow', 'eyebrow012' if ctx.family == 'male' else 'eyebrow008')
    return [
        ('brows', 'eyebrows', brow, brow+'.png', .76),
        ('lashes', 'eyelashes', 'eyelashes01', 'eyelashes01.png', .65),
    ]


def asset_ids(ctx):
    return [name for _, _, name, _, _ in parts(ctx)]


def hair_sample(assets):
    """Keep the pigment variation along one lock, independent of hair colour."""
    catalog = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))
    info = catalog['long01']
    if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', 'hair'):
        raise ValueError('Expected the CC0 MakeHuman system hair long01')
    image = bpy.data.images.load(str(assets/'hair/long01/long01_diffuse.png'), check_existing=False)
    try:
        image.scale(512, 512)
        pixels = np.empty((512, 512, 4), np.float32)
        image.pixels.foreach_get(pixels.ravel())
        # A vertical section through the left lock, away from the specular
        # band and ends. Remove the baked light, but retain the fine streaks.
        swatch = pixels[112:368, 40:136, 0].reshape(64, 4, 96).mean(axis=1)
        gain = swatch/np.maximum(.001, swatch.mean(axis=1, keepdims=True))
        return np.rint(np.clip(128*gain, 48, 225)).astype(int).ravel().tolist()
    finally:
        bpy.data.images.remove(image)


def topology(path):
    """Use the OBJ faces and per-corner UVs. The fitting map supplies positions."""
    faces, uv, loops = [], [], []
    for line in path.read_text().splitlines():
        if line.startswith('vt '):
            uv.append([float(x) for x in line.split()[1:3]])
        elif line.startswith('f '):
            corners = [pair.split('/') for pair in line.split()[1:]]
            faces.append([int(pair[0])-1 for pair in corners])
            loops.extend(int(pair[1])-1 for pair in corners)
    return faces, np.asarray(uv, np.float32)[loops]


def fitting(path, rest):
    """Read the two kinds of hm08 anchors used by the two accessories."""
    header, rows = path.read_text().split('verts 0')
    table = np.array([line.split() for line in rows.strip().splitlines()], float)
    ids = table[:, :3].astype(int)
    if table.shape[1] == 1:  # Eyelashes coincide with helper vertices.
        return rest[ids[:, 0]], lambda delta: delta[ids[:, 0]]

    # Brow maps interpolate three vertices then add an offset. Measure each
    # scale once at rest.
    weights = table[:, 3:6]
    weights /= weights.sum(axis=1, keepdims=True)
    scale = {}
    for line in header.splitlines():
        key, *args = line.split() or ['']
        if key in ('x_scale', 'y_scale', 'z_scale'):
            a, b, distance = args
            axis = 'xzy'.index(key[0])  # MakeHuman Y up to Blender Z up.
            scale[key[0]] = abs(rest[int(a), axis]-rest[int(b), axis])/float(distance)
    offsets = table[:, [6, 8, 7]] * [scale['x'], -scale['z'], scale['y']]

    def project(xyz):
        return np.einsum('ij,ijk->ik', weights, xyz[ids])

    return project(rest)+offsets, project


def material(part, path, quality, roughness):
    mat = mesh.material('Human_'+part, (1, 1, 1), roughness)
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    image = bpy.data.images.load(str(path))
    # Preserve the individual hairs.
    limit = 1024 if quality == 'studio' else 512
    if image.size[0] > limit:
        image.scale(limit, limit)
        image.pack()
    sample = tree.nodes.new('ShaderNodeTexImage')
    sample.image = image
    tree.links.new(sample.outputs['Color'], shader.inputs['Base Color'])
    if part in ('brows', 'lashes'):
        mat.surface_render_method = 'BLENDED'
        mat.use_backface_culling = False
        tree.links.new(sample.outputs['Alpha'], shader.inputs['Alpha'])
    return mat


def build(ctx, assets, quality):
    """Build the head-skinned meshes using the existing facial targets."""
    catalog = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))
    objects = []
    for part, folder, name, texture, roughness in parts(ctx):
        info = catalog[name]
        if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', folder):
            raise ValueError('Expected the CC0 MakeHuman system asset '+name)
        root = assets/folder/name
        xyz, project = fitting(root/(name+'.mhclo'), ctx.rest)
        faces, uv = topology(root/(name+'.obj'))
        if part == 'brows':
            xyz, faces, uv, project = brows.relax(ctx, xyz, faces, uv)
        obj = mesh.create('LOD0_'+part, xyz, faces)
        obj.data.uv_layers.new(name='UVMap').uv.foreach_set('vector', uv.ravel())
        obj.data.materials.append(material(part, root/texture, quality, roughness))
        obj.vertex_groups.new(name='head').add(list(range(len(xyz))), 1, 'REPLACE')
        moves = {key: project(delta) for key, delta in {**ctx.identity, **ctx.expression}.items()}
        mesh.add_keys(obj, {key: move for key, move in moves.items() if abs(move).max() > 1e-6})
        mesh.bind(obj, ctx.armature)
        objects.append(obj)
    return objects
