"""Builds the StudyRoom diorama: a cutaway corner room on a small island, with day and night
lighting baked into two textures that share one UV atlas.

Run:  Blender -b --factory-startup --python build_diorama.py -- <out_dir> [resolution] [samples]
Outputs in <out_dir>: room.glb, room-day.webp, room-night.webp.  Beside this script:
diorama.blend, diorama-day.png, diorama-night.png (previews rendered from the baked textures).

Units are metres, Z is up.  The room floor spans -1.6..1.6 in X and Y; walls stand on the
-X side (left) and +Y side (back); the camera looks in from +X / -Y.
Each named group below becomes one mesh, so the web build can hover and click it.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else HERE
RES = int(argv[1]) if len(argv) > 1 else 1024
SAMPLES = int(argv[2]) if len(argv) > 2 else 24

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
R = math.radians


# ---------- helpers ----------
def srgb(hex_color):
    h = hex_color.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


_mats = {}


def mat(name, hex_color, rough=0.9, emit=None):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Specular IOR Level"].default_value = 0.15
    if emit:
        bsdf.inputs["Emission Color"].default_value = srgb(emit)
        bsdf.inputs["Emission Strength"].default_value = 0.0
    _mats[name] = m
    return m


def glow(material, strength):
    material.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = strength


groups = {}


def finish(obj, name, material, g, smooth=False, bevel=0.0, segments=3):
    obj.name = name
    obj.data.name = name
    obj.data.materials.append(material)
    if bevel:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = R(40)
    if smooth or bevel:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.shade_auto_smooth(angle=R(50))
        obj.select_set(False)
    groups.setdefault(g, []).append(obj)
    return obj


def box(name, size, loc, material, g, bevel=0.02, rot=(0, 0, 0), segments=3):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, material, g, bevel=min(bevel, min(size) * 0.45), segments=segments)


def cyl(name, radius, depth, loc, material, g, rot=(0, 0, 0), verts=32, bevel=0.0, radius2=None, scale=(1, 1, 1)):
    if radius2 is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=radius, radius2=radius2, depth=depth,
                                        location=loc, rotation=rot)
    o = bpy.context.object
    if scale != (1, 1, 1):
        o.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, material, g, smooth=True, bevel=bevel)


def rod(name, p1, p2, radius, material, g, verts=12):
    p1, p2 = Vector(p1), Vector(p2)
    d = p2 - p1
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=d.length, location=(p1 + p2) / 2)
    o = bpy.context.object
    o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    return finish(o, name, material, g, smooth=True)


def ball(name, radius, loc, material, g, scale=(1, 1, 1), subdiv=3, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=radius, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, material, g, smooth=True)


def torus(name, major, minor, loc, material, g, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=40,
                                     minor_segments=14, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, name, material, g, smooth=True)


def cut(target, size, loc):
    """Boolean-cut a box-shaped hole; the cutter is removed after modifiers are applied."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    c = bpy.context.object
    c.scale = size
    c.name = "Cutter"
    c.display_type = "WIRE"
    c.hide_render = True
    mod = target.modifiers.new("Hole", "BOOLEAN")
    mod.object = c
    mod.operation = "DIFFERENCE"
    target.modifiers.move(len(target.modifiers) - 1, 0)
    cutters.append(c)


cutters = []

# ---------- palette ----------
WALL = mat("Wall", "#F6E9DF")
WALL_TRIM = mat("WallTrim", "#D9A066", rough=0.7)
WOOD = mat("Wood", "#D7A46E", rough=0.7)
WOOD_DARK = mat("WoodDark", "#B07A4B", rough=0.7)
PLANK_A = mat("PlankA", "#E0B585", rough=0.75)
PLANK_B = mat("PlankB", "#D6A874", rough=0.75)
PLATFORM = mat("Platform", "#F3ECE4")
STONE = mat("Stone", "#CFCBC6")
GRASS = mat("Grass", "#BFDDB2")
GRASS_BLADE = mat("GrassBlade", "#7DB56E")
ROCK = mat("Rock", "#E9E6E0")
SAGE = mat("Sage", "#A8C69F")
SAGE_DARK = mat("SageDark", "#86AB7E")
LILAC = mat("Lilac", "#CDBDEB")
LILAC_DARK = mat("LilacDark", "#B3A0DA")
BLUE = mat("Blue", "#A9C4E4")
PINK = mat("Pink", "#F2B8C6")
CREAM = mat("Cream", "#FBF3E4")
PAPER = mat("Paper", "#FFFDF7")
TERRA = mat("Terracotta", "#DE8E68")
LEAF = mat("Leaf", "#6FAE6A")
LEAF_LIGHT = mat("LeafLight", "#93C77F")
METAL = mat("Metal", "#F2E9DA", rough=0.5)
DARK = mat("Dark", "#5B4B45", rough=0.6)
GRID = mat("GridLine", "#D8CBBF")
TEA = mat("Tea", "#B8713F", rough=0.3)
YELLOW = mat("Yellow", "#F4CF73")
BULB = mat("LampBulb", "#FFF6DD", emit="#FFD48A")
SCREEN = mat("ClockScreen", "#33453E", rough=0.4, emit="#BFF0D0")
FAIRY = [mat(f"Fairy{i}", c, emit=e) for i, (c, e) in
         enumerate([("#FFF1C9", "#FFD27A"), ("#FAD4DC", "#FF9EB5"), ("#D6E9FF", "#9CCBFF")])]
SKY_PANE = mat("PosterSky", "#BFDDF5")
BOOKS = [mat(f"Book{i}", c) for i, c in enumerate(["#E58F8F", "#8FB6E0", "#F4CF73", "#9CCB9A", "#C3A6E6", "#F0A772"])]

