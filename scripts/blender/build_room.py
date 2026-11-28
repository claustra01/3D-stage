"""
Builds the empty room in Blender, bakes its lighting (direct + indirect) into lightmaps with Cycles,
and exports the geometry for the web app.

  /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/blender/build_room.py -- public/room [samples]

Outputs (in the given folder):
  room.glb          geometry, metres, +Y up; front opening at z = 0, room extends to z = -DEPTH
  lm_<name>.exr     lighting only (no albedo) for each mesh, on TEXCOORD_0
  room.json         dimensions the app needs

Blender axes while building: x right, y into the room, z up. The glTF exporter turns that into
x right, y up, z towards the viewer.
"""

import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else "public/room")
SAMPLES = int(argv[1]) if len(argv) > 1 else 512
os.makedirs(OUT, exist_ok=True)

# ---- room (metres) ----------------------------------------------------------------------------
W = 5.6  # wider than the screen: the side walls sit beyond its left and right edges
H = 2.6  # floor and ceiling line up with the bottom and top edges of the screen
D = 4.4
WALL_T = 0.24
WIN_CX = -0.35
WIN_R = 0.62
WIN_SILL = 0.88
WIN_SPRING = 1.72
FRAME_W = 0.065
FRAME_D = 0.07
FRAME_Y = D + WALL_T * 0.42
LAMP = Vector((0.0, D * 0.46, H))

# ---- scene ------------------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as e:  # noqa: BLE001
    print("GPU unavailable, baking on CPU:", e)
scene.cycles.samples = SAMPLES
scene.cycles.max_bounces = 8
scene.cycles.diffuse_bounces = 6

world = bpy.data.worlds.new("night")
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.012, 0.02, 0.055, 1)
bg.inputs["Strength"].default_value = 1.0
scene.world = world


def srgb(hex_):
    """sRGB hex -> linear RGBA, so colours here match the textures used on the web side."""
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return (*lin, 1.0)


def material(name, color, rough=0.9, emission=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = color
    p.inputs["Roughness"].default_value = rough
    if emission:
        p.inputs["Emission Color"].default_value = emission
        p.inputs["Emission Strength"].default_value = strength
    return m


# Average albedo of the tiled textures the app paints on top of the lightmaps.
MAT = {
    "floor": material("floor", srgb("#c29a74"), 0.5),
    "wall": material("wall", srgb("#2f3d7d")),
    "ceiling": material("ceiling", srgb("#eee2cb")),
    "trim": material("trim", srgb("#ece5d8"), 0.4),
    "reveal": material("reveal", srgb("#e6dac3")),
    "lamp": material("lamp", srgb("#fff3e0"), 0.6, srgb("#ffd7a3"), 6.0),
}


class Builder:
    def __init__(self):
        self.bm = bmesh.new()

    def quad(self, a, b, c, d):
        vs = [self.bm.verts.new(p) for p in (a, b, c, d)]
        self.bm.faces.new(vs)

    def poly(self, pts):
        self.bm.faces.new([self.bm.verts.new(p) for p in pts])

    def box(self, x0, x1, y0, y1, z0, z1):
        P = lambda x, y, z: Vector((x, y, z))  # noqa: E731
        c = [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0),
             P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)]
        for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            self.poly([c[i] for i in f])

    def bar(self, cx, cz, length, angle, width, y0, y1):
        """A glazing bar centred at (cx, cz) in the window plane, rotated by `angle`."""
        ca, sa = math.cos(angle), math.sin(angle)
        hl, hw = length / 2, width / 2
        corners2 = [(-hl, -hw), (hl, -hw), (hl, hw), (-hl, hw)]
        pts = [(cx + u * ca - v * sa, cz + u * sa + v * ca) for u, v in corners2]
        self.prism(pts, y0, y1)

    def prism(self, pts2, y0, y1):
        """Closed prism from an (x, z) outline, extruded along y."""
        a = [Vector((x, y0, z)) for x, z in pts2]
        b = [Vector((x, y1, z)) for x, z in pts2]
        self.poly(a)
        self.poly(list(reversed(b)))
        n = len(pts2)
        for i in range(n):
            j = (i + 1) % n
            self.quad(a[i], b[i], b[j], a[j])

    def ring(self, outer, inner, y0, y1):
        """Closed ring prism between two outlines with matching vertex counts."""
        n = len(outer)
        o0 = [Vector((x, y0, z)) for x, z in outer]
        o1 = [Vector((x, y1, z)) for x, z in outer]
        i0 = [Vector((x, y0, z)) for x, z in inner]
        i1 = [Vector((x, y1, z)) for x, z in inner]
        for k in range(n):
            m = (k + 1) % n
            self.quad(o0[k], o0[m], i0[m], i0[k])  # front
            self.quad(o1[k], i1[k], i1[m], o1[m])  # back
            self.quad(o0[k], o1[k], o1[m], o0[m])  # outer side
            self.quad(i0[k], i0[m], i1[m], i1[k])  # inner side

    def finish(self, name, mat):
        # Weld shared corners. Every face is already wound to face the right way (into the room,
        # or out of a closed part), so normals are not recalculated: doing that on loose quads
        # flips some of them at random.
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        scene.collection.objects.link(ob)
        ob.data.materials.append(mat)
        return ob


