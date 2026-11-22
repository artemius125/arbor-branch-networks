import {generateNetwork, smoothNetworkPaths} from '../../model.js';
const buffers = [];
for await (const chunk of process.stdin) buffers.push(chunk);
const source = JSON.parse(Buffer.concat(buffers).toString('utf8'));
const keys = (v) => ({id:v.id,x:v.point[0],y:v.point[1],z:v.point[2], ...(v.rootId ? {rootId:v.rootId} : {})});
const network = generateNetwork({
  roots: source.roots.map(keys),
  targets: source.tips.map(keys),
  options: {
    seed: 8289, assignment: 'nearest', maxAngle: 43,
    branching: {tipsPerRoot: 0, start: [.24,.40], scatter:.14, split:[.36,.64]},
    curves: {amount: 0.83, maxOffset: 6.5, sampleStep: 2.8},
    thickness: {tipDiameter: 7.2, rootDiameter: 21, pipeExponent: 2.6},
  },
});
const eased = smoothNetworkPaths(network);
const paths = eased.paths ? eased.paths.map(p => p.samples || p) : network.samples.map(p=>p.points || p.samples || p);
if (!paths.length || !Array.isArray(paths[0])) throw Error('Unexpected branch paths shape');
const pathsJson = paths.map(samples => ({
  points: samples.map(p=>[p.x,p.y,p.z]),
  radii: samples.map(p=>p.r??p.radius),
}));
if (!pathsJson[0].radii.every(Number.isFinite)) throw Error('Invalid branch radii');
console.log(JSON.stringify({paths:pathsJson, treeCount:network.roots.length, forks:network.nodes.filter(n=>n.children.length>1).length}));
