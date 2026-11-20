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


if __name__ == '__main__':
    unittest.main()
