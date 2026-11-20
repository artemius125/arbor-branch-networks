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


if __name__ == '__main__':
    unittest.main()
