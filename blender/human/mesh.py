"""Blender mesh objects, levels of detail and shape keys."""
import bpy
import numpy as np


def coordinates(items, prop='co'):
    out = np.empty((len(items), 3), np.float32)
    items.foreach_get(prop, out.ravel())
    return out


def triangles(obj):
    return sum(len(p.vertices)-2 for p in obj.data.polygons)


def create(name, xyz, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(xyz.tolist(), [], faces)
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def material(name, color, roughness, vertex_color=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = roughness
    if vertex_color:
        paint = mat.node_tree.nodes.new('ShaderNodeVertexColor')
        paint.layer_name = 'Color'
        mat.node_tree.links.new(paint.outputs['Color'], shader.inputs['Base Color'])
    return mat


def lengthen(obj, rows, fill=(0., 0., 0.)):
    """Rows for the first vertices of a mesh, filled up to one for each."""
    extra = len(obj.data.vertices)-len(rows)
    if extra < 0:
        raise ValueError(f'{obj.name} has {len(rows)} rows for {len(obj.data.vertices)} vertices')
    return np.vstack((rows, np.tile(fill, (extra, 1))))


def plain(body, source, offsets):
    """What the light model is made of: the body without the points that finer.py added, and its offsets."""
    if not hasattr(source, 'plain'):
        return body, offsets
    n = len(source.plain.body)
    obj = create('plain', coordinates(body.data.vertices)[:n], source.plain.faces)
    if 'UVMap' in body.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap', do_init=False).uv.foreach_set('vector', source.corners.astype(np.float32).ravel())
    for mat in body.data.materials:
        obj.data.materials.append(mat)
    groups = [obj.vertex_groups.new(name=group.name) for group in body.vertex_groups]
    for i, vertex in enumerate(body.data.vertices[:n]):
        for g in vertex.groups:
            groups[g.group].add([i], g.weight, 'REPLACE')
    return obj, {name: rows[:n] for name, rows in offsets.items()}


def reduce(source, name, offsets, target, keep=None):
    """Decimate a copy. The offsets ride along as point attributes, so all
    shapes share one collapse history. Vertices where `keep` is 1 go last."""
    obj = source.copy()
    obj.data = source.data.copy()
    obj.name = obj.data.name = name
    bpy.context.collection.objects.link(obj)
    keys = list(offsets)
    for i, key in enumerate(keys):
        obj.data.attributes.new(f'offset_{i}', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', offsets[key].astype(np.float32).ravel())
    modifier = obj.modifiers.new('Reduce', 'DECIMATE')
    modifier.ratio = target/triangles(source)
    modifier.use_collapse_triangulate = True
    if keep is not None:
        group = obj.vertex_groups.new(name='keep')
        for i in np.flatnonzero(keep):
            group.add([int(i)], float(keep[i]), 'REPLACE')
        modifier.vertex_group, modifier.invert_vertex_group, modifier.vertex_group_factor = group.name, True, 4
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    if keep is not None:
        obj.vertex_groups.remove(obj.vertex_groups['keep'])
    result = {}
    for i, key in enumerate(keys):
        attribute = obj.data.attributes[f'offset_{i}']
        result[key] = coordinates(attribute.data, 'vector').astype(float)
        obj.data.attributes.remove(attribute)
    return obj, result


def relax(obj, offsets, share):
    """Even out the offsets where `share` is 1, in place, so that triangles
    move together instead of folding."""
    ends = np.empty(2*len(obj.data.edges), int)
    obj.data.edges.foreach_get('vertices', ends)
    a, b = ends.reshape(-1, 2).T
    count = np.bincount(ends, minlength=len(obj.data.vertices))[:, None].clip(1)
    for offset in offsets.values():
        for _ in range(12):
            total = np.zeros_like(offset)
            np.add.at(total, a, offset[b])
            np.add.at(total, b, offset[a])
            offset += share[:, None]*(total/count-offset)


def add_keys(obj, offsets):
    base = coordinates(obj.data.vertices).astype(float)
    obj.shape_key_add(name='Basis', from_mix=False)
    for name, offset in offsets.items():
        key = obj.shape_key_add(name=name, from_mix=False)
        key.data.foreach_set('co', (base+offset).astype(np.float32).ravel())
        key.value = 0


def bind(obj, armature):
    obj.parent = armature
    obj.modifiers.new('Skin', 'ARMATURE').object = armature
