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
    def test_non_coplanar_contacts_are_cut_by_each_face_plane(self):
        design={'units':'mm','printAxis':'Y','bodies':[
            {'id':'base','source':{'kind':'box','size':[16,3,16]},'transform':{'translation':[0,1.5,0]}},
            {'id':'top','source':{'kind':'box','size':[12,12,12]},'transform':{'rotationDeg':[0,0,35],'translation':[0,24,0]}}],
            'attachments':{'roots':{'points':[{'x':0,'y':3,'z':0}]},'targets':{'body':'top','direction':[0,-1,0],'minDot':.2,'count':8}},
            'options':{'seed':12,'maxAngle':45},'mesh':{'voxel':.6,'smooth':.75,'maxCells':2000000}}
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'input.json';source.write_text(json.dumps(design))
            report=workflow.build_design(source,Path(directory)/'output')
            self.assertTrue(report['passed']);self.assertEqual(report['localContactCuts'],8)
            self.assertLessEqual(report['maxLocalPlaneViolationMm'],report['contactPlaneToleranceMm'])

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
