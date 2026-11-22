#!/usr/bin/env python3
"""Generate the Arbor rib gallery. Run with Arbor's Python virtual environment."""
import argparse
from functools import partial
from heapq import heappop, heappush
from itertools import combinations, product
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.ndimage import label


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def path(points, radius):
    points = np.asarray(points)
    radii = np.broadcast_to(radius, len(points))
    return {'points': points.tolist(), 'radii': radii.tolist()}


def write_field(folder, name, low, high, voxel, evaluate, blend=0):
    low, high = np.asarray(low), np.asarray(high)
    dimensions = np.ceil((high-low)/voxel).astype(int) + 1
    x, y, z = np.meshgrid(*(lo+voxel*np.arange(n) for lo, n in zip(low, dimensions)),
                          indexing='ij', sparse=True)
    values = np.broadcast_to(evaluate(x, y, z), tuple(dimensions))
    file = name + '.sdf'
    np.asarray(values, dtype='<f4').ravel(order='F').tofile(folder / file)
    return {'path': file, 'origin': low.tolist(), 'dimensions': dimensions.tolist(),
            'voxel': voxel, 'blend': blend}


def rounded_box(x, y, z, half, fillet):
    ax, ay, az = (abs(p)-h+fillet for p, h in zip((x, y, z), half))
    return (np.sqrt(np.maximum(ax, 0)**2+np.maximum(ay, 0)**2+np.maximum(az, 0)**2)
            + np.minimum(np.maximum(np.maximum(ax, ay), az), 0)-fillet)


def plate(folder, name, center, half, bolt_x, bolt_z, angle, voxel, blend=2.3, outer_face=0):
    center, half = np.asarray(center), np.asarray(half)
    cosine, sine = np.cos(angle), np.sin(angle)

    def local(x, y, z):
        x, y, z = x-center[0], y-center[1], z-center[2]
        return cosine*x+sine*y, -sine*x+cosine*y, z

    def cutouts(x, y, z):
        u, v, z = local(x, y, z)
        holes = np.inf
        for px, pz in product((-bolt_x, bolt_x), (-bolt_z, bolt_z)):
            holes = np.minimum(holes, np.hypot(u-px, z-pz)-3.2)
        holes = np.maximum(holes, abs(v)-5.8)
        if outer_face:
            return np.minimum(holes, half[1]-outer_face*v)
        return holes

    world_half = [abs(cosine)*half[0]+abs(sine)*half[1],
                  abs(sine)*half[0]+abs(cosine)*half[1], half[2]]
    padding = np.asarray(world_half) + 5
    body = write_field(folder, name, center-padding, center+padding, voxel,
                       lambda x, y, z: rounded_box(*local(x, y, z), half, 1.4), blend)
    cut = write_field(folder, name+'-holes', center-padding, center+padding, voxel, cutouts)
    return [body, {**cut, 'cut': True}]


def route(start, end, step=2.0):
    """A* on a 26-connected lattice around a cylinder with clearance."""
    origin, goal = (tuple(np.rint(np.asarray(p)/step).astype(int)) for p in (start, end))
    moves = [(p, np.linalg.norm(p)) for p in product((-1, 0, 1), repeat=3) if any(p)]
    best, parents = {origin: 0.}, {}
    queue = [(0., 0., origin)]

    while queue:
        _, cost, node = heappop(queue)
        if cost > best[node]:
            continue
        if node == goal:
            chain = [node]
            while chain[-1] != origin:
                chain.append(parents[chain[-1]])
            return [np.asarray(start), *(step*np.asarray(p) for p in chain[-2:0:-1]), np.asarray(end)]
        x, y, z = node
        for (dx, dy, dz), length in moves:
            successor = (x+dx, y+dy, z+dz)
            xx, yy, zz = (step*v for v in successor)
            if abs(xx) > 33 or abs(zz) > 28 or not 0 <= yy <= 62:
                continue
            radial = np.hypot(xx, zz)
            middle = np.hypot(step*(x+dx/2), step*(z+dz/2))
            if min(radial, middle) < 14.4:
                continue
            penalty = .35*np.exp(-(radial-14.4)/2.5)
            next_cost = cost + length*(1+penalty)
            if next_cost < best.get(successor, np.inf):
                best[successor] = next_cost
                parents[successor] = node
                heuristic = np.linalg.norm(np.subtract(successor, goal))
                heappush(queue, (next_cost+heuristic, next_cost, successor))
    raise ValueError(f'No route from {start} to {end}')