# ---------- island ----------
cyl("IslandBase", 3.5, 0.34, (-0.1, 0.1, -0.77), GRASS, "Island", verts=72, bevel=0.14)
for i, (x, y, r, sx, sy) in enumerate([(2.2, -2.3, 0.34, 1.3, 1.0), (2.9, -0.6, 0.26, 1.0, 1.2), (-0.9, -3.0, 0.3, 1.4, 1.0),
                                       (-2.9, -1.6, 0.36, 1.1, 1.3), (1.2, -2.95, 0.2, 1.2, 1.0), (2.5, 1.6, 0.3, 1.0, 1.3),
                                       (-2.75, 0.9, 0.22, 1.2, 1.0)], 1):
    ball(f"IslandRock{i}", r, (x, y, -0.6 + r * 0.25), ROCK, "Island", scale=(sx, sy, 0.6))
for i, (x, y, h) in enumerate([(2.75, -1.95, 0.6), (0.2, -3.05, 0.5), (-2.3, -2.4, 0.7), (-3.0, -0.4, 0.5), (2.9, 0.6, 0.55),
                               (1.75, -2.75, 0.45), (-1.7, -2.9, 0.45), (2.1, 2.3, 0.5)], 1):
    for j, (dx, dy, k, lean) in enumerate([(0, 0, 1.0, 0), (0.13, 0.05, 0.7, 14), (-0.12, 0.07, 0.6, -16)]):
        cyl(f"IslandGrass{i}_{j}", 0.085 * k + 0.02, h * k, (x + dx, y + dy, -0.6 + h * k / 2 - 0.02), GRASS_BLADE, "Island",
            verts=10, radius2=0.012, rot=(0, R(lean), 0), scale=(1, 0.45, 1))
for i, (x, y) in enumerate([(0.5, -2.2), (1.15, -2.55)], 1):  # stepping stones to the room
    cyl(f"IslandStep{i}", 0.3, 0.07, (x, y, -0.585), ROCK, "Island", verts=24, bevel=0.03, scale=(1.2, 0.9, 1))
# a round tree peeking over the left wall
cyl("TreeTrunk", 0.13, 1.5, (-2.7, -0.5, 0.15), WOOD_DARK, "Tree", verts=14, radius2=0.09)
ball("TreeCrownA", 0.75, (-2.7, -0.5, 1.45), SAGE, "Tree")
ball("TreeCrownB", 0.55, (-2.3, -0.75, 1.05), SAGE_DARK, "Tree")
ball("TreeCrownC", 0.5, (-3.05, -0.2, 1.1), SAGE_DARK, "Tree")
ball("TreeCrownD", 0.45, (-2.65, -0.45, 2.0), LEAF_LIGHT, "Tree")

# ---------- room shell ----------
FLOOR = 1.6
TH = 0.22
WH = 2.6
box("Foundation", (3.86, 3.86, 0.3), (-0.11, 0.11, -0.45), STONE, "Room", bevel=0.06)
box("Platform", (3.7, 3.7, 0.26), (-0.11, 0.11, -0.17), PLATFORM, "Room", bevel=0.05)
for i in range(8):  # floor planks run front to back
    box(f"Plank{i + 1}", (0.385, 3.2, 0.05), (-FLOOR + 0.2 + i * 0.4, 0, -0.025), PLANK_A if i % 2 == 0 else PLANK_B, "Room", bevel=0.012)

WIN_X0, WIN_X1, WIN_Z0, WIN_Z1 = -0.35, 0.9, 1.12, 2.12
back = box("WallBack", (3.2 + TH, TH, WH + 0.04), (-TH / 2, FLOOR + TH / 2, WH / 2 - 0.02), WALL, "Room", bevel=0.035)
cut(back, (WIN_X1 - WIN_X0, TH * 3, WIN_Z1 - WIN_Z0), ((WIN_X0 + WIN_X1) / 2, FLOOR + TH / 2, (WIN_Z0 + WIN_Z1) / 2))
box("WallLeft", (TH, 3.2, WH + 0.04), (-FLOOR - TH / 2, 0, WH / 2 - 0.02), WALL, "Room", bevel=0.035)
box("WallCapBack", (3.2 + TH + 0.16, TH + 0.16, 0.13), (-TH / 2 + 0.0, FLOOR + TH / 2, WH + 0.06), WALL_TRIM, "Room", bevel=0.04)
box("WallCapLeft", (TH + 0.16, 3.2 + 0.08, 0.13), (-FLOOR - TH / 2, -0.04, WH + 0.06), WALL_TRIM, "Room", bevel=0.04)
box("BaseboardBack", (3.2, 0.04, 0.14), (0, FLOOR - 0.02, 0.07), CREAM, "Room", bevel=0.012)
box("BaseboardLeft", (0.04, 3.2, 0.14), (-FLOOR + 0.02, 0, 0.07), CREAM, "Room", bevel=0.012)

