"""
build_and_bake_grand_museum.py — Blender 4.5 Headless Grand Museum Builder & Cycles OptiX 8-Bounce GI Baker

Hybrid Architecture Strategy (Jon's Review v2):
  - Keeps ONLY the genuinely clean hero silhouettes from `assets/source/maya_museum_shell.fbx`
    with ZERO destructive decimation:
      1. `grp_stair_R3` (`stairsR3`, `handrail_top`, `handrail_bottom`, `tri_wall`)
      2. `dome_v09` hero shell (`GeoDomeQuarter1`, `dome_arc4`, `pPipe9_wall`,
         `pPipe12_up_inner1`, `pPipe12_up_inner2`, `archhall_002_mesh`)
      3. `curved_cileing_small` (`pPipe1..7` barrel-vault ceiling ribs)
  - Discards all broken/high-poly Maya clutter (`ionic_column*`, `core_001*`, `banister*`,
    `balcony_004*`, `ceiling_01_RT`, `ceiling_02*`, `track_light*`, `walls_*`, `upper_floor_RT`,
    and Maya's flat `floor` card).
  - Builds laser-clean solid beveled architectural primitives (WeightedNormal, unified
    limestone/travertine stone harmony) around the hero silhouettes:
      - One continuous solid Ground Floor slab (`y in [-0.40, 0.00]`)
      - 100% solid continuous 360-degree 2nd-Floor Wraparound Mezzanine Deck at ONE unified
        elevation `BALCONY_Y = stair_top_y` (~4.41 m, flush with top step of `stairsR3`!)
      - Crisp solid beveled stone parapets + dark bronze top rails on all inner atrium edges
      - Clean smooth tapered classical Doric/Tuscan columns (Floor 1, Floor 2 & Apse Rotunda)
      - Solid 360-degree perimeter walls with recessed gallery bays, pilasters, front bronze
        arched entrance portal, upper twilight lunette skylight & continuous barrel-vault shell
  - Lights the hall with dramatic high-contrast chiaroscuro night-museum lighting (near-black
    midnight world, narrow sapphire moonlight shaft from the geodesic dome, focused 2700K
    warm amber pools on the grand staircase, wall-bay sconces & apse rotunda uplights).
  - Joins all baked meshes into 8 clean per-material meshes (`Museum_<MatName>`) BEFORE
    UVMap_LM packing & Cycles OptiX 8-bounce GI baking + OpenImageDenoise (OIDN).

Exports:
  - assets/baked/grand_museum_gi.glb
  - assets/baked/lightmap_gi.png
  - assets/baked/museum_nav.json
  - review/cycles_grand_museum_preview.png

Exact Maya (Y-up, meters) -> Three.js (Y-up, meters) rigid transform (det = +1):
  tx = -(mz + 2.86)
  ty = my
  tz = mx - 2.0
"""

import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector
import numpy as np

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SRC_FBX  = os.path.join(BASE_DIR, "assets", "source", "maya_museum_shell.fbx")
OUT_DIR  = os.path.join(BASE_DIR, "assets", "baked")
REV_DIR  = os.path.join(BASE_DIR, "review")

GLB_PATH  = os.path.join(OUT_DIR, "grand_museum_gi.glb")
LM_PATH   = os.path.join(OUT_DIR, "lightmap_gi.png")
LM_RAW    = os.path.join(OUT_DIR, "lightmap_raw.exr")
NAV_PATH  = os.path.join(OUT_DIR, "museum_nav.json")
PREV_PNG  = os.path.join(REV_DIR, "cycles_grand_museum_preview.png")

# Exact rigid alignment constants (Maya meters -> Three.js meters)
MAYA_CX = 2.0
MAYA_CZ = -2.86

# Bake & poly budget controls (<55k tris target, ~2-3 MB GLB)
LM_SIZE      = 2048
LM_HDR_SCALE = 4.0
BAKE_SAMPLES = int(os.environ.get("MUSEUM_BAKE_SPP", "144"))
PREV_SAMPLES = int(os.environ.get("MUSEUM_PREV_SPP", "96"))
MAX_TRIS     = 55000

# Blender rigid transform matrix applied to imported Maya Y-up FBX meshes:
# Blender imports Maya (mx, my, mz) as (bx0, by0, bz0) = (mx, -mz, my).
# Applying Translation((-MAYA_CX, MAYA_CZ, 0)) then Rotation(-90 deg, Z) gives:
#   bx' = -(mz + 2.86) = tx,  by' = -(mx - 2.0) = -tz,  bz' = my = ty  (det = +1)
M_ALIGN = Matrix.Rotation(-math.pi * 0.5, 4, "Z") @ Matrix.Translation((-MAYA_CX, MAYA_CZ, 0.0))

# Whitelist of genuinely clean Maya hero silhouette meshes to preserve
KEEP_MAYA_SUBSTRINGS = (
    "stairsr3",
    "handrail_top",
    "handrail_bottom",
    "tri_wall",
    "geodomequarter1",
    "dome_arc4",
    "ppipe9_wall",
    "ppipe12_up_inner1",
    "ppipe12_up_inner2",
    "archhall_002_mesh",
    "curved_cileing_small",
)


# ---------------------------------------------------------------------------
# Coordinate & Geometry Helpers
# ---------------------------------------------------------------------------
def to_bl(tx, ty, tz):
    """Three.js Y-up (tx, ty, tz) -> Blender Z-up (tx, -tz, ty)."""
    return Vector((tx, -tz, ty))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_three_bbox(obj):
    """Compute exact world-space Three.js bounding box dict for a Blender mesh object."""
    mat = obj.matrix_world
    verts = obj.data.vertices
    if not verts:
        return None
    min_x = min_y = min_z = 1e18
    max_x = max_y = max_z = -1e18
    for v in verts:
        w = mat @ v.co
        tx, ty, tz = w.x, w.z, -w.y
        if tx < min_x: min_x = tx
        if tx > max_x: max_x = tx
        if ty < min_y: min_y = ty
        if ty > max_y: max_y = ty
        if tz < min_z: min_z = tz
        if tz > max_z: max_z = tz
    return {
        "minX": min_x, "maxX": max_x,
        "minY": min_y, "maxY": max_y,
        "minZ": min_z, "maxZ": max_z,
        "cx": 0.5 * (min_x + max_x),
        "cy": 0.5 * (min_y + max_y),
        "cz": 0.5 * (min_z + max_z),
        "sx": max_x - min_x,
        "sy": max_y - min_y,
        "sz": max_z - min_z,
    }


def get_full_hierarchy_path(obj):
    parts = [obj.name]
    cur = obj.parent
    while cur is not None:
        parts.append(cur.name)
        cur = cur.parent
    parts.reverse()
    return "/".join(parts)


def count_mesh_tris(obj):
    if obj.type != "MESH" or not obj.data:
        return 0
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def apply_world_box_uv(mesh, uv_layer_name="UVMap", meters_per_tile=4.0):
    """Write uniform world-space triplanar box UVs into UVMap (TEXCOORD_0) for cohesive stone tiling."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_lay = bm.loops.layers.uv.get(uv_layer_name)
    if uv_lay is None:
        uv_lay = bm.loops.layers.uv.new(uv_layer_name)
    inv = 1.0 / max(meters_per_tile, 0.01)
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co  # Blender (tx, -tz, ty)
            if az >= ax and az >= ay:
                u, v = co.x * inv, co.y * inv
            elif ax >= ay and ax >= az:
                u, v = co.y * inv, co.z * inv
            else:
                u, v = co.x * inv, co.z * inv
            loop[uv_lay].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()


def normalize_uv_layers(obj, force_box_uv=False, meters_per_tile=4.0):
    """
    Guarantee exact 2-layer UV layout for glTF 2.0:
      uv_layers[0] = 'UVMap'    -> TEXCOORD_0 (PBR textures)
      uv_layers[1] = 'UVMap_LM' -> TEXCOORD_1 (Cycles GI lightmap)
    """
    mesh = obj.data
    need_project = force_box_uv or (len(mesh.uv_layers) == 0)
    if len(mesh.uv_layers) == 0:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
        while len(mesh.uv_layers) > 1:
            mesh.uv_layers.remove(mesh.uv_layers[-1])

    if not need_project:
        uv0 = mesh.uv_layers[0].data
        if len(uv0) > 0:
            us = [d.uv[0] for d in uv0[:min(len(uv0), 256)]]
            vs = [d.uv[1] for d in uv0[:min(len(uv0), 256)]]
            if (max(us) - min(us)) < 1e-4 and (max(vs) - min(vs)) < 1e-4:
                need_project = True

    if need_project:
        apply_world_box_uv(mesh, "UVMap", meters_per_tile=meters_per_tile)

    if "UVMap_LM" not in mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap_LM")
    mesh.uv_layers.active = mesh.uv_layers["UVMap"]


def mark_sharp_by_angle(mesh, angle_deg=38.0):
    """Smooth shading on curved surfaces while keeping crisp architectural creases sharp (Blender 4.5 safe)."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    thresh = math.radians(angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = (e.calc_face_angle(0.0) < thresh)
        else:
            e.smooth = False
    bm.to_mesh(mesh)
    bm.free()


def apply_weighted_normals(obj):
    """Apply Blender 4.5-safe WeightedNormal modifier so flat stone slabs stay laser-flat while bevels shade smoothly."""
    if obj.type != "MESH" or len(obj.data.polygons) == 0:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
    mod.mode = "FACE_AREA"
    mod.keep_sharp = True
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception:
        obj.modifiers.remove(mod)


def apply_mild_decimate(obj, ratio):
    """Gentle non-destructive decimate (only used on overly dense stair handrail sweeps)."""
    if obj.type != "MESH" or len(obj.data.polygons) < 32 or ratio >= 0.99:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="MildDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = float(ratio)
    mod.use_collapse_triangulate = False
    try:
        bpy.ops.object.modifier_apply(modifier=mod.name)
        mark_sharp_by_angle(obj.data, 40.0)
        normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=4.0)
    except Exception:
        obj.modifiers.remove(mod)


