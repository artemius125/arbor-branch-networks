#!/usr/bin/env python3
"""Headless surface -> contact points -> Arbor -> manifold body assembly.

Design space is millimetres, +Y up. Export alone changes to printer +Z up.
Requires numpy, trimesh and manifold3d; no browser or device presets.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys

import numpy as np
import trimesh
import manifold3d as md
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

ROOT = Path(__file__).resolve().parents[1]
TO_PRINT = np.array([[1,0,0,0],[0,0,-1,0],[0,1,0,0],[0,0,0,1]], dtype=float)

def exact_mesh(mesh):
    # Trimesh's default decimal merge can collapse distinct Boolean vertices.
    # Match the STL audit: weld only identical coordinates, without auto-repair.
    vertices,inverse=np.unique(np.asarray(mesh.vertices),axis=0,return_inverse=True)
    return trimesh.Trimesh(vertices=vertices,faces=inverse[mesh.faces],process=False)

def load_exact(path):
    return exact_mesh(trimesh.load(path,force='mesh',process=False))

def read_body(spec, directory):
    source = spec['source']
    kind = source['kind']
    if kind == 'box':
        size = np.asarray(source['size'], dtype=float)
        if size.shape != (3,) or not np.isfinite(size).all() or np.any(size <= 0):
            raise ValueError('Box size must be three positive millimetre dimensions')
        mesh = trimesh.creation.box(extents=size)
    elif kind == 'sphere':
        radius = float(source['radius'])
        if not math.isfinite(radius) or radius <= 0: raise ValueError('Invalid sphere radius')
        mesh = trimesh.creation.icosphere(subdivisions=source.get('subdivisions', 2), radius=radius)
    elif kind == 'mesh':
        mesh = exact_mesh(trimesh.Trimesh(vertices=source['vertices'], faces=source['faces'], process=False))
    elif kind == 'file':
        path = (directory / source['path']).resolve()
        mesh = load_exact(path)
        axes = source.get('axes')
        if axes not in ('Y_UP', 'Z_UP'): raise ValueError('Imported mesh requires axes: Y_UP or Z_UP')
        scale = source.get('scaleToMm', 1)
        if type(scale) not in (int, float) or not math.isfinite(scale) or scale <= 0:
            raise ValueError('Imported mesh scaleToMm must be finite and positive')
        if scale != 1:
            mesh.apply_scale(scale)
        if axes == 'Z_UP': mesh.apply_transform(np.linalg.inv(TO_PRINT))
    else:
        raise ValueError(f'Unknown body source {kind}; convert CAD solids to a closed STL/OBJ first')
    if not len(mesh.faces) or not np.isfinite(mesh.vertices).all() or not mesh.is_volume:
        raise ValueError(f"Body {spec['id']} must be a closed, consistently oriented positive-volume mesh")
    tr = spec.get('transform', {})
    rotation = np.asarray(tr.get('rotationDeg', [0,0,0]), dtype=float)
    translation = np.asarray(tr.get('translation', [0,0,0]), dtype=float)
    if rotation.shape != (3,) or translation.shape != (3,) or not np.isfinite([rotation,translation]).all():
        raise ValueError('Transform requires finite XYZ rotationDeg and translation')
    matrix = trimesh.transformations.euler_matrix(*np.radians(rotation), axes='sxyz')
    matrix[:3,3] = translation
    mesh.apply_transform(matrix)
    return mesh

def sample_attachment(spec, bodies, seed, prefix, edge_clearance=0.):
    """Area-weighted candidates, then deterministic farthest-point selection."""
    if 'points' in spec:
        return [dict(p, id=f'{prefix}-{i}') for i,p in enumerate(spec['points'])], {'explicit': True}
    body = bodies[spec['body']]
    count = spec['count']
    if not isinstance(count,int) or not 1 <= count <= 1500: raise ValueError('Contact count must be 1..1500')
    direction = np.asarray(spec.get('direction',[0,1 if prefix.startswith('root') else -1,0]),dtype=float)
    if direction.shape != (3,) or not np.isfinite(direction).all() or np.linalg.norm(direction) == 0:
        raise ValueError('Invalid attachment direction')
    direction /= np.linalg.norm(direction)
    min_dot = spec.get('minDot', .1)
    if not 0 <= min_dot <= 1: raise ValueError('minDot must be 0..1')
    indices = np.flatnonzero(body.face_normals @ direction >= min_dot - 1e-10)
    if 'faces' in spec:
        requested = np.asarray(spec['faces'],dtype=int)
        if np.any(requested < 0) or np.any(requested >= len(body.faces)): raise ValueError('Invalid face indices')
        indices = np.intersect1d(indices, requested)
    if not len(indices): raise ValueError(f'No faces selected for {prefix}')
    random = np.random.default_rng(seed)
    areas = body.area_faces[indices]
    chosen = random.choice(indices, size=max(256,count*32), p=areas/areas.sum())
    triangle = body.triangles[chosen]
    u = np.sqrt(random.random(len(chosen))); v = random.random(len(chosen))
    points = (1-u[:,None])*triangle[:,0] + (u*(1-v))[:,None]*triangle[:,1] + (u*v)[:,None]*triangle[:,2]
    normals = body.face_normals[chosen]
    # Internal triangulation diagonals are not patch edges. Erode the actual
    # selected surface boundary by the whole joint footprint, not just a point.
    faces=body.faces[indices]
    edges=np.sort(np.concatenate([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1)
    unique,counts=np.unique(edges,axis=0,return_counts=True)
    boundary=body.vertices[unique[counts==1]]
    requested_clearance=float(spec.get('edgeClearance',edge_clearance))
    if not math.isfinite(requested_clearance) or requested_clearance<0: raise ValueError('edgeClearance must be finite and nonnegative')
    clearance=max(requested_clearance,edge_clearance)
    edge_distances=np.full(len(points),np.inf)
    for a,b in boundary:
        line=b-a;denominator=float(line@line)
        t=np.clip((points-a)@line/denominator,0,1) if denominator>0 else np.zeros(len(points))
        edge_distances=np.minimum(edge_distances,np.linalg.norm(points-a-t[:,None]*line,axis=1))
    keep=edge_distances>=clearance
    points,normals,edge_distances=points[keep],normals[keep],edge_distances[keep]
    if 'bounds' in spec:
        bounds = np.asarray(spec['bounds'],dtype=float)
        if bounds.shape != (2,3) or not np.isfinite(bounds).all() or np.any(bounds[1] < bounds[0]):
            raise ValueError('Attachment bounds must be [[xmin,ymin,zmin],[xmax,ymax,zmax]]')
        keep = np.all((points >= bounds[0]) & (points <= bounds[1]),axis=1)
        points, normals,edge_distances = points[keep], normals[keep],edge_distances[keep]
    if len(points) < count: raise ValueError(f'Not enough surface candidates inside selected bounds for {prefix}')
    selected=[]; distance=np.full(len(points),np.inf); cursor=int(random.integers(len(points)))
    for _ in range(count):
        selected.append(cursor)
        distance=np.minimum(distance,np.sum((points-points[cursor])**2,axis=1))
        distance[selected]=-1
        cursor=int(np.argmax(distance))
    embed=float(spec.get('embed',.45))
    if not math.isfinite(embed) or embed <= 0: raise ValueError('Contact embed must be positive')
    embedded=points[selected]-normals[selected]*embed
    contacts=[]
    for i,p in enumerate(embedded):
        contact=dict(zip(('x','y','z'),p.tolist()),id=f'{prefix}-{i}')
        contact['contactPlane']={'point':dict(zip(('x','y','z'),points[selected[i]].tolist())),
                                 'normal':dict(zip(('x','y','z'),normals[selected[i]].tolist()))}
        if len(boundary): contact['surfaceClearanceMm']=float(edge_distances[selected[i]])
        contacts.append(contact)
    return contacts, {'body':spec['body'],'count':count,'selectedFaces':len(indices),
                      'embedMm':embed,'selectedAreaMm2':float(areas.sum()),
                      'candidateCoverRadiusMm':float(np.sqrt(np.maximum(distance,0)).max()),
                      'edgeClearanceMm':clearance,'minimumEdgeClearanceMm':float(edge_distances[selected].min()) if len(boundary) else None}

def distance_grid(mesh,output,name,voxel,blend):
    """Native accelerated signed-distance volume, sampled at voxel centres."""
    from meshlib import mrmeshpy as mr, mrmeshnumpy as mn
    padding=blend+voxel*4+1
    origin=mesh.bounds[0]-padding
    dimensions=np.ceil((mesh.bounds[1]-mesh.bounds[0]+2*padding)/voxel).astype(int)+1
    if int(np.prod(dimensions))>30000000: raise ValueError('Body distance grid too large; increase voxel size')
    native=mn.meshFromFacesVerts(np.asarray(mesh.faces,dtype=np.int32),np.asarray(mesh.vertices,dtype=np.float32))
    params=mr.MeshToDistanceVolumeParams();params.vol.origin=mr.Vector3f(*origin)
    params.vol.voxelSize=mr.Vector3f(voxel,voxel,voxel);params.vol.dimensions=mr.Vector3i(*map(int,dimensions))
    params.dist.signMode=mr.SignDetectionMode.OddCrossings
    volume=mr.meshToDistanceVolume(mr.MeshPart(native),params)
    values=mn.getNumpy3Darray(volume)
    if not np.isfinite(values).all(): raise ValueError('Non-finite body signed distances')
    filename=f'{name}.sdf.bin';np.asarray(values.transpose(2,1,0),dtype='<f4').tofile(output/filename)
    return {'origin':(origin+voxel*.5).tolist(),'dimensions':dimensions.tolist(),'voxel':voxel,'blend':blend,'path':filename}

def as_manifold(mesh):
    result=md.Manifold(md.Mesh(np.asarray(mesh.vertices,dtype=np.float32),np.asarray(mesh.faces,dtype=np.uint32)))
    if result.status() != md.Error.NoError: raise ValueError(f'Boolean input rejected: {result.status()}')
    return result

def find_node():
    override=os.environ.get('ARBOR_NODE')
    if override: return override
    node=shutil.which('node')
    if node: return node
    bundled=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node'
    if bundled.exists(): return str(bundled)
    raise RuntimeError('Node.js is required; set ARBOR_NODE or add node to PATH')

def shared_contact_planes(contacts):
    planes=[]
    for role in ('roots','targets'):
        group=[]
        for contact in contacts[role]:
            plane=contact.get('contactPlane',{'point':contact,'normal':{'x':0,'y':1 if role=='roots' else -1,'z':0}})
            point=np.array([plane['point'][k] for k in ('x','y','z')],dtype=float)
            normal=np.array([plane['normal'][k] for k in ('x','y','z')],dtype=float);normal/=np.linalg.norm(normal)
            group.append((normal,float(normal@point)))
        first=group[0]
        if all(np.allclose(normal,first[0],atol=1e-8,rtol=0) and abs(offset-first[1])<1e-7 for normal,offset in group):
            planes.append(first)
    return planes

def load_design(path):
    path = Path(path).resolve()
    design = json.loads(path.read_text())
    if design.get('units') != 'mm' or design.get('printAxis') != 'Y':
        raise ValueError('Design requires units:mm and printAxis:Y')
    bodies = {}
    for spec in design['bodies']:
        if spec['id'] in bodies:
            raise ValueError('Body IDs must be unique')
        bodies[spec['id']] = read_body(spec, path.parent)
    return design, bodies


def inspect_design(path):
    design, bodies = load_design(path)
    report = {'units': 'mm', 'upAxis': 'Y', 'bodies': []}
    for spec in design['bodies']:
        mesh = bodies[spec['id']]
        report['bodies'].append({
            'id': spec['id'],
            'operation': spec.get('operation', 'union'),
            'boundsMm': mesh.bounds.tolist(),
            'extentsMm': mesh.extents.tolist(),
            'volumeMm3': float(mesh.volume),
            'faces': len(mesh.faces),
        })
    print(json.dumps(report, indent=2))


def build_design(path, output, audit=False):
    output = Path(output).resolve()
    if output.exists() and any(output.iterdir()):
        raise ValueError('Output directory must be empty; use a new design/version directory')
    design, bodies = load_design(path)
    specs = design['bodies']
    seed=int(design.get('options',{}).get('seed',1847))
    organic=any(s.get('operation','union')=='union' for s in specs)
    junction=design.get('junctions',{})
    blend=float(junction.get('blend',2.4))
    margin=float(junction.get('edgeMargin',.6))
    if not math.isfinite(blend) or not 0<=blend<=10 or not math.isfinite(margin) or margin<0: raise ValueError('Invalid junction blend/edgeMargin')
    thickness=design.get('options',{}).get('thickness',{})
    tip_radius=thickness.get('tipDiameter',1.8)/2
    target_selections=design['attachments']['targets']
    if isinstance(target_selections,dict): target_selections=[target_selections]
    target_count=sum(len(p['points']) if 'points' in p else p['count'] for p in target_selections)
    root_radius=max(thickness.get('rootDiameter',5.8)/2,tip_radius*target_count**(1/thickness.get('pipeExponent',2.5)))
    contacts={}; sampling={}
    for role in ('roots','targets'):
        selections=design['attachments'][role]
        if isinstance(selections,dict): selections=[selections]
        contacts[role]=[];sampling[role]=[]
        for i,selection in enumerate(selections):
            if selection.get('body') in {s['id'] for s in specs if s.get('operation')=='subtract'}:
                raise ValueError('Attachments cannot use a subtractive body')
            points,report=sample_attachment(selection,bodies,seed+i+(0 if role=='roots' else 1009),f'{role}-{i}',(root_radius if role=='roots' else tip_radius)+blend+margin if organic else 0)
            contacts[role].extend(points);sampling[role].append(report)
    network_input={**contacts,'organicPaths':True,'options':design.get('options',{}),'mesh':design.get('mesh',{'voxel':.45,'smooth':.75,'floorY':0,'maxCells':16000000})}
    for mode in ('weave', 'growth'):
        if mode in design:
            network_input[mode] = design[mode]
    output.mkdir(parents=True,exist_ok=True)
    (output/'design.json').write_text(json.dumps(design,indent=2)+'\n')
    (output/'network-input.json').write_text(json.dumps(network_input,indent=2)+'\n')
    if organic:
        network_input['organicPaths']=True
        network_input['fieldSolids']=[distance_grid(bodies[spec['id']],output,f'body-{i}',network_input['mesh'].get('voxel',.45),blend) for i,spec in enumerate(specs) if spec.get('operation','union')=='union']
        (output/'network-input.json').write_text(json.dumps(network_input,indent=2)+'\n')
    surface_file=output/('surface.stl' if organic else 'branches.stl')
    subprocess.run([find_node(),str(ROOT/'scripts/generate.mjs'),str(output/'network-input.json'),str(surface_file),'--defer-shared-cuts','--report',str(output/'network-report.json')],check=True)
    branches=load_exact(surface_file)
    branches.apply_transform(np.linalg.inv(TO_PRINT))
    if not branches.is_volume: raise ValueError('Generated branch STL is not a closed oriented volume')
    branch_solid=as_manifold(branches)
    contact_bounds=[] if organic else shared_contact_planes(contacts)
    landings=[];contact_cutters=[];local_contact_checks=[];debris=[]
    fragment_limit=network_input['mesh'].get('voxel',.45)**3*.25
    network_report=json.loads((output/'network-report.json').read_text())
    graph_nodes=network_report['graph']['nodes']
    unused_roots=set(network_report.get('growth',{}).get('unusedRootIds',[]))
    node_radii={('roots' if n['kind']=='root' else 'targets',n.get('rootId') if n['kind']=='root' else n.get('targetId')):n['radius'] for n in graph_nodes if n['kind'] in ('root','tip')}
    if not organic:
        # Branch-only designs end on their explicit contact planes. No separate
        # cylindrical pads are added, including when no substrate is present.
        for role in ('roots','targets'):
            for contact in contacts[role]:
                if role=='roots' and contact['id'] in unused_roots: continue
                plane=contact.get('contactPlane',{'point':contact,'normal':{'x':0,'y':1 if role=='roots' else -1,'z':0}})
                point=np.array([plane['point'][k] for k in ('x','y','z')],dtype=float)
                normal=np.array([plane['normal'][k] for k in ('x','y','z')],dtype=float);normal/=np.linalg.norm(normal)
                if any(np.allclose(normal,n,atol=1e-8,rtol=0) and abs(normal@point-d)<1e-7 for n,d in contact_bounds): continue
                length=max(.6,network_input['mesh'].get('voxel',.45)*2)
                radius=node_radii[(role,contact['id'])]
                depth=max(radius*3,length*2)
                cutter=trimesh.creation.cylinder(radius=radius+network_input['mesh'].get('voxel',.45)*2,height=depth,sections=32)
                cut_rotation=trimesh.geometry.align_vectors([0,0,1],-normal)
                cut_rotation[:3,3]=point-normal*(depth/2+1e-5)
                cutter.apply_transform(cut_rotation);contact_cutters.append(as_manifold(cutter))
                local_contact_checks.append((point,normal,radius,depth))
        if contact_cutters: branch_solid=branch_solid-md.Manifold.batch_boolean(contact_cutters,md.OpType.Add)
        for normal,offset in contact_bounds: branch_solid=branch_solid.trim_by_plane(normal,offset-1e-5)
        # Local clipping can leave isolated sub-voxel chips at a capsule junction.
        # Filter only generated branch debris; user-supplied bodies are never altered.
        fragment_limit=network_input['mesh'].get('voxel',.45)**3*.25
        parts=branch_solid.decompose()
        debris=[p for p in parts if 0<p.volume()<fragment_limit]
        if debris: branch_solid=md.Manifold.compose([p for p in parts if not 0<p.volume()<fragment_limit])
    clipped=branch_solid.to_mesh()
    clipped_mesh=trimesh.Trimesh(np.asarray(clipped.vert_properties)[:,:3],np.asarray(clipped.tri_verts),process=False)
    clipping_violation=max([max(0,float(np.max(offset-np.asarray(clipped_mesh.vertices)@normal))) for normal,offset in contact_bounds],default=0)
    local_violation=0.
    for point,normal,radius,depth in local_contact_checks:
        delta=np.asarray(clipped_mesh.vertices)-point
        axial=delta@normal
        radial2=np.einsum('ij,ij->i',delta,delta)-axial*axial
        near=(radial2<radius*radius)&(axial>-depth*.5)&(axial<radius)
        local_violation=max(local_violation,float(np.max(-axial[near],initial=0)))
    clipped_mesh.apply_transform(TO_PRINT);clipped_mesh.export(surface_file)
    positive=[branch_solid]
    negative=[]
    for spec in specs:
        op=spec.get('operation','union')
        if op not in ('union','subtract'): raise ValueError('Body operation must be union or subtract')
        if op=='subtract': negative.append(as_manifold(bodies[spec['id']]))
        elif not organic: positive.append(as_manifold(bodies[spec['id']]))
    solid=md.Manifold.batch_boolean(positive,md.OpType.Add)
    if negative: solid=solid-md.Manifold.batch_boolean(negative,md.OpType.Add)
    if solid.status() != md.Error.NoError or solid.is_empty(): raise ValueError(f'Body assembly failed: {solid.status()}')
    # Boolean cap/face coincidences can create edges shorter than STL float32
    # resolution. Remove those slivers before export; validate the STL afresh.
    solid=solid.simplify(1e-4)
    data=solid.to_mesh();mesh=trimesh.Trimesh(vertices=np.asarray(data.vert_properties)[:,:3],faces=np.asarray(data.tri_verts),process=False)
    mesh.apply_transform(TO_PRINT)
    mesh.export(output/'model.stl')
    # Verify the float32 STL that the user will actually receive, not just the Boolean result.
    actual=load_exact(output/'model.stl')
    edges=actual.edges
    graph=coo_matrix((np.ones(len(edges),dtype=np.uint8),(edges[:,0],edges[:,1])),shape=(len(actual.vertices),len(actual.vertices))).tocsr()
    components,labels=connected_components(graph,directed=False)
    triangle=actual.triangles
    face_volume=np.einsum('ij,ij->i',triangle[:,0],np.cross(triangle[:,1],triangle[:,2]))/6
    component_volumes=np.bincount(labels[actual.faces[:,0]],weights=face_volume,minlength=components)
    solid_components=int(np.count_nonzero(component_volumes>0))
    cavities=int(np.count_nonzero(component_volumes<0))
    report={'units':'mm','exportAxis':'Z','sampling':sampling,'triangles':len(actual.faces),
            'watertight':bool(actual.is_watertight),'windingConsistent':bool(actual.is_winding_consistent),
            'components':int(components),'solidComponents':solid_components,'enclosedCavities':cavities,
            'componentVolumesMm3':component_volumes.tolist(),'volumeMm3':float(actual.volume),'boundsMm':actual.bounds.tolist(),
            'sha256':hashlib.sha256((output/'model.stl').read_bytes()).hexdigest(),
            'printability':'NOT_CERTIFIED: axis constraints do not prove layer support, collision avoidance or strength',
            'layerSupportChecked':False,'selfIntersectionsChecked':False}
    report['junctionMode']='implicit-smooth-union' if organic else 'plane-cuts'
    report['contactPlaneChecksApplicable']=not organic
    report['junctionBlendMm']=blend if organic else 0
    report['rootRadiusBoundMm']=root_radius
    footprint={}
    for role in ('roots','targets'):
        active=[p for p in contacts[role] if role != 'roots' or p['id'] not in unused_roots]
        margins=[p['surfaceClearanceMm']-node_radii[(role,p['id'])]-blend for p in active if 'surfaceClearanceMm' in p]
        footprint[role]={'verifiedContacts':len(margins),'totalContacts':len(active),'minimumMarginMm':min(margins) if margins else None}
    if unused_roots:
        footprint['roots']['unusedRootIds']=sorted(unused_roots)
    report['contactFootprints']=footprint
    report['exportSimplificationToleranceMm']=1e-4
    report['sharedContactPlanes']=len(contact_bounds)
    report['individualContactLandings']=len(landings)
    report['localContactCuts']=len(contact_cutters)
    report['maxLocalPlaneViolationMm']=local_violation
    report['maxSharedPlaneViolationMm']=clipping_violation
    report['contactPlaneToleranceMm']=2e-5
    report['removedBranchFragments']={'count':len(debris),'volumeMm3':sum(p.volume() for p in debris),'thresholdMm3':fragment_limit}
    footprint_passed=not organic or all(s['minimumMarginMm'] is None or s['minimumMarginMm']>=0 for s in footprint.values())
    report['passed']=bool(report['watertight'] and report['windingConsistent'] and solid_components==1 and not np.any(component_volumes==0) and actual.volume>0 and max(clipping_violation,local_violation)<=report['contactPlaneToleranceMm'] and footprint_passed)
    (output/'build-report.json').write_text(json.dumps(report,indent=2)+'\n')
    if not report['passed']: raise ValueError('Exported assembly failed geometry/contact checks; inspect build-report.json')
    if audit:
        environment=os.environ.copy()
        if Path(sys.prefix).resolve() != (ROOT / '.venv').resolve():
            runtime = str(ROOT / '.runtime' / 'python')
            environment['PYTHONPATH'] = os.pathsep.join(filter(None, [runtime, environment.get('PYTHONPATH')]))
        audit_path = output / 'stl-audit.json'
        result=subprocess.run([sys.executable,str(ROOT/'scripts/audit_stl.py'),str(output/'model.stl'),'--self-intersections','--report',str(audit_path)],env=environment)
        audit_report = json.loads(audit_path.read_text()) if audit_path.is_file() else {}
        report['selfIntersectionsChecked'] = audit_report.get('self_intersections_checked', False)
        if audit_report:
            report['stlAudit'] = audit_path.name
        report['auditPassed'] = result.returncode == 0 and report['selfIntersectionsChecked'] and audit_report.get('passed', False)
        report['passed']=report['passed'] and report['auditPassed']
        (output/'build-report.json').write_text(json.dumps(report,indent=2)+'\n')
        if not report['auditPassed']:
            raise ValueError('STL audit did not pass; inspect build-report.json and the audit output')
    print(json.dumps({'model':str(output/'model.stl'),'report':str(output/'build-report.json'),'passed':True,'printability':report['printability']}),flush=True)
    return report

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('design')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--output', help='build into a new or empty directory')
    mode.add_argument('--inspect', action='store_true', help='print body bounds, dimensions and volumes in design coordinates')
    parser.add_argument('--audit', action='store_true')
    args=parser.parse_args()
    if args.inspect and args.audit:
        parser.error('--audit requires --output')
    try:
        if args.inspect:
            inspect_design(args.design)
        else:
            build_design(args.design, args.output, args.audit)
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f'Build failed: {exc}',file=sys.stderr);return 2
    return 0

if __name__=='__main__': sys.exit(main())
