import test from 'node:test';
import assert from 'node:assert/strict';
import {generateNetwork} from '../core/network-shared-tips.js';
import {buildImplicitMesh} from '../implicit-mesh.js';

function checkClosed(mesh){
 const edges=new Map();
 for(let i=0;i<mesh.indices.length;i+=3){const [a,b,c]=mesh.indices.slice(i,i+3);for(const [u,v]of [[a,b],[b,c],[c,a]]){const key=Math.min(u,v)+':'+Math.max(u,v);edges.set(key,(edges.get(key)??0)+1);}}
 assert.ok([...edges.values()].every(n=>n===2),'flat contact cuts must remain watertight');
}
test('branches stop at both contact planes without a substrate or floor cut',()=>{
 const net=generateNetwork({roots:[{id:'root',x:0,y:5,z:0}],targets:[{id:'top',x:1,y:24,z:0}],options:{thickness:{rootDiameter:5,tipDiameter:2}}});
 const mesh=buildImplicitMesh({...net,voxel:.4,smooth:.8});checkClosed(mesh);
 const ys=Array.from(mesh.positions).filter((_,i)=>i%3===1);
 assert.ok(Math.min(...ys)>=5-.002);assert.ok(Math.max(...ys)<=24+.002);
 assert.ok(ys.filter(y=>Math.abs(y-5)<.002).length>10,'root has a flat area instead of a rounded toe');
 assert.ok(ys.filter(y=>Math.abs(y-24)<.005).length>5,'upper contact has a flat area within mesh precision too');
});
test('a tilted upper plane cuts the entire tip on its real normal',()=>{
 const normal={x:.5,y:-Math.sqrt(.75),z:0},point={x:1,y:25,z:0};
 const net=generateNetwork({roots:[{x:0,y:3,z:0}],targets:[{...point,contactPlane:{point,normal}}],options:{thickness:{rootDiameter:4,tipDiameter:3}}});
 const mesh=buildImplicitMesh({...net,voxel:.35,smooth:.75});checkClosed(mesh);
 let worst=0;for(let i=0;i<mesh.positions.length;i+=3){const [x,y,z]=mesh.positions.slice(i,i+3);worst=Math.max(worst,-((x-point.x)*normal.x+(y-point.y)*normal.y+(z-point.z)*normal.z));}
 assert.ok(worst<.002,`upper plane exceeded by ${worst} mm`);
});
test('shared endpoints retain independent cuts and invalid normals are rejected',()=>{
 const input={roots:[{id:'a',x:-2,y:2,z:0},{id:'b',x:2,y:2,z:0}],targets:[{id:'t',x:0,y:25,z:0}],options:{branching:{tipsPerRoot:1}}};
 const net=generateNetwork(input);assert.equal(net.contactClips.length,2);assert.ok(net.contactClips.every(c=>c.planes.length===2));
 input.targets[0].contactPlane={point:input.targets[0],normal:{x:0,y:0,z:0}};assert.throws(()=>generateNetwork(input),/normal/);
});
