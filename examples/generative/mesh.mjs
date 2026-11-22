import {readFile, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {buildImplicitMesh} from '../../implicit-mesh.js';
import {writeBinarySTL} from '../../core/stl.js';

const input = resolve(process.argv[2]);
const design = JSON.parse(await readFile(input, 'utf8'));
const fields = await Promise.all(design.fields.map(async field => {
  const buffer = await readFile(join(dirname(input), field.path));
  return {...field, values: new Float32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4)};
}));
const segments = new Float32Array(design.paths.flatMap(({points, radii}) =>
  points.slice(1).flatMap((point, i) => [...points[i], radii[i], ...point, radii[i + 1]])));
const fieldSolids = fields.filter(field => !field.cut);
const fieldCuts = fields.filter(field => field.cut);
let segmentCount = 0;
const pathEnds = design.paths.map(({points}) => {
  segmentCount += points.length - 1;
  return segmentCount;
});
const mesh = buildImplicitMesh({segments, pathEnds, fieldSolids, fieldCuts, ...design.mesh});
if (design.printProfile) {
  let bottom = Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) bottom = Math.min(bottom, mesh.positions[i]);
  if (!Number.isFinite(bottom)) throw new Error('Empty print mesh');
  for (let i = 1; i < mesh.positions.length; i += 3) mesh.positions[i] -= bottom;
  await writeFile(join(dirname(input), 'print-placement.json'),
    JSON.stringify({translationAlongBuildAxisMm: -bottom, ...design.printProfile}) + '\n');
}
await writeFile(join(dirname(input), 'model.stl'), new Uint8Array(writeBinarySTL(mesh)));

// Indexed XYZ positions, gradient normals and triangle indices for smooth preview shading.
const header = new Uint32Array([mesh.positions.length / 3, mesh.indices.length]);
const buffers = [header, mesh.positions, mesh.normals, mesh.indices];
await writeFile(join(dirname(input), 'preview.bin'), Buffer.concat(buffers.map(
  array => Buffer.from(array.buffer, array.byteOffset, array.byteLength))));