def soften(points, iterations=3):
    points = np.asarray(points)
    for _ in range(iterations):
        pairs = np.stack((.75*points[:-1]+.25*points[1:], .25*points[:-1]+.75*points[1:]), axis=1)
        points = np.vstack((points[0], pairs.reshape(-1, 3), points[-1]))
    lengths = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    count = max(3, int(np.ceil(lengths[-1]/.9)))
    stations = np.linspace(0, lengths[-1], count)
    return np.column_stack([np.interp(stations, lengths, column) for column in points.T])


def bridge(folder, voxel):
    angle = np.deg2rad(16)
    middle_x, top_y = 4., 54.
    base = [(-25, 0, -12), (-24, 0, 14), (-1, 0, 23),
            (24, 0, 13), (24, 0, -13), (0, 0, -23)]
    top = [(-22, -12), (-21, 12), (-3, 18), (21, 13), (21, -11), (1, -18)]
    top = [(middle_x+x*np.cos(angle), top_y+x*np.sin(angle), z) for x, z in top]
    guides = [(-22, 25, -4), (-18, 19, 14), (7, 31, 23),
              (28, 23, 7), (19, 33, -13), (-6, 24, -22)]
    trunks, paths = [], []
    for start, guide, end in zip(base, guides, top):
        points = soften(route(start, guide)[:-1]+route(guide, end))
        t = np.linspace(0, 1, len(points))
        radii = 2.55 + .95*np.cos(np.pi*t)**2 + .25*(1-t)
        trunks.append(points)
        paths.append(path(points, radii))
    for i, j in enumerate((1, 2, 3, 4, 5, 0)):
        a, b = trunks[i], trunks[j]
        span = (.27+.049*i, .69-.027*i)
        points = soften(route(a[round(span[0]*(len(a)-1))], b[round(span[1]*(len(b)-1))]))
        paths.append(path(points, 1.6+.13*(i % 3)))
    # A segment can approach the cylinder between samples, so inspect its closest point.
    clearance = np.inf
    for branch in paths:
        points = np.asarray(branch['points'])[:, [0, 2]]
        step = np.diff(points, axis=0)
        t = np.clip(-np.sum(points[:-1]*step, axis=1)/np.maximum(np.sum(step*step, axis=1), 1e-20), 0, 1)
        distances = np.linalg.norm(points[:-1]+t[:, None]*step, axis=1)
        radii = np.asarray(branch['radii'])
        clearance = min(clearance, np.min(distances-np.maximum(radii[:-1], radii[1:])))
    if clearance < 10.8:
        raise ValueError(f'Insufficient branch clearance: {clearance:.3f} mm')
    fields = (plate(folder, 'foot', (0, 0, 0), (34, 2.8, 28), 28, 21, 0, voxel)
              + plate(folder, 'head', (middle_x, top_y, 0), (29, 2.8, 23), 23, 17, angle, voxel))
    return paths, fields, {'keepoutRadiusMm': 10, 'minCenterlineEnvelopeRadiusMm': float(clearance),
                            'plateTiltDegrees': 16}


def smoothstep(t):
    return t*t*(3-2*t)