# ---------- window (in the back wall, above the desk) ----------
wcx, wcz, ww, wh = (WIN_X0 + WIN_X1) / 2, (WIN_Z0 + WIN_Z1) / 2, WIN_X1 - WIN_X0, WIN_Z1 - WIN_Z0
wy = FLOOR + 0.02
F = 0.09
box("WindowFrameTop", (ww + 2 * F, 0.16, F), (wcx, wy, WIN_Z1 + F / 2 - 0.02), WOOD, "Window", bevel=0.02)
box("WindowFrameBottom", (ww + 2 * F, 0.16, F), (wcx, wy, WIN_Z0 - F / 2 + 0.02), WOOD, "Window", bevel=0.02)
box("WindowFrameLeft", (F, 0.16, wh), (WIN_X0 - F / 2 + 0.02, wy, wcz), WOOD, "Window", bevel=0.02)
box("WindowFrameRight", (F, 0.16, wh), (WIN_X1 + F / 2 - 0.02, wy, wcz), WOOD, "Window", bevel=0.02)
box("WindowMullionV", (0.05, 0.07, wh), (wcx, wy + 0.06, wcz), WOOD, "Window", bevel=0.012)
box("WindowMullionH", (ww, 0.07, 0.05), (wcx, wy + 0.06, wcz - 0.1), WOOD, "Window", bevel=0.012)
box("WindowSill", (ww + 0.36, 0.26, 0.06), (wcx, FLOOR - 0.08, WIN_Z0 - 0.06), WOOD, "Window", bevel=0.02)
box("WindowBlindBox", (ww + 0.1, 0.1, 0.1), (wcx, FLOOR - 0.06, WIN_Z1 + 0.02), CREAM, "Window", bevel=0.025)
# The blind is modelled fully down. The web build scales it on Z from its top edge (about 0.29 = open).
for i in range(14):
    box(f"WindowBlindSlat{i + 1}", (ww - 0.04, 0.035, 0.05), (wcx, FLOOR - 0.045, WIN_Z1 - 0.07 - i * 0.065), CREAM, "WindowBlind",
        bevel=0.008, rot=(R(18), 0, 0))
box("WindowBlindRail", (ww - 0.02, 0.05, 0.04), (wcx, FLOOR - 0.045, WIN_Z1 - 0.07 - 14 * 0.065), CREAM, "WindowBlind", bevel=0.012)
# a small succulent on the sill
cyl("SillPot", 0.055, 0.09, (WIN_X0 + 0.16, FLOOR - 0.1, WIN_Z0 + 0.015), PINK, "Window", verts=20, radius2=0.07)
ball("SillPlant", 0.075, (WIN_X0 + 0.16, FLOOR - 0.1, WIN_Z0 + 0.1), LEAF_LIGHT, "Window", scale=(1, 1, 0.8))

# ---------- desk ----------
DZ = 0.78
dcx, dcy, DW, DD = 0.28, FLOOR - 0.44, 1.95, 0.8
box("DeskTop", (DW, DD, 0.075), (dcx, dcy, DZ - 0.0375), WOOD, "Desk", bevel=0.028)
box("DeskDrawer", (0.62, DD - 0.12, 0.14), (dcx + DW / 2 - 0.42, dcy, DZ - 0.145), CREAM, "Desk", bevel=0.02)
ball("DeskDrawerKnob", 0.028, (dcx + DW / 2 - 0.42, dcy - DD / 2 + 0.05, DZ - 0.145), SAGE, "Desk")
for sx in (-1, 1):
    for sy in (-1, 1):
        cyl(f"DeskLeg{'L' if sx < 0 else 'R'}{'F' if sy < 0 else 'B'}", 0.05, DZ - 0.07,
            (dcx + sx * (DW / 2 - 0.12), dcy + sy * (DD / 2 - 0.11), (DZ - 0.07) / 2), WOOD_DARK, "Desk", verts=16, radius2=0.038)

# ---------- lamp ----------
p0 = Vector((-0.42, FLOOR - 0.24, DZ + 0.035))
p1 = Vector((-0.56, FLOOR - 0.2, DZ + 0.46))
p2 = Vector((-0.2, FLOOR - 0.3, DZ + 0.78))
cyl("LampBase", 0.13, 0.04, (p0.x, p0.y, DZ + 0.02), SAGE, "Lamp", bevel=0.014)
rod("LampArmLower", p0, p1, 0.018, METAL, "Lamp")
rod("LampArmUpper", p1, p2, 0.018, METAL, "Lamp")
ball("LampJoint", 0.036, p1, SAGE_DARK, "Lamp")
ball("LampJointTop", 0.036, p2, SAGE_DARK, "Lamp")
aim = Vector((0.5, -0.38, -0.78)).normalized()
bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=0.17, radius2=0.07, depth=0.2, location=p2 + aim * 0.12,
                                end_fill_type="NOTHING")
shade = bpy.context.object
shade.rotation_euler = aim.to_track_quat("-Z", "Y").to_euler()
sol = shade.modifiers.new("Solidify", "SOLIDIFY")
sol.thickness = 0.014
finish(shade, "LampShade", SAGE, "Lamp", smooth=True)
ball("LampShadeCap", 0.074, p2 + aim * 0.03, SAGE, "Lamp")
ball("LampBulb", 0.06, p2 + aim * 0.15, BULB, "Lamp")
LAMP_LIGHT_POS = p2 + aim * 0.24

# ---------- clock (the timer) ----------
ck = Vector((0.32, FLOOR - 0.27, DZ))
box("ClockBody", (0.5, 0.22, 0.3), (ck.x, ck.y, DZ + 0.185), CREAM, "Clock", bevel=0.06, segments=4)
box("ClockBezel", (0.41, 0.02, 0.22), (ck.x, ck.y - 0.108, DZ + 0.19), SAGE, "Clock", bevel=0.03)
box("ClockButton", (0.16, 0.08, 0.04), (ck.x, ck.y, DZ + 0.348), SAGE, "ClockButton", bevel=0.014)
for sx in (-1, 1):
    ball(f"ClockFoot{'L' if sx < 0 else 'R'}", 0.035, (ck.x + sx * 0.16, ck.y, DZ + 0.03), SAGE_DARK, "Clock", scale=(1, 1.4, 1))
