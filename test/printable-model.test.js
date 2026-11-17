import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePrintableModel,supportRadius,footprintDistance} from '../core/printable-model.js';
import {sampleAnnulus} from '../core/sampling.js';
function fixture(){return {roots:[{x:-8,y:1,z:0},{x:8,y:1,z:0},{x:0,y:1,z:-8},{x:0,y:1,z:8}],targets:sampleAnnulus({center:{x:0,y:30.4,z:0},radius:10,innerRadius:7,count:16,seed:3}),solids:[{kind:'ring',x:0,y:31.5,z:0,h:3,sx:24,sz:24,innerRadius:6}],options:{maxAngle:45},supportInterfaces:[{solidIndex:0,height:10,angle:35}]};}
test('the complete annular underside is covered before the upper solid begins',()=>{
 const input=fixture(),before=structuredClone(input),out=preparePrintableModel(input),spec=out.interfaces[0];assert.deepEqual(input,before);assert.deepEqual(out.network.diagnostics.issues,[]);
 const y=out.reports[0].completeByY,r=supportRadius(spec,y);
 for(let a=0;a<360;a+=2)for(let radius=6;radius<=12;radius+=.5){const x=radius*Math.cos(a*Math.PI/180),z=radius*Math.sin(a*Math.PI/180),nearest=Math.min(...spec.contacts.map(p=>Math.hypot(x-p.x,z-p.z)));assert.ok(nearest<r);}
 for(const tip of out.network.tips)assert.equal(out.network.nodes[tip].y,spec.startY);
 assert.ok(footprintDistance(spec.surface,0,0)>0,'central ventilation opening is excluded from the interface');
});
test('interface expansion is bounded per layer and insufficient height is rejected',()=>{
 const out=preparePrintableModel(fixture()),s=out.interfaces[0];
 for(let y=s.startY;y<s.endY-.2;y+=.2)assert.ok(supportRadius(s,y+.2)-supportRadius(s,y)<=.2*Math.tan(35*Math.PI/180)+1e-9);
 const input=fixture();input.supportInterfaces[0].height=50;assert.throws(()=>preparePrintableModel(input),/Not enough height/);
});
