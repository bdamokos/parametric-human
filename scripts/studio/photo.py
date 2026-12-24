"""What a photographer brings to film.py: a real place, a light meter and film.

A place is a panorama of measured light. It lights the figure, fills the
background and gives the ground its picture, seen from where the camera
stands. `visit` finds it, `surround` builds it, `develop` turns the light that
a camera caught into a picture, with what a lens and film do on the way.
"""
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

# Panoramas that come with Blender, by Greg Zaal of Poly Haven, CC0. `turn` is
# what lies behind the figure, in degrees from the left edge of the panorama.
places = {
    'city': dict(file='city.exr', turn=285),
    'courtyard': dict(file='courtyard.exr', turn=275),
    'park': dict(file='forest.exr', turn=190),
    'room': dict(file='interior.exr', turn=72),
    'dusk': dict(file='sunset.exr', turn=315),
    'field': dict(file='sunrise.exr', turn=15),
}
luma = np.array([.2126, .7152, .0722])
bright = .3  # stops from the light meter: a face comes out as bright as in most photographs


class Panorama:
    """Measured light from every direction, without its colours changed."""

    def __init__(self, path):
        self.image = bpy.data.images.load(str(path))
        w, h = self.image.size
        pixels = np.empty(w*h*4, np.float32)
        self.image.pixels.foreach_get(pixels)
        # Small enough to integrate at once, with the energy of the sun kept.
        step = max(1, h//256)
        light = pixels.reshape(h, w, 4)[:h//step*step, :w//step*step, :3].astype(np.float64)
        light = np.nan_to_num(light.reshape(h//step, step, w//step, step, 3).mean((1, 3)), posinf=0).clip(0)
        if not light.any():
            raise ValueError('No light in the panorama '+str(path))
        # A trace from everywhere, so that a black side or a missing colour can be compared.
        self.light = light+1e-6*(light @ luma).mean()
        h, w = self.light.shape[:2]
        self.up = (np.arange(h)+.5)/h*math.pi-math.pi/2
        self.around = (np.arange(w)+.5)/w*2*math.pi
        self.solid = np.cos(self.up)[:, None]*(math.pi/h)*(2*math.pi/w)

    def cosine(self, around, up=0):
        """Of the angle to the direction that lies `around` along the panorama."""
        return np.cos(self.up)[:, None]*math.cos(up)*np.cos(self.around[None]-around)+np.sin(self.up)[:, None]*math.sin(up)

    def falls(self, around, up=0):
        """Light that falls on a surface that faces this way, per colour."""
        return (self.light*(self.cosine(around, up).clip(0)*self.solid)[..., None]).sum((0, 1))

    def meter(self, around):
        """What a photographer reads for a face that looks this way, per colour:
        between a white dome held out towards the camera, which knows the sun
        behind the head, the light from cheek to cheek, which doesn't, and the
        brighter cheek, which has to come out as skin."""
        dome = (self.light*((1+self.cosine(around))/2*self.solid)[..., None]).sum((0, 1))/2
        cheeks = np.array([self.falls(around+turn) for turn in (-.9, -.45, 0, .45, .9)])
        light = (dome*cheeks.mean(0))**.5
        return light*((cheeks @ luma).max()/(light @ luma))**.5

    def behind(self, around, low, high, wide=.16):
        """Brightness of what lies behind the figure, between two angles from the horizon."""
        side = np.abs((self.around-around+math.pi) % (2*math.pi)-math.pi) < wide
        return (self.light @ luma)[(self.up > low) & (self.up < high)][:, side]

    def aim(self):
        """Where to look for a flattering picture: the main light from the side
        of the camera, a background about as bright as the face and clear ground
        to stand on."""
        best = None
        for look in np.linspace(0, 2*math.pi, 72, endpoint=False):
            face = look+math.pi
            left, right = (float(self.falls(face+turn) @ luma) for turn in (-.9, .9))
            level = float(self.meter(face) @ luma)/math.pi*.3
            back, below = (np.log2(self.behind(look, *angles)/level+1e-3) for angles in ((-.06, .22), (-.3, -.1)))
            score = .7*abs(abs(math.log2(left/right))-1.3)+abs(back.mean()+.5)-.25*min(2, back.std())+.5*min(2, below.std())
            if best is None or score < best[0]:
                best = score, look
        return best[1]


def visit(name, turn=None):
    """The panorama of a place by its name or file, with `look`, what the
    camera has behind the figure, and `side`, where the light comes from: 1 for
    the left of the picture and -1 for the right."""
    known = places.get(name)
    if not known and not Path(name).is_file():
        raise ValueError('Unknown place '+name+'. Use a panorama file or one of: '+', '.join(places))
    seen = Panorama(Path(bpy.utils.system_resource('DATAFILES'))/'studiolights'/'world'/known['file'] if known else Path(name).resolve())
    turn = known['turn'] if turn is None and known else turn
    seen.look = seen.aim() if turn is None else math.radians(turn)
    left, right = (seen.falls(seen.look+math.pi+way) @ luma for way in (.9, -.9))
    seen.side = 1 if left >= right else -1
    return seen


def surround(scene, seen, focus, ground=0):
    """Put a place from `visit` round the camera of `scene`.

    `focus` is the point to keep sharp and `ground` the height of the ground.
    A light meter at the figure sets the exposure and the white balance."""
    look, camera = seen.look, scene.camera
    # Grey comes out as grey, with a trace of the colour of the hour.
    light = seen.meter(look+math.pi)
    level = float(light @ luma)
    white = (level/light).clip(.1, 10)**.85
    white /= float(light*white @ luma)/level
    bpy.context.view_layer.update()
    eye = camera.matrix_world.translation.copy()
    ahead = focus-eye
    # A panorama runs clockwise and starts behind -X.
    spin = math.pi-look-math.atan2(ahead.y, ahead.x)

    world = scene.world = bpy.data.worlds.new('Place')
    world.use_nodes = True
    nodes, link = world.node_tree.nodes, world.node_tree.links.new
    sky, where, turned = nodes.new('ShaderNodeTexEnvironment'), nodes.new('ShaderNodeTexCoord'), nodes.new('ShaderNodeMapping')
    sky.image, turned.inputs['Rotation'].default_value[2] = seen.image, spin
    link(where.outputs['Generated'], turned.inputs[0])
    link(turned.outputs[0], sky.inputs[0])
    balance = nodes.new('ShaderNodeVectorMath')
    balance.operation, balance.inputs[1].default_value = 'MULTIPLY', white
    link(sky.outputs[0], balance.inputs[0])
    link(balance.outputs[0], nodes['Background'].inputs[0])
    world.cycles.sampling_method, world.cycles.sample_map_resolution = 'MANUAL', 2048
    floor(scene, seen, eye, Vector((focus.x, focus.y, ground)), spin, white)

    # As bright as the meter says, whatever exposure the view adds.
    scene.cycles.film_exposure = math.pi/level*2**(bright-scene.view_settings.exposure)
    lens = camera.data.dof
    lens.use_dof, lens.focus_distance = True, ahead.length
    # A sharp panorama can show more of itself. The blur only has to hide its pixels.
    enough = camera.data.lens/1000/ahead.length*seen.image.size[0]/(4*math.pi)
    lens.aperture_fstop = max(lens.aperture_fstop, min(4, enough))
    print('Place', seen.image.name, 'turn', round(math.degrees(look)), 'light', round(level, 2), 'white', *white.round(2), flush=True)


def floor(scene, seen, eye, feet, spin, white, radius=14):
    """The ground of the panorama, laid flat, so that the figure shades it."""
    falls = np.maximum(seen.falls(0, math.pi/2)*white, 1e-6)
    material = bpy.data.materials.new('Ground')
    material.use_nodes = True
    tree = material.node_tree
    link, pins = tree.links.new, tree.nodes['Principled BSDF'].inputs

    def node(kind, *values, **settings):
        made = tree.nodes.new(kind)
        for key, value in settings.items():
            setattr(made, key, value)
        for pin, value in zip(made.inputs, values):
            if isinstance(value, bpy.types.NodeSocket):
                link(value, pin)
            elif value is not None:
                pin.default_value = value
        return made.outputs[0]

    point = tree.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    ray = node('ShaderNodeVectorMath', point, tuple(eye), operation='SUBTRACT')
    shown = node('ShaderNodeTexEnvironment', node('ShaderNodeMapping', ray, None, (0, 0, spin)), image=seen.image)
    shown = node('ShaderNodeVectorMath', shown, tuple(white), operation='MULTIPLY')
    # A panorama is too coarse for the ground at the feet, so grit goes on top,
    # until the lens would blur it anyway.
    near = node('ShaderNodeMapRange', node('ShaderNodeVectorMath', point, tuple(feet), operation='DISTANCE').node.outputs['Value'], 2, 7, 1, 0)
    grit = node('ShaderNodeTexNoise', point)
    grit.node.inputs['Scale'].default_value, grit.node.inputs['Detail'].default_value = 90, 9
    grit.node.inputs['Roughness'].default_value = .75
    speck = node('ShaderNodeMath', node('ShaderNodeMapRange', grit, .3, .7, -.28, .28), near, 1, operation='MULTIPLY_ADD')
    shown = node('ShaderNodeVectorMath', shown, None, None, speck, operation='SCALE')
    # What the light on the figure can't explain, such as a sunlit patch
    # further on, shines by itself.
    colour = node('ShaderNodeVectorMath', shown, tuple(math.pi/falls), operation='MULTIPLY')
    colour = node('ShaderNodeVectorMath', colour, (.6, .6, .6), operation='MINIMUM')
    explained = node('ShaderNodeVectorMath', colour, tuple(falls/math.pi), operation='MULTIPLY')
    link(colour, pins['Base Color'])
    link(node('ShaderNodeVectorMath', shown, explained, operation='SUBTRACT'), pins['Emission Color'])
    pins['Emission Strength'].default_value = 1
    # The picture already holds the sheen of this ground.
    pins['Specular IOR Level'].default_value = 0
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = .002
    link(grit, bump.inputs['Height'])
    link(near, bump.inputs['Strength'])
    link(bump.outputs[0], pins['Normal'])
    ring = np.linspace(0, 2*math.pi, 128, endpoint=False)
    data = bpy.data.meshes.new('Ground')
    data.from_pydata([(eye.x+radius*math.cos(a), eye.y+radius*math.sin(a), feet.z) for a in ring], [], [range(128)])
    data.materials.append(material)
    scene.collection.objects.link(bpy.data.objects.new('Ground', data))


def blur(light, size):
    """Spread by a Gaussian of `size` pixels, mirrored at the edges."""
    h, w = light.shape[:2]
    pad = int(min(3*size, h//2, w//2))+1
    wide = np.pad(light, ((pad, pad), (pad, pad), (0, 0)), 'reflect')
    tall, long = wide.shape[:2]
    pass_ = np.exp(-2*(math.pi*size)**2*(np.fft.fftfreq(tall)[:, None]**2+np.fft.rfftfreq(long)[None]**2))
    wide = np.fft.irfft2(np.fft.rfft2(wide, axes=(0, 1))*pass_[..., None], (tall, long), axes=(0, 1))
    return wide[pad:pad+h, pad:pad+w]


def soften(scene):
    """A sharp lens still spreads a point, by .025% of the height of the picture.
    It does so before the light falls into pixels, or a weave as fine as they
    are would leave rings."""
    spread = .00025*scene.render.resolution_y
    # A filter of Cycles is about seven times as wide as its standard deviation.
    scene.cycles.filter_width = 7.2*math.hypot(.208, spread)


def respond(light, seed=0, grain=1):
    """What film makes of light, as (height, width, 3) with grey at .18.

    Sizes follow the height of the picture, as on a frame of film."""
    if not grain:
        return light
    h, w = light.shape[:2]
    unit = h/1000
    # A little light strays all over.
    light = np.maximum(light, 0).astype(np.float64)
    light = .97*light+.018*blur(light, 6*unit)+.012*blur(light, 60*unit)
    # Bright light goes through the film, comes back off its base and leaves a
    # red rim. A glint of the sun on metal fills the film and does no more.
    light = light+blur(np.clip(light-1, 0, 9), 3.2*unit)*np.array([.06, .018, .003])
    y, x = np.mgrid[0:h, 0:w]
    corner = ((x/w-.5)**2*(w/h)**2+(y/h-.5)**2)/(.25*(1+(w/h)**2))
    light = light*(1-.16*corner**1.2)[..., None]
    noise = blur(np.random.default_rng(seed).normal(0, 1, (h, w, 4)), .62*unit)
    noise /= noise.std()
    # Mostly shared by the three layers of the film: coloured specks look digital.
    noise = .93*noise[..., 3:]+.37*noise[..., :3]
    light = np.maximum(light, 0)
    # The developer tires beside a bright spot and lasts longer beside a dark
    # one, which draws fine edges a little stronger. Cameras imitate it. Beyond
    # a limit it would draw an outline round a white shirt.
    level = light @ luma
    around = blur(level[..., None], 1.2*unit)[..., 0]
    light = light*(np.clip(level/np.maximum(around, 1e-4), .8, 1.3)**.55)[..., None]
    level = light @ luma
    # The dyes of film overlap, so no colour comes out as pure as it went in.
    light = light+(level[..., None]-light)*.18
    # Stray light and open shade leave a veil. A print takes it off: the darkest
    # hundredth of the picture comes out black, unless there is haze, and a
    # face stays as bright as it was.
    veil = min(.9*np.percentile(level, 1), .06)
    light = np.maximum(light-veil, .05*light)*(.3/(.3-veil))
    level = light @ luma
    # Film has more contrast around grey than the place itself, and holds back
    # what is much brighter than a face, such as a sunlit road.
    curve = (np.maximum(level, 1e-5)/.18)**.15
    curve = np.where(level > .18, 1+(curve-1)*np.exp((.18-level)/.35), curve)
    curve *= (1+(level/.62)**2)**-.22
    light, level = light*curve[..., None], level*curve
    # The view takes the first 4% of light for glare off a surface. Film sees
    # into the shadows instead, so there it gets back part of what the view will take.
    least = light.min(2)
    taken = np.where(least < .04, (least.clip(0)/6.25)**.5-least, .04)
    light = light+.4*(taken*np.clip((.3-level)/.24, 0, 1))[..., None]
    # As strong to the eye on dark cloth as on a bright road.
    amount = grain*(.016+.007*np.exp(-level/.06))
    return (light*2**(noise*amount[..., None])).astype(np.float32)


def read(path):
    """A linear picture as (height, width, 4), from the bottom row up."""
    image = bpy.data.images.load(str(Path(path).resolve()))
    w, h = image.size
    pixels = np.empty(w*h*4, np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(h, w, 4)


def develop(scene, light, out, seed=0, grain=1):
    """Write light as the picture that film makes of it."""
    h, w = light.shape[:2]
    pixels, stops = np.ones((h, w, 4), np.float32), 2**scene.view_settings.exposure
    pixels[..., :3] = respond(light[..., :3]*stops, seed, grain)/stops
    image = bpy.data.images.new('Developed', w, h, float_buffer=True)
    image.pixels.foreach_set(pixels.ravel())
    image.save_render(str(out), scene=scene)