def web_paths(mount, spans, *, primary_radius, link_radius, split_roots=(), offshoots=()):
    """Swept ribs and tangent offshoots between two elliptical anchor groups."""
    count = len(spans)

    def phase(index, t):
        return (2*np.pi*index/count + np.pi/4 + mount['twist']*smoothstep(t)
                + .16*np.sin(2*np.pi*index/count+.4)*np.sin(np.pi*t)**2)

    def sweep(t, angle):
        eased = smoothstep(t)
        bulge = np.sin(np.pi*t)**2
        rx = (1-eased)*mount['lower'][0]+eased*mount['upper'][0]+mount['belly'][0]*bulge
        rz = (1-eased)*mount['lower'][1]+eased*mount['upper'][1]+mount['belly'][1]*bulge
        tilt, height = mount['tilt'], mount['height']
        local_x = rx*np.cos(angle)
        return np.column_stack((
            mount['offset']*eased+local_x*(1-eased*(1-np.cos(tilt)))
            - np.sin(tilt)*height*t*t*(t-1),
            height*t+local_x*np.sin(tilt)*eased,
            rz*np.sin(angle),
        ))

    # Use the same sampled stations at every junction, for both meshing and frame analysis.
    joints = {a for span in spans for a in span} | {end for _, _, end in split_roots}
    joints.update(on_rib for _, _, on_rib, _ in offshoots)
    stations = [t for t in np.linspace(0, 1, 29) if min(abs(t-a) for a in joints) >= .009]
    all_stations = np.array(sorted(set(stations) | joints))
    result = []
    for i in range(count):
        t = all_stations
        radius = primary_radius*(1+.19*np.cos(2*np.pi*i/count+.5))*(1+.38*(1-t)**5+.30*t**6)
        result.append(path(sweep(t, phase(i, t)), radius))
    def link_phase(i, t):
        a, b = spans[i]
        relative = np.clip((t-a)/(b-a), 0, 1)
        mix = smoothstep(relative)
        eps = .04*np.sin(np.pi*relative)**2
        return (1-mix)*phase(i, t)+mix*phase(i+1, t)+eps

    for i, (a, b) in enumerate(spans):
        forks = {on_link for bay, on_link, _, _ in offshoots if bay == i}
        stations = [t for t in np.linspace(a, b, 15) if all(abs(t-k) > .004 for k in forks)]
        t = np.array(sorted(set(stations) | forks))
        rel = (t-a)/(b-a)
        radii = link_radius*(1+.16*np.sin(i*2))*(.92+.32*np.cos(np.pi*rel)**2)
        result.append(path(sweep(t, link_phase(i, t)), radii))
    for i, offset, end in split_roots:
        t = np.linspace(0, end, 14)
        rel = t/end
        theta = phase(i, t)+offset*(1-smoothstep(rel))
        result.append(path(sweep(t, theta), link_radius*(1.06+.64*rel**3+.23*(1-rel)**4)))
    for i, on_link, on_rib, rib in offshoots:
        u = np.linspace(0, 1, 17)
        t = on_link+(on_rib-on_link)*u
        mix = smoothstep(u)
        theta = (1-mix)*link_phase(i, t)+mix*phase(rib, t)
        radius = .72*link_radius*(1+.26*u**4+.14*(1-u)**4)
        result.append(path(sweep(t, theta), radius))
    return result


def segment_gaps(first, second):
    """Check the interiors and boundaries of the two finite segment parameters."""
    p, q = np.asarray(first['points']), np.asarray(second['points'])
    u, v = np.diff(p, axis=0)[:, None], np.diff(q, axis=0)[None, :]
    w = p[:-1, None]-q[None, :-1]
    a, b, c = np.sum(u*u, axis=2), np.sum(u*v, axis=2), np.sum(v*v, axis=2)
    d, e = np.sum(u*w, axis=2), np.sum(v*w, axis=2)
    rad_p, rad_q = np.asarray(first['radii']), np.asarray(second['radii'])
    drp, drq = np.diff(rad_p)[:, None], np.diff(rad_q)[None, :]

    def gap(s, t):
        rp = rad_p[:-1, None]+s*drp
        rq = rad_q[None, :-1]+t*drq
        return np.linalg.norm(w+u*np.asarray(s)[..., None]-v*np.asarray(t)[..., None], axis=2)-rp-rq

    def edge_parameter(projection, distance2, length2, radius_delta):
        remaining = length2-radius_delta**2
        offset = np.sqrt(np.maximum(0, distance2-projection**2*length2))
        slope = radius_delta/np.sqrt(length2*np.where(remaining > 0, remaining, 1.))
        return np.where(remaining > 0, np.clip(projection+slope*offset, 0, 1), radius_delta > 0)

    norm2 = lambda vector: np.sum(vector*vector, axis=2)
    best = np.minimum.reduce((
        gap(0, edge_parameter(e/c, norm2(w), c, drq)),
        gap(1, edge_parameter((e+b)/c, norm2(w+u), c, drq)),
        gap(edge_parameter(-d/a, norm2(w), a, drp), 0),
        gap(edge_parameter((b-d)/a, norm2(w-v), a, drp), 1),
    ))
    determinant = a*c-b*b
    usable = determinant > 1e-12*a*c
    safe = np.where(usable, determinant, 1.)
    s0, t0 = (b*e-c*d)/safe, (a*e-b*d)/safe
    ds, dt = (c*drp+b*drq)/safe, (b*drp+a*drq)/safe
    remaining = 1-norm2(u*ds[..., None]-v*dt[..., None])
    usable &= remaining > 0
    length = np.sqrt(norm2(w+u*s0[..., None]-v*t0[..., None])/np.where(usable, remaining, 1.))
    s, t = s0+ds*length, t0+dt*length
    interior = usable & (s > 0) & (s < 1) & (t > 0) & (t < 1)
    np.minimum(best, np.where(interior, gap(s, t), np.inf), out=best)
    shared = np.linalg.norm(p[:, None]-q[None, :], axis=2) < 1e-5
    shared_segments = shared[:-1, :-1] | shared[:-1, 1:] | shared[1:, :-1] | shared[1:, 1:]
    return best, shared_segments


