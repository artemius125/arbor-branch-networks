import importlib.util
from pathlib import Path
import unittest
from shapely.geometry import box
loader=importlib.util.spec_from_file_location('layer_geometry',Path(__file__).resolve().parents[1]/'scripts/layer_geometry.py')
checks=importlib.util.module_from_spec(loader);loader.loader.exec_module(checks)

class BridgeTests(unittest.TestCase):
    def test_only_an_enclosed_hole_with_a_short_supported_span_qualifies(self):
        hole=box(2,2,2.6,5);previous=box(0,0,10,10).difference(hole)
        covered,span=checks.enclosed_microbridges(previous,hole,.8)
        self.assertAlmostEqual(covered.area,hole.area);self.assertAlmostEqual(span,.6)
        self.assertTrue(checks.enclosed_microbridges(previous,box(10,2,10.3,3),.8)[0].is_empty)
        self.assertTrue(checks.enclosed_microbridges(previous,hole,0)[0].is_empty)

    def test_a_wide_hole_and_a_floating_island_are_rejected(self):
        hole=box(2,2,4,4);previous=box(0,0,10,10).difference(hole)
        self.assertTrue(checks.enclosed_microbridges(previous,hole,.8)[0].is_empty)
        self.assertTrue(checks.enclosed_microbridges(box(0,0,1,1),box(4,4,4.5,4.5),.8)[0].is_empty)

    def test_open_gap_requires_two_real_anchors_and_cantilevers_never_qualify(self):
        previous=box(-2,-1,0,1).union(box(.5,-1,2,1));gap=box(.05,-.5,.45,.5)
        covered,span=checks.supported_microbridges(previous,gap,.8)
        self.assertAlmostEqual(covered.area,gap.area,places=8);self.assertLessEqual(span,.8)
        self.assertTrue(checks.supported_microbridges(box(-2,-1,0,1),gap,.8)[0].is_empty)
        self.assertTrue(checks.supported_microbridges(box(-2,-1,0,1),box(4,4,4.5,4.5),.8)[0].is_empty)

    def test_long_span_cannot_be_hidden_by_bridge_classification(self):
        previous=box(-2,-1,0,1).union(box(2,-1,4,1));gap=box(.5,-.5,1.5,.5)
        self.assertTrue(checks.supported_microbridges(previous,gap,.8)[0].is_empty)

if __name__=='__main__':unittest.main()