# ---------------------------------------------------------------------------
# Unified Museum Stone & Bronze Materials
# ---------------------------------------------------------------------------
def build_materials():
    """Cohesive physical linear albedos: honed warm limestone, dark travertine, antique bronze & twilight glass."""
    def make_mat(name, base_col, rough=0.78, metal=0.0, emit_col=None, emit_str=0.0):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*base_col, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if emit_col is not None and emit_str > 0.0:
            bsdf.inputs["Emission Color"].default_value = (*emit_col, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emit_str
        return m

    return {
        "floor":     make_mat("Gal_Floor",     (0.20, 0.17, 0.14), rough=0.38, metal=0.02),
        "wall":      make_mat("Gal_Wall",      (0.36, 0.29, 0.22), rough=0.84, metal=0.0),
        "trim":      make_mat("Gal_Trim",      (0.42, 0.34, 0.25), rough=0.76, metal=0.0),
        "column":    make_mat("Gal_Column",    (0.44, 0.35, 0.26), rough=0.72, metal=0.0),
        "stairs":    make_mat("Gal_Stairs",    (0.28, 0.23, 0.18), rough=0.48, metal=0.0),
        "ceiling":   make_mat("Gal_Ceiling",   (0.14, 0.15, 0.19), rough=0.88, metal=0.0),
        "domeGlass": make_mat("Gal_DomeGlass", (0.05, 0.10, 0.22), rough=0.12, metal=0.0,
                              emit_col=(0.12, 0.26, 0.62), emit_str=0.85),
        "darkMetal": make_mat("Gal_DarkMetal", (0.04, 0.036, 0.032), rough=0.36, metal=0.84),
    }


def assign_material(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    if mat.name == "Gal_DomeGlass":
        # Let moonlight shafts pass cleanly through glazing during Cycles bake
        obj.visible_shadow = False


def classify_kept_maya_material(full_path, mats):
    p = full_path.lower()
    if "geodomequarter1" in p:
        return mats["domeGlass"]
    if "handrail" in p:
        return mats["darkMetal"]
    if "stairsr3" in p:
        return mats["stairs"]
    if "tri_wall" in p:
        return mats["trim"]
    if "ppipe9_wall" in p:
        return mats["wall"]
    if "dome_arc" in p or "archhall" in p or "ppipe12" in p or "curved_cileing" in p:
        return mats["ceiling"]
    return mats["wall"]


# ---------------------------------------------------------------------------
# Solid Beveled Architectural Primitives (Zero Broken Polygons)
# ---------------------------------------------------------------------------
def add_box(name, center_t, size_t, mat, bevel=0.018, weighted=True, smooth_angle=38.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(size_t[0], size_t[2], size_t[1]), verts=bm.verts)
    if bevel > 0.0:
        max_b = min(bevel, min(size_t) * 0.22)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=max_b, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.translate(bm, vec=to_bl(*center_t), verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if bevel > 0.0:
        mark_sharp_by_angle(mesh, smooth_angle)

    obj = bpy.data.objects.new(name, mesh)
    assign_material(obj, mat)
    bpy.context.scene.collection.objects.link(obj)
    obj["role"] = name
    if bevel > 0.0 and weighted:
        apply_weighted_normals(obj)
    normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=4.0)
    return obj


def add_cylinder_vertical(name, cx, cz, y_bot, y_top, r_bot, r_top, segs, mat, smooth=True):
    height = max(0.02, y_top - y_bot)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
    )
    bmesh.ops.translate(bm, vec=to_bl(cx, 0.5 * (y_bot + y_top), cz), verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        mark_sharp_by_angle(mesh, 52.0)
    obj = bpy.data.objects.new(name, mesh)
    assign_material(obj, mat)
    bpy.context.scene.collection.objects.link(obj)
    obj["role"] = name
    normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=3.5)
    return obj


def add_classical_column(name, cx, cz, y_bot, y_top, radius, mat_col, mat_trim=None):
    """
    Laser-clean solid Doric/Tuscan classical column (ZERO broken flutes/indents!):
      - Beveled square plinth base
      - Smooth tapered round base torus collar
      - Smooth 24-segment tapered cylinder shaft
      - Stepped Tuscan echinus collar + beveled square abacus capital
    Returns (list_of_mesh_objs, column_record_dict).
    """
    h_tot = y_top - y_bot
    plinth_h = min(0.34, h_tot * 0.09)
    collar_h = min(0.14, h_tot * 0.04)
    cap_neck = min(0.16, h_tot * 0.045)
    abacus_h = min(0.26, h_tot * 0.075)
    shaft_y0 = y_bot + plinth_h + collar_h
    shaft_y1 = y_top - abacus_h - cap_neck

    m_trim = mat_trim if mat_trim is not None else mat_col
    objs = []
    # 1. Square plinth (cleanly proportioned to sit flush behind balcony parapets)
    plinth_w = radius * 2.40
    objs.append(add_box(f"{name}_Plinth", (cx, y_bot + plinth_h * 0.5, cz),
                        (plinth_w, plinth_h, plinth_w), m_trim, bevel=0.014))
    # 2. Base torus collar
    objs.append(add_cylinder_vertical(
        f"{name}_BaseCollar", cx, cz, y_bot + plinth_h, shaft_y0,
        radius * 1.15, radius * 1.02, 18, mat_col, smooth=True
    ))
    # 3. Clean smooth tapered shaft
    r_top = radius * 0.87
    objs.append(add_cylinder_vertical(
        f"{name}_Shaft", cx, cz, shaft_y0, shaft_y1,
        radius, r_top, 18, mat_col, smooth=True
    ))
    # 4. Tuscan echinus flare
    objs.append(add_cylinder_vertical(
        f"{name}_Echinus", cx, cz, shaft_y1, y_top - abacus_h,
        r_top * 0.98, radius * 1.14, 18, mat_col, smooth=True
    ))
    # 5. Square abacus capital
    ab_w = radius * 2.40
    objs.append(add_box(f"{name}_Abacus", (cx, y_top - abacus_h * 0.5, cz),
                        (ab_w, abacus_h, ab_w), m_trim, bevel=0.014))

    col_rec = {
        "x": round(cx, 3),
        "z": round(cz, 3),
        "radius": round(radius * 1.35, 3),  # conservative collision radius covering plinth
        "yMin": round(y_bot, 3),
        "yMax": round(y_top, 3),
    }
    return objs, col_rec


def add_arch_opening_wall(name, tz, min_x, max_x, y_bot, y_top, thickness,
                          arch_cx, arch_w, arch_spring_y, arch_r, mat):
    """Solid beveled wall segment with a clean semicircular arched opening/lunette."""
    objs = []
    arch_l = arch_cx - arch_w * 0.5
    arch_r_x = arch_cx + arch_w * 0.5
    if arch_l > min_x + 0.05:
        lw = arch_l - min_x
        objs.append(add_box(f"{name}_PierL", (min_x + lw * 0.5, 0.5 * (y_bot + y_top), tz),
                            (lw, y_top - y_bot, thickness), mat, bevel=0.015))
    if max_x > arch_r_x + 0.05:
        rw = max_x - arch_r_x
        objs.append(add_box(f"{name}_PierR", (arch_r_x + rw * 0.5, 0.5 * (y_bot + y_top), tz),
                            (rw, y_top - y_bot, thickness), mat, bevel=0.015))

    segs = 18
    bm = bmesh.new()
    half_t = thickness * 0.5
    for i in range(segs):
        a0 = math.pi * (i / segs)
        a1 = math.pi * ((i + 1) / segs)
        x0 = arch_cx + math.cos(a0) * arch_r
        y0 = arch_spring_y + math.sin(a0) * arch_r
        x1 = arch_cx + math.cos(a1) * arch_r
        y1 = arch_spring_y + math.sin(a1) * arch_r
        ox0 = max(arch_l, min(arch_r_x, x0))
        ox1 = max(arch_l, min(arch_r_x, x1))

        vf = [bm.verts.new(to_bl(px, py, tz - half_t)) for px, py in ((x0, y0), (x1, y1), (ox1, y_top), (ox0, y_top))]
        vb = [bm.verts.new(to_bl(px, py, tz + half_t)) for px, py in ((x0, y0), (x1, y1), (ox1, y_top), (ox0, y_top))]
        bm.faces.new((vf[0], vf[1], vf[2], vf[3]))
        bm.faces.new((vb[3], vb[2], vb[1], vb[0]))
        bm.faces.new((vf[0], vb[0], vb[1], vf[1]))
        bm.faces.new((vf[2], vb[2], vb[3], vf[3]))

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.001)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}_Spandrel")
    bm.to_mesh(mesh)
    bm.free()
    mark_sharp_by_angle(mesh, 38.0)
    sp = bpy.data.objects.new(f"{name}_Spandrel", mesh)
    assign_material(sp, mat)
    bpy.context.scene.collection.objects.link(sp)
    sp["role"] = f"{name}_Spandrel"
    normalize_uv_layers(sp, force_box_uv=True, meters_per_tile=4.0)
    objs.append(sp)
    return objs