def arch(r, inset=0.0, segments=40):
    """Window outline in (x, z), counter-clockwise: sill, right side, arch, left side."""
    ri = r - inset
    pts = [(WIN_CX - ri, WIN_SILL + inset), (WIN_CX + ri, WIN_SILL + inset)]
    for i in range(segments + 1):
        a = math.pi * i / segments
        pts.append((WIN_CX + ri * math.cos(a), WIN_SPRING + ri * math.sin(a)))
    return pts


objects = {}

# Floor, ceiling and side walls face into the room.
b = Builder()
b.quad((-W / 2, 0, 0), (W / 2, 0, 0), (W / 2, D, 0), (-W / 2, D, 0))
objects["floor"] = b.finish("floor", MAT["floor"])

b = Builder()
b.quad((-W / 2, 0, H), (-W / 2, D, H), (W / 2, D, H), (W / 2, 0, H))
objects["ceiling"] = b.finish("ceiling", MAT["ceiling"])

b = Builder()
b.quad((-W / 2, 0, 0), (-W / 2, D, 0), (-W / 2, D, H), (-W / 2, 0, H))
objects["wall_left"] = b.finish("wall_left", MAT["wall"])

b = Builder()
b.quad((W / 2, 0, 0), (W / 2, 0, H), (W / 2, D, H), (W / 2, D, 0))
objects["wall_right"] = b.finish("wall_right", MAT["wall"])

# Back wall: the inner face around the arched opening, built from panels that share vertices.
b = Builder()
xl, xr = WIN_CX - WIN_R, WIN_CX + WIN_R
y = D
for x0, x1 in ((-W / 2, xl), (xr, W / 2)):
    for z0, z1 in ((0, WIN_SILL), (WIN_SILL, WIN_SPRING), (WIN_SPRING, H)):
        b.quad((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))
b.quad((xl, y, 0), (xr, y, 0), (xr, y, WIN_SILL), (xl, y, WIN_SILL))
seg = 40
for i in range(seg):
    a0 = math.pi * (1 - i / seg)
    a1 = math.pi * (1 - (i + 1) / seg)
    p0 = (WIN_CX + WIN_R * math.cos(a0), WIN_SPRING + WIN_R * math.sin(a0))
    p1 = (WIN_CX + WIN_R * math.cos(a1), WIN_SPRING + WIN_R * math.sin(a1))
    b.quad((p0[0], y, p0[1]), (p1[0], y, p1[1]), (p1[0], y, H), (p0[0], y, H))
back = b.finish("wall_back", MAT["wall"])
objects["wall_back"] = back

# Window reveal (the cut through the wall), facing into the opening.
b = Builder()
outline = arch(WIN_R, 0.0, seg)
n = len(outline)
for k in range(n):
    m = (k + 1) % n
    (xa, za), (xb, zb) = outline[k], outline[m]
    b.quad((xa, D, za), (xb, D, zb), (xb, D + WALL_T, zb), (xa, D + WALL_T, za))
objects["reveal"] = b.finish("reveal", MAT["reveal"])

# Window: frame, glazing bars and the stool (interior sill).
b = Builder()
b.ring(arch(WIN_R, 0.0, seg), arch(WIN_R, FRAME_W, seg), FRAME_Y, FRAME_Y + FRAME_D)
inner_r = WIN_R - FRAME_W
bar_w, by0, by1 = 0.035, FRAME_Y + 0.012, FRAME_Y + FRAME_D - 0.012
v_len = WIN_SPRING + inner_r - (WIN_SILL + FRAME_W)
b.bar(WIN_CX, WIN_SILL + FRAME_W + v_len / 2, v_len, math.pi / 2, bar_w, by0, by1)
b.bar(WIN_CX, WIN_SPRING, inner_r * 2, 0, bar_w, by0, by1)
b.bar(WIN_CX, (WIN_SILL + FRAME_W + WIN_SPRING) / 2, inner_r * 2, 0, bar_w, by0, by1)
for a in (math.pi / 4, 3 * math.pi / 4):
    b.bar(WIN_CX + math.cos(a) * inner_r / 2, WIN_SPRING + math.sin(a) * inner_r / 2, inner_r, a, bar_w, by0, by1)