box("ClockScreen", (0.35, 0.012, 0.165), (ck.x, ck.y - 0.118, DZ + 0.19), SCREEN, "ClockScreen", bevel=0.012)

# ---------- notebook, mug, pencil cup ----------
nb = Vector((0.2, FLOOR - 0.64, DZ))
nz = R(-10)
box("NotebookCover", (0.56, 0.38, 0.016), (nb.x, nb.y, DZ + 0.008), LILAC_DARK, "Notebook", bevel=0.006, rot=(0, 0, nz))
for sx in (-1, 1):
    off = Vector((sx * 0.135, 0, 0))
    off.rotate(Matrix.Rotation(nz, 3, "Z"))
    box(f"NotebookPage{'L' if sx < 0 else 'R'}", (0.262, 0.35, 0.026), (nb.x + off.x, nb.y + off.y, DZ + 0.028), PAPER, "Notebook",
        bevel=0.01, rot=(0, R(sx * 3), nz))
pz = R(-28)
pa = Vector((0.55, FLOOR - 0.6, DZ + 0.014))
pdir = Vector((math.cos(pz), math.sin(pz), 0))
rod("PencilBody", pa, pa + pdir * 0.2, 0.012, YELLOW, "Notebook", verts=8)
rod("PencilEraser", pa - pdir * 0.025, pa, 0.012, PINK, "Notebook", verts=8)
cyl("PencilTip", 0.012, 0.035, tuple(pa + pdir * 0.2175), DARK, "Notebook", verts=8, radius2=0.001,
    rot=tuple(pdir.to_track_quat("Z", "Y").to_euler()))

mg = Vector((0.95, FLOOR - 0.6, DZ))
cyl("MugBody", 0.075, 0.13, (mg.x, mg.y, DZ + 0.065), PINK, "Mug", bevel=0.018)
cyl("MugTea", 0.06, 0.006, (mg.x, mg.y, DZ + 0.128), TEA, "Mug")
torus("MugHandle", 0.04, 0.013, (mg.x + 0.082, mg.y, DZ + 0.066), PINK, "Mug", rot=(R(90), 0, 0), scale=(0.8, 1, 1))
cyl("MugCoaster", 0.1, 0.012, (mg.x, mg.y, DZ + 0.006), SAGE, "Mug", bevel=0.004)

pc = Vector((1.02, FLOOR - 0.2, DZ))
cyl("PencilCup", 0.065, 0.14, (pc.x, pc.y, DZ + 0.07), BLUE, "PencilCup", bevel=0.012)
for i, (dx, dy, c) in enumerate([(-0.025, 0.01, YELLOW), (0.02, -0.02, PINK), (0.015, 0.025, SAGE_DARK)]):
    rod(f"CupPencil{i + 1}", (pc.x + dx, pc.y + dy, DZ + 0.03), (pc.x + dx * 2.6, pc.y + dy * 2.6, DZ + 0.27), 0.011, c, "PencilCup", verts=8)

# ---------- chair (built at the origin facing +Y, then placed) ----------
cyl("ChairPost", 0.035, 0.32, (0, 0, 0.3), METAL, "Chair", verts=16)
ball("ChairHub", 0.07, (0, 0, 0.14), METAL, "Chair")
for i in range(5):
    a = R(90 + i * 72)
    tip = Vector((math.cos(a) * 0.3, math.sin(a) * 0.3, 0.07))
    rod(f"ChairSpoke{i + 1}", (0, 0, 0.14), tip, 0.024, METAL, "Chair")
    ball(f"ChairWheel{i + 1}", 0.045, (tip.x, tip.y, 0.045), DARK, "Chair")
box("ChairSeat", (0.56, 0.54, 0.13), (0, 0, 0.5), LILAC, "Chair", bevel=0.06, segments=4)
box("ChairBack", (0.52, 0.12, 0.6), (0, -0.27, 0.93), LILAC, "Chair", bevel=0.06, segments=4, rot=(R(-8), 0, 0))
rod("ChairBackStem", (0, -0.2, 0.46), (0, -0.3, 0.72), 0.028, METAL, "Chair")

# ---------- cabinet on the left wall, with the radio on top ----------
cbx, cby, CBH = -FLOOR + 0.31, 0.25, 0.84
cab_body = box("CabinetBody", (0.58, 1.1, CBH - 0.08), (cbx, cby, 0.08 + (CBH - 0.08) / 2), CREAM, "Cabinet", bevel=0.045, segments=4)
for i in range(3):  # each drawer slides out along +X
    dz = 0.2 + i * 0.235
    g = f"CabinetDrawer{i + 1}"
    cut(cab_body, (0.52, 0.94, 0.19), (cbx + 0.06, cby, dz + 0.06))
    box(f"{g}Front", (0.03, 0.96, 0.2), (cbx + 0.292, cby, dz + 0.06), LILAC, g, bevel=0.014)
    ball(f"{g}Knob", 0.03, (cbx + 0.32, cby, dz + 0.06), CREAM, g)
    tray = box(f"{g}Tray", (0.46, 0.9, 0.16), (cbx + 0.05, cby, dz + 0.05), CREAM, g, bevel=0.01)
    cut(tray, (0.42, 0.86, 0.16), (cbx + 0.05, cby, dz + 0.07))
for sy in (-1, 1):
    for sx in (-1, 1):
        cyl(f"CabinetFoot{sx}{sy}", 0.04, 0.09, (cbx + sx * 0.2, cby + sy * 0.44, 0.045), WOOD_DARK, "Cabinet", verts=14, radius2=0.03)