def unintended_joins(paths, newest_only=False):
    """Locate contiguous tube overlaps that do not reach a shared graph node."""
    result = []
    indexed = list(enumerate(paths))
    pairs = ((a, indexed[-1]) for a in indexed[:-1]) if newest_only else combinations(indexed, 2)
    for (i, a), (j, b) in pairs:
        gap, joints = segment_gaps(a, b)
        regions, count = label(gap < 0, np.ones((3, 3), dtype=int))
        intended = set(regions[joints])
        if any(region not in intended for region in range(1, count+1)):
            result.append((i, j))
    return result


def axis_overhang(member, angle=40.):
    delta = np.diff(member['points'], axis=0)
    rise = abs(delta[:, 1])
    sideways = np.linalg.norm(delta[:, [0, 2]], axis=1)
    return float(np.maximum(0, sideways-rise*np.tan(np.deg2rad(angle))).sum())


def branched_flange_paths(mount, spans, forks_per_bay, for_print=False):
    if forks_per_bay not in (0, 1, 2):
        raise ValueError('Choose zero, one or two extra branches per bay')
    options = {'primary_radius': 2.85, 'link_radius': 1.60,
               'split_roots': () if for_print else ((0, -.52, .18), (2, -.53, .21))}
    slots = [(bay, side) for side in range(forks_per_bay) for bay in range(len(spans))]
    candidates = {}
    for bay, side in slots:
        a, b = spans[bay]
        relative = (.34, .24, .43, .53, .60) if side == 0 else (.70, .60, .79, .85, .55)
        if side == 0:
            heights = (.90, .84, .95, .79, spans[bay-1][1])
        else:
            neighbor = (bay+1)%len(spans)
            root_height = next((height for index, _, height in options['split_roots']
                                if index == neighbor), .22)
            heights = (.20, .26, .14, .09, root_height, spans[neighbor][0])
        candidates[bay, side] = [(bay, a+u*(b-a), height, bay+side)
                                  for u, height in product(relative, heights)
                                  if abs(a+u*(b-a)-height) >= .14]
    rng = np.random.default_rng(851)
    best = []
    for attempt in range(12):
        chosen = []
        order = slots if attempt == 0 else [slots[i] for i in rng.permutation(len(slots))]
        for slot in order:
            alternatives = candidates[slot]
            if attempt:
                alternatives = [alternatives[i] for i in rng.permutation(len(alternatives))]
            acceptable = []
            for candidate in alternatives:
                paths = web_paths(mount, spans, **options, offshoots=[*chosen, candidate])
                if not unintended_joins(paths, newest_only=True):
                    if not for_print:
                        acceptable.append((0, candidate))
                        break
                    acceptable.append((axis_overhang(paths[-1]), candidate))
            if acceptable:
                chosen.append(min(acceptable, key=lambda item: item[0])[1])
        if len(chosen) > len(best) or not slots:
            paths = web_paths(mount, spans, **options, offshoots=chosen)
            if not unintended_joins(paths):
                best = chosen
                if len(best) == len(slots):
                    return paths, best
    if not best:
        raise ValueError('No extra branch fits without crossings')
    return web_paths(mount, spans, **options, offshoots=best), best


def bridge_organic(folder, voxel, forks_per_bay=0, for_print=False):
    tilt = np.deg2rad(16)
    mount = {'lower': (29., 23.), 'upper': (22., 17.), 'height': 54.,
             'tilt': tilt, 'offset': 4., 'belly': (-2., 2.), 'twist': .50}
    spans = (((.19, .79), (.16, .88), (.24, .85), (.22, .93)) if for_print
             else ((.38, .77), (.28, .85), (.41, .75), (.32, .86)))
    if for_print:
        mount['twist'] = .34
    paths, offshoots = branched_flange_paths(mount, spans, forks_per_bay, for_print)
    fields = (plate(folder, 'foot', (0, 0, 0), (34, 2.8, 28), 28, 21, 0, voxel,
                    blend=3.4, outer_face=-1)
              + plate(folder, 'head', (4, 54, 0), (29, 2.8, 23), 23, 17, tilt, voxel,
                      blend=3.2, outer_face=1))
    return paths, fields, {'keepoutRadiusMm': 10, 'plateTiltDegrees': 16,
                           'mainRibs': 4, 'offshoots': len(paths)-4,
                           'secondOrder': len(offshoots), 'branchBlendMm': 2.0,
                           'axisOverhangMm': sum(map(axis_overhang, paths))}


