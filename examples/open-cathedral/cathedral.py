#!/usr/bin/env python3
"""Large Arbor sculpture built only from native trees, ribs, graded lattice and learned graphs."""
import argparse
import json
import os
from pathlib import Path
import subprocess

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path,
                    default=HERE.parents[1]/'output'/'generative-gallery'/'open-cathedral')
output = parser.parse_args().output.resolve()
TAU = 2*np.pi
RAILS = 4
PHASES = TAU*np.arange(RAILS)/RAILS


def spine(t):
    """An inclined, asymmetric oval surrounding a single large open window."""
    t = np.asarray(t)
    return np.stack((123*np.cos(t)+13*np.cos(2*t+.55)-10*np.sin(t),
                     216+142*np.sin(t)+16*np.cos(t)-9*np.cos(2*t+.45),
                     23*np.cos(t+.24)+29*np.sin(2*t-.42)+7*np.sin(3*t)),
                    axis=-1)


def unit(v):
    return v/np.linalg.norm(v,axis=-1,keepdims=True)


def cross_section(t):
    tangent = unit(spine(t+.0001)-spine(t-.0001))
    radial = unit(np.cross(tangent,[0,0,1]))
    side = unit(np.cross(radial,tangent))
    return radial, side


def section_radii(t):
    taper = .5+.5*np.sin(t+.91)
    shoulder = (.5+.5*np.cos(t-.44))**2
    return 16+10*taper+7*shoulder, 20+12*taper+9*shoulder


def ribbon(t, angle, offset=0):
    t,angle = np.broadcast_arrays(t,angle)
    radial,side = cross_section(t)
    major,minor = section_radii(t)
    twist = angle+t/RAILS+.24*np.sin(t-.13)+.12*np.sin(2*t+.8)
    return spine(t)+(major+offset)[...,None]*np.cos(twist)[...,None]*radial         +(minor+offset)[...,None]*np.sin(twist)[...,None]*side


def path(points, radius):
    points = np.asarray(points)
    return {'points': points.tolist(), 'radii': np.broadcast_to(radius,(len(points),)).tolist()}


def cubic(a,b,c,d,t):
    s = t[:,None]
    return (1-s)**3*a+3*(1-s)**2*s*b+3*(1-s)*s*s*c+s**3*d


def taper(t, rail):
    return 4.55+1.35*(.5+.5*np.cos(t+rail*.67))+.65*(.5+.5*np.sin(2*t+rail*.45))


paths = []
axis = np.linspace(0,TAU,254)
for i,phase in enumerate(PHASES):
    # The final section rotates by a quadrant. Each of the four paths
    # meets the next path at the seam, forming one continuous winding.
    paths.append(path(ribbon(axis,phase),taper(axis,i)))


# Root branches come directly from Arbor's tree network. Each tip is on a
# meridian rail and is therefore an actual union, not an optical overlap.
roots_xy = [[-78,9,42],[74,9,28],[26,9,-54]]
tip_parameters = [
    [(3.527,3),(3.689,2),(3.822,0),(4.137,3),(4.320,0)],
    [(5.219,1),(5.487,2),(5.700,3),(5.866,2),(6.025,3)],
    [(4.810,2),(4.976,2),(5.196,2),(5.424,1),(5.510,2)],
]
roots = [{'id':f'root-{i}','point':point} for i,point in enumerate(roots_xy)]
tips = []
for i,anchors in enumerate(tip_parameters):
    for j,(t,rail) in enumerate(anchors):
        tips.append({'id':f'tip-{i}-{j}','rootId':f'root-{i}',
                     'point':ribbon(t,PHASES[rail]).tolist()})
bundle = subprocess.run(['node',str(HERE/'tree.mjs')],
                        input=json.dumps({'roots':roots,'tips':tips}),text=True,
                        capture_output=True)
if bundle.returncode:
    raise RuntimeError(bundle.stderr)
tree = json.loads(bundle.stdout)
paths.extend(tree['paths'])

# An open trefoil under the trees. Thickened valleys touch the same base
# plane, preserving the open bays of the tripod.
root = np.asarray(roots_xy,dtype=float)
u = np.linspace(0,1,45)
for i in range(len(root)):
    a,d = root[i],root[(i+1)%len(root)]
    out = .26*(a+d)
    out[1] = 0
    b = a*.70+d*.30+out
    c = a*.30+d*.70+out
    b[1],c[1] = 5.0,5.0
    paths.append(path(cubic(a,b,c,d,u),7.9+.62*np.cos(np.pi*u)**4))


# Crown lattice increases both pitch and diameter toward the open left end.
# This asymmetric grading leaves the largest four cells as uninterrupted windows.
grades = []
stations = np.array([.07,.19,.32,.47,.64,.85,1.10,1.39,1.73,2.13,2.58,2.99])
for k,(lo,hi) in enumerate(zip(stations[:-1],stations[1:])):
    s = np.linspace(0,1,18)
    t = lo+(hi-lo)*s
    for i,a in enumerate(PHASES+(k%2)*np.pi/4):
        for sign in (-1,1):
            phase = a+sign*np.pi/4*s
            amount = 2.26+1.17*t/3+.37*np.cos(np.pi*s)**2
            # On alternating sides, open one long cell near the left end.
            if (k,i,sign) in {(8,1,-1),(8,2,1),(9,1,1),(9,3,-1),(10,0,-1),(10,2,1)}:
                continue
            grades.append(path(ribbon(t,phase),amount))
