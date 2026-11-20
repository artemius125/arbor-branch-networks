import test from 'node:test';
import assert from 'node:assert/strict';
import {varyBranchPaths, weaveBranchPaths} from '../model.js';

const paths = [0, 11, 22].map((x, tree) => ({
  tree,
  points: Array.from({length: 81}, (_, i) => ({x, y: i / 2, z: 0, radius: 3})),
}));

test('seeded variation moves the interior and preserves endpoints, radii and slope', () => {
  const settings = {seed: 12, maxAngle: 40, amplitude: 4};
  const varied = varyBranchPaths(paths, settings);
  assert.deepEqual(varied, varyBranchPaths(paths, settings));
  assert.notDeepEqual(varied, varyBranchPaths(paths, {...settings, seed: 13}));
  for (const [{points: original}, {points}] of paths.map((path, i) => [path, varied[i]])) {
    assert.deepEqual(points[0], original[0]);
    assert.deepEqual(points.at(-1), original.at(-1));
    assert(points.some((p, i) => p.x !== original[i].x));
    for (const [i, p] of points.entries()) {
      assert.equal(p.radius, original[i].radius);
      assert.equal(p.y, original[i].y);
      if (i > 0) assert(Math.hypot(p.x - points[i-1].x, p.z - points[i-1].z) <= .5 * Math.tan(40*Math.PI/180) + 1e-7);
    }
  }
});

test('short paths limit curvature even at a high requested amplitude', () => {
  const short = {tree: 0, points: paths[0].points.slice(0, 11)};
  const [varied] = varyBranchPaths([short], {seed: 12, amplitude: 8});
  const displacement = Math.max(...varied.points.map(p => Math.hypot(p.x, p.z)));
  assert(displacement > 0 && displacement < .1);
});

test('weave links distinct branches with embedded ends and respects a keep-out callback', () => {
  const settings = {seed: 21, count: 4, diameter: 3.4, maxAngle: 45, maxSpan: 15, minY: 4, maxY: 35};
  const links = weaveBranchPaths(paths, settings);
  assert.equal(links.length, 2);
  assert.deepEqual(links, weaveBranchPaths(paths, settings));
  assert.deepEqual(weaveBranchPaths(paths, {...settings, maxRise: 10}), []);
  for (const link of links) {
    assert.notEqual(link.fromPath, link.toPath);
    assert(link.points.every(p => p.radius === settings.diameter / 2));
    for (const [i, p] of [[link.fromPath, link.points[0]], [link.toPath, link.points.at(-1)]]) {
      assert(paths[i].points.some(anchor => anchor.x === p.x && anchor.y === p.y && anchor.z === p.z && anchor.radius > p.radius));
    }
  }
  assert.deepEqual(weaveBranchPaths(paths, {...settings, isClear: p => p.x <= 5 || p.x >= 10 && p.x <= 16 || p.x >= 21}), []);
});