def diamond_lattice(place, stations, strut_radius, sides=4):
    """Join staggered cross-sections into a ring of open diamond cells."""
    step = 2*np.pi/sides
    members, joints = [], []
    for i, t in enumerate(stations):
        angles = step*(np.arange(sides)+.5*(i % 2))
        joints.extend(place(np.full(sides, t), angles))
        if i == len(stations)-1:
            break
        u = np.linspace(0, 1, 14)
        span = t+(stations[i+1]-t)*u
        for angle in angles:
            for direction in (-1, 1):
                axis = place(span, angle+direction*.5*step*u)
                members.append(path(axis, strut_radius*(1+.18*np.cos(np.pi*u)**4)))
    return members, np.asarray(joints)


def diamond_frame(folder, voxel):
    """An ordered open-cell lattice with a continuous viewing channel."""
    def place(t, angle):
        r = 15+7*np.sin(np.pi*t)**2
        angle = angle+.8*t
        return np.column_stack((r*np.cos(angle)+4*t, 2+65*t, .84*r*np.sin(angle)))

    stations = np.linspace(0, 1, 6)
    members, _ = diamond_lattice(place, stations, 1.65)
    for t in (0., 1.):
        angle = np.linspace(0, 2*np.pi, 81)
        members.append(path(place(np.full_like(angle, t), angle), 2.5 if t == 0. else 1.85))
    return members, [], {'layers': len(stations), 'struts': len(members)-2,
                         'branchBlendMm': .85, 'floorY': 0.}


def cubic_points(a, b, c, d):
    t = np.linspace(0, 1, 30)[:, None]
    return (1-t)**3*a+3*(1-t)**2*t*b+3*(1-t)*t*t*c+t**3*d


