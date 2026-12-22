"""Colours and surfaces: sRGB, metalness, roughness, clear coat, glow, grain and opacity."""
from collections import namedtuple
from math import tau

import bpy
import numpy as np

Finish = namedtuple('Finish', 'color metal rough coat glow grain opacity', defaults=(0, .5, 0, 0, None, 1))

FINISHES = {name: Finish(*recipe) for name, recipe in {
    # Metal.
    'chrome': ('#E2E6E9', .99, .14, .22),
    'alloy': ('#C7CED1', .85, .27, .16),
    'aluminium': ('#8A9AA4', .78, .33, .13),
    'anodized': ('#99A4AD', .79, .32, .20),
    'steel': ('#A8B1B6', .97, .21, .08),
    'spoke': ('#708087', .94, .22, .05),
    'handrim': ('#98A6B0', .93, .23, .18),
    'dark_metal': ('#404952', .80, .30, .15),
    'black': ('#262C32', .50, .33, .18),
    'basket_wire': ('#20242A', .42, .38, .08),
    'mirror': ('#CED7DF', 1, .05, .28),
    # Plastic and rubber.
    'plastic': ('#2D3136', .04, .39, .03),
    'motor_shell': ('#202328', .09, .43, .04),
    'dash_face': ('#313941', .17, .37, .13),
    'white': ('#E9E9E5', .01, .38, .08),
    'warning': ('#F6BD12', 0, .48),
    'rubber': ('#292929', 0, .57),
    'tyre': ('#222326', 0, .55),
    'tread': ('#292A2B', 0, .60),
    'reflective_band': ('#B4BEC1', .41, .37, .22),
    # Upholstery.
    'vinyl': ('#252A30', 0, .44, .12, 0, 'vinyl'),
    'trim': ('#303138', 0, .48, .10, 0, 'vinyl'),
    'head_pad': ('#32373B', 0, .54, 0, 0, 'vinyl'),
    'piping': ('#14181B', 0, .42),
    'seam': ('#15191E', 0, .51),
    'thread': ('#83888C', 0, .74),
    'weave': ('#30363C', 0, .78, 0, 0, 'weave'),
    'sling_edge': ('#191F26', 0, .73, 0, 0, 'weave'),
    'seat_mesh': ('#29313A', 0, .83, 0, 0, 'mesh'),
    'airknit': ('#35414A', 0, .78, 0, 0, 'mesh'),
    # Paint.
    'red': ('#CD101B', .49, .24, .93),
    'burgundy': ('#91132C', .47, .24, .93),
    'slate': ('#305D7A', .59, .25, .86),
    'azure': ('#0B73BB', .46, .22, .89),
    'teal': ('#227B86', .56, .23, .58),
    # Lights and displays.
    'amber': ('#FC770C', .19, .23, .95, .18),
    'reflector': ('#C60816', .17, .20, .92, .13),
    'signal_prism': ('#FFC352', .12, .24, .86, .36),
    'stop_prism': ('#F72A1B', .14, .23, .90, .47),
    'tail_prism': ('#FA2821', .29, .22, .80, .32),
    'lamp': ('#DCEAF3', .37, .16, .95, .60),
    'led': ('#4EEDE7', .03, .32, .73, 2.2),
    'signal': ('#A1ED63', 0, .35, 0, 2.1),
    'gauge_green': ('#70E9AA', .05, .24, .38, 1.5),
    'dial': ('#659CC6', 0, .23, 0, .86),
    'lcd': ('#14324B', 0, .22, .60, .52),
    'glass': ('#131F27', .19, .15, .87),
    'optic_lens': ('#EAF8FF', 0, .085, .54, 0, None, .3),
    'ruby_lens': ('#F25748', 0, .10, .45, 0, None, .3),
    'amber_lens': ('#FFAB48', 0, .105, .52, 0, None, .3),
}.items()}

TILE = .032  # metres that one image covers
SIZE = 256
SLOPE = {'weave': .20, 'mesh': .25, 'vinyl': .034}


def linear(hexcolor):
    rgb = (int(hexcolor[i:i+2], 16)/255 for i in (1, 3, 5))
    return (*(v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in rgb), 1)


