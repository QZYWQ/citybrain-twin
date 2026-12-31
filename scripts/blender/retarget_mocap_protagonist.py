"""blender -b --factory-startup --python-exit-code 1 -P scripts/blender/retarget_mocap_protagonist.py -- BVH_DIRECTORY"""
import hashlib
import sys
import tempfile
from math import atan2, radians, degrees, sqrt, sin, cos
from pathlib import Path
import numpy as np
from mathutils import Quaternion as Q, Vector as V
sys.path.insert(0, str(Path(__file__).resolve().parent))
import protagonist_common as base

SIDES = base.SIDES
X, Y, Z = V((1,0,0)), V((0,1,0)), V((0,0,1))
UNIT = .0254 / .45


def read(path):
    """CMU MotionBuilder files use intrinsic ZYX, in ASF length units."""
    hierarchy, motion = path.read_text().split('MOTION')
    stack, bones = [], {}
    for line in hierarchy.splitlines():
        words = line.split()
        if not words:
            continue
        if words[0] in ('ROOT','JOINT','End'):
            name = words[1] if words[0] != 'End' else None
        elif words[0] == '{':
            stack.append(name)
        elif words[0] == '}':
            stack.pop()
        elif words[0] == 'OFFSET' and name:
            bones[name] = (stack[-2] if len(stack)>1 else None, V(map(float,words[1:]))*UNIT)
        elif words[0] == 'CHANNELS':
            assert words[-3:] == ['Zrotation','Yrotation','Xrotation']
    rows = motion.strip().splitlines()
    assert abs(float(rows[1].split()[-1])-1/120)<1e-6
    frames = []
    for row in rows[2:]:
        a = iter(map(float,row.split()))
        p, q = {}, {}
        root = V((next(a),next(a),next(a)))*UNIT
        for name,(parent,offset) in bones.items():
            p[name] = p[parent]+q[parent]@offset if parent else root
            local = Q(Z,radians(next(a))) @ Q(Y,radians(next(a))) @ Q(X,radians(next(a)))
            q[name] = q[parent]@local if parent else local
        frames.append((p,q))
    return frames

REV = '09a07f54f3bbb58797325f009282d0b2048a2871'
URL = 'https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/'+REV+'/'
# Zero based, including calibration pose. Left initial contact to next left contact.
TAKES = {
    'Idle': ('139_02', 25, 335, 'd6eef8f4ab182bef1bb5db0c46cbec0261b81a63ce1720b8a19777b7e79887a9'),
    'Walk': ('35_01', 148, 280, '91d947f840845d00054dd331cb7e5c6a0195ee56406dc43273dbdc26467bc066'),
    'Run': ('35_18', 29, 121, 'e0a8b366b4cf33b6b97668541f5c8c6bbcaa9a99e14472e195c0939611737989'),
}


def smooth(x):
    x = max(0, min(1, x))
    return x*x*(3-2*x)


def filtered(a, radius=3):
    w = np.hanning(2*radius+3)[1:-1]
    return sum(np.roll(a, i-radius, axis=0)*v for i,v in enumerate(w/sum(w)))


def solve(bind, rot, side, hip, ankle, pole):
    thigh, shin, foot = [side+k for k in ('UpLeg','Leg','Foot')]
    a, b = bind[shin]-bind[thigh], bind[foot]-bind[shin]
    axis = ankle-hip
    dist = axis.length
    axis.normalize()
    u = (dist*dist+a.length_squared-b.length_squared)/(2*dist)
    pole -= axis*pole.dot(axis)
    knee = hip + axis*u + pole.normalized()*sqrt(max(0,a.length_squared-u*u))
    rot[thigh] = a.rotation_difference(knee-hip)
    rot[shin] = b.rotation_difference(ankle-knee)