# radio: built at the origin facing -Y, standing on z=0
box("RadioBody", (0.56, 0.22, 0.32), (0, 0, 0.19), WOOD, "Radio", bevel=0.07, segments=4)
box("RadioGrille", (0.25, 0.02, 0.2), (-0.12, -0.108, 0.19), CREAM, "Radio", bevel=0.02)
for i in range(5):
    box(f"RadioSlat{i + 1}", (0.21, 0.012, 0.014), (-0.12, -0.118, 0.12 + i * 0.035), WOOD_DARK, "Radio", bevel=0.004)
box("RadioDial", (0.2, 0.02, 0.085), (0.13, -0.108, 0.25), PAPER, "Radio", bevel=0.016)
box("RadioNeedle", (0.008, 0.012, 0.06), (0.16, -0.118, 0.25), TERRA, "RadioNeedle", bevel=0.002)
for kname, kx in (("RadioKnobVolume", 0.075), ("RadioKnobTune", 0.185)):  # each turns about its own axis
    cyl(f"{kname}Cap", 0.036, 0.035, (kx, -0.123, 0.145), SAGE, kname, rot=(R(90), 0, 0), verts=24, bevel=0.01)
    box(f"{kname}Mark", (0.008, 0.008, 0.024), (kx, -0.142, 0.162), CREAM, kname, bevel=0.002)
for sx in (-1, 1):
    ball(f"RadioFoot{sx}", 0.03, (sx * 0.2, 0, 0.025), WOOD_DARK, "Radio", scale=(1, 2.2, 0.9))
rod("RadioAntenna", (0.22, 0.05, 0.34), (0.36, 0.05, 0.66), 0.008, METAL, "Radio", verts=8)
ball("RadioAntennaTip", 0.018, (0.36, 0.05, 0.66), METAL, "Radio")

# ---------- shelf on the left wall ----------
sy0, SZ = 0.25, 1.55
sxc = -FLOOR + 0.14
box("ShelfPlank", (0.28, 1.1, 0.05), (sxc, sy0, SZ), WOOD, "Shelf", bevel=0.016)
for s in (-1, 1):
    box(f"ShelfBracket{s}", (0.2, 0.045, 0.16), (sxc - 0.03, sy0 + s * 0.4, SZ - 0.1), WOOD_DARK, "Shelf", bevel=0.016)
by = sy0 - 0.5
for i, (w, h) in enumerate([(0.06, 0.3), (0.05, 0.34), (0.07, 0.27), (0.05, 0.32), (0.06, 0.28)]):
    box(f"Book{i + 1}", (0.2, w, h), (sxc, by + w / 2, SZ + 0.025 + h / 2), BOOKS[i], f"Book{i + 1}", bevel=0.01)
    by += w + 0.006
box("Book6", (0.2, 0.055, 0.27), (sxc, by + 0.075, SZ + 0.025 + 0.125), BOOKS[5], "Book6", bevel=0.01, rot=(R(-18), 0, 0))
ppy = sy0 + 0.36
cyl("PlantPot", 0.07, 0.13, (sxc, ppy, SZ + 0.09), TERRA, "Plant", verts=24, radius2=0.09)
cyl("PlantPotRim", 0.098, 0.03, (sxc, ppy, SZ + 0.16), TERRA, "Plant", verts=24, bevel=0.008)
for i, (lx, ly, lz, r) in enumerate([(0, 0, 0.27, 0.1), (0.04, -0.09, 0.23, 0.08), (0.03, 0.09, 0.24, 0.08), (0.02, -0.04, 0.34, 0.07),
                                      (0.05, 0.05, 0.36, 0.065)]):
    ball(f"PlantLeaf{i + 1}", r, (sxc + lx, ppy + ly, SZ + lz), LEAF if i % 2 == 0 else LEAF_LIGHT, "Plant", scale=(0.9, 1, 0.85))
for i in range(7):  # vine trailing down past the shelf
    ball(f"PlantVine{i + 1}", 0.045 - i * 0.003, (sxc + 0.11, ppy + 0.1 + 0.02 * math.sin(i * 1.2), SZ + 0.1 - i * 0.07),
         LEAF if i % 2 else LEAF_LIGHT, "Plant", scale=(0.6, 1, 1.15))

# ---------- calendar (streaks): built at the origin facing -Y with its back on y=0 ----------
box("CalendarPage", (0.5, 0.02, 0.64), (0, -0.012, 0), PAPER, "Calendar", bevel=0.008)
box("CalendarHeader", (0.5, 0.024, 0.14), (0, -0.016, 0.25), SAGE, "Calendar", bevel=0.008)
for i in range(6):
    box(f"CalendarRow{i}", (0.42, 0.006, 0.006), (0, -0.024, 0.14 - i * 0.08), GRID, "Calendar", bevel=0)
for i in range(8):
    box(f"CalendarCol{i}", (0.006, 0.006, 0.4), (-0.21 + i * 0.06, -0.024, -0.06), GRID, "Calendar", bevel=0)
for sx in (-1, 1):
    torus(f"CalendarRing{sx}", 0.03, 0.008, (sx * 0.12, -0.02, 0.325), METAL, "Calendar", rot=(0, R(90), 0))
ball("CalendarPin", 0.022, (0, -0.02, 0.4), TERRA, "Calendar")

