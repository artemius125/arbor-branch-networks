import {randomGenerator} from './network.js';

function respectsSlope(points, slope) {
  return points.every((point, i) => {
    if (i === 0) return true;
    const previous = points[i - 1];
    return point.y > previous.y &&
      Math.hypot(point.x - previous.x, point.z - previous.z) <=
        (point.y - previous.y) * slope + 1e-7;
  });
}

/** Seeded asymmetric movement in the interior of sampled, upward paths.
 * The displacement and its first derivative vanish at both endpoints. */
export function varyBranchPaths(paths, {seed = 1847, maxAngle = 40, amplitude = 0} = {}) {
  if (!Number.isFinite(amplitude) || amplitude < 0) throw new Error('Invalid path variation amplitude');
  if (!amplitude) return paths;
  const random = randomGenerator(seed);
  const slope = Math.tan(maxAngle * Math.PI / 180);
  return paths.map(path => {
    const {points} = path;
    const startY = points[0].y, height = points.at(-1).y - startY;
    const direction = random() * 2 * Math.PI;
    const axis = [Math.cos(direction), Math.sin(direction)];
    const skew = (random() * 2 - 1) * .58;
    const strength = .55 + random() * .45;
    const offsets = points.map(point => {
      const t = (point.y - startY) / height;
      const envelope = 16 * (t * (1 - t)) ** 2;
      const across = skew * (2 * t - 1);
      return [
        envelope * (axis[0] - across * axis[1]),
        envelope * (axis[1] + across * axis[0]),
      ];
    });
    // Limit the second derivative of the extra bow as the available length
    // shrinks. A short fork only gets a slight drift, even at high amplitude.
    const displacement = Math.min(amplitude * strength, height ** 2 * .0035);
    for (let scale = displacement; scale >= .025; scale *= .65) {
      const varied = points.map((point, i) => ({
        ...point, x: point.x + scale * offsets[i][0], z: point.z + scale * offsets[i][1],
      }));
      if (respectsSlope(varied, slope)) return {...path, points: varied};
    }
    return path;
  });
}

/** Add rising swept links between distinct trees. Both ends lie inside
 * thicker parent branches, beyond the free span of the link. */
export function weaveBranchPaths(paths, {
  seed = 1847, maxAngle = 40, count = 0, diameter = 3.4, maxSpan = 14, maxRise = maxSpan * 1.45,
  minY = -Infinity, maxY = Infinity, sampleStep = .5, isClear = () => true,
} = {}) {
  if (!Number.isInteger(count) || count < 0 || count > 256 ||
      ![diameter, maxSpan, maxRise, sampleStep].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Invalid branch weave count, diameter, span, rise or sample step');
  }
  if (!count) return [];
  const random = randomGenerator(seed);
  const slope = Math.tan(maxAngle * Math.PI / 180);
  const radius = diameter / 2;
  const anchors = [];
  for (const [pathIndex, path] of paths.entries()) {
    let previousY = -Infinity;
    for (const point of path.points) {
      if (point.y < minY || point.y > maxY || point.y - previousY < 2.7 ||
          point.radius < radius * 1.18 || !isClear(point, radius)) continue;
      anchors.push({point, pathIndex, tree: path.tree});
      previousY = point.y;
    }
  }
  anchors.sort((a, b) => a.point.y - b.point.y);

  const candidates = [];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    for (let j = i + 1; j < anchors.length; j++) {
      const b = anchors[j], rise = b.point.y - a.point.y;
      if (rise > maxRise) break;
      if (a.pathIndex === b.pathIndex || (a.tree !== undefined && a.tree === b.tree)) continue;
      const dx = b.point.x - a.point.x, dz = b.point.z - a.point.z;
      const span = Math.hypot(dx, dz);
      const gap = span - a.point.radius - b.point.radius;
      if (gap < diameter * .75 || span > maxSpan || span > rise * slope * .88) continue;
      const score = random() + Math.min(gap / maxSpan, .6) - rise / maxRise * .25;
      candidates.push({a, b, rise, dx, dz, span, score});
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const links = [];
  const midpoints = [];
  const treePairs = new Set();
  for (const {a, b, rise, dx, dz, span} of candidates) {
    if (links.length >= count) break;
    const pair = [a.tree ?? a.pathIndex, b.tree ?? b.pathIndex].sort().join('/');
    if (treePairs.has(pair)) continue;
    const mid = ['x', 'y', 'z'].map(key => (a.point[key] + b.point[key]) / 2);
    if (midpoints.some(p => Math.hypot(mid[0]-p[0], mid[1]-p[1], mid[2]-p[2]) < diameter * 2.4)) continue;
    const bend = (random() * 2 - 1) * Math.min(span * .12, 2);
    const steps = Math.max(4, Math.ceil(Math.hypot(span, rise) / sampleStep));
    const points = Array.from({length: steps + 1}, (_, i) => {
      if (i === 0 || i === steps) {
        return {...(i === 0 ? a.point : b.point), radius};
      }
      const t = i / steps;
      const offset = bend * 16 * (t * (1 - t)) ** 2;
      return {
        x: a.point.x + dx * t - offset * dz / span,
        y: a.point.y + rise * t,
        z: a.point.z + dz * t + offset * dx / span,
        radius,
      };
    });
    if (!respectsSlope(points, slope) || !points.every(p => isClear(p, p.radius))) continue;
    links.push({points, fromPath: a.pathIndex, toPath: b.pathIndex});
    midpoints.push(mid);
    treePairs.add(pair);
  }
  return links;
}

export function packBranchPaths(paths) {
  const data = [];
  for (const {points} of paths) {
    for (let i = 1; i < points.length; i++) {
      for (const p of [points[i - 1], points[i]]) data.push(p.x, p.y, p.z, p.radius);
    }
  }
  return new Float32Array(data);
}
