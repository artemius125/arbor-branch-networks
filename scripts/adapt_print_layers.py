#!/usr/bin/env python3
"""Prepare a binary STL for a fixed layer profile by trimming unsupported extensions."""
import argparse
import json
import math
from pathlib import Path

import manifold3d
import numpy as np
import trimesh
from shapely import orient_polygons

from check_print_layers import Slicer


def slab(section, height, thickness):
    polygons = [section] if section.geom_type == 'Polygon' else section.geoms
    contours = []
    for polygon in polygons:
        if polygon.geom_type != 'Polygon' or polygon.area < 1e-7:
            continue
        polygon = orient_polygons(polygon)
        for ring in (polygon.exterior, *polygon.interiors):
            contours.append(np.asarray(ring.coords[:-1], dtype=np.float64))
    if not contours:
        return manifold3d.Manifold()
    return manifold3d.CrossSection(contours).extrude(thickness).translate([0,0,height])


def prepare(source, output, layer, angle, contour_tolerance):
    slicer = Slicer(source)
    if abs(slicer.bounds[0]) > .01:
        raise ValueError('The source STL must sit on Z=0')
    if output.exists():
        raise ValueError('Choose a new output path')
    # Leave a margin for STL coordinate rounding and section approximation.
    allowance = layer*math.tan(math.radians(angle))*.9
    overlap = min(.002,layer*.01)
    previous = None
    slabs = []
    blocks = []
    removed = 0.
    layer_count = 0
    for i in range(math.ceil(slicer.bounds[1]/layer)):
        z = (i+.5)*layer
        if z >= slicer.bounds[1]:
            break
        desired = slicer.section(z).simplify(contour_tolerance,preserve_topology=True)
        section = desired if previous is None else desired.intersection(previous.buffer(allowance,quad_segs=12))
        removed += max(0.,desired.area-section.area)*layer
        if section.is_empty:
            if previous is None:
                raise ValueError('The first layer has no material')
            break
        previous = section
        layer_count += 1
        slabs.append(slab(section,i*layer,layer+overlap))
        if len(slabs)==20:
            blocks.append(manifold3d.Manifold.batch_boolean(slabs,manifold3d.OpType.Add))
            slabs.clear()
    if slabs:
        blocks.append(manifold3d.Manifold.batch_boolean(slabs,manifold3d.OpType.Add))
    solid = manifold3d.Manifold.batch_boolean(blocks,manifold3d.OpType.Add)
    if solid.is_empty() or solid.status() != manifold3d.Error.NoError or len(solid.decompose()) != 1:
        raise ValueError('Layer adaptation did not produce one connected solid')
    # STL stores float32 coordinates. Weld and simplify in that precision
    # before writing, so rounded Boolean intersections cannot leave slivers.
    mesh = solid.simplify(1e-5).to_mesh()
    vertices,inverse = np.unique(np.asarray(mesh.vert_properties)[:,:3],axis=0,return_inverse=True)
    faces = inverse[np.asarray(mesh.tri_verts)].astype(np.uint32)
    solid = manifold3d.Manifold(manifold3d.Mesh(vertices,faces)).simplify(.0001)
    if solid.is_empty() or solid.status() != manifold3d.Error.NoError or len(solid.decompose()) != 1:
        raise ValueError('Float32 conversion did not preserve the connected mesh')
    mesh = solid.to_mesh()
    trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],np.asarray(mesh.tri_verts),process=False).export(output)
    return {'layers':layer_count,'layerMm':layer,'angleFromVerticalDeg':angle,
            'trimmedVolumeMm3':removed,'triangles':solid.num_tri()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--layer',type=float,default=.2)
    parser.add_argument('--angle',type=float,default=45)
    parser.add_argument('--contour-tolerance',type=float,default=.025)
    args=parser.parse_args()
    if not (all(map(math.isfinite,(args.layer,args.angle,args.contour_tolerance))) and
            args.layer>0 and 0<args.angle<70 and args.contour_tolerance>=0):
        parser.error('Invalid layer, angle or contour tolerance')
    try:
        result=prepare(args.source,args.output,args.layer,args.angle,args.contour_tolerance)
    except (ValueError,OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(result,indent=2),flush=True)


if __name__=='__main__':
    main()
