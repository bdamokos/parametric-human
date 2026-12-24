"""Colour and relief of enamel, gums and tongue, painted from noise alone."""
import bpy
import numpy as np

from . import mesh
from .source import smooth


def noise(size, cells, seed, stretch=(1, 1)):
    """Periodic smooth noise with unit deviation, `cells` blobs per side."""
    h, w = size
    rng = np.random.default_rng(seed)
    f = np.fft.rfft2(rng.standard_normal((h, w)))
    y = np.fft.fftfreq(h)[:, None]*h*stretch[1]
    x = np.fft.rfftfreq(w)[None]*w*stretch[0]
    f *= np.exp(-((y*y+x*x)/(cells*cells)))
    f[0, 0] = 0
    out = np.fft.irfft2(f, s=(h, w))
    return (out/out.std()).astype(np.float32)


def dots(size, count, radius, seed, inside):
    """Round bumps scattered where `inside` allows."""
    h, w = size
    rng = np.random.default_rng(seed)
    out = np.zeros(size, np.float32)
    reach = int(np.ceil(radius*1.8))
    dy, dx = np.mgrid[-reach:reach+1, -reach:reach+1]
    for y, x, r in zip(rng.integers(0, h, count), rng.integers(0, w, count), rng.uniform(.6, 1.15, count)):
        if rng.random() > inside[y, x]:
            continue
        stamp = np.exp(-((dx*dx+dy*dy)/(radius*r)**2)**1.5)
        yy, xx = (y+dy).clip(0, h-1), (x+dx) % w
        np.maximum.at(out, (yy, xx), stamp)
    return out


def grid(size):
    h, w = size
    v, u = np.mgrid[0:h, 0:w]
    return (u+.5)/w, (v+.5)/h


def mix(a, b, t):
    t = np.asarray(t)[..., None]
    return np.asarray(a)*(1-t)+np.asarray(b)*t


def relief(height, strength):
    """Tangent-space normals with the glTF sign convention."""
    du = (np.roll(height, 1, 1)-np.roll(height, -1, 1))*strength
    dv = (np.roll(height, 1, 0)-np.roll(height, -1, 0))*strength
    n = 1/np.sqrt(1+du*du+dv*dv)
    return np.stack((.5+.5*du*n, .5+.5*dv*n, .5+.5*n), axis=-1)


EDGE, COOL = (.780, .785, .770), .5


def enamel(size):
    """u around the crown with the labial face at 1/4, v from the tip to the root."""
    u, v = grid((size, size))
    t = (v-.04)/.75
    face = np.exp(-((u-.25)/.2)**2)
    body = mix((.880, .828, .725), (.79, .68, .52), smooth(.30, 1.05, t))
    # The tip of a front tooth has no dentine behind it: cooler and darker against
    # the open mouth. `oral.tooth_tint` takes this back for the others.
    edge = smooth(.27, .02, t+.02*noise((size, size), 14, 3, (1, .15)))
    body = mix(body, EDGE, COOL*edge)
    halo = np.exp(-((t-.015)/.022)**2)
    body = mix(body, (.86, .83, .75), .35*halo)
    streak = noise((size, size), 60, 5, (1, .06))
    cloud = noise((size, size), 9, 8)
    body *= (1+.010*streak*face+.014*cloud)[..., None]
    body = mix(body, (.60, .43, .27), smooth(1., 1.12, t))
    # The fissures of the biting surface hold a little stain.
    body = mix(body, (.62, .50, .36), .35*smooth(.05, .012, v))
    lines = .5*np.sin(2*np.pi*v*70+1.5*cloud)*smooth(.3, .7, t)*smooth(1, .9, t)
    return body, relief(.10*lines+.16*cloud, 1.)


