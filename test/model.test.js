import test from 'node:test';
import assert from 'node:assert/strict';
import {generateNetwork,randomGenerator} from '../core/network.js';
import {sampleSurface,sampleRectangle} from '../core/sampling.js';
import {makeScene} from '../examples/scenes.js';

function assertNetwork(net){
  assert.deepEqual(net.diagnostics.issues,[]);
  assert.equal(net.tips.length,net.targets.length);
  for(const id of net.tips){let n=net.nodes[id],steps=0;const target=net.targets.find(t=>t.id===n.targetId);assert.deepEqual([n.x,n.y,n.z],[target.x,target.y,target.z]);
    while(n.parent!==null){n=net.nodes[n.parent];assert.ok(++steps<net.nodes.length);}
    const root=net.rootPoints.find(r=>r.id===n.rootId);assert.deepEqual([n.x,n.y,n.z],[root.x,root.y,root.z]);
  }
  for(const path of net.samples){let prev=path.points[0];for(const p of path.points.slice(1)){
    assert.ok(p.radius<=prev.radius+1e-8);assert.ok(Math.hypot(p.x-prev.x,p.z-prev.z)<=(p.y-prev.y)*net.slope+1e-7);prev=p;
  }}
}
test('one core handles different surfaces and all endpoints remain exact',()=>{
  for(const name of ['patches','rings','clouds']){const input=makeScene(name),before=structuredClone(input),net=generateNetwork(input);assertNetwork(net);assert.equal(net.roots.length,input.roots.length);assert.deepEqual(input,before);}
});
test('arbitrary roots and targets work at different heights and after translation',()=>{
  const roots=[{id:'A',x:-10,y:-8,z:5},{id:'B',x:13,y:6,z:-2}],targets=sampleSurface((u,v)=>({x:(u-.5)*40,y:70+u*7,z:(v-.5)*30}),{count:24,seed:17});
  const a=generateNetwork({roots,targets}),shift=p=>({...p,x:p.x+95,y:p.y+11,z:p.z-42}),b=generateNetwork({roots:roots.map(shift),targets:targets.map(shift)});
  assertNetwork(a);assertNetwork(b);assert.deepEqual(a.assignments,b.assignments);
  for(let i=0;i<a.nodes.length;i++)for(const k of ['x','y','z'])assert.ok(Math.abs(b.nodes[i][k]-a.nodes[i][k]-({x:95,y:11,z:-42}[k]))<1e-6);
});
test('fork heights vary across roots; seed is repeatable and changes the topology/shape',()=>{
  const input=makeScene(),a=generateNetwork(input),b=generateNetwork(input),c=generateNetwork({...input,options:{seed:87}});
  assert.deepEqual(a.nodes,b.nodes);assert.deepEqual(a.segments,b.segments);assert.notDeepEqual(a.nodes,c.nodes);
  const heights=a.roots.map(id=>a.nodes[a.nodes[id].children[0]].y);
  assert.ok(new Set(heights.map(y=>y.toFixed(2))).size>20,'roots must not share a horizontal fork tier');
  assert.ok(Math.max(...heights)-Math.min(...heights)>12);
});
test('thickness follows daughter demand and every edge tapers upwards',()=>{
  const input=makeScene(),a=generateNetwork(input),b=generateNetwork({...input,options:{thickness:{tipDiameter:2.4,rootDiameter:7}}});
  assert.deepEqual(a.nodes.map(n=>[n.x,n.y,n.z]),b.nodes.map(n=>[n.x,n.y,n.z]));assertNetwork(b);
  for(const id of b.tips)assert.equal(b.nodes[id].radius,1.2);
  for(const n of b.nodes)if(n.children.length>1){const sum=n.children.reduce((v,id)=>v+b.nodes[id].radius**b.options.thickness.pipeExponent,0);assert.ok(Math.abs(n.radius**b.options.thickness.pipeExponent-sum)<1e-7);}
});
test('angle limits and full root coverage hold over several seeds',()=>{
  const random=randomGenerator(4);
  for(let i=0;i<10;i++){
    const roots=sampleRectangle({center:{x:0,y:2,z:0},width:25,depth:20,seed:i,columns:3,rows:2});
    const targets=sampleSurface((u,v)=>({x:(u-.5)*42,y:80+v*10,z:(v-.5)*36}),{count:40,seed:i});
    assertNetwork(generateNetwork({roots,targets,options:{seed:Math.floor(random()*10000),maxAngle:25+i*2}}));
  }
});
test('explicit rootId constraints are respected and impossible input is rejected',()=>{
  const roots=[{id:'a',x:-8,y:0,z:0},{id:'b',x:8,y:0,z:0}],targets=[{x:5,y:40,z:0,rootId:'a'},{x:-5,y:40,z:0,rootId:'b'}];
  const net=generateNetwork({roots,targets});assert.deepEqual(net.assignments,[0,1]);
  assert.throws(()=>generateNetwork({roots,targets:[{x:100,y:2,z:0}]}));
  assert.throws(()=>generateNetwork({roots,targets:[{x:0,y:40,z:0,rootId:'missing'},{x:0,y:50,z:0}]}),/cannot reach/);
  assert.throws(()=>generateNetwork({roots:[{x:NaN,y:0,z:0}],targets}),/finite/);
  assert.throws(()=>generateNetwork({roots,targets,options:{curves:{sampleStep:0}}}),/sampleStep/);
});
test('nearest assignment reports unused roots instead of forcing distant links',()=>{
  const net=generateNetwork({roots:[{id:'a',x:0,y:0,z:0},{id:'b',x:100,y:0,z:0}],targets:[{x:0,y:30,z:0}],options:{assignment:'nearest'}});
  assert.deepEqual(net.diagnostics.unusedRootIds,['b']);assertNetwork(net);
});