def sculpture_double(folder, voxel):
    """Twisting outer ribs and a diamond lattice between annular mounts."""

    height, lower_y, upper_tilt = 88., 2.6, np.deg2rad(15.)
    bend = np.tan(upper_tilt)

    def center(t):
        return 9*t+5.7*np.sin(np.pi*t), -4*t+2.8*np.sin(2*np.pi*t)

    def radius(t):
        return 35*(1-t)+28*t+4.4*np.sin(2*np.pi*t)+3.5*np.sin(np.pi*t)

    def spin(t):
        return -.90+2.48*t+.20*np.sin(np.pi*t)

    def on_frame(t, angle, offset=0):
        x0, z0 = center(t)
        x = x0+(radius(t)+offset)*np.cos(angle)
        z = z0+(radius(t)+offset)*np.sin(angle)
        y = lower_y+height*t+t**3*(x-9)*bend
        return np.column_stack((x, y, z))

    def annulus(name, t, angle, half_width, half_height):
        cx, cz = center(t)
        cy = lower_y+height*t
        r = radius(t)
        cos, sin = np.cos(angle), np.sin(angle)

        def distance(x, y, z):
            x, y, z = x-cx, y-cy, z-cz
            u, v = cos*x+sin*y, cos*y-sin*x
            side, cap = abs(np.hypot(u, z)-r)-half_width+.85, abs(v)-half_height+.85
            return np.hypot(np.maximum(side, 0), np.maximum(cap, 0))+np.minimum(np.maximum(side, cap), 0)-.85

        plan = r+half_width+4
        vertical = half_height+abs(sin)*plan+4
        return write_field(folder, name, (cx-plan, cy-vertical, cz-plan),
                           (cx+plan, cy+vertical, cz+plan), voxel, distance, blend=2.35)

    fields = [annulus('base-ring', 0., 0., 4.3, 2.6),
              annulus('top-ring', 1., upper_tilt, 3.7, 2.5)]

    def rib_angle(i, t):
        offset = (-1.03, .99, 2.68)[i]
        return spin(t)+offset+(.20, -.15, .40)[i]*np.sin(np.pi*t)**2

    stations = ((.44, .67), (.30,), (.30, .44, .67, .82))
    ribs, links = [], []
    for i in range(3):
        t = np.array(sorted(set(np.linspace(0, 1, 78)) | set(stations[i])))
        r = (2.65, 2.85, 3.1)[i]*(1+.35*(1-t)**5+.24*t**6)
        ribs.append(path(on_frame(t, rib_angle(i, t), .65), r))
    for first, last, a, b in ((1, 2, .30, .67), (2, 0, .44, .67)):
        t = np.linspace(a, b, 35)
        f = smoothstep((t-a)/(b-a))
        angle = (1-f)*rib_angle(first, t)+f*rib_angle(last, t)
        links.append(path(on_frame(t, angle, .65), 1.77+.32*np.cos(np.pi*f)**2))

    def place(t, angle):
        x0, z0 = center(t)
        r = 12+4*np.sin(np.pi*t)**2
        a = angle+.67*spin(t)
        return np.column_stack((x0+r*np.cos(a), lower_y+height*t,
                                z0+.88*r*np.sin(a)))

    lattice, joints = diamond_lattice(place, np.linspace(.12, .90, 6), 1.43)

    grafts = []
    used = []
    attachment_points = [(2,.30), (0,.44), (1,.52), (2,.82), (0,.15), (1,.88)]
    for i, t in attachment_points:
        station = np.array([t])
        end = on_frame(station, rib_angle(i, station), .65)[0]
        if t not in stations[i]:
            # Keep the axis sample at the intended mating point.
            member = ribs[i]
            arc = np.asarray(member['points'])
            split = np.searchsorted(arc[:, 1], end[1])
            member['points'].insert(split, end.tolist())
            member['radii'].insert(split, (member['radii'][split-1]+member['radii'][split])/2)
        cost = np.linalg.norm((joints-end)*[1, 1.5, 1], axis=1)
        for prior in used:
            cost[np.linalg.norm(joints-prior, axis=1)<9] = np.inf
        start = joints[np.argmin(cost)]
        used.append(start)
        radial = end-start
        a = start+radial*.27+np.array([0., 3.5, 0.])
        b = end-radial*.27-np.array([0., 4.5, 0.])
        grafts.append(path(cubic_points(start, a, b, end), np.linspace(1.4, 2.1, 30)))

    metrics = {'latticeEdges': len(lattice), 'ribs': len(ribs), 'grafts': len(grafts),
               'branchBlendMm': 1.35, 'floorY': 0.}
    return [*ribs, *links, *lattice, *grafts], fields, metrics


def sculpture_arch(folder, voxel):
    """Carry a diamond lattice through an arch of twisting ribs."""
    major, base = 52., 2.65

    def radius(t):
        return 16+3.8*np.sin(np.pi*t)**2+1.4*np.sin(2*np.pi*t)

    def spin(t):
        return .80+2.15*t+.30*np.sin(2*np.pi*t)

    def depth(t):
        return 11*np.sin(2*np.pi*t)*np.sin(np.pi*t)

    def place(t, angle, reach):
        polar = np.pi*(1-t)
        radial = major+reach*np.cos(angle)
        return np.column_stack((radial*np.cos(polar), base+radial*np.sin(polar),
                                depth(t)+reach*np.sin(angle)))

    fields = []
    for name, x0 in (('left-flange', -major), ('right-flange', major)):
        def flange(x, y, z):
            side = abs(np.hypot(x-x0, z)-16)-3.2
            cap = abs(y-base)-1.9
            return np.hypot(np.maximum(side, 0), np.maximum(cap, 0))+np.minimum(np.maximum(side, cap), 0)-.75

        fields.append(write_field(folder, name, (x0-23,-2,-23), (x0+23,8,23),
                                  voxel, flange, blend=1.7))

    def rib_angle(i, t):
        return spin(t)+(-1.15, 1.19, 3.12)[i]+.14*np.sin(2*np.pi*t+i)*np.sin(np.pi*t)

    graft_marks = [(2,.09), (1,.23), (0,.39), (2,.54), (1,.70), (2,.87)]
    arc_marks = [(2, 0, .16, .42), (1, 2, .52, .84)]
    controls = {t for _, t in graft_marks} | {t for _, _, a, b in arc_marks for t in (a, b)}
    t = np.array(sorted(set(np.linspace(0, 1, 100)) | controls))
    ribs = [path(place(t, rib_angle(i, t), radius(t)+.15),
                 (2.35+.18*i)*(1+.27*(2*t-1)**6)) for i in range(3)]
    links = []
    for first, last, a, b in arc_marks:
        t = np.linspace(a, b, 40)
        mix = smoothstep((t-a)/(b-a))
        first_angle, last_angle = rib_angle(first, t), rib_angle(last, t)
        delta = (last_angle-first_angle+np.pi)%(2*np.pi)-np.pi
        links.append(path(place(t, first_angle+mix*delta, radius(t)+.15),
                          1.6+.3*np.cos(np.pi*mix)**2))

    def core(t, angle):
        return place(t, angle+.68*spin(t)-.22, .52*radius(t))

    lattice, joints = diamond_lattice(core, np.linspace(.035, .965, 10), 1.38)
    grafts = []
    for i, t in graft_marks:
        station = np.array([t])
        end = place(station, rib_angle(i, station), radius(station)+.15)[0]
        start = joints[np.argmin(np.linalg.norm(joints-end, axis=1))]
        radial = end-start
        tangent = np.array([np.sin(np.pi*t), np.cos(np.pi*t), 0.])
        axis = cubic_points(start, start+.30*radial+2*tangent, end-.30*radial-2*tangent, end)
        grafts.append(path(axis, np.linspace(1.4, 1.94, len(axis))))
    return [*ribs, *links, *lattice, *grafts], fields, {
        'latticeEdges': len(lattice), 'grafts': len(grafts),
        'branchBlendMm': .95, 'floorY': 0.,
    }