def retarget(path, gait, bind, soles):
    key, first, last, digest = TAKES[gait]
    file = path/(key+'.bvh')
    assert hashlib.sha256(file.read_bytes()).hexdigest() == digest
    a = read(file)
    n = last-first
    idle, run = gait=='Idle', gait=='Run'
    rest, neutral = a[0]
    travel = a[last][0]['Hips']-a[first][0]['Hips']
    p0 = a[first][0]
    forward = (p0['LeftUpLeg']-p0['RightUpLeg']).cross(Y) if idle else travel
    align = Q(Y,-atan2(forward.x,forward.z))
    length = lambda p: sum((p['Left'+b]-p['Left'+c]).length for b,c in [('UpLeg','Leg'),('Leg','Foot')])
    scale = length(bind)/length(rest)
    stride = 0 if idle else (align@travel).z*scale
    info = dict(url=URL+'data/'+key.split('_')[0].zfill(3)+'/'+file.name, sha256=digest,
                frames=[first,last], hz=120, legScale=scale, sourceStride=stride/scale)
    print(gait,info,'stride',stride)
    # Remove the linear trend. Close both position and orientation residuals before circular smoothing.
    def curve(fn):
        arr = np.array([list(fn(p,q)) for p,q in a[first:last+1]])
        arr -= np.linspace(0,1,n+1)[:,None]*(arr[-1]-arr[0])
        return filtered(arr[:-1], 16 if idle else 3)
    root = curve(lambda p,q: align@p['Hips']*scale)
    root -= root.mean(axis=0)
    if idle:
        root *= .45
    root[:,1] += .915 if idle else .891 if run else .913
    if run:
        root[:,2] += .005
    rotations = [{} for _ in range(n)]
    for name, src in [('Hips','Hips'),('Spine','LowerBack'),('Spine1','Spine'),('Spine2','Spine1'),
                      ('Neck','Neck1'),('Head','Head')]+[(s+'Shoulder',s+'Shoulder') for s in SIDES]:
        def rv(p,q):
            r = align@q[src]@neutral[src].inverted()
            if r.w<0:
                r.negate()
            return r.to_exponential_map()
        values = curve(rv)
        # Remove actor / calibration bias without freezing relative torso movement.
        values -= values.mean(axis=0)
        if run and name!='Hips':
            values[:,0] += radians(3 if name in ('Head','Neck') else 8)
        for rot,v in zip(rotations,values):
            rot[name] = Q(V(v))
    targets = []
    support = []
    for j,side in enumerate(SIDES):
        sign = 1-2*j
        def direction(b,c):
            return curve(lambda p,q: align@(p[side+c]-p[side+b]).normalized())
        upper, lower = direction('Arm','ForeArm'),direction('ForeArm','Hand')
        thigh, shin = direction('UpLeg','Leg'),direction('Leg','Foot')
        foot = direction('Foot','ToeBase')
        pos = curve(lambda p,q: align@(p[side+'Foot']-p['Hips'])*scale)+root
        # Marker heights relative to their measured mid-stance baselines.
        heights = curve(lambda p,q: V((p[side+'Foot'].y,p[side+'ToeBase'].y,0))*scale)
        pitch = np.unwrap(np.arctan2(-foot[:,1],foot[:,2]))
        start = j*n//2
        flat, push, release = (5,17,32) if run else (11,48,78)
        support.append([(start+k)/n for k in (0,flat,push,release)])
        heights -= np.median(np.roll(heights,-start,axis=0)[flat:push],axis=0)
        pitch -= np.median(np.roll(pitch,-start)[flat:push])
        ball = bind[side+'Toe0']-bind[side+'Foot']
        points = [(v,max(0,min(1,.5+(v.z-ball.z)/.045))) for v in soles[side]]
        ankle = []
        for i,rot in enumerate(rotations):
            for b,c,vec in [('Arm','ForeArm',upper[i]),('ForeArm','Hand',lower[i])]:
                vec = V(vec)
                if b=='Arm':
                    vec.x = sign*max(.095,sign*vec.x)
                rot[side+b] = (bind[side+c]-bind[side+b]).rotation_difference(vec)
            hand = side+'Hand'
            rot[hand] = (bind[hand+'Middle1']-bind[hand]).rotation_difference(V(lower[i]))
            for digit in ('Thumb','Index','Middle','Ring','Pinky'):
                for k in (1,2):
                    rot[hand+digit+str(k)] = rot[hand]@Q(Z,-sign*radians((16 if run else 8)*k))
            t = (i-start)%n
            angle = float(pitch[i])
            if idle:
                angle = 0
            elif t < flat:
                angle = min(0,angle)*(1-smooth(t/flat))
            elif t <= push:
                angle = 0
            elif t < release:
                angle = max(0,angle)*smooth((t-push)/6)
            # Roll about the metatarsal joint and release the toe during early swing.
            flex = min(radians(42),max(0,angle))*(1-smooth((t-release)/10))
            yaw = Q(Y,sign*radians(-6))
            fq = rot[side+'Foot'] = yaw@Q(X,angle)
            tq = rot[side+'Toe0'] = yaw@Q(X,angle-flex)
            low = min((fq@v).y*(1-w)+(fq@ball+tq@(v-ball)).y*w for v,w in points)
            z0 = .285 if run else .345
            pivot = V((0,-.091,-.05)) if angle<0 else ball
            offset = yaw@pivot-fq@pivot
            anchor = V((sign*(.043 if run else .073),0,z0-stride*t/n))+offset
            if idle:
                anchor = V((sign*.114,0,-.047+sign*.023))
            blend = 0 if idle else smooth((t-release)/14)*smooth((n-t)/12)
            v = anchor.lerp(V(pos[i]),blend)
            if not idle and t>n-12:
                v.z += stride*(1-blend)
            v.y = .0015-low + (0 if idle else 1)*smooth((t-release)/7)*smooth((n-t)/7)*max(.018,min(heights[i,:2])+.012)
            ankle.append(v)
        targets.append((ankle,thigh,shin))
    # Lower pelvis only where the target exceeds reach, anticipating that change over adjacent frames.
    ceiling = []
    for i,rot in enumerate(rotations):
        hi = root[i,1]
        for j,s in enumerate(SIDES):
            h = V(root[i])+rot['Hips']@(bind[s+'UpLeg']-bind['Hips'])
            v = targets[j][0][i]-h
            reach = (bind[s+'Leg']-bind[s+'UpLeg']).length+(bind[s+'Foot']-bind[s+'Leg']).length-.002
            hi = min(hi, root[i,1]+v.y+sqrt(max(0,reach**2-v.x**2-v.z**2)))
        ceiling.append(hi)
    ceiling = np.array(ceiling)
    # Anticipate extension to prevent knee snaps when a reach limit becomes active.
    envelope = np.min([np.roll(ceiling,k)+.00045*k*k for k in range(-12,13)],axis=0)
    root[:,1] = np.minimum(ceiling,filtered(envelope,5))
    frames = []
    for i,rot in enumerate(rotations):
        p = V(root[i])
        for s,(ankle,thigh,shin) in zip(SIDES,targets):
            h = p+rot['Hips']@(bind[s+'UpLeg']-bind['Hips'])
            pole = V(thigh[i]-shin[i])
            pole.x *= .45
            if idle:
                pole = Z.copy()
            pole.z = max(.27,pole.z)
            solve(bind,rot,s,h,ankle[i],pole)
        frames.append((p,rot))
    return frames+[frames[0]], n/120, stride, support, info


