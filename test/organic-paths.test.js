import test from 'node:test';
import assert from 'node:assert/strict';
import {generateNetwork} from '../core/network-shared-tips.js';
import {smoothNetworkPaths} from '../core/organic-paths.js';
const difference=(a,b)=>a.map((v,i)=>v-b[i]);
const direction=v=>{const length=Math.hypot(...v);return v.map(x=>x/length);};
test('organic curves share a tangent at forks and every Bezier derivative stays in the print cone',()=>{
 const net=smoothNetworkPaths(generateNetwork({roots:[{id:'root',x:0,y:2,z:0}],targets:Array.from({length:10},(_,i)=>({x:(i-4.5)*2,y:32+(i%3)*3,z:i%2?4:-4})),options:{maxAngle:40}}));
 assert.deepEqual(net.diagnostics.issues,[]);
 for(const path of net.samples){
  for(let i=1;i<4;i++){const d=difference(path.controls[i],path.controls[i-1]);assert.ok(d[1]>0);assert.ok(Math.hypot(d[0],d[2])<=d[1]*net.slope*.98+1e-7);}
 }
 for(const n of net.nodes.filter(n=>n.kind==='fork')){
  const incoming=net.samples.find(p=>p.upperId===n.id),a=direction(difference(incoming.controls[3],incoming.controls[2]));
  for(const child of net.samples.filter(p=>p.lowerId===n.id)){const b=direction(difference(child.controls[1],child.controls[0]));assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-6));}
 }
});
test('the root leaves normally and the upper curve approaches its inclined attachment normally',()=>{
 const plane={point:{x:2,y:30,z:0},normal:{x:.5,y:-Math.sqrt(.75),z:0}};
 const net=smoothNetworkPaths(generateNetwork({roots:[{x:0,y:2,z:0}],targets:[{x:2,y:30,z:0,contactPlane:plane}],options:{maxAngle:40}}));
 const p=net.samples[0],a=direction(difference(p.controls[1],p.controls[0])),b=direction(difference(p.controls[3],p.controls[2]));
 assert.ok(Math.abs(a[0])<1e-8&&Math.abs(a[2])<1e-8);
 assert.ok(Math.abs(b[0]+.5)<1e-7&&Math.abs(b[1]-Math.sqrt(.75))<1e-7);
 assert.equal(net.contactClips.at(-1).end,net.segments.length/8);
});
test('zero curvature stays straight and maxOffset bounds the actual curve',()=>{
 for(const curves of [{amount:0,maxOffset:5},{amount:.8,maxOffset:.15}]){
  const net=smoothNetworkPaths(generateNetwork({roots:[{x:0,y:0,z:0}],targets:[{x:12,y:30,z:0}],options:{maxAngle:40,curves}}));
  for(const p of net.samples[0].points)assert.ok(Math.abs(p.x-p.y*12/30)<=curves.amount*curves.maxOffset+1e-8);
 }
});
