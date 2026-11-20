"""Exercise the support-free profile on the written STL."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import manifold3d
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[1]


class PrintLayerTests(unittest.TestCase):
    def run_script(self, name, *args):
        return subprocess.run([sys.executable, str(ROOT/'scripts'/name), *map(str,args)],
                              capture_output=True, text=True)

    def test_contour_adaptation_removes_an_overhang_and_preserves_a_closed_model(self):
        with tempfile.TemporaryDirectory() as directory:
            source, final = (Path(directory)/name for name in ('raw.stl','fixed.stl'))
            model = manifold3d.Manifold.cube([4,5,3]).translate([-2,0,0])
            ledge = manifold3d.Manifold.cube([7,5,2]).translate([-3.5,0,2.8])
            mesh = (model+ledge).to_mesh()
            trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],
                            np.asarray(mesh.tri_verts), process=False).export(source)
            before = self.run_script('check_print_layers.py',source)
            self.assertEqual(before.returncode,2,before.stderr)
            self.assertGreater(json.loads(before.stdout)['failedLayerPairs'],0)
            adapted = self.run_script('adapt_print_layers.py',source,final)
            self.assertEqual(adapted.returncode,0,adapted.stderr)
            after = self.run_script('check_print_layers.py',final)
            self.assertEqual(after.returncode,0,after.stderr)
            self.assertEqual(json.loads(after.stdout)['failedLayerPairs'],0)
            fixed = trimesh.load(final)
            self.assertTrue(fixed.is_volume)
            self.assertEqual(len(fixed.split()),1)

    def test_minimum_width_removes_a_supported_but_too_thin_fin(self):
        with tempfile.TemporaryDirectory() as directory:
            source, final = (Path(directory)/name for name in ('raw.stl','fixed.stl'))
            body = manifold3d.Manifold.cube([5,5,3])
            fin = manifold3d.Manifold.cube([4,.35,3]).translate([4.5,2,0])
            mesh = (body+fin).to_mesh()
            trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],
                            np.asarray(mesh.tri_verts),process=False).export(source)
            before = self.run_script('check_print_layers.py',source,'--min-width',2.7)
            self.assertEqual(before.returncode,2,before.stderr)
            report = json.loads(before.stdout)
            self.assertEqual(report['failedLayerPairs'],0)
            self.assertGreater(report['thinLayerCount'],0)
            adaptation = self.run_script('adapt_print_layers.py',source,final,'--min-width',2.8)
            self.assertEqual(adaptation.returncode,0,adaptation.stderr)
            after = self.run_script('check_print_layers.py',final,'--min-width',2.7)
            self.assertEqual(after.returncode,0,after.stderr+after.stdout)
            self.assertLess(trimesh.load(final).bounds[1,0],6.)

    def test_height_export_uses_exact_whole_layers_and_checks_scaled_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, result, design = (root/name for name in ('raw.stl','120.stl','design.json'))
            mesh = manifold3d.Manifold.cube([4,4,4]).translate([-2,-2,0]).to_mesh()
            trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],
                            np.asarray(mesh.tri_verts), process=False).export(source)
            adapted = self.run_script('adapt_print_layers.py',source,result,'--height',6.0)
            self.assertEqual(adapted.returncode,0,adapted.stderr)
            self.assertEqual(json.loads(adapted.stdout)['layers'],30)
            self.assertAlmostEqual(trimesh.load(result).extents[2],6.,places=4)
            self.assertEqual(self.run_script('check_print_layers.py',result).returncode,0)
            design.write_text(json.dumps({'links':[{'points':[
                {'x':0,'y':.4,'z':0},{'x':0,'y':3.6,'z':0}]}]}))
            checked = self.run_script('check_branch_width.py',result,design,'--path-group','links','--scale',1.5)
            self.assertEqual(checked.returncode,0,checked.stderr)
            checked = self.run_script('check_branch_width.py',result,design,'--path-group','links','--scale',1.5,'--min-width',7)
            self.assertEqual(checked.returncode,2,checked.stderr)

    def test_flat_base_brings_the_full_lower_footprint_onto_the_bed(self):
        with tempfile.TemporaryDirectory() as directory:
            source, final = (Path(directory)/name for name in ('raw.stl','flat.stl'))
            foot = manifold3d.Manifold.cube([4,5,1])
            ledge = manifold3d.Manifold.cube([6,5,1.3]).translate([-1,0,.3])
            mesh = (foot+ledge).to_mesh()
            trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],
                            np.asarray(mesh.tri_verts),process=False).export(source)
            result = self.run_script('flatten_print_base.py',source,final,'--base-layers',4)
            self.assertEqual(result.returncode,0,result.stderr)
            report = json.loads(result.stdout)
            self.assertAlmostEqual(report['heightMm'],1.6,places=5)
            self.assertGreater(report['floorAreaMm2'],30.)
            fixed = trimesh.load(final)
            self.assertTrue(fixed.is_volume)
            off_bed = ((fixed.face_normals[:,2]<-.01) & (fixed.triangles_center[:,2]>.00001) &
                       (fixed.triangles_center[:,2]<.79))
            self.assertFalse(off_bed.any())


if __name__ == '__main__':
    unittest.main()