def graded_lattice(folder, voxel):
    """An open lattice with continuously changing pitch and strut radius."""
    stations = np.array([0, .21, .385, .53, .65, .75, .835, .91, .965, 1])
    sides = 6
    step = 2*np.pi/sides

    def point(t, angle):
        r = 18+12*np.sin(np.pi*t)**2-3*t
        angle = angle+1.28*t
        return np.column_stack((r*np.cos(angle)+11*t*t, 2.6+78*t,
                                (.70+.12*t)*r*np.sin(angle)))

    members = []
    for i, (lo, hi) in enumerate(zip(stations[:-1], stations[1:])):
        u = np.linspace(0, 1, 18)
        t = lo+(hi-lo)*u
        for angle in step*(np.arange(sides)+.5*(i % 2)):
            for direction in (-1, 1):
                axis = point(t, angle+direction*.5*step*u)
                members.append(path(axis, 2.05-.92*t+.15*np.cos(np.pi*u)**4))
    a = np.linspace(0, 2*np.pi, 100)
    members.append(path(point(np.zeros_like(a), a), 2.45))
    return members, [], {'stations': len(stations), 'struts': len(members)-1, 'branchBlendMm': .8, 'floorY': 0.}


def inverse_truss(folder, voxel):
    """Train a small surrogate on exact spring solves, then verify its shortlist."""
    rng = np.random.default_rng(2207)
    sides, layers = 5, 5
    points = []
    for k in range(layers):
        a = 2*np.pi*np.arange(sides)/sides+.42*k
        r = (17, 23, 14, 20, 16)[k]
        points.extend(np.column_stack((r*np.cos(a)+3*k, np.full(sides, 2.5+17*k), .85*r*np.sin(a))))
    points = np.asarray(points)
    rings = [(k*sides+i, k*sides+(i+1)%sides) for k in range(layers) for i in range(sides)]
    fixed = [(k*sides+i, (k+1)*sides+i) for k in range(layers-1) for i in range(sides)]
    options = [(k*sides+i, (k+1)*sides+(i+j)%sides)
               for k in range(layers-1) for i in range(sides) for j in (-1, 1)]
    edges = np.asarray(rings+fixed+options)
    delta = points[edges[:, 1]]-points[edges[:, 0]]
    lengths = np.linalg.norm(delta, axis=1)
    dofs = np.zeros((len(edges), len(points), 3))
    dofs[np.arange(len(edges)), edges[:, 0]] = delta/lengths[:, None]
    dofs[np.arange(len(edges)), edges[:, 1]] = -delta/lengths[:, None]
    dofs = dofs[:, sides:].reshape(len(edges), -1)
    permanent = len(rings)+len(fixed)
    radii = np.where(np.arange(len(edges)) < permanent, 1.72, 1.34)
    stiffness = np.einsum('ei,ej,e->eij', dofs, dofs, np.pi*radii**2/lengths)
    n = stiffness.shape[1]
    base = stiffness[:permanent].sum(axis=0)+np.eye(n)*.0001
    loads = np.zeros((n, 2))
    loads[-3*sides+1::3, 0] = -1/sides
    loads[-3*sides::3, 1] = 1/sides

    def evaluate(masks):
        system = base+np.einsum('be,eij->bij', masks, stiffness[permanent:], optimize=True)
        displacements = np.linalg.solve(system, np.broadcast_to(loads, (len(masks), n, 2)))
        return np.log(np.einsum('ij,bij->bj', loads, displacements))

    def propose(count, probability):
        return (rng.random((count, len(options))) < probability).astype(float)

    train = propose(640, rng.uniform(.24, .78, (640, 1)))
    values = evaluate(train)
    # Fixed nonlinear features, fitted output weights, with a held-out test set.
    basis = rng.normal(0, .24, (len(options), 84))
    offset = rng.uniform(-.7, .7, 84)

    def features(masks):
        return np.column_stack((np.ones(len(masks)), masks, np.tanh(masks@basis+offset)))

    train_f = features(train[:560])
    weights = np.linalg.solve(train_f.T@train_f+np.eye(train_f.shape[1])*.18,
                              train_f.T@values[:560])
    validation_mae = np.abs(features(train[560:])@weights-values[560:]).mean()
    target = np.quantile(values[:560], .32, axis=0)

    def objective(metrics, masks):
        return np.sum((metrics-target)**2, axis=1)+.006*masks.sum(axis=1)

    pool = propose(2100, rng.uniform(.36, .67, (2100, 1)))
    shortlist = pool[np.argsort(objective(features(pool)@weights, pool))[:40]]
    exact = evaluate(shortlist)
    best = np.argmin(objective(exact, shortlist))
    chosen = shortlist[best].astype(bool)
    selected = np.r_[np.ones(permanent, dtype=bool), chosen]
    members = [path(points[edge], radius) for edge, radius in zip(edges[selected], radii[selected])]
    return members, [], {'candidates': len(pool), 'rechecked': len(shortlist), 'struts': len(members),
                         'validationLogMae': round(float(validation_mae), 3),
                         'targetComplianceRelative': np.exp(target).tolist(),
                         'actualComplianceRelative': np.exp(exact[best]).tolist(),
                         'branchBlendMm': .82, 'floorY': 0.}