# ---------- poster on the back wall ----------
px, pzc = -1.02, 1.62
box("PosterFrame", (0.62, 0.04, 0.78), (px, FLOOR - 0.02, pzc), WOOD, "Poster", bevel=0.016)
box("PosterSky", (0.52, 0.02, 0.68), (px, FLOOR - 0.035, pzc), SKY_PANE, "Poster", bevel=0.006)
cyl("PosterSun", 0.09, 0.012, (px + 0.1, FLOOR - 0.046, pzc + 0.15), YELLOW, "Poster", rot=(R(90), 0, 0))
cyl("PosterHillA", 0.17, 0.012, (px - 0.08, FLOOR - 0.048, pzc - 0.34), SAGE, "Poster", rot=(R(90), 0, 0))
cyl("PosterHillB", 0.14, 0.012, (px + 0.12, FLOOR - 0.05, pzc - 0.34), SAGE_DARK, "Poster", rot=(R(90), 0, 0))
poster_clip = [o for o in groups["Poster"] if o.name.startswith("PosterHill")]
for o in poster_clip:  # keep the hills inside the frame
    cut(o, (2, 2, 2), (px, FLOOR, pzc - 0.34 - 1.0))

# ---------- fairy lights along both walls ----------
def string_lights(a, b, n, sag, tag):
    a, b = Vector(a), Vector(b)
    prev = a
    for i in range(1, n + 1):
        t = i / n
        p = a.lerp(b, t)
        p.z -= sag * math.sin(t * math.pi) + 0.03 * abs(math.sin(t * math.pi * n / 2))
        rod(f"FairyWire{tag}{i}", prev, p, 0.006, DARK, "FairyLights", verts=6)
        if i < n:
            ball(f"FairyBulb{tag}{i}", 0.042, (p.x, p.y, p.z - 0.045), FAIRY[i % 3], "FairyLights", subdiv=2, scale=(1, 1, 1.2))
            fairy_points.append(Vector((p.x, p.y, p.z - 0.05)))
        prev = p


fairy_points = []
string_lights((-FLOOR + 0.03, FLOOR - 0.04, 2.48), (FLOOR - 0.1, FLOOR - 0.04, 2.48), 12, 0.1, "B")
string_lights((-FLOOR + 0.04, FLOOR - 0.06, 2.48), (-FLOOR + 0.04, -FLOOR + 0.1, 2.48), 12, 0.12, "L")

# ---------- floor things ----------
cyl("RugOuter", 0.8, 0.03, (0.3, -0.25, 0.015), CREAM, "Rug", verts=64, bevel=0.012, scale=(1.25, 0.95, 1))
cyl("RugInner", 0.66, 0.032, (0.3, -0.25, 0.02), LILAC, "Rug", verts=64, bevel=0.012, scale=(1.25, 0.95, 1))
cyl("RugCentre", 0.4, 0.034, (0.3, -0.25, 0.025), CREAM, "Rug", verts=64, bevel=0.012, scale=(1.25, 0.95, 1))

cb = Vector((-1.05, -1.2, 0))
torus("CatBedRim", 0.27, 0.1, (cb.x, cb.y, 0.1), BLUE, "CatBed", scale=(1.15, 0.95, 1))
ball("CatBedCushion", 0.26, (cb.x, cb.y, 0.09), CREAM, "CatBed", scale=(1.1, 0.9, 0.3))

fp = Vector((-1.22, 1.2, 0))
cyl("FloorPot", 0.15, 0.3, (fp.x, fp.y, 0.15), LILAC, "FloorPlant", verts=28, radius2=0.2, bevel=0.0)
cyl("FloorPotRim", 0.21, 0.05, (fp.x, fp.y, 0.3), LILAC, "FloorPlant", verts=28, bevel=0.016)
for i, (a, lean, h) in enumerate([(20, 26, 0.75), (140, 30, 0.7), (255, 28, 0.72), (80, 12, 0.95), (200, 14, 0.9), (320, 10, 1.0)]):
    d = Vector((math.cos(R(a)) * math.sin(R(lean)), math.sin(R(a)) * math.sin(R(lean)), math.cos(R(lean))))
    c = Vector((fp.x, fp.y, 0.3)) + d * (h * 0.55)
    ball(f"FloorLeaf{i + 1}", h * 0.5, c, LEAF if i % 2 else LEAF_LIGHT, "FloorPlant", scale=(0.3, 0.09, 1),
         rot=tuple(d.to_track_quat("Z", "Y").to_euler()))

for i, (w, d, h, c, rz) in enumerate([(0.36, 0.26, 0.06, BOOKS[1], 8), (0.32, 0.24, 0.055, BOOKS[2], -12), (0.3, 0.22, 0.05, BOOKS[0], 20)]):
    box(f"FloorBook{i + 1}", (w, d, h), (-1.22, -0.58, 0.03 + i * 0.058), c, "FloorBooks", bevel=0.012, rot=(0, 0, R(rz)))

# ---------- signpost (account): built at the origin facing -Y, standing on z=0 ----------
cyl("SignPost", 0.055, 1.5, (0, 0, 0.72), WOOD_DARK, "Signpost", verts=14, radius2=0.045)
ball("SignPostCap", 0.07, (0, 0, 1.5), WOOD_DARK, "Signpost", scale=(1, 1, 0.7))
box("SignBoard", (1.2, 0.07, 0.58), (0.05, -0.06, 1.02), WOOD, "Signpost", bevel=0.04, rot=(0, R(-3), 0))
cyl("SignIconHead", 0.075, 0.02, (-0.36, -0.1, 1.11), CREAM, "Signpost", rot=(R(90), 0, 0), verts=24)
sign_body = cyl("SignIconBody", 0.13, 0.02, (-0.36, -0.1, 0.88), CREAM, "Signpost", rot=(R(90), 0, 0), verts=28)
cut(sign_body, (1, 1, 1), (-0.36, -0.1, 0.38))
# The rest of the board is left blank: the web build writes the name and status there (see SignText below).
SIGN_TEXT_LOCAL = Vector((0.215, -0.102, 1.02))  # centre of the blank area, just in front of the board
ball("SignTuft", 0.12, (0.16, 0.05, 0.04), GRASS_BLADE, "Signpost", scale=(1.2, 1, 0.6))

