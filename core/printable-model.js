// Adapter from contact surfaces to a continuous self-expanding interface.
// Input endpoints describe the final attachment; tree tips stop below that face.
import {generateNetwork} from './network-shared-tips.js';
export function footprintDistance(s,x,z){
 const dx=x-s.x,dz=z-s.z;
 return s.kind==='box'?Math.max(Math.abs(dx)-s.sx/2,Math.abs(dz)-s.sz/2):Math.max(Math.hypot(dx,dz)-s.sx/2,s.kind==='ring'?(s.innerRadius??s.sx*.28)-Math.hypot(dx,dz):-Infinity);
}
export function supportRadius(spec,y){
 const d=Math.max(0,y-spec.startY);
 return spec.radius+spec.slope*(d-spec.ease*(1-Math.exp(-d/spec.ease)));
}
export function preparePrintableModel(input){
 const working=structuredClone(input),interfaces=[],reports=[],requests=input.supportInterfaces??[];
 // Legacy point inputs can sit slightly above/inside a horizontal solid.
 // Use its actual face as the cut, not the embedded centre's Y coordinate.
 for(const [points,side]of [[working.roots,'root'],[working.targets,'target']])for(const p of points){
  if(p.contactPlane)continue;
  const candidates=(input.solids??[]).filter(s=>['box','circle','ring'].includes(s.kind)&&footprintDistance(s,p.x,p.z)<=0).map(s=>({y:s.y+(side==='root'?1:-1)*s.h/2})).filter(s=>Math.abs(s.y-p.y)<=1).sort((a,b)=>Math.abs(a.y-p.y)-Math.abs(b.y-p.y));
  if(candidates.length)p.contactPlane={point:{x:p.x,y:candidates[0].y,z:p.z},normal:{x:0,y:side==='root'?1:-1,z:0}};
 }
 const occupied=new Set();
 for(const request of requests){
  const solid=input.solids?.[request.solidIndex];
  if(!solid||!['box','circle','ring'].includes(solid.kind))throw new Error('Support interface requires a flat box, disk or ring');
  const angle=request.angle??35,ease=request.ease??.8,margin=request.margin??.3,step=request.coverageStep??.4;
  if(!(angle>=10&&angle<=45&&ease>0&&step>=.1&&step<=1&&margin>=0))throw new Error('Invalid support interface parameters');
  const topY=solid.y-solid.h/2,join=request.overlap??.6;
  const selected=input.targets.map((p,i)=>({p,i})).filter(({p})=>Math.abs(p.y-topY)<=Math.max(1,solid.h)&&footprintDistance(solid,p.x,p.z)<=0);
  if(!selected.length)throw new Error('No upper contacts inside the requested surface');
  if(selected.some(({i})=>occupied.has(i)))throw new Error('Overlapping support interface target sets');
  const radius=(input.options?.thickness?.tipDiameter??1.8)/2,slope=Math.tan(angle*Math.PI/180),bound=step/Math.SQRT2;
  let maximum=0,samples=0;
  for(let z=solid.z-solid.sz/2-bound;z<=solid.z+solid.sz/2+step;z+=step)for(let x=solid.x-solid.sx/2-bound;x<=solid.x+solid.sx/2+step;x+=step){
   if(footprintDistance(solid,x,z)>bound)continue;
   let d=Infinity;for(const {p}of selected)d=Math.min(d,Math.hypot(x-p.x,z-p.z));maximum=Math.max(maximum,d);samples++;
  }
  const coveringRadiusBound=maximum+bound;
  // An extra half millimetre of fully covered material precedes the plate.
  const completeOffset=request.completeOffset??.5;
  const height=Math.max(request.height??10,ease+(Math.max(0,coveringRadiusBound+margin-radius))/slope+completeOffset);
  const startY=topY-height;
  if(startY<=Math.max(...input.roots.map(p=>p.y))+2)throw new Error('Not enough height for a fully supported upper surface');
  for(const {i}of selected){working.targets[i].y=startY;working.targets[i].contactPlane={point:{x:working.targets[i].x,y:startY,z:working.targets[i].z},normal:{x:0,y:-1,z:0}};occupied.add(i);}
  const spec={surface:{...solid},contacts:selected.map(({p})=>({x:p.x,z:p.z})),startY,endY:topY+join,radius,slope,ease};
  interfaces.push(spec);
  const available=supportRadius(spec,topY-completeOffset);
  if(available<coveringRadiusBound+margin-1e-8)throw new Error('Support interface does not cover the complete surface');
  reports.push({solidIndex:request.solidIndex,angleFromVertical:angle,height,startY,plateBottomY:topY,completeByY:topY-completeOffset,coveringRadiusBoundMm:coveringRadiusBound,availableRadiusMm:available,coverageSamples:samples,fullFootprintCovered:true});
 }
 const network=generateNetwork(working);
 return {network,interfaces,reports};
}
