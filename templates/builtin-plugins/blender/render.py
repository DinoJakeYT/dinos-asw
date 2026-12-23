# Renders one picture of a .blend or model file: blender -b -P render.py -- <file> <output.png>
import math
import os
import sys

import bpy
from mathutils import Vector

source, out = sys.argv[sys.argv.index('--') + 1:][:2]
ext = os.path.splitext(source)[1].lower()
if ext == '.blend':
    bpy.ops.wm.open_mainfile(filepath=source)
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    importers = {
        '.glb': bpy.ops.import_scene.gltf, '.gltf': bpy.ops.import_scene.gltf,
        '.obj': bpy.ops.wm.obj_import, '.fbx': bpy.ops.import_scene.fbx, '.stl': bpy.ops.wm.stl_import,
    }
    if ext not in importers:
        sys.exit('Can render .blend, .glb, .gltf, .obj, .fbx and .stl files.')
    importers[ext](filepath=source)

scene = bpy.context.scene
points = [o.matrix_world @ Vector(c) for o in scene.objects if o.type in {'MESH', 'CURVE', 'FONT', 'SURFACE'} for c in o.bound_box]
if not points:
    sys.exit('There is nothing to render: the file has no objects with a shape.')
low = Vector(min(p[i] for p in points) for i in range(3))
high = Vector(max(p[i] for p in points) for i in range(3))
center = (low + high) / 2
size = max((high - low).length, 0.001)

camera = bpy.data.objects.new('dinos_camera', bpy.data.cameras.new('dinos_camera'))
scene.collection.objects.link(camera)
direction = Vector((1.0, -1.25, 0.8)).normalized()
camera.location = center + direction * size * 1.55
camera.rotation_euler = direction.to_track_quat('Z', 'Y').to_euler()
camera.data.clip_end = size * 20
scene.camera = camera

if not any(o.type == 'LIGHT' for o in scene.objects):
    sun = bpy.data.objects.new('dinos_sun', bpy.data.lights.new('dinos_sun', 'SUN'))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(40), math.radians(15), math.radians(30))
    scene.collection.objects.link(sun)
world = scene.world or bpy.data.worlds.new('dinos_world')
scene.world = world
world.use_nodes = True
background = world.node_tree.nodes.get('Background')
if background:
    background.inputs[0].default_value = (0.25, 0.27, 0.3, 1)

# Cycles on the CPU works without a window or a graphics card
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 24
scene.render.resolution_x = 960
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
