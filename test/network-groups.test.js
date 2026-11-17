import test from 'node:test';
import assert from 'node:assert/strict';
import {generateNetwork} from '../core/network-shared-tips.js';
import {generateNetwork as singleRoot} from '../core/network.js';
import {makeScene} from '../examples/scenes.js';

test('independent trees share upper endpoints without any intermediate neck or root hub',()=>{
 const input=makeScene('rings');input.options.branching.tipsPerRoot=8;
 const snapshot=structuredClone(input),net=generateNetwork(input);
 assert.deepEqual(input,snapshot);assert.deepEqual(net.diagnostics.issues,[]);
 assert.equal(net.roots.length,input.roots.length);assert.equal(net.tips.length,input.targets.length);
 assert.equal(net.diagnostics.joinCount,0);assert.ok(net.diagnostics.sharedTips>0);
 for(const n of net.nodes)if(n.kind!=='tip')assert.ok(n.parents.length<=1,'multiple trees may only share an upper endpoint');
 for(const root of input.roots){const n=net.nodes[net.roots.find(id=>net.nodes[id].rootId===root.id)];assert.deepEqual([n.x,n.y,n.z],[root.x,root.y,root.z]);}
 for(const tip of net.tips){const n=net.nodes[tip],p=input.targets.find(t=>t.id===n.targetId);assert.deepEqual([n.x,n.y,n.z],[p.x,p.y,p.z]);}
 for(const branch of net.samples){let previous=branch.points[0];for(const p of branch.points.slice(1)){assert.ok(p.y>previous.y);assert.ok(p.radius<=previous.radius+1e-8);assert.ok(Math.hypot(p.x-previous.x,p.z-previous.z)<=(p.y-previous.y)*net.slope+1e-7);previous=p;}}
 assert.ok(net.rootMemberships.every(a=>a.length>=8));
});
test('zero sharing stays identical and shared-tip generation is repeatable',()=>{
 const input=makeScene('patches');const {contactClips,contactBounds,...withoutContactMetadata}=generateNetwork(input);assert.deepEqual(withoutContactMetadata,singleRoot(input));assert.ok(contactClips.length);
 input.options.branching.tipsPerRoot=8;const a=generateNetwork(input),b=generateNetwork(input);assert.deepEqual(a.segments,b.segments);assert.deepEqual(a.nodes,b.nodes);
});
test('explicit target/root constraints are respected for shared upper contacts',()=>{
 const input={roots:[{id:'a',x:-2,y:0,z:0},{id:'b',x:2,y:0,z:0}],targets:[{id:'t',x:0,y:30,z:0,rootId:'b'},{id:'other',x:1,y:35,z:2}],options:{branching:{tipsPerRoot:2}}};
 const net=generateNetwork(input);assert.deepEqual(net.diagnostics.issues,[]);assert.deepEqual(net.targetOwners[0],[1]);assert.equal(net.roots.length,2);assert.equal(net.tips.length,2);
});