def add_barrel_vault_shell(name, z_min, z_max, spring_y, radius, segs_arc, segs_z, mat_stone, mat_glass):
    """Continuous inward-facing barrel-vault ceiling enclosing pPipe1..7 ribs (stone haunches + twilight crown)."""
    def build_strip(sub_name, a_start_deg, a_end_deg, arc_steps, mat):
        bm = bmesh.new()
        grid = []
        for iz in range(segs_z + 1):
            tz = z_min + (z_max - z_min) * (iz / segs_z)
            row = []
            for ia in range(arc_steps + 1):
                ang = math.radians(a_start_deg + (a_end_deg - a_start_deg) * (ia / arc_steps))
                tx = math.cos(ang) * radius
                ty = spring_y + math.sin(ang) * radius
                row.append(bm.verts.new(to_bl(tx, ty, tz)))
            grid.append(row)
        for iz in range(segs_z):
            for ia in range(arc_steps):
                v00 = grid[iz][ia]
                v10 = grid[iz + 1][ia]
                v11 = grid[iz + 1][ia + 1]
                v01 = grid[iz][ia + 1]
                bm.faces.new((v00, v10, v11, v01))
        mesh = bpy.data.meshes.new(sub_name)
        bm.to_mesh(mesh)
        bm.free()
        mark_sharp_by_angle(mesh, 45.0)
        obj = bpy.data.objects.new(sub_name, mesh)
        assign_material(obj, mat)
        bpy.context.scene.collection.objects.link(obj)
        obj["role"] = sub_name
        normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=5.0)
        return obj

    return [
        build_strip(f"{name}_HaunchR",    0.0,  55.0, max(5, segs_arc // 3), mat_stone),
        build_strip(f"{name}_SkyCrown",  55.0, 125.0, max(6, segs_arc // 2), mat_glass),
        build_strip(f"{name}_HaunchL",  125.0, 180.0, max(5, segs_arc // 3), mat_stone),
    ]


def add_twilight_sky_dome(name, center_t, radius, mat_glass):
    """Low-poly inward-facing dark twilight sky hemisphere outside the dome/clerestory skylights (unbaked)."""
    bm = bmesh.new()
    rings = 10
    segs = 24
    ring_verts = []
    for ir in range(rings + 1):
        phi = (math.pi * 0.55) * (ir / rings) - math.pi * 0.05
        y = center_t[1] + math.sin(phi) * radius
        r = math.cos(phi) * radius
        if ir == rings:
            ring_verts.append([bm.verts.new(to_bl(center_t[0], center_t[1] + radius, center_t[2]))])
        else:
            row = []
            for iseg in range(segs):
                th = (2.0 * math.pi) * (iseg / segs)
                row.append(bm.verts.new(to_bl(center_t[0] + math.cos(th) * r, y, center_t[2] + math.sin(th) * r)))
            ring_verts.append(row)

    for ir in range(rings - 1):
        r0, r1 = ring_verts[ir], ring_verts[ir + 1]
        for iseg in range(segs):
            jn = (iseg + 1) % segs
            bm.faces.new((r0[iseg], r0[jn], r1[jn], r1[iseg]))
    top_v = ring_verts[rings][0]
    r_last = ring_verts[rings - 1]
    for iseg in range(segs):
        jn = (iseg + 1) % segs
        bm.faces.new((r_last[iseg], r_last[jn], top_v))

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    assign_material(obj, mat_glass)
    bpy.context.scene.collection.objects.link(obj)
    obj["role"] = name
    normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=12.0)
    return obj


# ---------------------------------------------------------------------------
# Import ONLY the Clean Maya Hero Silhouettes
# ---------------------------------------------------------------------------
def import_clean_maya_heroes(mats):
    if not os.path.exists(SRC_FBX):
        raise FileNotFoundError(f"Maya museum shell FBX not found: {SRC_FBX}")

    print(f"[FBX] Importing clean hero silhouettes from {SRC_FBX} ...")
    bpy.ops.import_scene.fbx(
        filepath=SRC_FBX,
        use_manual_orientation=False,
        global_scale=1.0,
        bake_space_transform=False,
        use_prepost_rot=True,
        ignore_leaf_bones=True,
    )

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    empties   = [o for o in bpy.context.scene.objects if o.type != "MESH"]
    path_map  = {o: get_full_hierarchy_path(o) for o in mesh_objs}

    kept = []
    discarded = 0
    for obj in mesh_objs:
        full_path = path_map[obj]
        low = full_path.lower()
        if not any(k in low for k in KEEP_MAYA_SUBSTRINGS) or len(obj.data.polygons) == 0:
            bpy.data.objects.remove(obj, do_unlink=True)
            discarded += 1
            continue

        # Bake exact M_ALIGN @ obj.matrix_world into single-user mesh copy
        mesh = obj.data.copy()
        obj.data = mesh
        world_mat = M_ALIGN @ obj.matrix_world
        neg_det = world_mat.determinant() < 0.0

        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.transform(bm, matrix=world_mat, verts=bm.verts)
        if neg_det:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        bmesh.ops.dissolve_degenerate(bm, dist=0.0005, edges=bm.edges)
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="VERTS")
        if len(bm.faces) == 0:
            bm.free()
            bpy.data.objects.remove(obj, do_unlink=True)
            discarded += 1
            continue
        bm.normal_update()
        bm.to_mesh(mesh)
        bm.free()

        obj.parent = None
        obj.matrix_world = Matrix.Identity(4)
        obj["maya_path"] = full_path

        mat = classify_kept_maya_material(full_path, mats)
        assign_material(obj, mat)
        mark_sharp_by_angle(mesh, 42.0)
        # Apply uniform world-space box UV0 so Maya hero silhouettes match the procedural stone tiling 1:1
        normalize_uv_layers(obj, force_box_uv=True, meters_per_tile=4.0)

        # Gentle non-destructive reduction ONLY on overly dense handrail sweeps (keeps stairsR3 & dome_v09 100% full!)
        if "handrail_top" in low and len(obj.data.polygons) > 1500:
            apply_mild_decimate(obj, 0.24)
        elif "handrail_bottom" in low and len(obj.data.polygons) > 1200:
            apply_mild_decimate(obj, 0.24)

        kept.append(obj)

    for e in empties:
        bpy.data.objects.remove(e, do_unlink=True)

    tris = sum(count_mesh_tris(o) for o in kept)
    print(f"[FBX] Kept {len(kept)} clean hero meshes (discarded {discarded} broken/clutter meshes): {tris:,} tris")
    for o in kept:
        bb = get_three_bbox(o)
        print(f"  [Hero] {o.name:24s} ({count_mesh_tris(o):5,d} tris) "
              f"X[{bb['minX']:6.2f},{bb['maxX']:6.2f}] Y[{bb['minY']:5.2f},{bb['maxY']:5.2f}] Z[{bb['minZ']:6.2f},{bb['maxZ']:6.2f}]")
    return kept


# ---------------------------------------------------------------------------
# Build Clean Solid Beveled Grand Museum Shell Around Hero Silhouettes
# ---------------------------------------------------------------------------
def build_clean_grand_hall(hero_objs, mats):
    """
    Constructs laser-clean solid beveled architectural primitives matching the exact
    monumental scale of stairsR3, dome_v09 & pPipe1..7:
      - One continuous solid Ground Floor slab (y in [-0.40, 0.00])
      - 100% solid 360-degree 2nd-Floor Wraparound Mezzanine at ONE unified BALCONY_Y (~4.41 m)
      - Crisp solid beveled stone parapets + dark bronze top rails on every inner atrium edge
      - Smooth tapered classical Doric/Tuscan columns (Floor 1, Floor 2 & Apse Rotunda)
      - Solid 360-degree perimeter walls with recessed gallery bays, pilasters & bronze cornices
      - Monumental front arched bronze entrance portal + upper twilight lunette skylight
      - Lightweight 8-sided stone stair balusters + continuous barrel-vault shell + twilight sky dome
    """
    added = []
    unbaked = []
    columns_nav = []

    def by_path(substr):
        s = substr.lower()
        return [o for o in hero_objs if s in o.get("maya_path", "").lower()]

    # ---- Anchor measurements from kept Maya hero meshes ----
    stairs_objs = by_path("stairsr3")
    if stairs_objs:
        sbb = get_three_bbox(stairs_objs[0])
    else:
        sbb = {"minX": -5.58, "maxX": -1.24, "minY": 0.0, "maxY": 4.41, "minZ": -9.41, "maxZ": 1.64}

    balc_y     = sbb["maxY"]                              # ~4.41 m (exact top step of stairsR3!)
    stairs_cx  = 0.5 * (sbb["minX"] + sbb["maxX"])        # ~-3.41 m

    vault_objs = by_path("curved_cileing_small")
    if vault_objs:
        vbbs = [get_three_bbox(o) for o in vault_objs]
        vault_min_x = min(b["minX"] for b in vbbs)        # ~-14.50
        vault_max_x = max(b["maxX"] for b in vbbs)        # ~+14.50
        vault_min_y = min(b["minY"] for b in vbbs)        # ~12.98
        vault_max_y = max(b["maxY"] for b in vbbs)        # ~28.39
        vault_min_z = min(b["minZ"] for b in vbbs)        # ~-34.82
        vault_max_z = max(b["maxZ"] for b in vbbs)        # ~+11.58
    else:
        vault_min_x, vault_max_x = -14.5, 14.5
        vault_min_y, vault_max_y = 13.0, 28.4
        vault_min_z, vault_max_z = -34.8, 11.6

    # Clean architectural hall constants (100% cohesive & symmetric around central atrium)
    outer_wall_x   = 12.60               # Interior face of Left (-12.6) & Right (+12.6) walls
    wall_thick     = 0.70
    outer_shell_x  = max(abs(vault_min_x), abs(vault_max_x), 14.50)
    front_wall_z   = max(11.80, vault_max_z + 0.25)       # ~+11.83 m
    apse_arch_z    = -32.60                               # Rear wall transition framing dome_v09
    apse_back_z    = -43.50                               # Solid closure behind GeoDomeQuarter1
    upper_entab_y  = 13.10                                # Upper entablature where barrel vault springs
    total_h        = vault_max_y + 0.70                   # ~29.1 m

    # Unified 360-degree 2nd-floor balcony dimensions (exact flush BALCONY_Y = stair_top_y!)
    slab_t           = 0.45
    rail_h           = 1.05
    inner_min_x      = -7.00
    inner_max_x      =  6.50
    outer_min_x      = -outer_wall_x                      # -12.60
    outer_max_x      =  outer_wall_x                      # +12.60
    balc_min_z       = -32.00                             # Wings run all the way to the apse rotunda!
    balc_max_z       = front_wall_z - 0.35                # +11.48 m (flush to front wall)
    bridge_max_z     = sbb["minZ"] + 0.06                 # ~-9.35 m (flush with top tread of stairsR3!)
    bridge_min_z     = -15.00                             # Generous 5.65 m deep grand upper landing!
    front_bridge_min =  7.80                              # Generous 3.68 m deep front balcony bridge!

    # ---- 1. ONE CONTINUOUS SOLID GROUND FLOOR SLAB (y in [-0.40, 0.00]) ----
    floor_d = (front_wall_z + 0.80) - apse_back_z
    floor_cz = 0.5 * (apse_back_z + front_wall_z + 0.80)
    added.append(add_box(
        "Floor_SolidGrandSlab",
        (0.0, -0.20, floor_cz),
        (outer_shell_x * 2.0 + 1.0, 0.40, floor_d),
        mats["floor"], bevel=0.0, weighted=False
    ))
    # Crisp low colonnade curb strips grounding the Floor 1 columns
    for tag, cx in (("L", inner_min_x - 0.72), ("R", inner_max_x + 0.72)):
        added.append(add_box(
            f"Floor_ColonnadeCurb_{tag}",
            (cx, 0.03, 0.5 * (balc_min_z + balc_max_z)),
            (1.18, 0.06, balc_max_z - balc_min_z),
            mats["trim"], bevel=0.01
        ))

    # ---- 2. 100% SOLID 360-DEGREE 2ND-FLOOR WRAPAROUND MEZZANINE AT ONE UNIFIED BALCONY_Y ----
    slab_cy = balc_y - slab_t * 0.5
    # 2a. Left Balcony Wing (tx in [-12.9, -7.0], tz in [-32.0, +11.6])
    lf_w = inner_min_x - (outer_min_x - 0.30)
    added.append(add_box(
        "Balcony_LeftWingSlab",
        (0.5 * ((outer_min_x - 0.30) + inner_min_x), slab_cy, 0.5 * (balc_min_z + balc_max_z + 0.2)),
        (lf_w, slab_t, (balc_max_z + 0.2) - balc_min_z),
        mats["floor"], bevel=0.02
    ))
    # 2b. Right Balcony Wing (tx in [+6.5, +12.9], tz in [-32.0, +11.6])
    rt_w = (outer_max_x + 0.30) - inner_max_x
    added.append(add_box(
        "Balcony_RightWingSlab",
        (0.5 * (inner_max_x + (outer_max_x + 0.30)), slab_cy, 0.5 * (balc_min_z + balc_max_z + 0.2)),
        (rt_w, slab_t, (balc_max_z + 0.2) - balc_min_z),
        mats["floor"], bevel=0.02
    ))
    # 2c. Rear Grand Landing Bridge (flush with top step of stairsR3, spanning Left <-> Right wing!)
    br_w = (inner_max_x + 0.10) - (inner_min_x - 0.10)
    br_cx = 0.5 * (inner_min_x + inner_max_x)
    added.append(add_box(
        "Balcony_RearLandingBridge",
        (br_cx, slab_cy, 0.5 * (bridge_min_z + bridge_max_z)),
        (br_w, slab_t, bridge_max_z - bridge_min_z),
        mats["stairs"], bevel=0.02
    ))
    # 2d. Front Entrance Balcony Bridge (spanning Left <-> Right wing along front wall!)
    added.append(add_box(
        "Balcony_FrontBridge",
        (br_cx, slab_cy, 0.5 * (front_bridge_min + balc_max_z + 0.2)),
        (br_w, slab_t, (balc_max_z + 0.2) - front_bridge_min),
        mats["floor"], bevel=0.02
    ))

    # 2e. Architectural Stone Fascia Cornice wrapping all inner balcony soffit edges
    fascia_y = balc_y - slab_t + 0.12
    for tag, x_edge in (("L", inner_min_x - 0.08), ("R", inner_max_x + 0.08)):
        added.append(add_box(
            f"Balcony_Fascia_{tag}",
            (x_edge, fascia_y, 0.5 * (balc_min_z + balc_max_z)),
            (0.24, 0.28, balc_max_z - balc_min_z),
            mats["trim"], bevel=0.015
        ))
    added.append(add_box("Balcony_Fascia_Rear", (br_cx, fascia_y, bridge_min_z + 0.08), (br_w, 0.28, 0.24), mats["trim"], bevel=0.015))
    added.append(add_box("Balcony_Fascia_Mid",  (br_cx, fascia_y, bridge_max_z - 0.08), (br_w, 0.28, 0.24), mats["trim"], bevel=0.015))
    added.append(add_box("Balcony_Fascia_Frnt", (br_cx, fascia_y, front_bridge_min + 0.08), (br_w, 0.28, 0.24), mats["trim"], bevel=0.015))

    # 2f. Crisp Solid Beveled Stone Parapets (1.05 m) + Dark Bronze Top Rails along EVERY inner atrium edge
    def add_parapet_z(nm, px, z0, z1):
        if z1 - z0 < 0.30:
            return
        cz = 0.5 * (z0 + z1)
        dz = z1 - z0
        added.append(add_box(f"{nm}_Stone", (px, balc_y + rail_h * 0.5, cz), (0.28, rail_h, dz), mats["trim"], bevel=0.015))
        added.append(add_box(f"{nm}_Cap",   (px, balc_y + rail_h + 0.045, cz), (0.34, 0.09, dz + 0.04), mats["darkMetal"], bevel=0.01))

    def add_parapet_x(nm, pz, x0, x1):
        if x1 - x0 < 0.30:
            return
        cx = 0.5 * (x0 + x1)
        dx = x1 - x0
        added.append(add_box(f"{nm}_Stone", (cx, balc_y + rail_h * 0.5, pz), (dx, rail_h, 0.28), mats["trim"], bevel=0.015))
        added.append(add_box(f"{nm}_Cap",   (cx, balc_y + rail_h + 0.045, pz), (dx + 0.04, 0.09, 0.34), mats["darkMetal"], bevel=0.01))

    # Left & Right wing inner edges (open cleanly at Rear Bridge and Front Bridge junctions!)
    add_parapet_z("Parapet_Left_Apse",   inner_min_x - 0.14, balc_min_z, bridge_min_z)
    add_parapet_z("Parapet_Left_Atrium", inner_min_x - 0.14, bridge_max_z, front_bridge_min)
    add_parapet_z("Parapet_Right_Apse",  inner_max_x + 0.14, balc_min_z, bridge_min_z)
    add_parapet_z("Parapet_Right_Atrium",inner_max_x + 0.14, bridge_max_z, front_bridge_min)

    # Rear Landing Bridge: apse-facing rear edge split cleanly for sleek 3rd-Floor Upper Staircase!
    up_st_cx   = 2.00
    up_st_hw   = 1.10
    up_st_minx = up_st_cx - up_st_hw          # +0.90
    up_st_maxx = up_st_cx + up_st_hw          # +3.10
    add_parapet_x("Parapet_RearBridge_ApseL",  bridge_min_z + 0.14, inner_min_x, up_st_minx - 0.14)
    add_parapet_x("Parapet_RearBridge_ApseR",  bridge_min_z + 0.14, up_st_maxx + 0.14, inner_max_x)
    add_parapet_x("Parapet_RearBridge_StairL", bridge_max_z - 0.14, inner_min_x, sbb["minX"] - 0.18)
    add_parapet_x("Parapet_RearBridge_StairR", bridge_max_z - 0.14, sbb["maxX"] + 0.18, inner_max_x)

    # Front Entrance Bridge atrium overlook edge
    add_parapet_x("Parapet_FrontBridge", front_bridge_min + 0.14, inner_min_x, inner_max_x)

    # ---- 2g. SOLID STONE SOFFIT UNDER MAIN STAIRS (seals tiny Maya stairsR3 underside pinhole!) ----
    st_run  = sbb["maxZ"] - sbb["minZ"]
    st_rise = sbb["maxY"] - max(0.0, sbb["minY"])
    st_len  = math.hypot(st_run, st_rise)
    st_ang  = math.atan2(st_rise, st_run)
    bm_sof = bmesh.new()
    bmesh.ops.create_cube(bm_sof, size=1.0)
    bmesh.ops.scale(bm_sof, vec=((sbb["maxX"] - sbb["minX"]) - 0.12, st_len - 0.35, 0.24), verts=bm_sof.verts)
    # In Blender coords: +Y is Three.js -Z (uphill); rotateX(+st_ang) tilts +Y up toward +Z!
    bmesh.ops.rotate(bm_sof, matrix=Matrix.Rotation(st_ang, 3, "X"), verts=bm_sof.verts)
    sof_cx = 0.5 * (sbb["minX"] + sbb["maxX"])
    sof_cy = 0.5 * (max(0.0, sbb["minY"]) + sbb["maxY"]) - 0.28
    sof_cz = 0.5 * (sbb["minZ"] + sbb["maxZ"])
    bmesh.ops.translate(bm_sof, vec=to_bl(sof_cx, sof_cy, sof_cz), verts=bm_sof.verts)
    m_sof = bpy.data.meshes.new("MainStairs_SolidSoffit")
    bm_sof.to_mesh(m_sof)
    bm_sof.free()
    o_sof = bpy.data.objects.new("MainStairs_SolidSoffit", m_sof)
    assign_material(o_sof, mats["stairs"])
    bpy.context.scene.collection.objects.link(o_sof)
    normalize_uv_layers(o_sof, force_box_uv=True, meters_per_tile=4.0)
    added.append(o_sof)

    # ---- 2h. 3RD-FLOOR ROUND DOME OBSERVATORY & SLEEK UPPER STAIRCASE (~1,600 tris, 0 extra draw calls!) ----
    dome_y       = 10.60
    dome_cx      = 0.0
    dome_cz      = -33.40
    dome_r       = 5.60
    dome_slab_t  = 0.44
    dome_rail_h  = 0.96
    up_st_z0     = bridge_min_z + 0.05                    # -14.95 (flush with Rear Landing Bridge!)
    up_st_z1     = dome_cz + math.sqrt(dome_r * dome_r - up_st_cx * up_st_cx) + 0.02  # ~ -28.15
    up_st_run    = abs(up_st_z1 - up_st_z0)
    up_st_rise   = dome_y - balc_y
    up_st_len    = math.hypot(up_st_run, up_st_rise)
    up_st_ang    = math.atan2(up_st_rise, up_st_run)

    # Circular stone observatory deck + stepped dark-bronze outer rim + central compass inlay
    added.append(add_cylinder_vertical(
        "DomeFloor_MainDisc", dome_cx, dome_cz, dome_y - dome_slab_t, dome_y,
        dome_r - 0.14, dome_r, 28, mats["floor"], smooth=True
    ))
    added.append(add_cylinder_vertical(
        "DomeFloor_BronzeFascia", dome_cx, dome_cz, dome_y - dome_slab_t - 0.12, dome_y - dome_slab_t + 0.06,
        dome_r - 0.36, dome_r - 0.10, 28, mats["darkMetal"], smooth=True
    ))
    added.append(add_cylinder_vertical(
        "DomeFloor_CenterMedallion", dome_cx, dome_cz, dome_y, dome_y + 0.018,
        1.45, 1.42, 24, mats["trim"], smooth=True
    ))
    # Two slender classical support columns anchoring the observatory cleanly down to Floor 1
    for si, sx_p in enumerate((-3.40, 3.40)):
        sc_objs, sc_rec = add_classical_column(
            f"Col_DomeSupport_{si}", sx_p, dome_cz - 1.20, 0.0, dome_y - dome_slab_t - 0.08,
            0.28, mats["column"], mats["trim"]
        )
        added.extend(sc_objs)
        columns_nav.append(sc_rec)

    # Circular low stone parapet + bronze cap rail around Dome Deck (open at upper stair mouth!)
    n_seg = 28
    r_rail = dome_r - 0.16
    mouth_a0 = math.atan2(math.sqrt(max(0.1, dome_r * dome_r - up_st_maxx * up_st_maxx)), up_st_maxx) - 0.04
    mouth_a1 = math.atan2(math.sqrt(max(0.1, dome_r * dome_r - up_st_minx * up_st_minx)), up_st_minx) + 0.04
    for si in range(n_seg):
        a0 = (2.0 * math.pi * si) / n_seg
        a1 = (2.0 * math.pi * (si + 1)) / n_seg
        am = 0.5 * (a0 + a1)
        if mouth_a0 <= am <= mouth_a1:
            continue
        p0x, p0z = dome_cx + math.cos(a0) * r_rail, dome_cz + math.sin(a0) * r_rail
        p1x, p1z = dome_cx + math.cos(a1) * r_rail, dome_cz + math.sin(a1) * r_rail
        seg_len = math.hypot(p1x - p0x, p1z - p0z) + 0.04
        mx, mz = 0.5 * (p0x + p1x), 0.5 * (p0z + p1z)
        yaw_bl = math.atan2(-(p1z - p0z), p1x - p0x)
        for suffix, y_mid, h_box, t_box, mat_use in (
            ("Stone", dome_y + dome_rail_h * 0.5, dome_rail_h, 0.22, mats["trim"]),
            ("Cap",   dome_y + dome_rail_h + 0.04, 0.08, 0.28, mats["darkMetal"]),
        ):
            bm_p = bmesh.new()
            bmesh.ops.create_cube(bm_p, size=1.0)
            bmesh.ops.scale(bm_p, vec=(seg_len, t_box, h_box), verts=bm_p.verts)
            bmesh.ops.rotate(bm_p, matrix=Matrix.Rotation(yaw_bl, 3, "Z"), verts=bm_p.verts)
            bmesh.ops.translate(bm_p, vec=to_bl(mx, y_mid, mz), verts=bm_p.verts)
            mp = bpy.data.meshes.new(f"DomeParapet_{si:02d}_{suffix}")
            bm_p.to_mesh(mp)
            bm_p.free()
            op = bpy.data.objects.new(f"DomeParapet_{si:02d}_{suffix}", mp)
            assign_material(op, mat_use)
            bpy.context.scene.collection.objects.link(op)
            normalize_uv_layers(op, force_box_uv=True, meters_per_tile=3.5)
            added.append(op)

    # Flush curved-rim landing bridge plate so both sides of upper stair meet the circular disc cleanly
    added.append(add_box(
        "UpperStair_TopThreshold",
        (up_st_cx, dome_y - dome_slab_t * 0.5, up_st_z1 - 0.55),
        (up_st_hw * 2.0 + 0.08, dome_slab_t, 1.25),
        mats["stairs"], bevel=0.015
    ))

    # Sleek Upper Staircase: angled underside spine + 24 clean steps + slim bronze handrails & balusters
    bm_usp = bmesh.new()
    bmesh.ops.create_cube(bm_usp, size=1.0)
    bmesh.ops.scale(bm_usp, vec=(up_st_hw * 2.0, up_st_len + 0.25, 0.28), verts=bm_usp.verts)
    bmesh.ops.rotate(bm_usp, matrix=Matrix.Rotation(up_st_ang, 3, "X"), verts=bm_usp.verts)
    bmesh.ops.translate(bm_usp, vec=to_bl(up_st_cx, 0.5 * (balc_y + dome_y) - 0.16, 0.5 * (up_st_z0 + up_st_z1)), verts=bm_usp.verts)
    m_usp = bpy.data.meshes.new("UpperStair_Spine")
    bm_usp.to_mesh(m_usp)
    bm_usp.free()
    o_usp = bpy.data.objects.new("UpperStair_Spine", m_usp)
    assign_material(o_usp, mats["stairs"])
    bpy.context.scene.collection.objects.link(o_usp)
    normalize_uv_layers(o_usp, force_box_uv=True, meters_per_tile=4.0)
    added.append(o_usp)

    n_up_steps = 24
    step_d = up_st_run / n_up_steps
    step_h = up_st_rise / n_up_steps
    for k in range(n_up_steps):
        sz_k = up_st_z0 - (k + 0.5) * step_d
        sy_k = balc_y + (k + 1.0) * step_h
        added.append(add_box(
            f"UpperStair_Step_{k:02d}",
            (up_st_cx, sy_k - step_h * 0.55, sz_k),
            (up_st_hw * 2.0 - 0.04, step_h * 1.15, step_d + 0.06),
            mats["stairs"], bevel=0.0, weighted=False
        ))

    for side_tag, rx_off in (("L", -up_st_hw - 0.02), ("R", up_st_hw + 0.02)):
        rx = up_st_cx + rx_off
        for r_nm, y_off, h_b in (("TopRail", 0.96, 0.08), ("Stringer", 0.04, 0.18)):
            bm_r = bmesh.new()
            bmesh.ops.create_cube(bm_r, size=1.0)
            bmesh.ops.scale(bm_r, vec=(0.09, up_st_len + 0.20, h_b), verts=bm_r.verts)
            bmesh.ops.rotate(bm_r, matrix=Matrix.Rotation(up_st_ang, 3, "X"), verts=bm_r.verts)
            bmesh.ops.translate(bm_r, vec=to_bl(rx, 0.5 * (balc_y + dome_y) + y_off, 0.5 * (up_st_z0 + up_st_z1)), verts=bm_r.verts)
            mr = bpy.data.meshes.new(f"UpperStair_{r_nm}_{side_tag}")
            bm_r.to_mesh(mr)
            bm_r.free()
            or_obj = bpy.data.objects.new(f"UpperStair_{r_nm}_{side_tag}", mr)
            assign_material(or_obj, mats["darkMetal"])
            bpy.context.scene.collection.objects.link(or_obj)
            normalize_uv_layers(or_obj, force_box_uv=True, meters_per_tile=3.0)
            added.append(or_obj)
        for bi in range(12):
            bt = (bi + 0.5) / 12.0
            bz = up_st_z0 + (up_st_z1 - up_st_z0) * bt
            by = balc_y + up_st_rise * bt
            added.append(add_cylinder_vertical(
                f"UpperStair_Bal_{side_tag}_{bi:02d}", rx, bz, by + 0.04, by + 0.96,
                0.024, 0.024, 6, mats["darkMetal"], smooth=False
            ))

    # ---- 3. LIGHTWEIGHT 8-SIDED STONE BALUSTERS ALONG STAIRCASE HANDRAILS ----
    for side_tag, kw in (("LF", "balustrade_lf"), ("RT", "balustrade_rt")):
        top_rails = [o for o in by_path(kw) if "handrail_top" in o.get("maya_path", "").lower()]
        bot_rails = [o for o in by_path(kw) if "handrail_bottom" in o.get("maya_path", "").lower()]
        if top_rails and bot_rails:
            tb, bb = get_three_bbox(top_rails[0]), get_three_bbox(bot_rails[0])
            rail_x = 0.5 * (tb["cx"] + bb["cx"])
            z_start = min(tb["maxZ"], bb["maxZ"]) - 0.22
            z_end   = max(tb["minZ"], bb["minZ"]) + 0.22
            y_bot_0, y_bot_1 = bb["minY"] + 0.08, bb["maxY"] - 0.04
            y_top_0, y_top_1 = tb["minY"] + 0.04, tb["maxY"] - 0.08
        else:
            rail_x = (sbb["minX"] - 0.14) if side_tag == "LF" else (sbb["maxX"] + 0.14)
            z_start, z_end = sbb["maxZ"] - 0.22, sbb["minZ"] + 0.22
            y_bot_0, y_bot_1 = 0.16, balc_y + 0.06
            y_top_0, y_top_1 = 0.94, balc_y + 0.84

        n_bal = 20
        for i in range(n_bal):
            t = i / max(1, n_bal - 1)
            bz = z_start + (z_end - z_start) * t
            yb = y_bot_0 + (y_bot_1 - y_bot_0) * t
            yt = y_top_0 + (y_top_1 - y_top_0) * t
            if yt - yb < 0.20:
                yt = yb + 0.78
            added.append(add_cylinder_vertical(
                f"StairBaluster_{side_tag}_{i:02d}",
                rail_x, bz, yb, yt, 0.036, 0.030, 8, mats["trim"], smooth=True
            ))

    # ---- 4. CLEAN SMOOTH CLASSICAL COLUMNS (Floor 1, Floor 2 & Apse Rotunda — ZERO BROKEN INDENTS!) ----
    col_zs = (-30.0, -24.0, -18.0, -14.55, -9.80, -4.0, 2.0, 8.20)
    # Set column centerline 0.72 m behind the inner balcony edge so plinths sit 100% cleanly behind parapets!
    col_xs = (("L", inner_min_x - 0.72), ("R", inner_max_x + 0.72))

    for side_tag, cx in col_xs:
        for ci, cz in enumerate(col_zs):
            # Ground-floor column supporting the 2nd-floor balcony deck
            c1_objs, c1_rec = add_classical_column(
                f"Col_F1_{side_tag}_{ci:02d}", cx, cz, 0.0, balc_y - slab_t, 0.38, mats["column"], mats["trim"]
            )
            added.extend(c1_objs)
            columns_nav.append(c1_rec)

            # 2nd-floor monumental upper column supporting the upper entablature & barrel vault
            c2_objs, c2_rec = add_classical_column(
                f"Col_F2_{side_tag}_{ci:02d}", cx, cz, balc_y, upper_entab_y - 0.40, 0.40, mats["column"], mats["trim"]
            )
            added.extend(c2_objs)
            columns_nav.append(c2_rec)

    # 2 intermediate support columns beneath Rear Landing Bridge (wide 4.4 m walkable arches below!)
    for bi, bx in enumerate((-2.20, 2.20)):
        cb_objs, cb_rec = add_classical_column(
            f"Col_BridgeSupport_{bi}", bx, bridge_min_z + 0.45, 0.0, balc_y - slab_t, 0.38, mats["column"], mats["trim"]
        )
        added.extend(cb_objs)
        columns_nav.append(cb_rec)

    # Continuous Upper Entablature Beams crowning the Floor 2 colonnade
    for side_tag, cx in col_xs:
        added.append(add_box(
            f"UpperEntablature_{side_tag}",
            (cx, upper_entab_y, 0.5 * (balc_min_z + front_wall_z)),
            (1.15, 0.84, front_wall_z - balc_min_z),
            mats["trim"], bevel=0.02
        ))
        added.append(add_box(
            f"UpperEntablatureBronze_{side_tag}",
            (cx + (0.60 if side_tag == "L" else -0.60), upper_entab_y - 0.36, 0.5 * (balc_min_z + front_wall_z)),
            (0.08, 0.12, front_wall_z - balc_min_z),
            mats["darkMetal"], bevel=0.008
        ))

    # 6 Smooth Classical Rotunda Columns framing the Geodesic Apse Dome
    apse_center_z = -35.0
    apse_col_r = 7.65
    for ri in range(6):
        ang = math.radians(202.0 + ri * (136.0 / 5.0))
        rx = math.cos(ang) * apse_col_r
        rz = apse_center_z + math.sin(ang) * apse_col_r
        rc_objs, rc_rec = add_classical_column(
            f"Col_ApseRotunda_{ri:02d}", rx, rz, 0.0, 12.6, 0.44, mats["column"], mats["trim"]
        )
        added.extend(rc_objs)
        columns_nav.append(rc_rec)

    # ---- 5. SOLID 360-DEGREE PERIMETER WALLS WITH GALLERY BAYS & PILASTERS ----
    side_len = (front_wall_z + 0.4) - (apse_arch_z - 0.6)
    side_cz  = 0.5 * ((apse_arch_z - 0.6) + (front_wall_z + 0.4))
    side_h   = upper_entab_y + 1.0

    for side_tag, sgn in (("L", -1.0), ("R", 1.0)):
        wx = sgn * (outer_wall_x + wall_thick * 0.5)
        in_x = sgn * outer_wall_x
        added.append(add_box(f"PerimeterWall_{side_tag}", (wx, side_h * 0.5, side_cz),
                             (wall_thick, side_h, side_len), mats["wall"], bevel=0.015))
        # Upper wing ceiling closing above each 2nd-floor balcony back to the barrel-vault haunch
        wing_ceil_w = outer_shell_x - abs(inner_min_x if sgn < 0 else inner_max_x) + 1.2
        added.append(add_box(
            f"WingCeiling_{side_tag}",
            (sgn * (outer_wall_x - 1.6), upper_entab_y + 0.45, side_cz),
            (wing_ceil_w, 0.45, side_len),
            mats["ceiling"], bevel=0.01
        ))
        # Horizontal wall string-course cornice at 2nd-floor height & upper cornice
        added.append(add_box(
            f"WallCornice_Mid_{side_tag}",
            (in_x - sgn * 0.14, balc_y - 0.22, side_cz),
            (0.28, 0.34, side_len),
            mats["trim"], bevel=0.012
        ))
        added.append(add_box(
            f"WallCornice_Top_{side_tag}",
            (in_x - sgn * 0.22, upper_entab_y - 0.10, side_cz),
            (0.44, 0.52, side_len),
            mats["trim"], bevel=0.015
        ))
        # Crisp classical wall pilasters creating architectural gallery bays
        for pi, pz in enumerate(col_zs):
            added.append(add_box(
                f"WallPilaster_{side_tag}_{pi:02d}",
                (in_x - sgn * 0.22, side_h * 0.5, pz),
                (0.44, side_h - 0.4, 0.78),
                mats["trim"], bevel=0.015
            ))
        # Outer shell side skirt extending to barrel-vault spring radius (zero void leaks)
        added.append(add_box(
            f"OuterSkirtWall_{side_tag}",
            (sgn * (outer_shell_x + 0.25), side_h * 0.5, 0.5 * (apse_back_z + front_wall_z + 0.5)),
            (0.50, side_h + 1.5, (front_wall_z + 0.5) - apse_back_z),
            mats["wall"], bevel=0.0, weighted=False
        ))

    # ---- 6. REAR APSE TRANSITION WALLS & APSE BACK CLOSURE ----
    # Frame the lower colonnade wings cleanly up to upper_entab_y + 0.6 so dome_arc4 sweeps freely unobstructed above!
    for side_tag, x0, x1 in (("L", -outer_shell_x - 0.2, -7.25), ("R", 7.25, outer_shell_x + 0.2)):
        w = x1 - x0
        h_frame = upper_entab_y + 0.65
        added.append(add_box(
            f"RearApseFrame_{side_tag}",
            (0.5 * (x0 + x1), h_frame * 0.5, apse_arch_z - 0.60),
            (w, h_frame, 0.85),
            mats["wall"], bevel=0.015
        ))
    # Solid watertight rear apse enclosure behind dome_v09
    added.append(add_box(
        "RearApseClosure_Back",
        (0.0, total_h * 0.5, apse_back_z - 0.25),
        (outer_shell_x * 2.0 + 1.0, total_h + 1.0, 0.55),
        mats["wall"], bevel=0.0, weighted=False
    ))
    added.append(add_box(
        "RearApseClosure_TopCap",
        (0.0, total_h + 0.30, 0.5 * (apse_back_z + vault_min_z)),
        (outer_shell_x * 2.0 + 1.0, 0.45, (vault_min_z - apse_back_z) + 1.5),
        mats["ceiling"], bevel=0.0, weighted=False
    ))

    # ---- 7. MONUMENTAL FRONT ARCHED ENTRANCE WALL & TWILIGHT LUNETTE (tz = front_wall_z) ----
    portal_w = 4.60
    portal_r = portal_w * 0.5
    portal_spring_y = 3.80
    added.extend(add_arch_opening_wall(
        "FrontWall_Lower", front_wall_z, -outer_shell_x - 0.2, outer_shell_x + 0.2,
        0.0, upper_entab_y + 0.2, 0.72, stairs_cx, portal_w, portal_spring_y, portal_r, mats["wall"]
    ))
    # Recessed dark bronze museum double doors inside the front archway
    added.append(add_box(
        "FrontPortal_BronzeDoors",
        (stairs_cx, (portal_spring_y + portal_r) * 0.5, front_wall_z + 0.22),
        (portal_w + 0.24, portal_spring_y + portal_r + 0.16, 0.24),
        mats["darkMetal"], bevel=0.012
    ))
    added.append(add_box(
        "FrontPortal_CenterBar",
        (stairs_cx, portal_spring_y * 0.5, front_wall_z + 0.06),
        (0.14, portal_spring_y, 0.16),
        mats["darkMetal"], bevel=0.008
    ))
    # Classical front pilasters & cornices
    for pi, px in enumerate((-10.4, -7.2, stairs_cx - 2.9, stairs_cx + 2.9, 6.7, 10.4)):
        added.append(add_box(
            f"FrontWall_Pilaster_{pi}",
            (px, upper_entab_y * 0.5, front_wall_z - 0.44),
            (0.76, upper_entab_y, 0.36),
            mats["trim"], bevel=0.015
        ))
    added.append(add_box(
        "FrontWall_MainCornice",
        (0.0, upper_entab_y + 0.10, front_wall_z - 0.50),
        (outer_shell_x * 2.0, 0.68, 0.62),
        mats["trim"], bevel=0.02
    ))

    # Upper semicircular clerestory lunette skylight
    lunette_r = 6.60
    lunette_spring_y = 14.30
    added.append(add_box(
        "FrontWall_LunetteSill",
        (0.0, 13.80, front_wall_z),
        (outer_shell_x * 2.0 + 0.4, 1.04, 0.72),
        mats["wall"], bevel=0.015
    ))
    added.extend(add_arch_opening_wall(
        "FrontWall_UpperClerestory", front_wall_z, -outer_shell_x - 0.2, outer_shell_x + 0.2,
        lunette_spring_y, total_h, 0.72, 0.0, lunette_r * 2.0, lunette_spring_y, lunette_r, mats["wall"]
    ))
    added.append(add_box(
        "FrontLunette_Glass",
        (0.0, lunette_spring_y + lunette_r * 0.5, front_wall_z + 0.20),
        (lunette_r * 2.02, lunette_r + 0.10, 0.08),
        mats["domeGlass"], bevel=0.0, weighted=False
    ))
    for mi in range(1, 6):
        ang = math.pi * (mi / 6.0)
        mx_m = math.cos(ang) * lunette_r * 0.5
        my_m = lunette_spring_y + math.sin(ang) * lunette_r * 0.5
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(lunette_r, 0.12, 0.10), verts=bm.verts)
        bmesh.ops.rotate(bm, matrix=Matrix.Rotation(-ang, 3, "Y"), verts=bm.verts)
        bmesh.ops.translate(bm, vec=to_bl(mx_m, my_m, front_wall_z - 0.05), verts=bm.verts)
        msh = bpy.data.meshes.new(f"FrontLunette_Mullion_{mi}")
        bm.to_mesh(msh)
        bm.free()
        mo = bpy.data.objects.new(f"FrontLunette_Mullion_{mi}", msh)
        assign_material(mo, mats["darkMetal"])
        bpy.context.scene.collection.objects.link(mo)
        mo["role"] = f"FrontLunette_Mullion_{mi}"
        normalize_uv_layers(mo, force_box_uv=True, meters_per_tile=3.0)
        added.append(mo)

    # ---- 8. CONTINUOUS BARREL-VAULT CEILING SHELL & EXTERIOR TWILIGHT SKY DOME ----
    added.extend(add_barrel_vault_shell(
        "BarrelVault_Shell",
        z_min=vault_min_z - 0.60,
        z_max=front_wall_z + 0.35,
        spring_y=vault_min_y + 0.20,
        radius=outer_shell_x + 0.18,
        segs_arc=18,
        segs_z=12,
        mat_stone=mats["ceiling"],
        mat_glass=mats["domeGlass"],
    ))

    sky_dome = add_twilight_sky_dome(
        "SkyDome_Twilight",
        center_t=(0.0, 2.0, -14.0),
        radius=54.0,
        mat_glass=mats["domeGlass"],
    )
    unbaked.append(sky_dome)

    layout = {
        "stairs_bb": sbb,
        "stairs_cx": stairs_cx,
        "balc_y": balc_y,
        "nave": {
            "minX": round(-outer_wall_x, 3),
            "maxX": round(outer_wall_x, 3),
            "minZ": round(apse_arch_z + 0.45, 3),
            "maxZ": round(front_wall_z - 0.40, 3),
            "height": round(vault_max_y, 3),
        },
        "balcony": {
            "y": round(balc_y, 3),
            "innerMinX": round(inner_min_x, 3),
            "innerMaxX": round(inner_max_x, 3),
            "outerMinX": round(outer_min_x, 3),
            "outerMaxX": round(outer_max_x, 3),
            "minZ": round(balc_min_z, 3),
            "maxZ": round(balc_max_z, 3),
            "bridgeMinZ": round(bridge_min_z, 3),
            "bridgeMaxZ": round(bridge_max_z, 3),
            "frontBridgeMinZ": round(front_bridge_min, 3),
            "frontBridgeMaxZ": round(balc_max_z, 3),
        },
        "upperStairs": {
            "minX": round(up_st_minx, 3),
            "maxX": round(up_st_maxx, 3),
            "startZ": round(up_st_z0, 3),
            "endZ": round(up_st_z1, 3),
            "startY": round(balc_y, 3),
            "endY": round(dome_y, 3),
            "climbAxis": "-Z",
        },
        "domeDeck": {
            "cx": round(dome_cx, 3),
            "cz": round(dome_cz, 3),
            "radius": round(dome_r, 3),
            "y": round(dome_y, 3),
        },
        "columns": columns_nav,
    }

    bake_objs = hero_objs + added
    total_tris = sum(count_mesh_tris(o) for o in bake_objs + unbaked)
    print(f"[Hall] Built {len(added)} solid architectural primitives; total pre-join triangles = {total_tris:,}")
    return bake_objs, unbaked, layout


# ---------------------------------------------------------------------------
# Dramatic High-Contrast Chiaroscuro Night-Museum Lighting (Jon's Spec)
# ---------------------------------------------------------------------------
def build_lighting(layout):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("NightMuseumChiaroscuro")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.004, 0.007, 0.014, 1.0)
    bg.inputs["Strength"].default_value = 0.15

    def add_area(name, pos_t, target_t, col, energy, sx, sy, spread_deg=50.0):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.shape = "RECTANGLE"
        ld.size = sx
        ld.size_y = sy
        ld.color = col
        ld.energy = energy
        ld.spread = math.radians(spread_deg)
        lo = bpy.data.objects.new(name, ld)
        lo.location = to_bl(*pos_t)
        d = (to_bl(*target_t) - to_bl(*pos_t)).normalized()
        lo.rotation_euler = Vector((0, 0, -1)).rotation_difference(d).to_euler()
        scene.collection.objects.link(lo)
        return lo

    scx = layout["stairs_cx"]
    cool_moon = (0.28, 0.50, 1.00)
    warm_2700 = (1.00, 0.62, 0.28)

    # 1. Cool Sapphire Moonlit Apse Dome Key Shaft (narrow 38-deg beam raking diagonally across stairs & Floor 1)
    add_area("ApseDome_MoonShaft",  ( 1.6, 22.8, -36.8), (scx + 0.6, 0.5, -3.5), cool_moon, 9000.0, 8.0, 6.0, spread_deg=38.0)

    # 2. Two Subtle Cool High-Vault Moonlight Slits (faint cool rim on upper barrel-vault ribs)
    add_area("Vault_MoonSlit_Rear", ( 0.0, 26.2, -21.0), ( 0.0, 4.0, -18.0), cool_moon, 1400.0, 6.0, 2.6, spread_deg=50.0)
    add_area("Vault_MoonSlit_Mid",  ( 0.0, 26.2,   1.5), ( 0.0, 4.0,   2.0), cool_moon, 1400.0, 6.0, 2.6, spread_deg=50.0)

    # 3. Focused Warm 2700K Amber Pool on the Grand Staircase Landing (inviting golden beacon!)
    add_area("Stairs_LandingBeacon", (scx, 9.5, -10.5), (scx, layout["balc_y"], -11.4), warm_2700, 2600.0, 2.6, 2.6, spread_deg=50.0)

    # 4. Focused Warm 2700K Amber Pool near the Foot of the Stairs (sculpts hero character!)
    add_area("Stairs_FootHeroPool",  (scx, 8.0,   3.5), (scx, 0.0, 3.2), warm_2700, 1600.0, 2.2, 2.2, spread_deg=52.0)

    # 5. Four Localized Recessed Warm Wall-Bay Sconces (alternating warm pockets & deep stone shadows)
    add_area("WallSconce_L1", (-11.7, 3.2, -21.0), (-9.2, 0.4, -21.0), warm_2700, 650.0, 1.4, 1.0, spread_deg=65.0)
    add_area("WallSconce_L2", (-11.7, 3.2,  -1.0), (-9.2, 0.4,  -1.0), warm_2700, 650.0, 1.4, 1.0, spread_deg=65.0)
    add_area("WallSconce_R1", ( 11.7, 3.2, -21.0), ( 9.2, 0.4, -21.0), warm_2700, 650.0, 1.4, 1.0, spread_deg=65.0)
    add_area("WallSconce_R2", ( 11.7, 3.2,  -1.0), ( 9.2, 0.4,  -1.0), warm_2700, 650.0, 1.4, 1.0, spread_deg=65.0)

    # 6. Two Subtle Warm Apse-Drum Uplights grazing the rotunda columns below the cool blue dome
    add_area("ApseDrum_Uplight_L", (-4.4, 0.8, -39.2), (-5.8, 12.0, -40.2), warm_2700, 900.0, 1.6, 1.2, spread_deg=55.0)
    add_area("ApseDrum_Uplight_R", ( 4.4, 0.8, -39.2), ( 5.8, 12.0, -40.2), warm_2700, 900.0, 1.6, 1.2, spread_deg=55.0)

    # 7. Inviting Warm 2700K Beacon on the 3rd-Floor Round Dome Observatory Floor
    add_area("DomeObservatory_Beacon", (0.0, 16.5, -33.4), (0.0, 10.6, -33.4), warm_2700, 1800.0, 3.2, 3.2, spread_deg=58.0)


# ---------------------------------------------------------------------------
# Join Baked Meshes by Semantic Material (8 Meshes -> ~25s OptiX Bake & 8 Draw Calls)
# ---------------------------------------------------------------------------
def join_baked_by_material(bake_objs):
    mat_order = [
        "Gal_Floor",
        "Gal_Wall",
        "Gal_Trim",
        "Gal_Column",
        "Gal_Stairs",
        "Gal_Ceiling",
        "Gal_DomeGlass",
        "Gal_DarkMetal",
    ]
    groups = {}
    for obj in bake_objs:
        if obj.type != "MESH" or not obj.data or len(obj.data.polygons) == 0:
            continue
        mat = obj.data.materials[0] if obj.data.materials else None
        mat_name = mat.name if mat else "Gal_Wall"
        groups.setdefault(mat_name, []).append(obj)

    ordered_names = [n for n in mat_order if n in groups] + [
        n for n in sorted(groups.keys()) if n not in mat_order
    ]

    merged_objs = []
    before_count = sum(len(v) for v in groups.values())
    for mat_name in ordered_names:
        objs = groups[mat_name]
        primary_mat = objs[0].data.materials[0] if objs[0].data.materials else None

        # Ensure exact 1 UV layer ('UVMap' at index 0) & single material before join
        for obj in objs:
            obj.hide_viewport = False
            obj.hide_render = False
            mesh = obj.data
            if len(mesh.uv_layers) == 0:
                mesh.uv_layers.new(name="UVMap")
                apply_world_box_uv(mesh, "UVMap", meters_per_tile=4.0)
            else:
                mesh.uv_layers[0].name = "UVMap"
                while len(mesh.uv_layers) > 1:
                    mesh.uv_layers.remove(mesh.uv_layers[-1])
            mesh.uv_layers.active = mesh.uv_layers[0]
            mesh.uv_layers.active_index = 0
            if primary_mat is not None:
                mesh.materials.clear()
                mesh.materials.append(primary_mat)

        bpy.ops.object.select_all(action="DESELECT")
        for obj in objs:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()

        joined = bpy.context.view_layer.objects.active
        joined.name = f"Museum_{mat_name}"
        joined.data.name = f"Museum_{mat_name}"
        joined.matrix_world = Matrix.Identity(4)
        if primary_mat is not None:
            assign_material(joined, primary_mat)

        mesh = joined.data
        mesh.uv_layers[0].name = "UVMap"
        while len(mesh.uv_layers) > 1:
            mesh.uv_layers.remove(mesh.uv_layers[-1])
        uv_lm = mesh.uv_layers.new(name="UVMap_LM")
        mesh.uv_layers.active = uv_lm
        mesh.uv_layers.active_index = 1

        merged_objs.append(joined)
        print(f"  [Join] {joined.name:24s} <- {len(objs):3d} meshes ({count_mesh_tris(joined):6,d} tris)")

    print(f"[Join] Merged {before_count} baked meshes -> {len(merged_objs)} material-grouped meshes.")
    return merged_objs


# ---------------------------------------------------------------------------
# Cycles OptiX Config, UVMap_LM Pack, 8-Bounce Bake & OIDN Denoise
# ---------------------------------------------------------------------------
def configure_cycles():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    use_gpu = False
    for d in prefs.devices:
        if d.type == "OPTIX" and "NVIDIA" in d.name:
            d.use = True
            use_gpu = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if use_gpu else "CPU"
    scene.cycles.samples = BAKE_SAMPLES
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 6
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 8
    scene.cycles.sample_clamp_indirect = 8.0
    print(f"[Cycles] Device={scene.cycles.device}, OPTIX={use_gpu}, Samples={BAKE_SAMPLES}, Bounces=8")


def bake_and_denoise(bake_objs):
    scene = bpy.context.scene
    valid_objs = [o for o in bake_objs if o.type == "MESH" and len(o.data.polygons) > 0]

    bpy.ops.object.select_all(action="DESELECT")
    for obj in valid_objs:
        obj.hide_viewport = False
        obj.hide_render = False
        obj.data.uv_layers.active = obj.data.uv_layers["UVMap_LM"]
        obj.data.uv_layers.active_index = 1
        obj.select_set(True)

    bpy.context.view_layer.objects.active = valid_objs[0]
    print(f"[UV] Packing non-overlapping UVMap_LM across {len(valid_objs)} merged meshes ...")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0),
        island_margin=0.0025,
        area_weight=1.0,
        scale_to_bounds=False,
    )
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin=0.003)
    bpy.ops.object.mode_set(mode="OBJECT")

    lm_img = bpy.data.images.new(
        name="Lightmap_GI",
        width=LM_SIZE,
        height=LM_SIZE,
        alpha=False,
        float_buffer=True,
    )
    lm_img.colorspace_settings.name = "Linear Rec.709"

    used_mats = {slot.material for obj in valid_objs for slot in obj.material_slots if slot.material}
    temp_nodes = []
    for mat in used_mats:
        nt = mat.node_tree
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = lm_img
        nt.nodes.active = node
        temp_nodes.append((nt, node))

    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 8
    scene.render.bake.use_clear = True

    print(f"[Cycles] Baking {LM_SIZE}x{LM_SIZE} {BAKE_SAMPLES}-SPP 8-bounce OptiX GI lightmap ...")
    bpy.ops.object.bake(type="DIFFUSE")
    for nt, node in temp_nodes:
        nt.nodes.remove(node)

    # Save temporary 32-bit EXR and denoise via Blender Compositor OpenImageDenoise (OIDN)
    lm_img.filepath_raw = LM_RAW
    lm_img.file_format = "OPEN_EXR"
    lm_img.save()

    scene.use_nodes = True
    ct = scene.node_tree
    ct.nodes.clear()
    n_in  = ct.nodes.new("CompositorNodeImage")
    n_in.image = lm_img
    n_den = ct.nodes.new("CompositorNodeDenoise")
    n_den.prefilter = "ACCURATE"
    n_out = ct.nodes.new("CompositorNodeOutputFile")
    n_out.base_path = OUT_DIR
    n_out.format.file_format = "OPEN_EXR"
    n_out.format.color_depth = "32"
    n_out.file_slots[0].path = "lm_denoised_"
    ct.links.new(n_in.outputs["Image"], n_den.inputs["Image"])
    ct.links.new(n_den.outputs["Image"], n_out.inputs[0])

    scene.render.resolution_x = LM_SIZE
    scene.render.resolution_y = LM_SIZE
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 1
    scene.frame_set(1)

    cam_d = bpy.data.cameras.new("CompCam")
    cam_o = bpy.data.objects.new("CompCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    bpy.ops.render.render(write_still=False)

    den_path = os.path.join(OUT_DIR, "lm_denoised_0001.exr")
    den_img = bpy.data.images.load(den_path)
    px = np.array(den_img.pixels[:], dtype=np.float32).reshape((LM_SIZE, LM_SIZE, 4))
    lin = np.clip(px[:, :, :3] / LM_HDR_SCALE, 0.0, 1.0)
    srgb = np.where(
        lin <= 0.0031308,
        lin * 12.92,
        1.055 * np.power(np.maximum(lin, 1e-8), 1.0 / 2.4) - 0.055,
    )
    out_px = np.ones((LM_SIZE, LM_SIZE, 4), dtype=np.float32)
    out_px[:, :, :3] = np.clip(srgb, 0.0, 1.0)

    out_img = bpy.data.images.new(
        name="Lightmap_GI_Save",
        width=LM_SIZE,
        height=LM_SIZE,
        alpha=False,
        float_buffer=False,
    )
    out_img.pixels.foreach_set(out_px.ravel())
    out_img.filepath_raw = LM_PATH
    out_img.file_format = "PNG"
    out_img.save()
    print(f"[OIDN] Saved denoised HDR-scaled lightmap -> {LM_PATH} (mean={float(lin.mean()):.4f}, max={float(lin.max()):.4f})")

    bpy.data.images.remove(den_img)
    bpy.data.images.remove(lm_img)
    bpy.data.images.remove(out_img)
    bpy.data.objects.remove(cam_o, do_unlink=True)
    bpy.data.cameras.remove(cam_d)
    for tmp_f in (LM_RAW, den_path):
        try:
            if os.path.exists(tmp_f):
                os.remove(tmp_f)
        except OSError as exc:
            print(f"[WARN] Could not remove temp file {tmp_f}: {exc}")

    # Restore UVMap active (TEXCOORD_0 = UVMap, TEXCOORD_1 = UVMap_LM)
    for obj in valid_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]
        obj.data.uv_layers.active_index = 0
    scene.use_nodes = False