paths.extend(grades)


# Learned graph on the lower arc. Fixed ribs are idealized as straight bar
# elements for estimation. A small surrogate scores unseen masks; a direct
# solve then checks the best candidates under lateral and pull-apart loads.
stations_ml = np.array([2.97,3.40,3.81,4.22,4.67,5.11,5.61,6.06])
nsection = len(stations_ml)
nodes = np.concatenate([ribbon(t,PHASES) for t in stations_ml])
rings = [(4*k+i,4*k+(i+1)%4) for k in range(nsection) for i in range(4)]
rails = [(4*k+i,4*(k+1)+i) for k in range(nsection-1) for i in range(4)]
choices = [(4*k+i,4*(k+1)+(i+s)%4) for k in range(nsection-1)
           for i in range(4) for s in (-1,1)]
for k,t in enumerate(stations_ml):
    # Transverse collars intersect all four longitudinal rails.
    coords = ribbon(t,np.r_[PHASES,PHASES[0]+TAU])
    paths.append(path(coords, 3.65 if k in (0,3,4,7) else 3.05))
edges = np.array(rings+rails+choices)
delta = nodes[edges[:,1]]-nodes[edges[:,0]]
length = np.linalg.norm(delta,axis=1)
vectors = np.zeros((len(edges),len(nodes),3))
directions = delta/length[:,None]
vectors[np.arange(len(edges)),edges[:,0]] = directions
vectors[np.arange(len(edges)),edges[:,1]] = -directions
free = np.r_[np.arange(12),np.arange(20,len(nodes))]
vectors = vectors[:,free].reshape(len(edges),-1)
offset = len(rings)+len(rails)
radius = np.r_[np.full(len(rings),3.52),np.full(len(rails),5.8),np.full(len(choices),3.45)]
stiffness = np.einsum('ei,ej,e->eij',vectors,vectors,np.pi*radius**2/length)
n = vectors.shape[1]
base = stiffness[:offset].sum(0)+np.eye(n)*1e-4
nodal_load = np.zeros((len(nodes),3,2))
nodal_load[:4,2,0] = .25
nodal_load[-4:,2,0] = -.25
nodal_load[:4,0,1] = -.25
nodal_load[-4:,0,1] = .25
loads = nodal_load[free].reshape(n,2)


def response(masks):
    systems=base+np.einsum('be,eij->bij',masks,stiffness[offset:],optimize=True)
    movement=np.linalg.solve(systems,np.broadcast_to(loads,(len(masks),n,2)))
    return np.log(np.einsum('ij,bij->bj',loads,movement))


rng=np.random.default_rng(1831)
p=len(choices)
train=(rng.random((470,p))<rng.uniform(.28,.69,(470,1))).astype(float)
labels=response(train)
basis=rng.normal(0,.22,(p,77))
shift=rng.uniform(-.75,.75,77)


def features(masks):
    return np.column_stack((np.ones(len(masks)),masks,np.tanh(masks@basis+shift)))


f=features(train[:420])
coeff=np.linalg.solve(f.T@f+np.eye(f.shape[1])*.21,f.T@labels[:420])
target=np.quantile(labels[:420],.57,axis=0)
pool=(rng.random((1920,p))<rng.uniform(.23,.55,(1920,1))).astype(float)


def objective(predicted,masks):
    return ((predicted-target)**2).sum(1)+.011*masks.sum(1)


shortlist=pool[np.argsort(objective(features(pool)@coeff,pool))[:40]]
checked=response(shortlist)
best=np.argmin(objective(checked,shortlist))
chosen=np.flatnonzero(shortlist[best])
for idx in chosen:
    a,b=nodes[np.array(choices)[idx]]
    paths.append(path([a,b],radius[offset+idx]))

metrics={
    'methods':['Arbor native tree branching','open spatial ribs','graded lattice','learned graph'],
    'rootCount':tree['treeCount'],'treeForks':tree['forks'],
    'longitudinalRibs':RAILS,'gradedLinks':len(grades),
    'gradientStations':stations.tolist(),'learnedLinks':len(chosen),
    'learnedCandidates':len(pool),'exactRechecks':len(shortlist),
    'learnedValidationLogMAE':float(np.abs(features(train[420:])@coeff-labels[420:]).mean()),
    'idealizedComplianceActual':np.exp(checked[best]).tolist(),
    'idealizedComplianceTarget':np.exp(target).tolist(),
}
design={
    'name':'Собор пустоты','paths':paths,'fields':[],'metrics':metrics,
    'keepLargestComponent':False,
    'mesh':{'voxel':1.46,'smooth':.83,'floorY':0,'branchBlend':2.35,'maxCells':12000000},
    'printProfile':{'layerMm':.5,'angleFromVerticalDeg':45,'minimumWidthMm':.8},
}
output.mkdir(parents=True, exist_ok=True)
(output/'design.json').write_text(json.dumps(design,separators=(',',':')),encoding='utf-8')
print(json.dumps(metrics,ensure_ascii=False),flush=True)
