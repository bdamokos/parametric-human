"""Render the scenes from children-capture.mjs in the gallery's studio.

blender -b --factory-startup --python scripts/studio/children-render.py -- <frames> [pattern]

Like render.py, with the hair of every figure as single strands.
"""
import json
import re
import runpy
import sys
from pathlib import Path

args = sys.argv[sys.argv.index('--')+1:]
folder = Path(args[0]).resolve()
select = re.compile(args[1] if len(args) > 1 else '.')
# Load the renderer of the hairstyles without rendering anything yet.
sys.argv = sys.argv[:sys.argv.index('--')+1]+[str(folder), '^$']
style = runpy.run_path(str(Path(__file__).with_name('style-render.py')))['plant'].__globals__
studio, plain, shell = style['studio'], style['plain'], style['shell']
hair = []


def material(name, *rest, **more):
    m = plain(name, *rest, **more)
    if name.startswith('Hair_'):
        # Under the strands the solid layer is the shadow between them.
        nodes, link = m.node_tree.nodes, m.node_tree.links.new
        bs = nodes['Principled BSDF']
        shade = nodes.new('ShaderNodeMixRGB')
        shade.blend_type = 'MULTIPLY'
        shade.inputs[0].default_value = 1
        shade.inputs[1].default_value = bs.inputs['Base Color'].default_value
        for painted in bs.inputs['Base Color'].links:
            link(painted.from_socket, shade.inputs[1])
        shade.inputs[2].default_value = (.5, .5, .5, 1)
        link(shade.outputs[0], bs.inputs['Base Color'])
        bs.inputs['Specular IOR Level'].default_value = .05
    return m


def mesh(name, xyz, faces, mat):
    obj = shell(name, xyz, faces, mat)
    if name != 'Sweep':
        # The lights stand by now, and the strands need them.
        while hair:
            style['plant']('Hair', hair.pop())
    if name.startswith('Hair_'):
        style['feather'](obj, xyz, faces)
    return obj


studio['material'], studio['mesh'], studio['softbox'] = material, mesh, style['lamp']
for path in sorted(folder.glob('*.json')):
    if select.search(path.stem):
        hair[:] = [strands for strands in json.loads(path.read_text())['hair'] if strands['strands']]
        studio['render'](path)