# ---------------------------------------------------------------------------
# Navigation Metadata (museum_nav.json), GLB Export & Hero Preview Render
# ---------------------------------------------------------------------------
def write_museum_nav(export_objs, layout, total_tris):
    sbb = layout["stairs_bb"]
    scx = layout["stairs_cx"]
    nave = layout["nave"]

    hero_stop_z  = round(sbb["maxZ"] + 0.90, 3)
    hero_start_z = round(min(nave["maxZ"] - 2.4, sbb["maxZ"] + 4.80), 3)

    # Monumental wide camera inside the open grand atrium framing hero, stairs, both 2nd-floor balconies & glowing apse dome
    hero_cam_pos    = [round(scx + 3.0, 3), 2.35, round(min(7.30, hero_start_z + 1.0), 3)]
    hero_cam_target = [round(scx + 1.8, 3), 5.20, -18.0]

    nav_data = {
        "version": "2.0",
        "coordinateSystem": "threejs_yup_meters",
        "mayaToThreeTransform": {
            "mayaCenterX": MAYA_CX,
            "mayaCenterZ": MAYA_CZ,
            "rotYDeg": -90.0,
            "formula": "tx = -(mz + 2.86), ty = my, tz = mx - 2.0",
        },
        "nave": nave,
        "stairs": {
            "minX": round(sbb["minX"], 3),
            "maxX": round(sbb["maxX"], 3),
            "startZ": round(sbb["maxZ"], 3),
            "endZ": round(sbb["minZ"], 3),
            "startY": round(max(0.0, sbb["minY"]), 3),
            "endY": round(sbb["maxY"], 3),
            "climbAxis": "-Z",
        },
        "balcony": layout["balcony"],
        "upperStairs": layout["upperStairs"],
        "domeDeck": layout["domeDeck"],
        "columns": layout["columns"],
        "heroSpawn": {
            "startX": round(scx, 3),
            "startY": 0.0,
            "startZ": hero_start_z,
            "stopX": round(scx, 3),
            "stopY": 0.0,
            "stopZ": hero_stop_z,
        },
        "heroCam": {
            "pos": hero_cam_pos,
            "target": hero_cam_target,
        },
        "stats": {
            "exportedMeshes": len(export_objs),
            "exportedTriangles": int(total_tris),
            "lightmapSize": LM_SIZE,
            "lightmapHdrScale": LM_HDR_SCALE,
        },
    }

    with open(NAV_PATH, "w", encoding="utf-8") as fh:
        json.dump(nav_data, fh, indent=2)
    print(f"[Nav] Saved museum navigation metadata -> {NAV_PATH} ({len(nav_data['columns'])} columns)")
    return nav_data


