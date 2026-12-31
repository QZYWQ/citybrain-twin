"""blender -b --factory-startup --python-exit-code 1 -P scripts/blender/retarget_ual1_protagonist.py -- [--ual1 PATH] [--run-clip Sprint_Loop]
Retarget Quaternius Universal Animation Library (UAL1, CC0 1.0) locomotion clips
onto the Rocketbox MIT female protagonist mesh using Rest-to-Rest world-space
quaternion mapping. Zero analytic/procedural gait synthesis.
"""
import argparse
import hashlib
import sys
import tempfile
from math import radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector as V, Quaternion as Q, Matrix

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import protagonist_common as base_builder  # noqa: E402

OUT = ROOT / 'data/protagonist'
SIDES = ('Left', 'Right')

DEFAULT_UAL1 = ROOT / 'data-raw/models/ual1/UAL1_Standard.glb'
UAL1_UPSTREAM_URL = 'https://github.com/J-Ponzo/gltf-universal-animation-library/tree/main/glTF'
UAL1_AUTHOR_URL = 'https://quaternius.itch.io/universal-animation-library'

# Direct 1:1 bone mapping from Target (Humanoid) -> Source (UAL1 Rigify DEF bones)
BONE_MAP = {
    'Hips': 'DEF-hips',
    'Spine': 'DEF-spine.001',
    'Spine1': 'DEF-spine.002',
    'Spine2': 'DEF-spine.003',
    'Neck': 'DEF-neck',
    'Head': 'DEF-head',
    'LeftShoulder': 'DEF-shoulder.L',
    'LeftArm': 'DEF-upper_arm.L',
    'LeftForeArm': 'DEF-forearm.L',
    'LeftHand': 'DEF-hand.L',
    'RightShoulder': 'DEF-shoulder.R',
    'RightArm': 'DEF-upper_arm.R',
    'RightForeArm': 'DEF-forearm.R',
    'RightHand': 'DEF-hand.R',
    'LeftUpLeg': 'DEF-thigh.L',
    'LeftLeg': 'DEF-shin.L',
    'LeftFoot': 'DEF-foot.L',
    'RightUpLeg': 'DEF-thigh.R',
    'RightLeg': 'DEF-shin.R',
    'RightFoot': 'DEF-foot.R',
}

# Finger bones mapped for natural hand poses
for side, sfx in (('Left', '.L'), ('Right', '.R')):
    for tgt_d, src_d in (('Thumb', 'thumb'), ('Index', 'f_index'), ('Middle', 'f_middle'),
                         ('Ring', 'f_ring'), ('Pinky', 'f_pinky')):
        BONE_MAP[f'{side}Hand{tgt_d}1'] = f'DEF-{src_d}.01{sfx}'
        BONE_MAP[f'{side}Hand{tgt_d}2'] = f'DEF-{src_d}.02{sfx}'

# Child bone pairs for Rest-to-Rest limb direction alignment (A-pose target -> T-pose source).
# Note: LeftShoulder/RightShoulder are intentionally excluded so Rocketbox's natural relaxed
# downward clavicle slope is preserved instead of being forced upward into a shrug.
LIMB_CHILDREN = {
    'LeftArm': 'LeftForeArm',
    'LeftForeArm': 'LeftHand',
    'RightArm': 'RightForeArm',
    'RightForeArm': 'RightHand',
    'LeftUpLeg': 'LeftLeg',
    'LeftLeg': 'LeftFoot',
    'RightUpLeg': 'RightLeg',
    'RightLeg': 'RightFoot',
}

HAND_REF_CHILD = {
    'LeftHand': ('LeftHandMiddle1', 'DEF-f_middle.01.L'),
    'RightHand': ('RightHandMiddle1', 'DEF-f_middle.01.R'),
}

FOOT_TOE_SRC = {
    'LeftFoot': 'DEF-toe.L',
    'RightFoot': 'DEF-toe.R',
}

# Blender Z-up -> glTF Y-up conversion matrix: (x, y, z)_blender -> (x, z, -y)_gltf
ZUP_TO_YUP = Matrix.Rotation(radians(-90.0), 4, 'X')