b.box(xl - 0.07, xr + 0.07, D - 0.055, FRAME_Y, WIN_SILL - 0.04, WIN_SILL + 0.006)
objects["window"] = b.finish("window", MAT["trim"])


# Skirting and crown moulding. Back runs are full width; side runs stop where they meet them.
def trim_run(b, thick, z0, z1):
    b.box(-W / 2, W / 2, D - thick, D, z0, z1)
    b.box(-W / 2, -W / 2 + thick, 0, D - thick, z0, z1)
    b.box(W / 2 - thick, W / 2, 0, D - thick, z0, z1)


b = Builder()
trim_run(b, 0.018, 0.0, 0.12)
trim_run(b, 0.026, 0.112, 0.128)
trim_run(b, 0.02, H - 0.10, H)
trim_run(b, 0.036, H - 0.03, H)
trim_run(b, 0.028, H - 0.10, H - 0.086)
objects["trim"] = b.finish("trim", MAT["trim"])

# Ceiling light: a shallow drum with a glowing diffuser.
b = Builder()
segs = 48
r_l, h_l = 0.24, 0.07
top = [(LAMP.x + r_l * math.cos(2 * math.pi * i / segs), LAMP.y + r_l * math.sin(2 * math.pi * i / segs)) for i in range(segs)]
bot_r = r_l * 0.92
bot = [(LAMP.x + bot_r * math.cos(2 * math.pi * i / segs), LAMP.y + bot_r * math.sin(2 * math.pi * i / segs)) for i in range(segs)]
for i in range(segs):
    j = (i + 1) % segs
    b.quad((top[i][0], top[i][1], H), (bot[i][0], bot[i][1], H - h_l), (bot[j][0], bot[j][1], H - h_l), (top[j][0], top[j][1], H))
b.poly([(x, y_, H - h_l) for x, y_ in reversed(bot)])
objects["lamp"] = b.finish("lamp", MAT["lamp"])

# Front wall: only there so light bounces like in a closed room. Not exported.
b = Builder()
b.quad((-W / 2, 0, 0), (-W / 2, 0, H), (W / 2, 0, H), (W / 2, 0, 0))
front = b.finish("front", MAT["wall"])

# ---- lights -----------------------------------------------------------------------------------
WARM = (1.0, 0.6, 0.3)

lamp_data = bpy.data.lights.new("ceiling", "AREA")
lamp_data.shape = "DISK"
lamp_data.size = 0.42
lamp_data.energy = float(os.environ.get("CEIL_W", 70))
lamp_data.color = (1.0, 0.8, 0.6)
lamp_ob = bpy.data.objects.new("ceiling", lamp_data)
lamp_ob.location = (LAMP.x, LAMP.y, H - h_l - 0.01)
scene.collection.objects.link(lamp_ob)

# Wall sconces either side of the window: up and down light, which paints scallops on the wall.
SCONCE_Z = 1.78
SCONCE_X = [WIN_CX - WIN_R - 0.78, WIN_CX + WIN_R + 0.78]
b = Builder()
for sx in SCONCE_X:
    # Half-round shade standing off the wall.
    n_s = 16
    r_s, h_s = 0.11, 0.26
    ring_pts = [(sx + r_s * math.cos(math.pi * i / n_s), D - r_s * math.sin(math.pi * i / n_s)) for i in range(n_s + 1)]
    for i in range(n_s):
        (x0, y0), (x1, y1) = ring_pts[i], ring_pts[i + 1]
        b.quad((x0, y0, SCONCE_Z - h_s / 2), (x0, y0, SCONCE_Z + h_s / 2), (x1, y1, SCONCE_Z + h_s / 2), (x1, y1, SCONCE_Z - h_s / 2))
    for direction in (1, -1):
        spot = bpy.data.lights.new(f"sconce_{direction}", "SPOT")
        spot.energy = float(os.environ.get("SCONCE_W", 55))
        spot.color = WARM
        spot.spot_size = math.radians(118)
        spot.spot_blend = 0.55
        spot.shadow_soft_size = 0.05
        ob = bpy.data.objects.new(spot.name, spot)
        ob.location = (sx, D - 0.07, SCONCE_Z + direction * 0.06)
        ob.rotation_euler = (0, 0, 0) if direction < 0 else (math.pi, 0, 0)
        scene.collection.objects.link(ob)
