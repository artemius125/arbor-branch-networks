#!/usr/bin/env python3
"""Prepare a binary STL for a fixed layer profile by trimming unsupported extensions."""
import argparse
import json
import math
from pathlib import Path

import manifold3d
import numpy as np
import trimesh
from shapely import get_parts, orient_polygons, union_all

from check_print_layers import Slicer, minimum_width_section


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


def prepare(source, output, layer, angle, contour_tolerance, minimum_width=0):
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
    trimmed_thin = 0.
    layer_count = 0
    for i in range(math.ceil(slicer.bounds[1]/layer)):
        z = (i+.5)*layer
        if z >= slicer.bounds[1]:
            break
        desired = slicer.section(z).simplify(contour_tolerance,preserve_topology=True)
        section = desired if previous is None else desired.intersection(previous.buffer(allowance,quad_segs=12))
        removed += max(0.,desired.area-section.area)*layer
        printable = minimum_width_section(section,minimum_width)
        trimmed_thin += max(0.,section.area-printable.area)*layer
        section = printable.simplify(contour_tolerance/2,preserve_topology=True) if minimum_width else printable
        if previous is not None and minimum_width:
            # A fragment can lie inside the angle buffer and still have no
            # material immediately below it once minimum width is enforced.
            section = union_all([part for part in get_parts(section)
                                 if part.intersection(previous).area > 1e-7])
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
    # STL rounds coordinates to float32. Recheck its exact weld after
    # simplification, including slivers exposed by rounding Boolean seams.
    solid = solid.simplify(1e-5)
    for tolerance in (.0001,.00015,.00035,.0008):
        mesh = solid.to_mesh()
        vertices,inverse = np.unique(np.asarray(mesh.vert_properties)[:,:3],axis=0,return_inverse=True)
        faces = inverse[np.asarray(mesh.tri_verts)].astype(np.uint32)
        solid = manifold3d.Manifold(manifold3d.Mesh(vertices,faces)).simplify(tolerance)
        if solid.is_empty() or solid.status() != manifold3d.Error.NoError:
            raise ValueError('Float32 conversion did not preserve the mesh')
        mesh = solid.to_mesh()
        vertices,inverse = np.unique(np.asarray(mesh.vert_properties)[:,:3],axis=0,return_inverse=True)
        exact = trimesh.Trimesh(vertices,inverse[np.asarray(mesh.tri_verts)],process=False)
        if exact.is_volume and exact.area_faces.min() > 1e-14 and len(solid.decompose()) == 1:
            exact.export(output)
            break
    else:
        raise ValueError('Float32 export still contains invalid faces or edges')
    return {'layers':layer_count,'layerMm':layer,'angleFromVerticalDeg':angle,
            'trimmedVolumeMm3':removed,'minimumWidthMm':minimum_width,
            'thinVolumeRemovedMm3':trimmed_thin,'triangles':solid.num_tri()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--layer',type=float,default=.2)
    parser.add_argument('--angle',type=float,default=45)
    parser.add_argument('--contour-tolerance',type=float,default=.025)
    parser.add_argument('--min-width',type=float,default=0,help='minimum printable in-plane feature width (mm)')
    args=parser.parse_args()
    if not (all(map(math.isfinite,(args.layer,args.angle,args.contour_tolerance,args.min_width))) and
            args.layer>0 and 0<args.angle<70 and args.contour_tolerance>=0 and args.min_width>=0):
        parser.error('Invalid layer, angle or contour tolerance')
    try:
        result=prepare(args.source,args.output,args.layer,args.angle,args.contour_tolerance,args.min_width)
    except (ValueError,OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(result,indent=2),flush=True)


if __name__=='__main__':
    main()