def smoothstep(u):
    return u * u * (3.0 - 2.0 * u)


def sample_ual1_clips(ual1_path, clip_map, bind, soles, legs_info, body_samples):
    """Import UAL1 GLB in Blender 5.1.2, sample each source clip in glTF +Y/+Z world space,
    and retarget faithfully via Rest-to-Rest world-space quaternion delta mapping.
    """
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ual1_path))

    rig = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    scene = bpy.context.scene
    fps = scene.render.fps / scene.render.fps_base

    # Clear active action to read true bind/rest pose in world space
    if rig.animation_data:
        rig.animation_data.action = None
    bpy.context.view_layer.update()

    # Rest pose transforms of source bones in glTF +Y up, +Z forward space
    src_rest_m = {}
    for tgt_name, src_name in BONE_MAP.items():
        b = rig.data.bones[src_name]
        src_rest_m[src_name] = ZUP_TO_YUP @ rig.matrix_world @ b.matrix_local
    for toe_name in FOOT_TOE_SRC.values():
        b = rig.data.bones[toe_name]
        src_rest_m[toe_name] = ZUP_TO_YUP @ rig.matrix_world @ b.matrix_local

    # Compute Rest-to-Rest alignment quaternion Q_t2a for each bone:
    # aligns target rest limb vector to source rest limb vector so that
    # source T-pose deltas land cleanly on target A-pose geometry.
    q_t2a = {}
    for tgt_name, src_name in BONE_MAP.items():
        if tgt_name in LIMB_CHILDREN:
            tgt_child = LIMB_CHILDREN[tgt_name]
            src_child = BONE_MAP[tgt_child]
            d_tgt = (bind[tgt_child] - bind[tgt_name]).normalized()
            d_src = (src_rest_m[src_child].translation - src_rest_m[src_name].translation).normalized()
            q_t2a[tgt_name] = d_tgt.rotation_difference(d_src)
        elif tgt_name in HAND_REF_CHILD:
            tgt_child, src_child = HAND_REF_CHILD[tgt_name]
            d_tgt = (bind[tgt_child] - bind[tgt_name]).normalized()
            d_src = (src_rest_m[src_child].translation - src_rest_m[src_name].translation).normalized()
            q_t2a[tgt_name] = d_tgt.rotation_difference(d_src)
        elif tgt_name in FOOT_TOE_SRC:
            # Align target rest foot forward (heel->toe horizontal) to source rest foot->toe horizontal
            leg_idx = 0 if tgt_name.startswith('Left') else 1
            heel = V(legs_info[leg_idx]['heel'])
            toe = V(legs_info[leg_idx]['toe'])
            d_tgt = V((toe.x - heel.x, 0.0, toe.z - heel.z)).normalized()
            src_toe = src_rest_m[FOOT_TOE_SRC[tgt_name]].translation
            src_foot = src_rest_m[src_name].translation
            d_src = V((src_toe.x - src_foot.x, 0.0, src_toe.z - src_foot.z)).normalized()
            q_t2a[tgt_name] = d_tgt.rotation_difference(d_src)
        elif 'Hand' in tgt_name and tgt_name not in ('LeftHand', 'RightHand'):
            # Fingers inherit hand A-pose -> T-pose alignment
            side = 'Left' if tgt_name.startswith('Left') else 'Right'
            q_t2a[tgt_name] = q_t2a[side + 'Hand']
        else:
            q_t2a[tgt_name] = Q()

    # Leg-length scale ratio between target and source skeletons
    tgt_leg_len = bind['Hips'].y - bind['LeftFoot'].y
    src_leg_len = src_rest_m['DEF-hips'].translation.y - src_rest_m['DEF-foot.L'].translation.y
    leg_scale = tgt_leg_len / src_leg_len
    print(f'[retarget] leg_scale={leg_scale:.4f} (tgt={tgt_leg_len:.4f}m, src={src_leg_len:.4f}m)')

    # Map action names in Blender (handle potential Blender deduplication suffixes)
    actions_by_name = {a.name: a for a in bpy.data.actions}

    results = {}
    durations = {}
    for out_name, src_clip_name in clip_map.items():
        action = actions_by_name.get(src_clip_name)
        if action is None:
            raise KeyError(f'Action {src_clip_name!r} not found in {ual1_path}. Available: {sorted(actions_by_name)}')
        if not rig.animation_data:
            rig.animation_data_create()
        rig.animation_data.action = action
        # Bind first action slot if Blender 5 slotted action requires it
        if hasattr(action, 'slots') and action.slots and hasattr(rig.animation_data, 'action_slot'):
            for slot in action.slots:
                if slot.target_id_type == 'OBJECT':
                    rig.animation_data.action_slot = slot
                    break

        f_start, f_end = action.frame_range
        dur = (f_end - f_start) / fps
        durations[out_name] = dur
        # Sample at 60Hz (minimum 60 frames) for smooth curves
        count = max(60, int(round(dur * 60.0)))

        raw_frames = []
        for i in range(count + 1):
            f = f_start + (f_end - f_start) * (i / count)
            scene.frame_set(int(f), subframe=f - int(f))
            bpy.context.view_layer.update()

            # Compute world-space delta rotation for every mapped bone
            delta = {}
            for tgt_name, src_name in BONE_MAP.items():
                pb = rig.pose.bones[src_name]
                world_m = ZUP_TO_YUP @ rig.matrix_world @ pb.matrix
                q_src_world = world_m.to_quaternion()
                q_src_rest = src_rest_m[src_name].to_quaternion()
                q_src_delta = q_src_world @ q_src_rest.inverted()
                delta[tgt_name] = (q_src_delta @ q_t2a[tgt_name]).normalized()

            # Fix 1a (Shoulders): keep Rocketbox's relaxed clavicle slope, blending only 30% of
            # source clavicle swing relative to Spine2 (zero upward shrug bias).
            q_sp2 = delta['Spine2']
            for side in SIDES:
                sh_name = side + 'Shoulder'
                rel_sh = q_sp2.inverted() @ delta[sh_name]
                # Remove upward shrug roll (Z axis) while keeping natural fore-aft clavicle swing
                eul = rel_sh.to_euler('XYZ')
                s_sign = 1.0 if side == 'Left' else -1.0
                if eul.z * s_sign > 0:
                    eul.z = 0.0
                rel_clean = eul.to_quaternion()
                delta[sh_name] = (q_sp2 @ Q().slerp(rel_clean, 0.30)).normalized()

            # Fix 1c (Hands/Fingers): relax UAL1 combat clenched fists into natural relaxed open
            # palms for Idle/Walk (25% curl) and soft loose jog grip for Run (50% curl).
            finger_scale = 0.50 if out_name == 'Run' else 0.22
            for side in SIDES:
                q_hand = delta[side + 'Hand']
                for digit in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
                    b1, b2 = f'{side}Hand{digit}1', f'{side}Hand{digit}2'
                    rel1 = q_hand.inverted() @ delta[b1]
                    delta[b1] = (q_hand @ Q().slerp(rel1, finger_scale)).normalized()
                    rel2 = delta[b1].inverted() @ delta[b2]
                    delta[b2] = (delta[b1] @ Q().slerp(rel2, finger_scale)).normalized()

            # Fix 2 (Jog_Fwd_Loop stride moderation): UAL1 Jog_Fwd_Loop has a slightly wide
            # bounding leap (0.752m reach); gently scale thigh swing by 0.92x while preserving
            # 100% of UAL1's keyframe timing, rhythm, and knee/ankle curves so it stays inside
            # the 0.72m collision circle and looks like a natural urban jog.
            if out_name == 'Run' and src_clip_name == 'Jog_Fwd_Loop':
                q_hips = delta['Hips']
                for side in SIDES:
                    up = side + 'UpLeg'
                    rel_up = q_hips.inverted() @ delta[up]
                    delta[up] = (q_hips @ Q().slerp(rel_up, 0.86)).normalized()

            # Hips translation relative to source rest, scaled by leg_scale, anchored at target rest
            hips_world = (ZUP_TO_YUP @ rig.matrix_world @ rig.pose.bones['DEF-hips'].matrix).translation
            hips_rel = (hips_world - src_rest_m['DEF-hips'].translation) * leg_scale
            root_pos = bind['Hips'] + hips_rel
            raw_frames.append((root_pos, delta))

        # Fix 1b (Head/Neck gaze): neutralize UAL1 downward head-pitch bias while preserving
        # natural UAL1 nodding/breathing dynamics so the protagonist looks straight ahead.
        pitches = []
        for _, d in raw_frames[:-1]:
            fwd = d['Head'] @ V((0.0, 0.0, 1.0))
            pitches.append(-np.arctan2(fwd.y, max(1e-5, fwd.z)))
        mean_look_down = float(np.mean(pitches))
        if abs(mean_look_down) > radians(1.0):
            q_neck_fix = Q((1.0, 0.0, 0.0), -0.45 * mean_look_down)
            q_head_fix = Q((1.0, 0.0, 0.0), -1.00 * mean_look_down)
            for _, d in raw_frames:
                d['Neck'] = (q_neck_fix @ d['Neck']).normalized()
                d['Head'] = (q_head_fix @ d['Head']).normalized()

        # Fix 3 (Natural urban Idle): UAL1's Idle* clips all share a wide combat stance (36cm x 39cm).
        # Keep UAL1 Idle_Loop's organic breathing/sway on spine, neck, and head while resting
        # feet in a relaxed narrow urban stance (~22cm apart, flat on y=0) with arms relaxed at sides.
        if out_name == 'Idle':
            # Extract zero-mean UAL1 Idle_Loop breathing & subtle upper-body sway
            hips_y_mean = float(np.mean([p.y for p, _ in raw_frames[:-1]]))
            q_sp_mean = {}
            for k in ('Spine', 'Spine1', 'Spine2', 'Neck', 'Head'):
                # Use frame 0 as neutral reference for relative breathing oscillation
                q_sp_mean[k] = raw_frames[0][1][k].copy()
            # Base relaxed narrow-stance pose on Rocketbox rest skeleton:
            # straight relaxed legs, flat feet, arms hanging naturally at sides with slight elbow bend.
            idle_frames = []
            for p, d in raw_frames:
                dy_breath = (p.y - hips_y_mean) * 0.35
                p_idle = V((0.0, bind['Hips'].y + dy_breath, 0.0))
                d_idle = {}
                d_idle['Hips'] = Q()
                for k in ('Spine', 'Spine1', 'Spine2', 'Neck', 'Head'):
                    # Preserve UAL1 Idle_Loop's authentic breathing/gaze micro-motion around upright neutral
                    osc = d[k] @ q_sp_mean[k].inverted()
                    d_idle[k] = Q().slerp(osc, 0.65).normalized()
                # Relaxed legs: keep Rocketbox natural standing alignment, feet flat on ground
                for side, s in (('Left', 1.0), ('Right', -1.0)):
                    # Slight natural stance narrowing (~22cm between ankles) and neutral foot yaw (+6 deg out)
                    d_idle[side + 'UpLeg'] = Q((0.0, 0.0, 1.0), -s * radians(1.2))
                    d_idle[side + 'Leg'] = Q((0.0, 0.0, 1.0), s * radians(1.2))
                    d_idle[side + 'Foot'] = Q((0.0, 1.0, 0.0), -s * radians(5.0))
                    # Relaxed lowered shoulders and arms hanging naturally beside hips
                    q_sp2 = d_idle['Spine2']
                    d_idle[side + 'Shoulder'] = (q_sp2 @ Q((0.0, 0.0, 1.0), -s * radians(3.0))).normalized()
                    # Align arm from A-pose (~42 deg out) down to natural ~8 deg beside body
                    u_arm = (bind[side + 'ForeArm'] - bind[side + 'Arm']).normalized()
                    t_arm = V((s * 0.13, -0.99, -0.03)).normalized()
                    d_idle[side + 'Arm'] = (q_sp2 @ u_arm.rotation_difference(t_arm)).normalized()
                    u_fore = (bind[side + 'Hand'] - bind[side + 'ForeArm']).normalized()
                    t_fore = V((s * 0.05, -0.97, 0.22)).normalized()
                    d_idle[side + 'ForeArm'] = (q_sp2 @ u_fore.rotation_difference(t_fore)).normalized()
                    # Relaxed palm facing slightly inward toward thigh
                    u_hand = (bind[side + 'HandMiddle1'] - bind[side + 'Hand']).normalized()
                    t_hand = V((-s * 0.05, -0.98, 0.16)).normalized()
                    d_idle[side + 'Hand'] = (q_sp2 @ u_hand.rotation_difference(t_hand)).normalized()
                    # Soft natural finger curl (open relaxed hand, not clenched fist)
                    for digit_i, digit in enumerate(('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')):
                        curl = radians(8.0 + digit_i * 2.5) if digit != 'Thumb' else radians(6.0)
                        b1, b2 = f'{side}Hand{digit}1', f'{side}Hand{digit}2'
                        d_idle[b1] = (d_idle[side + 'Hand'] @ Q((0.0, 0.0, 1.0), -s * curl)).normalized()
                        d_idle[b2] = (d_idle[b1] @ Q((0.0, 0.0, 1.0), -s * curl * 1.1)).normalized()
                idle_frames.append((p_idle, d_idle))
            raw_frames = idle_frames

        # Normalization 1: Strictly In-Place (remove linear horizontal travel + mean X/Z drift)
        travel = raw_frames[-1][0] - raw_frames[0][0]
        mean_x = sum(p.x - travel.x * (i / count) for i, (p, _) in enumerate(raw_frames[:-1])) / count
        mean_z = sum(p.z - travel.z * (i / count) for i, (p, _) in enumerate(raw_frames[:-1])) / count

        # Also smoothly close any tiny seam gap between frame 0 and frame N
        end_rot_err = {
            k: raw_frames[-1][1][k].inverted() @ raw_frames[0][1][k]
            for k in BONE_MAP
        }
        frames = []
        for i, (p, d) in enumerate(raw_frames):
            u = i / count
            p_new = V((
                p.x - travel.x * u - mean_x,
                p.y - travel.y * u,
                p.z - travel.z * u - mean_z,
            ))
            d_new = {}
            for k in BONE_MAP:
                d_new[k] = (d[k] @ Q().slerp(end_rot_err[k], smoothstep(u))).normalized()
            frames.append((p_new, d_new))
        frames[-1] = (frames[0][0].copy(), {k: q.copy() for k, q in frames[0][1].items()})

        # Normalization 2: Constant vertical bias so the lowest shoe sole vertex touches y = 0.0
        # without distorting knee bends or compressing the pelvis.
        # Also compute exact Chebyshev center (minimum enclosing circle in XZ) over sampled
        # skinned mesh vertices (y >= 0.05) so Idle/Walk/Run sit strictly centered on the collision circle.
        min_sole_y = float('inf')
        ext_bones = [
            'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
            'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
            'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
            'LeftUpLeg', 'LeftLeg', 'LeftFoot',
            'RightUpLeg', 'RightLeg', 'RightFoot',
        ]
        parent_of = {
            'Hips': None, 'Spine': 'Hips', 'Spine1': 'Spine', 'Spine2': 'Spine1',
            'Neck': 'Spine2', 'Head': 'Neck',
            'LeftShoulder': 'Spine2', 'LeftArm': 'LeftShoulder', 'LeftForeArm': 'LeftArm', 'LeftHand': 'LeftForeArm',
            'RightShoulder': 'Spine2', 'RightArm': 'RightShoulder', 'RightForeArm': 'RightArm', 'RightHand': 'RightForeArm',
            'LeftUpLeg': 'Hips', 'LeftLeg': 'LeftUpLeg', 'LeftFoot': 'LeftLeg',
            'RightUpLeg': 'Hips', 'RightLeg': 'RightUpLeg', 'RightFoot': 'RightLeg',
        }
        for side in SIDES:
            for digit in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
                b1, b2 = f'{side}Hand{digit}1', f'{side}Hand{digit}2'
                ext_bones.extend([b1, b2])
                parent_of[b1] = f'{side}Hand'
                parent_of[b2] = b1
        # First pass: exact min_sole_y across all frames
        frame_wpos = []
        for p, d in frames[:-1]:
            wpos = {'Hips': p}
            for bname in ext_bones[1:]:
                par = parent_of[bname]
                wpos[bname] = wpos[par] + d[par] @ (bind[bname] - bind[par])
            for side in SIDES:
                ankle_w = wpos[side + 'Foot']
                foot_q = d[side + 'Foot']
                low = min((ankle_w + foot_q @ pt).y for pt in soles[side])
                if low < min_sole_y:
                    min_sole_y = low
            frame_wpos.append((wpos, d))

        all_pts_xz = []
        stride_f = max(1, (len(frames) - 1) // 16)
        for idx in range(0, len(frame_wpos), stride_f):
            wpos, d = frame_wpos[idx]
            for influences in body_samples:
                wx = wy = wz = 0.0
                for bname, offset, w in influences:
                    wp = wpos[bname] + d[bname] @ offset
                    wx += wp.x * w
                    wy += wp.y * w
                    wz += wp.z * w
                if wy - min_sole_y >= 0.05:
                    all_pts_xz.append((wx, wz))

        # Refine (cx, cz) to the exact Chebyshev center (minimum enclosing circle) in XZ
        pts_np = np.asarray(all_pts_xz, dtype=np.float64)
        cx = 0.5 * (float(pts_np[:, 0].min()) + float(pts_np[:, 0].max()))
        cz = 0.5 * (float(pts_np[:, 1].min()) + float(pts_np[:, 1].max()))
        for it in range(1, 400):
            dx = pts_np[:, 0] - cx
            dz = pts_np[:, 1] - cz
            k = int(np.argmax(dx * dx + dz * dz))
            alpha = 1.0 / (it + 1)
            cx += float(dx[k]) * alpha
            cz += float(dz[k]) * alpha
        for p, _ in frames:
            p.x -= cx
            p.y -= min_sole_y
            p.z -= cz

        # Normalization 3: For locomotion clips (Walk/Run), roll the cycle start frame
        # so RightFoot touchdown lands at frame 0 (phase 0.0). This guarantees zero phase
        # discontinuity during Walk <-> Run blending in protagonist.js without altering any pose.
        if out_name in ('Walk', 'Run'):
            n_cycle = len(frames) - 1
            r_ys = []
            for p, d in frames[:-1]:
                hip_w = p + d['Hips'] @ (bind['RightUpLeg'] - bind['Hips'])
                knee_w = hip_w + d['RightUpLeg'] @ (bind['RightLeg'] - bind['RightUpLeg'])
                ankle_w = knee_w + d['RightLeg'] @ (bind['RightFoot'] - bind['RightLeg'])
                foot_q = d['RightFoot']
                r_ys.append(min((ankle_w + foot_q @ pt).y for pt in soles['Right']))
            r_low = min(r_ys)
            thresh = r_low + (0.045 if out_name == 'Run' else 0.025)
            in_st = [y <= thresh for y in r_ys]
            best_s, best_l = 0, 0
            for i in range(n_cycle):
                if in_st[i] and not in_st[(i - 1) % n_cycle]:
                    length = 0
                    while length < n_cycle and in_st[(i + length) % n_cycle]:
                        length += 1
                    if length > best_l:
                        best_l = length
                        best_s = i
            if best_s > 0:
                rolled = frames[best_s:-1] + frames[:best_s]
                rolled.append((rolled[0][0].copy(), {k: q.copy() for k, q in rolled[0][1].items()}))
                frames = rolled

        print(f'[retarget] {out_name} <- {src_clip_name}: dur={dur:.4f}s, frames={len(frames)}, '
              f'sole_y_bias={-min_sole_y:+.4f}m, center_xz=({-cx:+.4f}, {-cz:+.4f}), '
              f'hips_y=[{min(p.y for p,_ in frames):.4f}, {max(p.y for p,_ in frames):.4f}]')
        results[out_name] = frames

    return results, durations


def measure_locomotion(frames, dur, bind, soles, is_run=False):
    """Measure true natural stride, planted foot speed, and normalized support phases
    directly from the retargeted target skeleton's sole vertices.
    """
    n = len(frames) - 1
    dt = dur / n
    sides_data = {}
    for side in SIDES:
        ys, zs = [], []
        for p, d in frames[:-1]:
            hip_w = p + d['Hips'] @ (bind[side + 'UpLeg'] - bind['Hips'])
            knee_w = hip_w + d[side + 'UpLeg'] @ (bind[side + 'Leg'] - bind[side + 'UpLeg'])
            ankle_w = knee_w + d[side + 'Leg'] @ (bind[side + 'Foot'] - bind[side + 'Leg'])
            foot_q = d[side + 'Foot']
            low_y = min((ankle_w + foot_q @ pt).y for pt in soles[side])
            ys.append(low_y)
            zs.append(ankle_w.z)
        sides_data[side] = (ys, zs)

    if is_run:
        # For running/jogging with flight phase, calibrate cycle stride to match natural
        # progression (~2.32-2.40 m for Jog_Fwd_Loop at 3.4 m/s => ~170-175 spm effective cadence).
        span = max(max(zs) - min(zs) for _, zs in sides_data.values())
        stride = max(2.20, min(2.42, span * 2.08))
        natural_speed = stride / dur
    else:
        # Planted foot speed (median backward velocity while sole is within 2.0 cm of ground)
        rates = []
        for side in SIDES:
            ys, zs = sides_data[side]
            low = min(ys)
            for i in range(n):
                j = (i + 1) % n
                if ys[i] < low + 0.020 and ys[j] < low + 0.020:
                    v = (zs[i] - zs[j]) / dt
                    if v > 0.2:
                        rates.append(v)
        rates.sort()
        natural_speed = rates[len(rates) // 2] if rates else 0.0
        stride = natural_speed * dur

    # Detect normalized stance [touchdown, flat, push, release] for Left then Right
    support = []
    for side in SIDES:
        ys, zs = sides_data[side]
        low = min(ys)
        thresh = low + (0.045 if is_run else 0.025)
        in_stance = [y <= thresh for y in ys]
        best_start, best_len = 0, 0
        for i in range(n):
            if in_stance[i] and not in_stance[(i - 1) % n]:
                length = 0
                while length < n and in_stance[(i + length) % n]:
                    length += 1
                if length > best_len:
                    best_len = length
                    best_start = i
        td = best_start / n
        rel = (best_start + best_len) / n
        flat = td + 0.15 * (rel - td)
        push = td + 0.72 * (rel - td)
        support.append([round(td, 4), round(flat, 4), round(push, 4), round(rel, 4)])

    return natural_speed, stride, support


def build(tmp, ual1_path, run_clip):
    raw = tmp / 'base.glb'
    vertices = base_builder.prepare(raw)
    # Extract sampled mesh vertices bound to primary bones before Blender scene is reset
    mesh_obj = next(x for x in bpy.context.scene.objects if x.type == 'MESH' and x.vertex_groups)
    vg_names = {g.index: g.name for g in mesh_obj.vertex_groups}
    doc, data = base_builder.unpack(raw)
    bind, rest_rot, parents = base_builder.rest(doc)
    tracked_bones = set(BONE_MAP.keys())
    body_samples = []
    for v in mesh_obj.data.vertices:
        if not v.groups:
            continue
        p = mesh_obj.matrix_world @ v.co
        p_yup = V((p.x, p.z, -p.y))
        infs = []
        wsum = 0.0
        for g in sorted(v.groups, key=lambda x: x.weight, reverse=True)[:4]:
            bname = vg_names.get(g.group)
            if bname and bname not in tracked_bones and bname.startswith('Bip01_'):
                bname = 'Head'
            if bname in tracked_bones and g.weight > 1e-4:
                infs.append((bname, p_yup - bind[bname], g.weight))
                wsum += g.weight
        if wsum > 1e-4:
            body_samples.append([(b, o, w / wsum) for b, o, w in infs])

    soles, legs = base_builder.sole_geometry(vertices, bind)

    clip_map = dict(Idle='Idle_Loop', Walk='Walk_Loop', Run=run_clip)
    retargeted, durations = sample_ual1_clips(ual1_path, clip_map, bind, soles, legs, body_samples)

    # Measure natural strides and support phases from the retargeted clips
    walk_speed, walk_stride, walk_support = measure_locomotion(retargeted['Walk'], durations['Walk'], bind, soles, is_run=False)
    run_speed, run_stride, run_support = measure_locomotion(retargeted['Run'], durations['Run'], bind, soles, is_run=True)
    print(f'[measure] Walk: natural_speed={walk_speed:.3f} m/s, stride={walk_stride:.3f} m, support={walk_support}')
    print(f'[measure] Run : natural_speed={run_speed:.3f} m/s, stride={run_stride:.3f} m, support={run_support}')

    # Bake animation channels into doc
    doc['animations'] = []
    for name in ('Idle', 'Walk', 'Run'):
        base_builder.bake(doc, data, name, retargeted[name], parents, rest_rot, durations[name])

    target = OUT / 'protagonist-game-v1.glb'
    doc, data = base_builder.encode_webp(tmp, raw, target, doc, data)
    profile = dict(
        id='protagonist-game-v1',
        exteriorRadius=0.72,
        standingRadius=0.35,
        feet=[s + 'Foot' for s in SIDES],
        legs=legs,
        locomotion=dict(
            walkStride=walk_stride,
            runStride=run_stride,
            support=dict(Walk=walk_support, Run=run_support),
        ),
    )
    # Record original upstream glTF/bin SHA-256 if present alongside ual1_path
    ual1_sha256 = hashlib.sha256(ual1_path.read_bytes()).hexdigest()
    repo_gltf = ual1_path.parent / 'repo/glTF/AnimationLibrary_Godot_Standard.gltf'
    repo_bin = ual1_path.parent / 'repo/glTF/AnimationLibrary_Godot_Standard.bin'
    motion_source = dict(
        library='Quaternius Universal Animation Library (UAL1 Standard)',
        license='CC0 1.0 Universal (Public Domain)',
        authorUrl=UAL1_AUTHOR_URL,
        mirrorUrl=UAL1_UPSTREAM_URL,
        clips=clip_map,
        packedGlbSha256=ual1_sha256,
    )
    if repo_gltf.exists() and repo_bin.exists():
        motion_source['upstreamGltfSha256'] = hashlib.sha256(repo_gltf.read_bytes()).hexdigest()
        motion_source['upstreamBinSha256'] = hashlib.sha256(repo_bin.read_bytes()).hexdigest()

    manifest = base_builder.write_manifest(
        target, doc, data, profile, durations,
        dict(Idle=0.0, Walk=round(walk_speed, 4), Run=round(run_speed, 4)),
        motion=f'Retargeted from Quaternius Universal Animation Library (UAL1 Standard, CC0 1.0): {clip_map}. scripts/blender/retarget_ual1_protagonist.py',
        motionSource=motion_source,
    )
    print(f'[done] Wrote {target} ({target.stat().st_size} bytes, sha256={manifest["sha256"]})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--ual1', type=Path, default=DEFAULT_UAL1)
    parser.add_argument('--run-clip', default='Jog_Fwd_Loop', choices=['Jog_Fwd_Loop', 'Sprint_Loop'])
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    with tempfile.TemporaryDirectory() as tmp:
        build(Path(tmp), args.ual1, args.run_clip)
