"""Render product and worn frames with the studio cameras, lights and Cycles settings."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import re
import runpy
import sys

import bpy
import numpy as np


# render.py is a command-line script. Load it with an empty selection so
# we can extend its two constructors before passing it the actual frames.
spec = spec_from_file_location('studio', Path(__file__).with_name('render.py'))
studio = module_from_spec(spec)
args = sys.argv
start = args.index('--') + 2
try:
    sys.argv = args[:start] + ['(?!)']
    spec.loader.exec_module(studio)
finally:
    sys.argv = args
select = re.compile(args[start] if len(args) > start else '.')
base_material, base_mesh = studio.material, studio.mesh
attributes = {}
garments = None


def material(name, rgb, rough=.55, metal=0, painted=False, wire=0, reduce_glare=False, maps=None):
    if name == 'Limestone':
        rgb = (.345, .321, .292)
    mat = base_material(name, rgb, rough, metal, painted, wire, reduce_glare, maps)
    if not maps or 'textile' not in maps:
        return mat
    data = maps['textile']
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    bs = nodes['Principled BSDF']
    bs.inputs['Specular IOR Level'].default_value = .5 * data['specular']
    bs.inputs['Sheen Weight'].default_value = data['sheen']
    bs.inputs['Sheen Tint'].default_value = (*data['tint'], 1)
    bs.inputs['Sheen Roughness'].default_value = data['sheenRoughness']
    directed = data.get('yarnAngle')
    if data['anisotropy'] or directed:
        bs.inputs['Anisotropic'].default_value = .32 if directed else data['anisotropy']
        tangent = nodes.new('ShaderNodeTangent')
        tangent.direction_type = 'UV_MAP'
        link(tangent.outputs['Tangent'], bs.inputs['Tangent'])

    # Both maps describe the same profile. Split the strength between
    # the filtered normal and the height gradient in scene metres.
    normal = bs.inputs['Normal'].links[0].from_node
    channels = bs.inputs['Roughness'].links[0].from_node
    if directed:
        # Half-turns along increasing PNG rows to full turns in Blender UV.
        rotation = nodes.new('ShaderNodeMath')
        rotation.operation = 'MULTIPLY_ADD'
        rotation.inputs[1].default_value = -.5
        rotation.inputs[2].default_value = .125
        link(channels.outputs['Blue'], rotation.inputs[0])
        link(rotation.outputs[0], bs.inputs['Anisotropic Rotation'])
    normal.inputs['Strength'].default_value = .75
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .25
    bump.inputs['Distance'].default_value = maps['bump']
    link(channels.outputs['Red'], bump.inputs['Height'])
    link(normal.outputs['Normal'], bump.inputs['Normal'])
    link(bump.outputs['Normal'], bs.inputs['Normal'])

    if 'uv' in data:
        # The print uses the studio UVMap. Give the two relief samplers
        # and the tangent frame the independent 64 mm grain coordinates.
        normal.uv_map = 'Grain'
        for node in [n for n in nodes if n.type == 'TEX_IMAGE']:
            uv = nodes.new('ShaderNodeUVMap')
            uv.uv_map = 'UVMap' if Path(node.image.filepath).name == maps['color'] else 'Grain'
            link(uv.outputs['UV'], node.inputs['Vector'])

    if 'metalness' in data:
        # A smooth fastener should not inherit the height of adjacent yarn.
        fraction = nodes.new('ShaderNodeAttribute')
        fraction.attribute_name = 'metalness'
        finish = nodes.new('ShaderNodeBsdfPrincipled')
        finish.inputs['Metallic'].default_value = 1
        finish.inputs['Roughness'].default_value = .24
        if painted:
            paint = next(n for n in nodes if n.type == 'VERTEX_COLOR')
            link(paint.outputs['Color'], finish.inputs['Base Color'])
        else:
            finish.inputs['Base Color'].default_value = (*rgb, 1)
        mix = nodes.new('ShaderNodeMixShader')
        if directed:
            # Even horn and pearl buttons with a low metal fraction are
            # polished all the way across their faces.
            mask = nodes.new('ShaderNodeMath')
            mask.operation = 'GREATER_THAN'
            mask.inputs[1].default_value = 0
            link(fraction.outputs['Fac'], mask.inputs[0])
            link(mask.outputs[0], mix.inputs[0])
            link(fraction.outputs['Fac'], finish.inputs['Metallic'])
        else:
            link(fraction.outputs['Fac'], mix.inputs[0])
        link(bs.outputs[0], mix.inputs[1])
        link(finish.outputs[0], mix.inputs[2])
        link(mix.outputs[0], nodes['Material Output'].inputs['Surface'])
    if 'uv' in data or 'metalness' in data or directed:
        attributes[mat] = maps
    return mat


def mesh(name, xyz, faces, mat):
    obj = base_mesh(name, xyz, faces, mat)
    maps = attributes.pop(mat, {})
    data = maps.get('textile', {})
    if garments is not None and data.get('yarnAngle'):
        garments.append((obj, maps))
    if 'metalness' in data:
        attr = obj.data.attributes.new('metalness', 'FLOAT', 'POINT')
        attr.data.foreach_set('value', np.asarray(data['metalness'], dtype=np.float32))
    if 'uv' in data:
        uv = np.asarray(data['uv'], dtype=np.float32).reshape(-1, 2)
        uv[:, 1] = 1 - uv[:, 1]
        layer = obj.data.uv_layers.new(name='Grain')
        layer.uv.foreach_set('vector', uv[faces].ravel())
    return obj


studio.material, studio.mesh = material, mesh
paths = [p for p in sorted(studio.folder.glob('*.json')) if select.search(p.stem)]
if paths:
    # The motion renderer imports the constructors with an empty selection.
    # Only stills have a final camera, paint and geometry at render_init.
    dress = runpy.run_path(str(Path(__file__).with_name('wardrobe-fibres.py')))['dress']

    def finish(scene):
        dress(scene, garments)

    bpy.app.handlers.render_init.append(finish)
    try:
        for path in paths:
            garments = []
            studio.render(path)
    finally:
        garments = None
        bpy.app.handlers.render_init.remove(finish)