def build(path,tmp):
    raw = tmp/'base.glb'
    vertices = base.prepare(raw,articulated=True)
    doc,data = base.unpack(raw)
    bind,rest,parents = base.rest(doc)
    soles,legs = base.sole_geometry(vertices,bind)
    doc['animations'] = []
    durations,speeds,clips = {},{},{}
    motion = dict(support={})
    for name in TAKES:
        frames,duration,stride,support,clips[name] = retarget(path,name,bind,soles)
        durations[name],speeds[name] = duration,stride/duration
        if stride:
            motion[name.lower()+'Stride'] = stride
            motion['support'][name] = support
        base.bake(doc,data,name,frames,parents,rest,duration)
    target = base.ROOT/'data/protagonist/protagonist-game-v1.glb'
    doc,data = base.encode_webp(tmp,raw,target,doc,data)
    profile = dict(id='protagonist-game-v1',exteriorRadius=.72,standingRadius=.35,
                   feet=[s+'Foot' for s in SIDES],legs=legs,locomotion=motion)
    base.write_manifest(target,doc,data,profile,durations,speeds,
        motion='CMU Graphics Lab optical capture. scripts/blender/retarget_mocap_protagonist.py',
        motionSource=dict(library='CMU Graphics Lab Motion Capture Database, NSF EIA-0196217',
                          license='CMU free-use terms. Product inclusion allowed. No direct resale of motion data, including conversions. BVH by Bruce Hahne.',
                          terms=URL+'READMEFIRST.txt',origin='https://mocap.cs.cmu.edu/faqs.php',clips=clips))


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        build(Path(sys.argv[sys.argv.index('--')+1]),Path(tmp))
