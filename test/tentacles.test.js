import test from 'node:test';
import assert from 'node:assert/strict';
import {generateNetwork,smoothNetworkPaths,addTentacles} from '../model.js';
function fixture(){return smoothNetworkPaths(generateNetwork({roots:[{x:-9,y:2,z:0},{x:9,y:2,z:0},{x:0,y:2,z:-9},{x:0,y:2,z:9}],targets:Array.from({length:16},(_,i)=>({x:5*Math.cos(i*Math.PI/8),y:42+i%3,z:5*Math.sin(i*Math.PI/8)})),options:{seed:415,maxAngle:25,branching:{tipsPerRoot:4},thickness:{rootDiameter:6,tipDiameter:2}}}));}
const settings={count:4,seed:571,rise:[14,20],spawn:[.05,.4],maxHeight:40};
test('tentacles are deterministic additive growth with printable upward axes and real parent attachment',()=>{
 const base=fixture(),segments=base.segments.slice(),nodes=structuredClone(base.nodes),a=addTentacles(base,settings),b=addTentacles(base,settings);
 assert.deepEqual(a.segments,b.segments);assert.deepEqual(base.segments,segments);assert.deepEqual(base.nodes,nodes);
 assert.deepEqual(a.segments.slice(0,segments.length),segments);assert.ok(a.tentacles.length>=2);
 for(const arm of a.tentacles){
  const source=base.samples[arm.sourcePath].points[arm.sourceIndex];assert.deepEqual([arm.points[0].x,arm.points[0].y,arm.points[0].z],[source.x,source.y,source.z]);assert.ok(arm.points[0].radius<=source.radius*.72+1e-8);
  for(let i=1;i<arm.points.length;i++){const p=arm.points[i-1],q=arm.points[i];assert.ok(q.y>p.y);assert.ok(Math.hypot(q.x-p.x,q.z-p.z)<=(q.y-p.y)*Math.tan(28*Math.PI/180)+1e-8);assert.ok(q.radius<=p.radius+1e-8);assert.ok(q.radius>=1-1e-8);}
 }
 assert.notDeepEqual(addTentacles(base,{...settings,seed:572}).tentacles,a.tentacles);
});
test('body clearance ends growth safely and inaccessible sources do not create floating decorations',()=>{
 const base=fixture(),none=addTentacles(base,settings,{distanceToBody:()=>-1});assert.equal(none.tentacles.length,0);assert.deepEqual(none.segments,base.segments);
 const a=addTentacles(base,settings,{distanceToBody:p=>27-p.y});assert.ok(a.tentacles.length);
 for(const arm of a.tentacles)for(const p of arm.points)assert.ok(p.y+p.radius<=27-.7+1e-7);
 assert.ok(a.tentacles.some(a=>a.stop==='clearance'));
});
test('decorations can be disabled and malformed print parameters are rejected',()=>{
 const base=fixture();assert.deepEqual(addTentacles(base,{count:0}).segments,base.segments);
 assert.throws(()=>addTentacles(base,{maxAngle:70}),/maxAngle/);assert.throws(()=>addTentacles(base,{rise:[20,10]}),/rise/);
});
