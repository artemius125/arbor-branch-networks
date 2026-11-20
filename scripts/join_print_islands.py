#!/usr/bin/env python3
"""Join small starts of floating contours to nearby material with smooth gussets."""
import argparse
import json
import math
from pathlib import Path

import manifold3d
import numpy as np
import trimesh
from shapely import get_parts
from shapely.geometry import Point
from shapely.ops import nearest_points

from build_design import as_manifold, exact_mesh, load_exact
from check_print_layers import Slicer


def join(source, output, layer):
    slicer = Slicer(source)
    if abs(slicer.bounds[0])>.01:
        raise ValueError('STL must start at Z=0')
    lower = slicer.section(layer/2)
    braces = []
    for index in range(1,math.ceil(slicer.bounds[1]/layer)):
        z = (index+.5)*layer
        if z >= slicer.bounds[1]:
            break
        current = slicer.section(z)
        for part in get_parts(current):
            if part.area<.000004 or part.intersection(lower).area>=part.area*.2:
                continue
            if part.area>.25:
                raise ValueError(f'Region at Z={z:.3f} is too large for local repair')
            center = part.representative_point()
            for rise in (1.2,1.6,2.,2.6,3.4,4.2,5.2,6.2,7.2):
                if z-rise<=0:
                    break
                interior = slicer.section(z-rise).buffer(-.37)
                if interior.is_empty:
                    continue
                anchor = nearest_points(center,interior)[1]
                if center.distance(anchor)<=.90*rise:
                    break
            else:
                raise ValueError(f'No embedded anchor for region at Z={z:.3f}')
            if z-rise<=0:
                raise ValueError(f'No bridge can originate below Z={z:.3f}')
            radius = max(.22,max(center.distance(Point(x,y)) for x,y in part.exterior.coords)+.065)
            start = manifold3d.Manifold.sphere(.34,16).translate([anchor.x,anchor.y,z-rise])
            end = manifold3d.Manifold.sphere(radius,16).translate([center.x,center.y,z+.03])
            braces.append(manifold3d.Manifold.batch_hull([start,end]))
        lower=current
    solid=manifold3d.Manifold.batch_boolean([as_manifold(load_exact(source)),*braces],
                                            manifold3d.OpType.Add).simplify(.0001)
    if solid.status()!=manifold3d.Error.NoError or len([p for p in solid.decompose() if p.volume()>0])!=1:
        raise ValueError('Local repairs did not preserve one material volume')
    data=solid.to_mesh()
    mesh=exact_mesh(trimesh.Trimesh(np.asarray(data.vert_properties)[:,:3],
                                    np.asarray(data.tri_verts),process=False))
    if not mesh.is_volume or mesh.area_faces.min()<=1e-14 or not np.allclose(
            mesh.bounds[:,2],slicer.bounds,rtol=0,atol=.00001):
        raise ValueError('Local repairs produced invalid geometry or changed the print height')
    with output.open('xb') as stream:
        mesh.export(stream,file_type='stl')
    return {'joinedRegions':len(braces),'heightMm':float(mesh.extents[2]),'triangles':len(mesh.faces)}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--layer',type=float,default=.2)
    args=parser.parse_args()
    if not math.isfinite(args.layer) or args.layer<=0:
        parser.error('Layer height must be finite and positive')
    try:
        print(json.dumps(join(args.source,args.output,args.layer),indent=2))
    except (ValueError,OSError) as exc:
        parser.error(str(exc))


if __name__=='__main__':
    main()
