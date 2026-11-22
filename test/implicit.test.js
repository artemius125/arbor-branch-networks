import test from 'node:test';
import {preparePrintableModel} from '../core/printable-model.js';
import {sampleAnnulus} from '../core/sampling.js';
import assert from 'node:assert/strict';
import {generateNetwork as groupedNetwork} from '../core/network-groups.js';
import {generateNetwork} from '../core/network.js';
import {makeScene} from '../examples/scenes.js';
import { buildImplicitMesh } from '../implicit-mesh.js';

function assertClosedConnected(mesh){
 const vertices=mesh.positions.length/3,edges=new Map(),winding=new Map(),parent=Array.from({length:vertices},(_,i)=>i);
 const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 for(let i=0;i<mesh.indices.length;i+=3){const t=mesh.indices;for(const[a,b]of[[t[i],t[i+1]],[t[i+1],t[i+2]],[t[i+2],t[i]]]){const key=Math.min(a,b)*vertices+Math.max(a,b);edges.set(key,(edges.get(key)||0)+1);winding.set(key,(winding.get(key)||0)+(a<b?1:-1));parent[root(a)]=root(b);}}
 assert.ok(vertices>100);assert.equal([...edges.values()].filter(n=>n!==2).length,0,'every surface edge must meet exactly two triangles');

 assert.equal([...winding.values()].filter(n=>n!==0).length,0,'all shared edges must have opposite face directions');
 assert.equal(new Set(parent.map((_,i)=>root(i))).size,1,'fork, daughters and base must form one connected mesh');
 let volume=0;
 for(let i=0;i<mesh.indices.length;i+=3){const a=mesh.indices[i]*3,b=mesh.indices[i+1]*3,c=mesh.indices[i+2]*3,p=mesh.positions;
  const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
  assert.ok(Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)>1e-14,'float32 output must have no collapsed triangles');
  volume+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])+p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])+p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);
 }
 assert.ok(volume>0,'closed surface must point outward');
 assert.ok(mesh.positions.every(Number.isFinite));
}

test('a sampled field can form a closed solid without branch segments', () => {
 const size = 13, voxel = .5, origin = [-3, -3, -3];
 const sample = field => Float32Array.from({length: size**3}, (_, i) => {
  const x = i % size;
  const y = Math.floor(i / size) % size;
  const z = Math.floor(i / size**2);
  return field(x * voxel - 3, y * voxel - 3, z * voxel - 3);
 });
 const grid = {origin, dimensions: [size, size, size], voxel, blend: 0};
 const fieldSolids = [{...grid, values: sample((x, y, z) => Math.hypot(x, y, z) - 1.9)}];
 assertClosedConnected(buildImplicitMesh({fieldSolids, voxel}));
 const fieldCuts = [{...grid, values: sample((x, y, z) => Math.hypot(x, z) - .9)}];
 const bored = buildImplicitMesh({fieldSolids, fieldCuts, voxel});
 assertClosedConnected(bored);
 for (let i = 0; i < bored.positions.length; i += 3) {
  assert.ok(Math.hypot(bored.positions[i], bored.positions[i + 2]) > .75);
 }
});

test('blending two whole paths does not thicken a resampled branch', () => {
 const lower = [0, 0, 0, 1.3], middle = [0, 4, 0, 1.3], upper = [0, 8, 0, 1.3];
 const limb = [0, 3, 0, 1.1, 4, 7, 0, 1.1];
 const unsplit = buildImplicitMesh({segments: [...lower, ...upper, ...limb], pathEnds: [1, 2], branchBlend: 1});
 const refined = buildImplicitMesh({
  segments: [...lower, ...middle, ...middle, ...upper, ...limb],
  pathEnds: [2, 3], branchBlend: 1,
 });
 assert.deepEqual(refined.indices, unsplit.indices);
 assert.deepEqual(refined.positions, unsplit.positions);
 assertClosedConnected(refined);
});

test('a steep taper uses the envelope of the swept radius at each section', () => {
 const mesh = buildImplicitMesh({segments: [0, 0, 0, 1, 0, 4, 0, 3], voxel: .12, smooth: 0});
 const section = [];
 for (let i = 0; i < mesh.positions.length; i += 3) {
  const [x, y, z] = mesh.positions.subarray(i, i + 3);
  if (Math.abs(y - 2) < .10) {
   section.push(Math.hypot(x, z) / (1 + y * .5));
  }
 }
 assert.ok(section.length > 20);
 assert.ok(Math.max(...section) > 1.14 && Math.max(...section) < 1.17);
});

test('the fork and base form one welded closed surface',()=>{
 assertClosedConnected(buildImplicitMesh({segments:new Float32Array([0,2,0,1.8,0,14,0,1.4,0,14,0,1.4,-4,24,0,.7,0,14,0,1.4,4,24,0,.7]),solids:[{kind:'box',x:0,y:1,z:0,h:2,sx:18,sz:18}],floorY:0,voxel:.65,smooth:.8}));
});
test('three feet, branches and upper plate form one closed connected solid',()=>{
 const input=makeScene('patches');input.targets=input.targets.slice(0,50);
 const network=generateNetwork(input);
 assertClosedConnected(buildImplicitMesh({segments:network.segments,solids:input.solids,floorY:0,voxel:.43,smooth:.75}));
});

test('independent trees sharing their upper contacts form one closed oriented mesh',()=>{
 const net=groupedNetwork({roots:[{id:'a',x:-4,y:1,z:0},{id:'b',x:4,y:1,z:0}],targets:Array.from({length:8},(_,i)=>({x:-6+i*12/7,y:28+(i%2)*2,z:i%2?3:-3})),options:{maxAngle:45,branching:{tipsPerRoot:8}}});
 assert.deepEqual(net.diagnostics.issues,[]);assert.equal(net.diagnostics.joinCount,0);assert.equal(net.diagnostics.sharedTips,8);
 assertClosedConnected(buildImplicitMesh({segments:net.segments,voxel:.45,smooth:.75,floorY:0}));
});

test('a complete support interface and upper ring are one closed oriented solid',()=>{
 const input={roots:[{x:-8,y:1,z:0},{x:8,y:1,z:0},{x:0,y:1,z:-8},{x:0,y:1,z:8}],targets:sampleAnnulus({center:{x:0,y:30.4,z:0},radius:10,innerRadius:7,count:16,seed:3}),solids:[{kind:'ring',x:0,y:31.5,z:0,h:3,sx:24,sz:24,innerRadius:6}],options:{maxAngle:45},supportInterfaces:[{solidIndex:0,height:10,angle:35}]};
 const prepared=preparePrintableModel(input);assertClosedConnected(buildImplicitMesh({segments:prepared.network.segments,interfaces:prepared.interfaces,solids:input.solids,voxel:.45,smooth:.75,floorY:0}));
});
