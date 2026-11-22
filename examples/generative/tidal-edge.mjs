import {mkdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';

const tau = 2 * Math.PI;
const paths = [];
const add = (a, b) => a.map((value, index) => value + b[index]);
const sub = (a, b) => a.map((value, index) => value - b[index]);
const mul = (vector, scalar) => vector.map(value => scalar * value);
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const unit = vector => mul(vector, 1 / Math.hypot(...vector));
const round = value => Number(value.toFixed(5));

function path(name, steps, point, radius) {
  const parameters = Array.from({length: steps + 1}, (_, index) => index / steps);
  paths.push({
    name,
    points: parameters.map(parameter => point(parameter).map(round)),
    radii: parameters.map(parameter => round(radius(parameter))),
  });
}

// A skewed vertical loop. The twist is a half-turn along the loop, with the
// strongest rotation concentrated on its upward right flank.
function center(t) {
  return [
    35 * Math.cos(t) + 6 * Math.sin(2 * t + 0.5) + 10 * Math.sin(t),
    71 + 46 * Math.sin(t) + 4 * Math.sin(2 * t - 0.3),
    5 * Math.sin(t) + 8 * Math.cos(2 * t) + 6 * Math.cos(t),
  ];
}

function band(t, offset) {
  const tangent = unit(sub(center(t + 0.0001), center(t - 0.0001)));
  const radial = unit(cross(tangent, [0, 0, 1]));
  const depth = cross(radial, tangent);
  const twist = 0.5 * t + 0.35 * Math.sin(t + 0.35) - 0.32;
  const halfWidth = 13.6 + 3.3 * Math.sin(t - 0.2) + 1.8 * Math.cos(2 * t + 0.1);
  const span = add(mul(radial, Math.cos(twist)), mul(depth, Math.sin(twist)));
  return add(center(t), mul(span, offset * halfWidth));
}

// One continuous rim closes after two circuits. The thinner central rib
// closes after one and receives the curved transverse ribs.
path('Continuous rim', 465, s => band(2 * tau * s, 1),
  s => 2.78 + 0.58 * Math.cos(2 * tau * s + 0.8) + 0.4 * Math.sin(tau * s - 0.3));
path('Central rib', 244, s => center(tau * s),
  s => 1.72 + 0.22 * Math.sin(tau * s - 0.45));

const ribStations = [-1.37, -0.97, -0.55, -0.13, 0.31, 0.76, 1.29, 1.87, 2.39, 2.86, 3.31, 3.78, 4.24];
for (const [index, t] of ribStations.entries()) {
  const sweep = 0.21 + 0.10 * Math.sin(t + 0.35);
  const skew = 0.14 * Math.sin(t + 0.85);
  path(`Transverse rib ${index + 1}`, 22, s => {
    const across = 2 * s - 1;
    const angle = t + sweep * across + skew * (1 - across ** 2);
    return band(angle, across);
  }, s => 1.44 + 0.16 * s + 0.13 * Math.cos(t - 0.9));
}

function cubic(a, b, c, d, s) {
  const u = 1 - s;
  return add(add(mul(a, u ** 3), mul(b, 3 * u ** 2 * s)),
    add(mul(c, 3 * u * s ** 2), mul(d, s ** 3)));
}

const feet = [
  {from: [-24, 2.6, -10], via: [[-23.5, 9, -10], [-18, 22, 3]], angle: -2.16, offset: -1},
  {from: [24, 2.6, -10], via: [[23.5, 9, -10], [17, 19, 2]], angle: -0.96, offset: -1},
  {from: [0, 2.6, 22], via: [[0, 9, 21.5], [-5, 15, 12]], angle: -1.54, offset: 1},
];
for (const [index, foot] of feet.entries()) {
  const [b, c] = foot.via;
  const tip = band(foot.angle, foot.offset);
  path(`Foot ${index + 1}`, 40, s => cubic(foot.from, b, c, tip, s),
    s => 4.20 - 1.75 * s + 0.12 * Math.sin(Math.PI * s));
}

const design = {
  title: 'Кромка прилива',
  paths,
  fields: [],
  mesh: {voxel: 0.44, smooth: 0.75, branchBlend: 1.8, floorY: 0},
  printProfile: {layerMm: 0.2, angleFromVerticalDeg: 45, minimumWidthMm: 0.8},
};

const output = resolve(process.argv[2] ?? 'output/generative-gallery/guest-sculpture');
await mkdir(output, {recursive: true});
await writeFile(join(output, 'design.json'), JSON.stringify(design, null, 2) + '\n');