def gingiva(size):
    """u along the arch, v across it. The upper jaw fills the upper half."""
    shape = (size, size*2)
    u, v = grid(shape)
    upper = v > .5
    zone = (v*2) % 1
    fine, broad = noise(shape, 190, 11, (.5, 1)), noise(shape, 12, 12, (.5, 1))
    vessel = np.exp(-(np.abs(noise(shape, 34, 13, (.5, 1.6)))/.11)**2)*smooth(-.2, .9, noise(shape, 8, 14, (.5, 1)))
    attached = smooth(.20, .29, zone+.012*broad)*smooth(.60, .56, zone)
    colour = mix((.665, .300, .285), (.800, .500, .465), attached)
    roof = smooth(.58, .66, zone)*upper
    colour = mix(colour, (.790, .500, .455), roof)
    floor = smooth(.60, .72, zone)*~upper
    colour = mix(colour, (.690, .330, .325), floor)
    colour = mix(colour, (.745, .385, .365), .6*np.exp(-((zone-.45)/.022)**2))
    colour = mix(colour, (.560, .130, .150), .42*vessel*(1-attached)*(1-.75*roof))
    colour = mix(colour, (.400, .260, .400), .35*floor*np.exp(-(np.abs(noise(shape, 9, 17, (.4, 1)))/.12)**2))
    colour = colour*(1+.028*broad+.012*fine)[..., None]
    # Orange-peel stippling on the attached gum, and the folds of the palate.
    stipple = -np.maximum(0, noise(shape, 120, 15, (.5, 1))-.7)*attached
    along = np.abs(2*u-1)
    wave = np.sin(2*np.pi*(9*along+2.0*zone)+.8*broad)
    rugae = .9*np.maximum(0, wave)**2*smooth(.62, .70, zone)*smooth(.99, .90, zone)*smooth(.50, .34, along)*upper
    height = .55*stipple+.10*fine*attached+.05*fine+2.6*rugae
    colour *= (1+.05*(rugae-.3)*(rugae > 0))[..., None]
    return colour, relief(height, .55)


def papillae(size):
    """u around the tongue with the middle of its back at 1/4, v to the tip."""
    shape = (size, size)
    u, v = grid(shape)
    back = np.cos(2*np.pi*(u-.25))
    top = smooth(-.12, .30, back)
    middle = np.exp(-((u-.25)/.10)**2)
    broad = noise(shape, 9, 21)
    velvet = noise(shape, 150, 22, (.7, 1))
    colour = mix((.600, .245, .255), (.700, .355, .345), top)
    # A thin pale coat gathers in the middle and towards the back.
    coat = top*np.clip(.20+.62*middle*smooth(.98, .62, v)+.12*broad, 0, .85)
    colour = mix(colour, (.760, .530, .490), .5*coat)
    colour = mix(colour, (.660, .280, .275), .55*top*smooth(.80, .97, v))
    spots = dots(shape, 1500*size//512, 3.1*size/512, 23, top*(.10+.9*smooth(.55, .95, v))*(1-.6*middle))
    colour = mix(colour, (.640, .230, .230), .4*spots)
    veins = np.exp(-(np.abs(u-.75+.012*np.sin(9*v))/.020-3.1)**2)+np.exp(-(np.abs(u-.75+.01*np.sin(7*v+1))/.020-3.4)**2)
    colour = mix(colour, (.400, .200, .360), .30*np.clip(veins, 0, 1)*(1-top)*smooth(.95, .8, v))
    colour = colour*(1+.030*broad+.035*velvet*top)[..., None]
    groove = -np.exp(-((u-.25-.004*np.sin(23*v))/.006)**2)*smooth(.93, .75, v)
    height = 1.0*velvet*top*(.45+.55*coat)+2.0*spots+1.6*groove+.35*broad
    return colour, relief(height, .2)


def build(size):
    return dict(teeth=enamel(size), gums=gingiva(size), tongue=papillae(size))


def image(name, pixels, colour):
    h, w = pixels.shape[:2]
    data = np.ones((h, w, 4), np.float32)
    data[..., :3] = np.clip(pixels, 0, 1)
    out = bpy.data.images.new(name, width=w, height=h, alpha=False)
    out.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
    out.pixels.foreach_set(data.ravel())
    out.update()
    out.pack()
    return out


def material(part, maps, roughness):
    """Colour map times the vertex shade, and the relief."""
    mat = mesh.material('Human_'+part, (1, 1, 1), roughness)
    nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    colour, normal = (nodes.new('ShaderNodeTexImage') for _ in range(2))
    colour.image = image(part.capitalize()+'_Albedo', maps[part][0], True)
    normal.image = image(part.capitalize()+'_Normal', maps[part][1], False)
    paint = nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'Color'
    mix_ = nodes.new('ShaderNodeMix')
    mix_.data_type, mix_.blend_type = 'RGBA', 'MULTIPLY'
    mix_.inputs[0].default_value = 1
    link(colour.outputs['Color'], mix_.inputs[6])
    link(paint.outputs['Color'], mix_.inputs[7])
    link(mix_.outputs[2], shader.inputs['Base Color'])
    bump = nodes.new('ShaderNodeNormalMap')
    link(normal.outputs['Color'], bump.inputs['Color'])
    link(bump.outputs['Normal'], shader.inputs['Normal'])
    return mat
