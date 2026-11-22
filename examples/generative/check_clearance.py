#!/usr/bin/env python3
"""Verify open mounting bores and the central keep-out on the exported STLs."""
import argparse
import json
from pathlib import Path

import manifold3d as md
import numpy as np
import trimesh


def cylinder(center, radius, length, angle=0):
    return (md.Manifold.cylinder(length, radius, radius, 96, True)
            .rotate((-90, 0, 0)).rotate((0, 0, angle)).translate(center))


def read_solid(file):
    mesh = trimesh.load_mesh(file, process=False)
    vertices, vertex_ids = np.unique(np.asarray(mesh.vertices).astype(np.float32),
                                     axis=0, return_inverse=True)
    positions = vertices[:, [0, 2, 1]]
    positions[:, 2] *= -1  # Undo STL export's rotation into +Z.
    faces = vertex_ids[mesh.faces].astype(np.uint32)
    solid = md.Manifold(md.Mesh(np.ascontiguousarray(positions), faces))
    if solid.status() != md.Error.NoError or solid.is_empty():
        raise ValueError(f'Invalid STL solid: {file}')
    return solid, positions


def check(folder, top, base_bolts):
    solid, vertices = read_solid(folder/'model.stl')
    placement = folder/'print-placement.json'
    if placement.is_file():
        offset = json.loads(placement.read_text())['translationAlongBuildAxisMm']
        solid = solid.translate((0, -offset, 0))
        vertices[:, 1] -= offset
    bores = []
    for cx, cy, x, z, angle in [(0, 0, *base_bolts, 0), top]:
        phi = np.deg2rad(angle)
        for dx in (-x, x):
            for dz in (-z, z):
                center = (cx+dx*np.cos(phi), cy+dx*np.sin(phi), dz)
                bores.append(cylinder(center, 2.9, 10, angle))
    overlaps = [abs((solid ^ bore).volume()) for bore in bores]
    if max(overlaps) > 1e-5:
        raise ValueError(f'Bores obstructed in {folder.name}: {overlaps}')
    report = {'boresChecked': len(bores), 'boreProbeDiameterMm': 5.8,
              'boreProbeLengthMm': 10, 'maximumBoreOverlapMm3': max(overlaps)}
    if folder.name.startswith('bridge'):
        overlap = abs((solid ^ cylinder((0, 25, 0), 10, 42)).volume())
        if overlap > 1e-5:
            raise ValueError(f'Central keep-out obstructed by {overlap:g} mm³')
        report.update({'keepoutDiameterMm': 20, 'keepoutLengthMm': 42, 'keepoutOverlapMm3': overlap})
    if folder.name.endswith(('-organic', '-print')) or folder.name == 'bridge-branched':
        cx, cy, _, _, angle = top
        phi = np.deg2rad(angle)
        half = 2.8 if folder.name.startswith('bridge') else 3.
        upper = (-np.sin(phi)*(vertices[:, 0]-cx)+np.cos(phi)*(vertices[:, 1]-cy)).max()
        lower = -vertices[:, 1].min()
        offset = float(max(abs(upper-half), abs(lower-half)))
        if offset > .05:
            raise ValueError(f'Mating face is outside the intended plane by {offset:g} mm')
        report['maxOuterPlaneDeviationMm'] = offset
    (folder/'clearance-audit.json').write_text(json.dumps(report, indent=2)+'\n')
    print(folder.name, json.dumps(report), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument('--organic', action='store_true')
    variant.add_argument('--branched', action='store_true')
    variant.add_argument('--print', action='store_true', dest='print_variant')
    args = parser.parse_args()
    if args.branched or args.print_variant:
        name = 'bridge-branched' if args.branched else 'bridge-print'
        check(args.output/name, (4, 54, 23, 17, 16), (28, 21))
    else:
        suffix = '-organic' if args.organic else ''
        check(args.output/('bridge'+suffix), (4, 54, 23, 17, 16), (28, 21))
