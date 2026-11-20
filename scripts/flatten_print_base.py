#!/usr/bin/env python3
"""Replace the expanding bottom layers of a print-profile STL with a flat base."""
import argparse
import json
import math
from pathlib import Path

import manifold3d
import numpy as np
import trimesh
from shapely import union_all

from adapt_print_layers import slab
from build_design import as_manifold, exact_mesh, load_exact
from check_print_layers import Slicer


def flatten(source, output, layer, base_layers):
    profile = Slicer(source)
    height = base_layers*layer
    if abs(profile.bounds[0])>.01 or height+layer/2>=profile.bounds[1]:
        raise ValueError('Base must start at Z=0 and finish below the top of the model')
    # Include the next layer so the entire shoulder is supported from below.
    sections = [profile.section((i+.5)*layer) for i in range(base_layers+1)]
    if any(section.is_empty for section in sections):
        raise ValueError('A section of the base is empty')
    footprint = union_all(sections).simplify(.025,preserve_topology=True).buffer(.04,quad_segs=8)
    if footprint.geom_type!='Polygon':
        raise ValueError('Base footprint must be one connected patch')
    result = as_manifold(load_exact(source)).trim_by_plane([0,0,1],height-layer/4)
    result = (result+slab(footprint,0,height)).simplify(.0001)
    if result.is_empty() or result.status()!=manifold3d.Error.NoError:
        raise ValueError(f'Base replacement produced an invalid solid: {result.status()}')
    parts = result.decompose()
    material = [part for part in parts if part.volume() > layer**3]
    cavities = [part for part in parts if part.volume() < 0]
    if len(material) != 1:
        raise ValueError(f'Base replacement left separate volumes: {[p.volume() for p in parts]}')
    result = manifold3d.Manifold.compose(material+cavities) if cavities else material[0]
    mesh = result.to_mesh()
    exact = exact_mesh(trimesh.Trimesh(np.asarray(mesh.vert_properties)[:,:3],
                                      np.asarray(mesh.tri_verts),process=False))
    if not exact.is_volume or exact.area_faces.min()<=1e-14:
        raise ValueError('Float32 export has invalid faces or edges')
    if abs(exact.bounds[1,2]-profile.bounds[1])>.0001 or abs(exact.bounds[0,2])>1e-6:
        raise ValueError('Base replacement changed the model height or floor')
    # A truly flat bottom has no downward-facing solid faces hovering above it.
    under = (exact.face_normals[:,2] < -1e-5) & (exact.triangles_center[:,2] < height-layer/20)
    off_bed = under & (np.max(np.abs(exact.triangles[:,:,2]),axis=1)>1e-6)
    if np.any(off_bed):
        raise ValueError(f'{np.count_nonzero(off_bed)} downward faces remain above the bed')
    with output.open('xb') as stream:
        exact.export(stream,file_type='stl')
    return {'heightMm':float(exact.extents[2]),'flatBaseMm':height,
            'floorAreaMm2':float(exact.area_faces[under].sum()),
            'baseOpenings':len(footprint.interiors),'triangles':len(exact.faces)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--layer',type=float,default=.2)
    parser.add_argument('--base-layers',type=int,default=16)
    args=parser.parse_args()
    if not math.isfinite(args.layer) or args.layer<=0 or args.base_layers<1:
        parser.error('Layer height and base layer count must be positive')
    try:
        print(json.dumps(flatten(args.source,args.output,args.layer,args.base_layers),indent=2))
    except (ValueError,OSError) as exc:
        parser.error(str(exc))


if __name__=='__main__':
    main()