objects["sconces"] = b.finish("sconces", MAT["lamp"])

moon_data = bpy.data.lights.new("moon", "SUN")
moon_data.energy = float(os.environ.get("MOON_W", 4.5))
moon_data.angle = math.radians(0.6)
moon_data.color = (0.62, 0.72, 1.0)
moon_ob = bpy.data.objects.new("moon", moon_data)
travel = Vector((0.32, -1.0, -0.78)).normalized()
moon_ob.rotation_euler = travel.to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(moon_ob)

# ---- preview: render what a viewer in front of the screen would see, then stop -----------------
if "preview" in argv:
    VIEW_W = H * 1.6  # the screen's visible width at the front plane
    dist = 8.0  # ~58 cm from a 19 cm tall screen, in room scale
    eye = Vector((float(os.environ.get("EYE_X", 0)), -dist, H / 2 + float(os.environ.get("EYE_Z", 0.6))))
    cam_data = bpy.data.cameras.new("view")
    cam_data.sensor_fit = "VERTICAL"
    cam_data.sensor_height = 24
    cam_data.lens = 24 * dist / H
    # Off-axis: shift the frame so it covers exactly the front opening.
    cam_data.shift_x = (0 - eye.x) / H
    cam_data.shift_y = (H / 2 - eye.z) / H
    cam_ob = bpy.data.objects.new("view", cam_data)
    cam_ob.location = eye
    cam_ob.rotation_euler = (math.pi / 2, 0, 0)
    scene.collection.objects.link(cam_ob)
    scene.camera = cam_ob
    front.hide_render = True
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.cycles.samples = min(SAMPLES, 128)
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"
    scene.render.filepath = os.path.join(OUT, "preview.png")
    bpy.ops.render.render(write_still=True)
    print("preview written")
    sys.exit(0)

# ---- lightmap UVs -----------------------------------------------------------------------------
LM_SIZE = {
    "floor": 1024,
    "ceiling": 512,
    "wall_left": 1024,
    "wall_right": 1024,
    "wall_back": 1024,
    "reveal": 256,
    "window": 1024,
    "trim": 1024,
}


def select_only(ob):
    for o in scene.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


for name in LM_SIZE:
    ob = objects[name]
    select_only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.015)
    bpy.ops.object.mode_set(mode="OBJECT")

# ---- bake -------------------------------------------------------------------------------------
images = {}
for name, size in LM_SIZE.items():
    ob = objects[name]
    mat = ob.data.materials[0].copy()
    ob.data.materials[0] = mat
    img = bpy.data.images.new(f"lm_{name}", size, size, float_buffer=True, alpha=False)
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    mat.node_tree.nodes.active = node
    images[name] = img

for o in scene.objects:
    o.select_set(o.name in LM_SIZE)
bpy.context.view_layer.objects.active = objects["floor"]
scene.render.bake.margin = 8
scene.render.bake.use_clear = True
bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=8, use_clear=True)

# Half-float, ZIP-compressed EXR. EXR is written linear, so the view transform does not touch it.
fmt = scene.render.image_settings
fmt.file_format = "OPEN_EXR"
fmt.color_depth = "16"
fmt.exr_codec = "ZIP"
fmt.color_mode = "RGB"
for name, img in images.items():
    path = os.path.join(OUT, f"lm_{name}.exr")
    img.save_render(path, scene=scene)
    print("saved", path)

# ---- export -----------------------------------------------------------------------------------
for o in scene.objects:
    o.select_set(o.type == "MESH" and o.name != "front")
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, "room.glb"),
    export_format="GLB",
    use_selection=True,
    export_materials="NONE",
    export_texcoords=True,
    export_normals=True,
    export_yup=True,
    export_apply=True,
)

with open(os.path.join(OUT, "room.json"), "w") as f:
    json.dump(
        {
            "width": W,
            "height": H,
            "depth": D,
            "wallThickness": WALL_T,
            "window": {"cx": WIN_CX, "radius": WIN_R, "sill": WIN_SILL, "spring": WIN_SPRING},
            "lamp": [LAMP.x, LAMP.z - h_l, -LAMP.y],
            "lightmaps": sorted(LM_SIZE),
        },
        f,
        indent=2,
    )
print("done")