BUILDERS = {
    'bridge': (bridge, .43),
    'bridge-organic': (bridge_organic, .43),
    'bridge-branched': (partial(bridge_organic, forks_per_bay=2), .39),
    'bridge-print': (partial(bridge_organic, forks_per_bay=2, for_print=True), .39),
    'lattice': (diamond_frame, .38),
    'graded-lattice': (graded_lattice, .52),
    'inverse-truss': (inverse_truss, .54),
    'sculpture-double-frame': (sculpture_double, .49),
    'sculpture-arch-frame': (sculpture_arch, .48),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('models', nargs='*', metavar='MODEL')
    parser.add_argument('--output', type=Path, default=REPO/'output'/'generative-gallery')
    args = parser.parse_args()
    models = args.models or tuple(BUILDERS)
    if unknown := set(models)-set(BUILDERS):
        parser.error(f'Unknown model: {", ".join(sorted(unknown))}')
    for name in models:
        folder = args.output.resolve()/name
        folder.mkdir(parents=True, exist_ok=True)
        builder, voxel = BUILDERS[name]
        paths, fields, report = builder(folder, voxel)
        smoothing = .75 if name in ('graded-lattice', 'inverse-truss') else .85
        design = {'paths': paths, 'fields': fields, 'metrics': report,
                  'mesh': {'voxel': voxel, 'smooth': smoothing,
                           'branchBlend': report.get('branchBlendMm', 0), 'maxCells': 12_000_000}}
        if 'floorY' in report or name == 'bridge-print':
            design['printProfile'] = {'layerMm': .2, 'angleFromVerticalDeg': 45, 'minimumWidthMm': .8}
            if 'floorY' in report:
                design['mesh']['floorY'] = report['floorY']
        source = folder/'design.json'
        source.write_text(json.dumps(design, separators=(',', ':'))+'\n')
        subprocess.run(['node', str(HERE/'mesh.mjs'), str(source)], check=True)
        print(name, json.dumps(report), flush=True)


if __name__ == '__main__':
    main()
