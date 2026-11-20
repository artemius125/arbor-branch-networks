"""Behavioral checks for real surfaces, transforms and imported mesh axes."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
import json
import numpy as np
import trimesh

ROOT=Path(__file__).resolve().parents[1]
loader=importlib.util.spec_from_file_location('build_design',ROOT/'scripts/build_design.py')
workflow=importlib.util.module_from_spec(loader);loader.loader.exec_module(workflow)

class SurfaceTests(unittest.TestCase):
    def test_non_coplanar_contacts_blend_into_the_actual_body_without_landing_cylinders(self):
        design={'units':'mm','printAxis':'Y','bodies':[
            {'id':'base','source':{'kind':'box','size':[16,3,16]},'transform':{'translation':[0,1.5,0]}},
            {'id':'top','source':{'kind':'box','size':[12,12,12]},'transform':{'rotationDeg':[0,0,35],'translation':[0,24,0]}}],
            'attachments':{'roots':{'points':[{'x':0,'y':3,'z':0}]},'targets':{'body':'top','direction':[0,-1,0],'minDot':.2,'count':8}},
            'options':{'seed':12,'maxAngle':45},'mesh':{'voxel':.6,'smooth':.75,'maxCells':2000000}}
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'input.json';source.write_text(json.dumps(design))
            report=workflow.build_design(source,Path(directory)/'output')
            self.assertTrue(report['passed']);self.assertEqual(report['junctionMode'],'implicit-smooth-union')
            self.assertEqual(report['individualContactLandings'],0)
            self.assertEqual(report['localContactCuts'],0)
            self.assertEqual(report['contactFootprints']['targets']['verifiedContacts'],8)
            self.assertGreaterEqual(report['contactFootprints']['targets']['minimumMarginMm'],.6)

    def test_root_patch_erosion_reserves_the_entire_footprint_and_ignores_the_face_diagonal(self):
        mesh=workflow.read_body({'id':'base','source':{'kind':'box','size':[30,3,24]}},ROOT)
        points,report=workflow.sample_attachment({'body':'base','count':12,'direction':[0,1,0],'minDot':.99,'edgeClearance':0},{'base':mesh},5,'roots',5)
        self.assertGreaterEqual(report['minimumEdgeClearanceMm'],5)
        for p in points:
            self.assertLessEqual(abs(p['x']),15-5+1e-9)
            self.assertLessEqual(abs(p['z']),12-5+1e-9)
        self.assertTrue(any(p['x']<0 for p in points) and any(p['x']>0 for p in points))

    def test_distance_grid_preserves_xyz_axes_and_surface_distance(self):
        mesh=trimesh.creation.box(extents=[8,4,6]);mesh.apply_translation([3,15,-2])
        with tempfile.TemporaryDirectory() as directory:
            spec=workflow.distance_grid(mesh,Path(directory),'box',.5,1.2)
            nx,ny,nz=spec['dimensions'];values=np.fromfile(Path(directory)/spec['path'],dtype='<f4').reshape(nz,ny,nx)
            def sample(point):
                x,y,z=np.rint((np.asarray(point)-spec['origin'])/.5).astype(int)
                return values[z,y,x]
            self.assertLess(sample([3,15,-2]),-1.5)
            self.assertAlmostEqual(float(sample([8,15,-2])),1,delta=.3)
            self.assertAlmostEqual(float(sample([3,18,-2])),1,delta=.3)

    def test_organic_union_preserves_a_closed_cavity_in_the_supplied_body(self):
        outer=trimesh.creation.box(extents=[12,12,12]);inner=trimesh.creation.box(extents=[6,6,6])
        native=workflow.as_manifold(outer)-workflow.as_manifold(inner)
        data=native.to_mesh()
        design={'units':'mm','printAxis':'Y','bodies':[
            {'id':'base','source':{'kind':'box','size':[20,3,20]},'transform':{'translation':[0,1.5,0]}},
            {'id':'hollow','source':{'kind':'mesh','vertices':np.asarray(data.vert_properties)[:,:3].tolist(),'faces':np.asarray(data.tri_verts).tolist()},'transform':{'translation':[0,24,0]}}],
            'attachments':{'roots':{'points':[{'x':0,'y':2.5,'z':0,'contactPlane':{'point':{'x':0,'y':3,'z':0},'normal':{'x':0,'y':1,'z':0}}}]},'targets':{'points':[{'x':0,'y':18.5,'z':0,'contactPlane':{'point':{'x':0,'y':18,'z':0},'normal':{'x':0,'y':-1,'z':0}}}]}},
            'mesh':{'voxel':.65,'smooth':.75,'maxCells':2000000}}
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'input.json';source.write_text(json.dumps(design))
            report=workflow.build_design(source,Path(directory)/'output')
            self.assertTrue(report['passed']);self.assertEqual(report['solidComponents'],1)
            self.assertGreaterEqual(report['enclosedCavities'],1)

    def test_flat_contacts_without_either_substrate(self):
        design={'units':'mm','printAxis':'Y','bodies':[],
                'attachments':{'roots':{'points':[{'x':0,'y':3,'z':0}]},'targets':{'points':[{'x':1,'y':20,'z':0}]}},
                'mesh':{'voxel':.6,'smooth':.75,'maxCells':1000000}}
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'input.json';source.write_text(json.dumps(design))
            report=workflow.build_design(source,Path(directory)/'output')
            self.assertTrue(report['passed']);self.assertEqual(report['sharedContactPlanes'],2)
            self.assertGreaterEqual(report['boundsMm'][0][2],3-2e-5)
            self.assertLessEqual(report['boundsMm'][1][2],20+2e-5)

    def test_tilted_contacts_follow_real_plane_and_are_repeatable(self):
        mesh=workflow.read_body({'id':'plate','source':{'kind':'box','size':[30,3,20]},'transform':{'rotationDeg':[0,0,25],'translation':[3,40,-2]}},ROOT)
        spec={'body':'plate','direction':[0,-1,0],'minDot':.95*np.cos(np.radians(25)),'count':35,'embed':.4}
        contacts,report=workflow.sample_attachment(spec,{'plate':mesh},42,'targets')
        same,_=workflow.sample_attachment(spec,{'plate':mesh},42,'targets')
        self.assertEqual(contacts,same)
        matrix=trimesh.transformations.euler_matrix(0,0,np.radians(25));matrix[:3,3]=[3,40,-2]
        points=np.array([[p['x'],p['y'],p['z']] for p in contacts])
        local=trimesh.transformations.transform_points(points,np.linalg.inv(matrix))
        np.testing.assert_allclose(local[:,1],-1.5+.4,atol=1e-10)
        self.assertGreater(np.ptp(points[:,1]),5,'contact heights must follow the tilt')
        self.assertEqual(report['selectedFaces'],2)

    def test_curved_surface_selects_many_real_triangles(self):
        mesh=workflow.read_body({'id':'sphere','source':{'kind':'sphere','radius':12},'transform':{'translation':[0,40,0]}},ROOT)
        contacts,report=workflow.sample_attachment({'body':'sphere','count':40,'direction':[0,-1,0],'minDot':.2,'embed':.3},{'sphere':mesh},4,'targets')
        self.assertGreater(report['selectedFaces'],20)
        points=np.array([[p['x'],p['y'],p['z']] for p in contacts])
        self.assertTrue(np.all(points[:,1]<40))
        self.assertGreater(np.ptp(points[:,1]),5)
        self.assertTrue(np.all(np.linalg.norm(points-[0,40,0],axis=1)<12))

    def test_imported_stl_axes_are_converted_once(self):
        mesh=trimesh.creation.box(extents=[12,8,6]);mesh.apply_translation([3,15,-4])
        printed=mesh.copy();printed.apply_transform(workflow.TO_PRINT)
        with tempfile.TemporaryDirectory() as directory:
            printed.export(Path(directory)/'input.stl')
            inches = printed.copy()
            inches.apply_scale(1 / 25.4)
            inches.export(Path(directory)/'inches.stl')
            scaled = workflow.read_body({'id':'scaled','source':{'kind':'file','path':'inches.stl','axes':'Z_UP','scaleToMm':25.4},'transform':{'translation':[2,3,4]}},Path(directory))
            np.testing.assert_allclose(scaled.bounds, mesh.bounds + [2,3,4], atol=2e-6)
            with self.assertRaisesRegex(ValueError, 'scaleToMm'):
                workflow.read_body({'id':'scaled','source':{'kind':'file','path':'inches.stl','axes':'Z_UP','scaleToMm':0}},Path(directory))
            loaded=workflow.read_body({'id':'loaded','source':{'kind':'file','path':'input.stl','axes':'Z_UP'}},Path(directory))
            np.testing.assert_allclose(loaded.bounds,mesh.bounds,atol=1e-6)
            with self.assertRaisesRegex(ValueError,'axes'):
                workflow.read_body({'id':'loaded','source':{'kind':'file','path':'input.stl'}},Path(directory))

    def test_inline_mesh_accepts_closed_volume_and_rejects_open_surface(self):
        mesh=trimesh.creation.box()
        source={'kind':'mesh','vertices':mesh.vertices.tolist(),'faces':mesh.faces.tolist()}
        accepted=workflow.read_body({'id':'mesh','source':source},ROOT)
        self.assertTrue(accepted.is_volume)
        source['faces']=source['faces'][:-1]
        with self.assertRaisesRegex(ValueError,'closed'):
            workflow.read_body({'id':'mesh','source':source},ROOT)

    def test_empty_face_selection_is_rejected(self):
        mesh=trimesh.creation.box()
        with self.assertRaisesRegex(ValueError,'No faces'):
            workflow.sample_attachment({'body':'box','count':2,'direction':[0,-1,0],'minDot':1,'faces':[0]},{'box':mesh},1,'targets')

if __name__=='__main__': unittest.main()