def export_glb(export_objs):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in export_objs:
        obj.hide_viewport = False
        obj.hide_render = False
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_PATH,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_apply=True,
    )
    print(f"[glTF] Exported -> {GLB_PATH} ({os.path.getsize(GLB_PATH):,} bytes)")


def render_preview(nav_data):
    scene = bpy.context.scene
    cam_d = bpy.data.cameras.new("HeroPreviewCam")
    cam_d.lens = 22.0
    cam_d.sensor_width = 36.0
    cam_d.clip_start = 0.1
    cam_d.clip_end = 250.0
    cam_o = bpy.data.objects.new("HeroPreviewCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o

    pos = nav_data["heroCam"]["pos"]
    tgt = nav_data["heroCam"]["target"]
    cam_o.location = to_bl(*pos)
    cam_o.rotation_euler = (to_bl(*tgt) - cam_o.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.cycles.samples = PREV_SAMPLES
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Punchy"
    scene.render.filepath = PREV_PNG
    scene.render.image_settings.file_format = "PNG"

    print(f"[Cycles] Rendering 1280x720 hero preview ({PREV_SAMPLES} SPP) -> {PREV_PNG} ...")
    bpy.ops.render.render(write_still=True)
    print(f"[Cycles] Preview saved -> {PREV_PNG}")


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------
def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(REV_DIR, exist_ok=True)

    clear_scene()
    mats = build_materials()

    hero_objs = import_clean_maya_heroes(mats)
    bake_objs, unbaked_objs, layout = build_clean_grand_hall(hero_objs, mats)

    # Join all baked meshes into 8 clean Museum_<MatName> meshes BEFORE UV packing & Cycles bake!
    bake_objs = join_baked_by_material(bake_objs)
    export_objs = bake_objs + unbaked_objs
    total_tris = sum(count_mesh_tris(o) for o in export_objs)
    print(f"[Total] Final merged scene: {len(export_objs)} meshes, {total_tris:,} tris (budget < {MAX_TRIS:,})")

    nav_data = write_museum_nav(export_objs, layout, total_tris)
    build_lighting(layout)
    configure_cycles()

    bake_and_denoise(bake_objs)
    export_glb(export_objs)
    render_preview(nav_data)
    print("[Done] Grand Museum v2 rebuild, GI bake, GLB export, nav JSON & hero preview complete.")


if __name__ == "__main__":
    main()