def _image(name, rgb, space):
    image = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    image.colorspace_settings.name = space
    image.pixels.foreach_set(np.dstack([rgb, np.ones((SIZE, SIZE))]).astype(np.float32).ravel())
    image.pack()
    return image


def _holes(x, y):
    # Eight by six openings of a spacer knit.
    return np.clip((np.cos(8*tau*x)*np.cos(6*tau*y)-.20)/.63, 0, 1)


def _leather(x, y, rng):
    """Distance from the edges of jittered cells that repeat."""
    count = 29
    x, y = x*count, y*count
    cx, cy = x.astype(int), y.astype(int)
    seeds = rng.uniform(.14, .86, (count, count, 2))
    first = second = np.full_like(x, 8.)
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            u, v = cx+i, cy+j
            a, b = seeds[v % count, u % count].transpose(2, 0, 1)
            distance = np.hypot(u+a-x, v+b-y)
            second = np.minimum(second, np.maximum(first, distance))
            first = np.minimum(first, distance)
    return np.tanh((second-first)*6)-.38*first


def _normals(grain):
    rng = np.random.default_rng(328)
    y, x = (np.mgrid[0:SIZE, 0:SIZE]+.5)/SIZE
    noise = rng.standard_normal((SIZE, SIZE))
    if grain == 'vinyl':
        height = _leather(x, y, rng)+.08*noise
    else:
        a, b = (38*x+3*y)*tau, (37*y-3*x)*tau
        height = .55*(np.cos(a)+np.cos(b))+.20*np.cos(a)*np.cos(b)+.115*noise
        if grain == 'mesh':
            height -= 5*_holes(x, y)
    slope = np.dstack([np.roll(height, 1, axis=axis)-np.roll(height, -1, axis=axis) for axis in (1, 0)])
    normal = np.dstack([slope*SLOPE[grain]/slope.std(), np.ones((SIZE, SIZE))])
    return _image(grain+'_normal', normal/np.linalg.norm(normal, axis=2, keepdims=True)*.5+.5, 'Non-Color')


def _shade():
    """The openings of a spacer knit are dark under any light."""
    y, x = (np.mgrid[0:SIZE, 0:SIZE]+.5)/SIZE
    ratio = 1-.895*_holes(x, y)
    return _image('mesh_color', np.repeat((1.055*ratio**(1/2.4)-.055)[:, :, None], 3, axis=2), 'sRGB')


def material(name, grain=True):
    found = bpy.data.materials.get(name)
    if found:
        return found
    finish = FINISHES[name]
    made = bpy.data.materials.new(name)
    tree = made.node_tree
    shader = tree.nodes['Principled BSDF']
    pins = shader.inputs
    color = linear(finish.color)
    pins['Base Color'].default_value = color
    pins['Metallic'].default_value = finish.metal
    pins['Roughness'].default_value = finish.rough
    pins['Coat Weight'].default_value = finish.coat
    pins['Coat Roughness'].default_value = .12
    pins['Alpha'].default_value = finish.opacity
    if finish.glow:
        pins['Emission Color'].default_value = color
        pins['Emission Strength'].default_value = finish.glow
    if not (grain and finish.grain):
        return made

    def texture(image, make):
        node = tree.nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images.get(image) or make()
        return node.outputs['Color']

    bump = tree.nodes.new('ShaderNodeNormalMap')
    tree.links.new(texture(finish.grain+'_normal', lambda: _normals(finish.grain)), bump.inputs['Color'])
    tree.links.new(bump.outputs['Normal'], pins['Normal'])
    if finish.grain == 'mesh':
        # The exporter reads a Multiply mix as a colour factor over the image.
        dye = tree.nodes.new('ShaderNodeMix')
        dye.data_type, dye.blend_type = 'RGBA', 'MULTIPLY'
        dye.inputs[0].default_value = 1
        a, b = [pin for pin in dye.inputs if pin.type == 'RGBA']
        a.default_value = (*(1.14*v for v in color[:3]), 1)
        tree.links.new(texture('mesh_color', _shade), b)
        tree.links.new(next(pin for pin in dye.outputs if pin.type == 'RGBA'), pins['Base Color'])
    return made
