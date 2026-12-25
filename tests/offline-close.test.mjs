// What film.py draws only in close-ups: threads and fibres of woven cloth, the
// lines of the skin and the single hairs of stubble. Runs in Blender.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { needsBlender, runBlender } from './support/blender.mjs';

const studio = fileURLToPath(new URL('../scripts/studio', import.meta.url));
const script = `
import json, sys
from types import SimpleNamespace as Bare
studio, out = sys.argv[-2:]
sys.path.insert(0, studio)
import bpy
import numpy as np
import fabric, film

random = np.random.default_rng(1)

def ball(radius, rows=40, round_=80):
    a, h = np.meshgrid(np.linspace(-np.pi, np.pi, round_+1), np.linspace(-1.45, 1.45, rows))
    a, h = a.ravel(), h.ravel()
    normal = np.stack((np.sin(a)*np.cos(h), -np.cos(a)*np.cos(h), np.sin(h)), 1)
    i = (np.arange(rows-1)[:, None]*(round_+1)+np.arange(round_)).ravel()
    n = round_+1
    return a, h, normal, np.concatenate((np.stack((i, i+1, i+n+1), 1), np.stack((i, i+n+1, i+n), 1)))

# Lines level and upright on a ball, each vertex with a sign of its own.
a, h, normal, faces = ball(.1)
sign = random.choice([-1, 1], (2, len(a), 1))
level = np.stack((np.cos(a), 0*a, np.sin(a)*-1), 1)  # As exported, with y up.
steep = np.stack((-np.sin(a)*np.sin(h), np.cos(h), -np.cos(a)*np.sin(h)), 1)
skin = dict(position=(.1*normal).astype(np.float32), normal=normal.astype(np.float32), faces=faces,
            layers=dict(rest=(.1*normal).astype(np.float32), skinLines0=(level*sign[0]).astype(np.float32), skinLines1=(steep*sign[1]).astype(np.float32)))
film.ruled(skin)
lines, front = skin['layers']['lines'], (np.abs(h) < .4) & (np.abs(a) < 2)
slope = [float(np.polyfit(.1*way[front], lines[front, k], 1)[0]) for k, way in ((0, a), (1, h))]
bend = [float(np.std(lines[front, k]-np.polyval(np.polyfit(.1*way[front], lines[front, k], 1), .1*way[front]))) for k, way in ((0, a), (1, h))]

# A thousand bristles on the front of the ball.
root = normal[random.choice(np.flatnonzero(front), 1000)]
down = np.cross(np.cross(root, (0, 0, -1)), root)
down /= np.linalg.norm(down, axis=1, keepdims=True)
side = np.cross(root, down)
at = .1*root
spikes = np.stack((at-.00006*side, at+.00006*side, at+.002*down+.0006*root), 1).reshape(-1, 3)
stubble = dict(position=spikes.astype(np.float32), normal=np.repeat(root, 3, 0).astype(np.float32), faces=np.arange(3000).reshape(-1, 3), layers={})
points, radius, tint = film.shaved(stubble, dict(surface=dict(base_color=(.04, .02, .01))), skin)
beard = skin['layers']['beard'][:, 0]

def surface(textile, colour=(.2, .2, .1)):
    one = film.Surface.__new__(film.Surface)
    one.textile, one.level, one.surface = textile, dict(relief='move'), dict(base_color=colour)
    one.folder = Bare(data=dict(textures=[None]))
    return one

def printed(*colours):
    image = bpy.data.images.new('cloth', 4, 4, float_buffer=True)
    image.pixels.foreach_set(np.tile(np.float32([(*c, 1) for c in colours]).ravel(), 16//len(colours)))
    film.picture = lambda folder, ref: image
    return surface('twill', dict(texture=0, value=(.5, .5, .5)))

cut = fabric.fibres(dict(position=skin['position'], normal=skin['normal'], faces=faces), fabric.weaves['twill'], Bare(camera=None), normal[:, 0] > 0)
result = dict(slope=slope, bend=bend, hairs=len(points), low=float(np.linalg.norm(points[:, 0], axis=1).min()), lift=float((np.linalg.norm(points[:, -1], axis=1)-.1).min()),
              length=float(np.median(np.linalg.norm(points[:, -1]-points[:, 0], axis=1))), beard=[float(beard[front].mean()), float(beard[np.abs(a) > 2.6].max())],
              near=surface('twill').woven_as(.0002) is fabric.weaves['twill'], far=surface('twill').woven_as(.002) is None, knit=surface('knit').woven_as(.0002) is None,
              grey=printed((.4, .4, .4), (.8, .8, .8)).plain().tolist(), check=printed((.8, .1, .1), (.8, .8, .8)).plain() is None,
              fibres=len(cut[0]), astray=float(cut[0][:, 0, 0].min()))
with open(out, 'w') as file:
    json.dump(result, file)
`;

test('close-ups draw threads, fibres, skin lines and beard hairs where they belong', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'close-')), out = join(folder, 'out.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(script, [studio, out], { label: 'close-up' });
  const r = JSON.parse(await readFile(out, 'utf8'));
  // One metre along the skin counts as one, whichever way each direction points.
  for (const slope of r.slope) assert.ok(Math.abs(slope - 1) < .12, 'slope ' + r.slope);
  for (const bend of r.bend) assert.ok(bend < .004, 'bend ' + r.bend);
  assert.ok(r.hairs > 500 && r.hairs < 750, r.hairs + ' hairs');
  assert.ok(r.low > .0999 && r.lift > 0 && r.length > .0008 && r.length < .0025, `hairs from ${r.low}, ${r.lift} up, ${r.length} long`);
  assert.ok(r.beard[0] > .01 && !r.beard[1], 'roots ' + r.beard);
  // Threads up close, the picture of the cloth from further off, and never in place of a print.
  assert.ok(r.near && r.far && r.knit && r.check);
  for (const value of r.grey) assert.ok(Math.abs(value - .3) < .001);
  assert.ok(r.fibres > 1000 && r.astray > -.008, `${r.fibres} fibres from ${r.astray}`);
});
