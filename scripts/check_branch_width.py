#!/usr/bin/env python3
"""Measure continuous material along designed links in an exported Z-up STL."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from shapely import contains, distance, points

from check_print_layers import Slicer


def measure(stl, design, groups, bed_groups, layer, scale, minimum):
    model = Slicer(stl)
    if abs(model.bounds[0]) > .01:
        raise ValueError('STL must sit on Z=0')
    design = json.loads(design.read_text())
    samples = {}
    widths = {}
    for group, on_bed in [(name,False) for name in groups]+[(name,True) for name in bed_groups]:
        for index, path in enumerate(design[group]):
            key = (group,index)
            coords = np.asarray([[p['x'],-p['z'],p['y']] for p in path['points']])*scale
            if len(coords)<2 or not np.isfinite(coords).all():
                raise ValueError(f'Invalid path {group}[{index}]')
            widths[key] = []
            if on_bed:
                samples.setdefault(0,[]).extend((key,xy) for xy in coords[:,:2])
                continue
            if coords[-1,2]<coords[0,2]:
                coords=coords[::-1]
            if np.any(np.diff(coords[:,2])<=0):
                raise ValueError(f'Expected one rising leg in {group}[{index}]')
            first = max(0,math.ceil(coords[0,2]/layer-.5))
            last = math.floor(coords[-1,2]/layer-.5)
            for i in range(first,last+1):
                height=(i+.5)*layer
                xy=[np.interp(height,coords[:,2],coords[:,axis]) for axis in (0,1)]
                samples.setdefault(i,[]).append((key,xy))

    for i, probes in sorted(samples.items()):
        contour=model.section((i+.5)*layer)
        centers=points(np.asarray([xy for _,xy in probes]))
        signed=distance(contour.boundary,centers)*np.where(contains(contour,centers),1,-1)
        for (key,_), radius in zip(probes,signed):
            widths[key].append(2*float(radius) if math.isfinite(radius) else -1.)

    links=[{'group':group,'index':index,'samples':len(values),
            'minimumCenteredWidthMm':min(values) if values else None}
           for (group,index),values in widths.items()]
    passed=bool(links) and all(link['minimumCenteredWidthMm'] is not None and
                               link['minimumCenteredWidthMm']>=minimum
                               for link in links)
    with stl.open('rb') as stream:
        sha=hashlib.file_digest(stream,'sha256').hexdigest()
    return {'passed':passed,'sha256':sha,'layerMm':layer,'scale':scale,
            'minimumRequiredMm':minimum,'links':links}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stl',type=Path)
    parser.add_argument('design',type=Path)
    parser.add_argument('--path-group',action='append',default=[])
    parser.add_argument('--bed-group',action='append',default=[])
    parser.add_argument('--layer',type=float,default=.2)
    parser.add_argument('--scale',type=float,default=1.)
    parser.add_argument('--min-width',type=float,default=2.7)
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    if not all(math.isfinite(v) and v>0 for v in (args.layer,args.scale,args.min_width)):
        parser.error('Layer height, scale and minimum width must be finite and positive')
    if not args.path_group and not args.bed_group:
        parser.error('Specify at least one path or bed group')
    try:
        report=measure(args.stl,args.design,args.path_group,args.bed_group,args.layer,args.scale,args.min_width)
    except (ValueError,OSError,KeyError) as exc:
        parser.error(str(exc))
    if args.report:
        args.report.write_text(json.dumps(report,indent=2)+'\n')
    observed=min((link['minimumCenteredWidthMm'] for link in report['links']
                  if link['minimumCenteredWidthMm'] is not None),default=None)
    print(json.dumps({'passed':report['passed'],'links':len(report['links']),
                      'minimumCenteredWidthMm':observed},indent=2))
    return 0 if report['passed'] else 2


if __name__=='__main__':
    raise SystemExit(main())