# ---------- turn each group into one mesh ----------
def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


meshes = {}
for name, objs in groups.items():
    select_only(objs)
    bpy.ops.object.convert(target="MESH")
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.name = name
    o.data.name = name
    meshes[name] = o
for c in cutters:
    bpy.data.objects.remove(c, do_unlink=True)


def place(name, loc, rot_z):
    o = meshes[name]
    o.rotation_euler = (0, 0, R(rot_z))
    o.location = loc


place("Chair", (0.7, 0.5, 0), -24)
place("Signpost", (2.3, -1.25, -0.6), 45)
KNOBS = ("RadioKnobVolume", "RadioKnobTune")
for part in ("Radio", "RadioNeedle", *KNOBS):
    place(part, (cbx, cby + 0.08, CBH), 90 - 12)
place("Calendar", (-FLOOR, -0.95, 1.5), 90)
bpy.context.view_layer.update()

# Pivot each mesh at the bottom centre of its bounds so hover animations grow from the base.
for name, o in meshes.items():
    select_only([o])
    if name in KNOBS:  # keep the knob's own axes: it turns about its local Y (local Z in three.js)
        bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
        continue
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    corners = [Vector(c) for c in o.bound_box]
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    pivot = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    if name in ("Calendar", "Poster", "Shelf", "Window", "FairyLights", "RadioNeedle") or name.startswith("CabinetDrawer"):
        pivot = (lo + hi) / 2
    if name == "WindowBlind":
        pivot = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
    scene.cursor.location = pivot
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")

all_meshes = list(meshes.values())
print("GROUPS", sorted(meshes), "TRIS", sum(len(o.data.loop_triangles) or 0 for o in all_meshes))

# ---------- one shared UV atlas ----------
select_only(all_meshes)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=R(66), island_margin=0.0015, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")

# ---------- camera ----------
cam_data = bpy.data.cameras.new("RoomCamera")
cam_data.lens = 50
cam = bpy.data.objects.new("RoomCamera", cam_data)
scene.collection.objects.link(cam)
cam.location = (7.4, -8.6, 6.6)
target = Vector((-0.1, 0.1, 0.75))
cam.rotation_euler = (target - Vector(cam.location)).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

# ---------- bake ----------
scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as e:  # CPU fallback
    print("GPU unavailable:", e)
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = False
scene.cycles.max_bounces = 6
scene.cycles.use_denoising = True
try:
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
import time
T0 = time.time()
scene.cycles.sample_clamp_indirect = 4.0
scene.view_settings.view_transform = "Standard"

world = bpy.data.worlds.new("World")
world.use_nodes = True
scene.world = world
bg = world.node_tree.nodes["Background"]


def light(name, kind, loc, energy, color, rot=(0, 0, 0), size=0.1, angle=0.0):
    d = bpy.data.lights.new(name, kind)
    d.energy = energy
    d.color = color
    if kind == "SUN":
        d.angle = angle
    elif kind == "AREA":
        d.size = size
    else:
        d.shadow_soft_size = size
    o = bpy.data.objects.new(name, d)
    o.location = loc
    o.rotation_euler = rot
    scene.collection.objects.link(o)
    return o


def aim_rot(direction):
    return tuple(Vector(direction).normalized().to_track_quat("-Z", "Y").to_euler())


