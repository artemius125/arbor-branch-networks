#!/usr/bin/env python3
"""Independent checks on the actual binary STL, without auto-repair."""
import argparse,json,os,sys,hashlib
from importlib.metadata import version
import numpy as np
import trimesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
import manifold3d

parser=argparse.ArgumentParser();parser.add_argument('stl');parser.add_argument('--report');parser.add_argument('--self-intersections',action='store_true');args=parser.parse_args()
raw=np.memmap(args.stl,dtype=np.dtype([('normal','<f4',(3,)),('vertices','<f4',(3,3)),('attribute','<u2')]),mode='r',offset=84)
with open(args.stl,'rb')as f:f.seek(80);declared=int.from_bytes(f.read(4),'little')
flat=raw['vertices'].reshape(-1,3)
v,inverse=np.unique(flat,axis=0,return_inverse=True);faces=inverse.reshape(-1,3)
finite=bool(np.isfinite(v).all());tri=v[faces].astype(np.float64)
cross=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]);areas=np.linalg.norm(cross,axis=1)*.5
zero=int(np.sum(areas<=1e-14));near=int(np.sum((areas>1e-14)&(areas<1e-8)))
canonical=np.sort(faces,axis=1);duplicates=len(faces)-len(np.unique(canonical,axis=0))
edges=faces[:,[[0,1],[1,2],[2,0]]].reshape(-1,2).astype(np.uint64)
lo=edges.min(axis=1);hi=edges.max(axis=1);keys=(lo<<np.uint64(32))|hi
order=np.argsort(keys);sorted_keys=keys[order];unique,start,counts=np.unique(sorted_keys,return_index=True,return_counts=True)
sign=np.where(edges[:,0]<edges[:,1],1,-1).astype(np.int32);balances=np.add.reduceat(sign[order],start)
boundaries=int(np.sum(counts==1));nonmanifold=int(np.sum(counts>2));winding=int(np.sum((counts==2)&(balances!=0)))
left=(unique>>np.uint64(32)).astype(np.int64);right=(unique&np.uint64(0xffffffff)).astype(np.int64)
graph=coo_matrix((np.ones(len(left),dtype=np.uint8),(left,right)),shape=(len(v),len(v))).tocsr()
components,labels=connected_components(graph,directed=False)
volume=float(np.einsum('ij,ij->i',tri[:,0],np.cross(tri[:,1],tri[:,2])).sum()/6)
status='not checked';manifold_volume=None
try:
 manifold=manifold3d.Manifold(manifold3d.Mesh(v.astype(np.float32),faces.astype(np.uint32)))
 status=str(manifold.status());manifold_volume=float(manifold.volume())
except Exception as exc:status=str(exc)
report={'tools':{name:version(name) for name in ['numpy','trimesh','scipy','manifold3d']},'file':os.path.basename(args.stl),'binary_size_valid':os.path.getsize(args.stl)==84+declared*50,'triangles':len(faces),'vertices_exact_weld':len(v),'finite':finite,'zero_area_triangles':zero,'near_zero_area_triangles':near,'duplicate_triangles':duplicates,'boundary_edges':boundaries,'non_manifold_edges':nonmanifold,'inconsistent_winding_edges':winding,'connected_components':int(components),'signed_volume_mm3':volume,'bounds_mm':v.min(axis=0).tolist()+v.max(axis=0).tolist(),'manifold_status':status,'manifold_volume_mm3':manifold_volume}
if args.self_intersections:
 import pymeshlab
 from meshlib import mrmeshpy as mr
 report['tools']['meshlib-core']=version('meshlib-core')
 report['tools']['pymeshlab']=version('pymeshlab')
 ms=pymeshlab.MeshSet();ms.add_mesh(pymeshlab.Mesh(v.astype(np.float64),faces.astype(np.int32)))
 ms.compute_selection_by_self_intersections_per_face()
 report['meshlab_selected_faces']=int(ms.current_mesh().selected_face_number())
 exact_mesh=mr.loadMesh(args.stl)
 report['self_intersection_pairs']=len(mr.findSelfCollidingTriangles(mr.MeshPart(exact_mesh)))
 report['topology']=ms.get_topological_measures()
report['self_intersections_checked']=args.self_intersections
with open(args.stl,'rb')as f:report['sha256']=hashlib.file_digest(f,'sha256').hexdigest()
report['passed']=bool(report['binary_size_valid'] and finite and zero==0 and duplicates==0 and boundaries==0 and nonmanifold==0 and winding==0 and volume>0 and status=='Error.NoError' and report.get('self_intersection_pairs',0)==0)
text=json.dumps(report,indent=2);print(text,flush=True)
if args.report:
 with open(args.report,'w')as f:f.write(text+'\n')
sys.exit(0 if report['passed'] else 2)
