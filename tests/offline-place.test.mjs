// Photographs of places that a light meter has trouble with. Runs in Blender,
// which reads the panorama.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { needsBlender, runBlender } from './support/blender.mjs';

const studio = fileURLToPath(new URL('../scripts/studio', import.meta.url));
const places = `
import json, math, sys
from pathlib import Path
studio, out = sys.argv[-2:]
sys.path.insert(0, studio)
import bpy
import numpy as np
from mathutils import Vector
import photo

def panorama(name, light):
    image = bpy.data.images.new(name, 64, 32, float_buffer=True)
    image.pixels.foreach_set(np.concatenate((light, np.ones((32, 64, 1))), 2).astype(np.float32).ravel())
    image.filepath_raw, image.file_format = str(Path(out).parent/(name+'.exr')), 'OPEN_EXR'
    image.save()
    return image.filepath_raw

even = np.ones((32, 64, 3))
half, red, below = even.copy(), even*(1, 0, 0), even.copy()
half[:, 20:] = 0
below[:4] = -.5
result = {}
for name, light in dict(even=even, half=half, red=red, below=below, dark=0*even).items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    camera = scene.camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
    scene.collection.objects.link(camera)
    camera.location = 0, -3, 1.6
    try:
        seen = photo.visit(panorama(name, light))
        photo.surround(scene, seen, Vector((0, 0, 1.6)))
        white = next(n for n in scene.world.node_tree.nodes if n.type == 'VECT_MATH').inputs[1].default_value
        result[name] = dict(look=seen.look, side=seen.side, exposure=scene.cycles.film_exposure, white=list(white))
    except Exception as error:
        result[name] = dict(error=type(error).__name__+': '+str(error))
with open(out, 'w') as file:
    json.dump(result, file)
`;

test('a place may be dark on one side or have a single colour, but not be black', needsBlender, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'place-')), out = join(folder, 'result.json');
  t.after(() => rm(folder, { recursive: true }));
  runBlender(places, [studio, out], { label: 'place' });
  const { dark, ...lit } = JSON.parse(await readFile(out, 'utf8'));
  for (const [name, { error, look, exposure, white }] of Object.entries(lit)) {
    assert.equal(error, undefined, name + ': ' + error);
    for (const value of [look, exposure, ...white]) assert.ok(Number.isFinite(value), name + ' gives ' + value);
    assert.ok(exposure > .1 && exposure < 100, name + ' is exposed ' + exposure + ' times');
    assert.ok(Math.max(...white) / Math.min(...white) < 100, name + ' is balanced by ' + white);
  }
  assert.ok(lit.even.white.every(value => Math.abs(value - 1) < .01), 'grey light needs no balance: ' + lit.even.white);
  assert.match(dark.error, /^ValueError: No light in the panorama/);
});
