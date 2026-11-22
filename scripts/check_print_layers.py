#!/usr/bin/env python3
"""Check geometric support between every pair of sections of a binary Z-up STL."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from shapely import build_area, linestrings, multilinestrings
from shapely.geometry import GeometryCollection

STL_TRIANGLE = np.dtype([('normal','<f4',(3,)), ('vertices','<f4',(3,3)), ('attr','<u2')])


class Slicer:
    def __init__(self, path):
        with path.open('rb') as stream:
            stream.seek(80)
            count = int.from_bytes(stream.read(4), 'little')
        if count == 0 or path.stat().st_size != 84 + count * STL_TRIANGLE.itemsize:
            raise ValueError('Expected a nonempty binary STL')
        self.triangles = np.memmap(path, mode='r', dtype=STL_TRIANGLE, offset=84)['vertices']
        if not np.isfinite(self.triangles).all():
            raise ValueError('STL contains non-finite coordinates')
        low = self.triangles[:,:,2].min(axis=1).astype(np.float64)
        self.high = self.triangles[:,:,2].max(axis=1).astype(np.float64)
        self.order = np.argsort(low)
        self.low = low[self.order]
        self.max_span = float(np.max(self.high-low))
        self.bounds = float(self.low[0]), float(np.max(self.high))

    def section(self, z):
        lo, hi = self.low.searchsorted([z-self.max_span-1e-5, z], side='right')
        indices = self.order[lo:hi]
        starts = self.triangles[indices[self.high[indices] > z]].astype(np.float64)
        if not len(starts):
            return GeometryCollection()
        ends = np.roll(starts, -1, axis=1)
        cross = (starts[:,:,2] <= z) != (ends[:,:,2] <= z)
        a, b = starts[cross], ends[cross]
        flip = a[:,2] > b[:,2]
        lower = np.where(flip[:,None], b, a)
        upper = np.where(flip[:,None], a, b)
        a, b = lower, upper
        t = (z-a[:,2])/(b[:,2]-a[:,2])
        segments = (a[:,:2] + t[:,None]*(b[:,:2]-a[:,:2])).reshape(-1,2,2)
        segments = segments[np.any(segments[:,0] != segments[:,1], axis=1)]
        contours = multilinestrings(linestrings(segments))
        area = build_area(contours)
        if abs(area.boundary.length - contours.length) > max(.002, contours.length*1e-5):
            raise ValueError(f'Section has unclosed or overlapping contours at Z={z:.4f} ({area.boundary.length:.3f}/{contours.length:.3f} mm)')
        return area



def minimum_width_section(section, width):
    """Keep material covered by disks of the specified diameter."""
    if width == 0 or section.is_empty:
        return section
    radius = width/2
    centers = section.buffer(-radius, quad_segs=16)
    return section.intersection(centers.buffer(radius, quad_segs=16))


def check(path, layer, angle, tolerance, minimum_width=0):
    slicer = Slicer(path)
    bottom, top = slicer.bounds
    if abs(bottom) > .01:
        raise ValueError(f'Model must sit on Z=0, got Z={bottom:.4f}')
    allowance = layer*math.tan(math.radians(angle))
    previous = None
    first_area = 0.
    layers = []
    thin_layers = []
    for index in range(math.ceil(top/layer)):
        z = (index+.5)*layer
        if z >= top:
            break
        section = slicer.section(z)
        if previous is None and section.is_empty:
            raise ValueError('First layer has no material')
        if previous is None:
            first_area = section.area
        if previous is not None:
            reach = previous.buffer(allowance+tolerance, quad_segs=16)
            uncovered = section.difference(reach)
            components = section.geoms if hasattr(section, 'geoms') else (section,)
            new_islands = sum(part.area > 1e-5 and part.intersection(reach).area <= 1e-5
                              for part in components)
            layers.append({'zMm': z, 'unsupportedAreaMm2': uncovered.area,
                           'sectionAreaMm2': section.area, 'unsupportedIslands': new_islands})
        if minimum_width:
            restored = minimum_width_section(section,minimum_width)
            thin = section.difference(restored.buffer(tolerance,quad_segs=16)).area
            if thin > 1e-5:
                thin_layers.append({'zMm':z,'thinAreaMm2':thin})
        previous = section
    failed = [entry for entry in layers if entry['unsupportedAreaMm2'] > 1e-5]
    with path.open('rb') as stream:
        sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
    return {
        'passed': not failed and not thin_layers, 'sha256': sha256, 'layerMm': layer, 'angleFromVerticalDeg': angle,
        'toleranceMm': tolerance, 'lateralAllowanceMm': allowance, 'checkedLayerPairs': len(layers),
        'firstLayerAreaMm2': first_area,
        'layersWithUnsupportedIslands': sum(entry['unsupportedIslands'] > 0 for entry in layers),
        'failedLayerPairs': len(failed), 'worstUnsupportedAreaMm2': max(
            (entry['unsupportedAreaMm2'] for entry in layers), default=0.),
        'totalUnsupportedAreaMm2': sum(entry['unsupportedAreaMm2'] for entry in layers),
        'layers': layers,
        **({'minimumWidthMm':minimum_width,'thinLayerCount':len(thin_layers),'thinLayers':thin_layers}
           if minimum_width else {}),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stl', type=Path)
    parser.add_argument('--layer', type=float, default=.2)
    parser.add_argument('--angle', type=float, default=45)
    parser.add_argument('--tolerance', type=float, default=.03)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--min-width', type=float, default=0, help='minimum printable in-plane feature width (mm)')
    args = parser.parse_args()
    if not (all(map(math.isfinite, (args.layer,args.angle,args.tolerance,args.min_width))) and
            args.layer > 0 and 0 < args.angle < 85 and args.tolerance >= 0 and args.min_width >= 0):
        parser.error('Invalid layer height, angle or tolerance')
    try:
        report = check(args.stl, args.layer, args.angle, args.tolerance, args.min_width)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    if args.report:
        args.report.write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k not in ('layers','thinLayers')},indent=2),flush=True)
    return 0 if report['passed'] else 2


if __name__ == '__main__':
    raise SystemExit(main())