def bake(tag, fill):
    img = bpy.data.images.new(f"room-{tag}", RES, RES, alpha=False)
    img.generated_color = (*fill, 1.0)
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        nodes = m.node_tree.nodes
        node = nodes.get("BakeTarget") or nodes.new("ShaderNodeTexImage")
        node.name = "BakeTarget"
        node.image = img
        nodes.active = node
    margin = max(4, RES // 256)
    solo_names = {n for n, _ in SOLO}
    meshes["WindowBlind"].hide_render = True
    select_only([o for o in all_meshes if o.name not in solo_names])
    bpy.ops.object.bake(type="COMBINED", use_clear=False, margin=margin, margin_type="EXTEND")
    meshes["WindowBlind"].hide_render = False
    for n, hidden in SOLO:
        for h in hidden:
            meshes[h].hide_render = True
        select_only([meshes[n]])
        bpy.ops.object.bake(type="COMBINED", use_clear=False, margin=margin, margin_type="EXTEND")
        for h in hidden:
            meshes[h].hide_render = False
    img.filepath_raw = os.path.join(HERE, f"bake-{tag}.png")
    img.file_format = "PNG"
    img.save()
    print("BAKED", tag, round(time.time() - T0), "s")
    return img


BOOK_NAMES = [f"Book{i}" for i in range(1, 7)]
DRAWER_NAMES = [f"CabinetDrawer{i}" for i in range(1, 4)]
# (piece, neighbours hidden while it bakes) so a pulled-out book or drawer is not baked black on its sides
# the blind bakes without the window, or the sill plant it passes through bakes onto it as a black mark
SOLO = [("WindowBlind", ["Window"])]
SOLO += [(d, ["Cabinet"] + [x for x in DRAWER_NAMES if x != d]) for d in DRAWER_NAMES]
SOLO += [(b, [x for x in BOOK_NAMES if x != b]) for b in BOOK_NAMES]


def lit(setup):
    made = [light(*a, **k) for a, k in setup]

    def done():
        for o in made:
            bpy.data.objects.remove(o, do_unlink=True)
    return done


# Day: a soft warm sun from the viewer's side plus sky light.
bg.inputs["Color"].default_value = srgb("#E4E9FF")
bg.inputs["Strength"].default_value = 0.42
glow(BULB, 0.0)
glow(SCREEN, 0.35)
for f in FAIRY:
    glow(f, 0.0)
clear = lit([
    (("Sun", "SUN", (0, 0, 10), 2.5, (1.0, 0.95, 0.86)), {"rot": aim_rot((-0.42, 0.5, -0.76)), "angle": R(9)}),
    (("WindowLight", "AREA", (wcx, FLOOR + 1.2, wcz + 0.4), 60, (1.0, 0.97, 0.9)), {"rot": aim_rot((0, -1, -0.35)), "size": 1.4}),
])
day = bake("day", (0.9, 0.86, 0.8))
clear()

# Night: dim blue room, warm lamp pool, glowing fairy lights and clock screen.
bg.inputs["Color"].default_value = srgb("#3B3F7A")
bg.inputs["Strength"].default_value = 0.11
glow(BULB, 14.0)
glow(SCREEN, 2.4)
for f in FAIRY:
    glow(f, 9.0)
night_lights = [
    (("Moon", "SUN", (0, 0, 10), 0.22, (0.62, 0.72, 1.0)), {"rot": aim_rot((-0.3, 0.55, -0.78)), "angle": R(6)}),
    (("LampLight", "SPOT", tuple(LAMP_LIGHT_POS), 55, (1.0, 0.74, 0.42)), {"rot": aim_rot(aim), "size": 0.05}),
    (("MoonWindow", "AREA", (wcx, FLOOR + 1.0, wcz + 0.5), 9, (0.6, 0.72, 1.0)), {"rot": aim_rot((0, -1, -0.45)), "size": 1.2}),
]
for i, p in enumerate(fairy_points):
    if i % 2 == 0:
        offset = Vector((0, -0.08, 0)) if p.y > FLOOR - 0.2 else Vector((0.08, 0, 0))
        night_lights.append(((f"Fairy{i}", "POINT", tuple(p + offset), 1.1, (1.0, 0.8, 0.55)), {"size": 0.04}))
clear = lit(night_lights)
for o in bpy.data.objects:
    if o.type == "LIGHT" and o.data.type == "SPOT":
        o.data.spot_size = R(110)
        o.data.spot_blend = 0.7
night = bake("night", (0.05, 0.05, 0.12))
clear()

# ---------- swap to one unlit baked material ----------
def baked_material(name, img):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    emit = nt.nodes.new("ShaderNodeEmission")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(tex.outputs["Color"], emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return m


baked_day = baked_material("Baked", day)
baked_night = baked_material("BakedNight", night)
for o in all_meshes:
    o.data.materials.clear()
    o.data.materials.append(baked_day)
    o.data.polygons.foreach_set("material_index", [0] * len(o.data.polygons))
    o.data.update()

# the clock screen follows the clock when it is animated
bpy.context.view_layer.update()
PARENTS = {"ClockScreen": "Clock", "ClockButton": "Clock", "RadioNeedle": "Radio", "RadioKnobVolume": "Radio",
           "RadioKnobTune": "Radio", "WindowBlind": "Window", **{d: "Cabinet" for d in DRAWER_NAMES},
           **{b: "Shelf" for b in BOOK_NAMES}, "Plant": "Shelf"}
for child, parent in PARENTS.items():
    meshes[child].parent = meshes[parent]
    meshes[child].matrix_parent_inverse = meshes[parent].matrix_world.inverted()

# An empty marking where the sign's text goes: in three.js its +X runs along the board, +Y is up, +Z faces out.
SIGN_AT, SIGN_TURN = Vector((2.3, -1.25, -0.6)), R(45)
sign_text = bpy.data.objects.new("SignText", None)
scene.collection.objects.link(sign_text)
sign_text.rotation_euler = (0, R(-3), SIGN_TURN)
sign_text.location = SIGN_AT + Matrix.Rotation(SIGN_TURN, 3, "Z") @ SIGN_TEXT_LOCAL
bpy.context.view_layer.update()
sign_text.parent = meshes["Signpost"]
sign_text.matrix_parent_inverse = meshes["Signpost"].matrix_world.inverted()

# ---------- previews from the baked textures ----------
scene.cycles.samples = 24
scene.render.resolution_x, scene.render.resolution_y = 1600, 1200
bg.inputs["Strength"].default_value = 1.0


def preview(tag, material, sky):
    bg.inputs["Color"].default_value = srgb(sky)
    for o in all_meshes:
        o.data.materials[0] = material
    scene.render.filepath = os.path.join(HERE, f"diorama-{tag}.png")
    bpy.ops.render.render(write_still=True)
    print("RENDERED", tag)


meshes["WindowBlind"].scale = (1, 1, 0.29)
preview("night", baked_night, "#2A2552")
preview("day", baked_day, "#CFCBEA")

meshes["WindowBlind"].scale = (1, 1, 1)

# ---------- save, textures, export ----------
os.makedirs(OUT, exist_ok=True)
for tag, img in (("day", day), ("night", night)):
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 88
    img.save_render(os.path.join(OUT, f"room-{tag}.webp"), scene=scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "diorama.blend"))
bpy.ops.object.select_all(action="DESELECT")
glb = os.path.join(OUT, "room.glb")
bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", export_apply=True, export_cameras=True,
                          export_lights=False, export_yup=True, export_image_format="NONE", export_materials="EXPORT")
print("EXPORTED", glb, os.path.getsize(glb))
