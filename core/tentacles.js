// Decorative upward growth in a seeded curl field. The structural graph stays
// unchanged; new swept volumes start inside a real parent branch.
import {randomGenerator} from './network.js';
const smooth=t=>t*t*(3-2*t);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export function addTentacles(network,settings={},environment={}){
 const o={count:Math.round(network.roots.length*.65),seed:network.options.seed+13007,
  rise:[20,30],spawn:[.14,.5],maxAngle:28,tipDiameter:2,chaos:.65,twist:.65,
  curlScale:9,step:.3,clearance:.7,maxHeight:Math.max(...network.targets.map(p=>p.y))-1.5,...settings};
 if(!Number.isInteger(o.count)||o.count<0||o.count>64||!Number.isInteger(o.seed))throw new Error('Invalid tentacle count/seed');
 for(const [k,a,b]of [['maxAngle',5,40],['tipDiameter',.8,8],['chaos',0,1],['twist',0,1],['curlScale',2,40],['step',.1,1],['clearance',0,5]])if(!Number.isFinite(o[k])||o[k]<a||o[k]>b)throw new Error(`Invalid tentacles.${k}`);
 for(const [key,a,b]of [['rise',3,100],['spawn',0,1]])if(!Array.isArray(o[key])||o[key].length!==2||!o[key].every(v=>Number.isFinite(v)&&v>=a&&v<=b)||o[key][0]>o[key][1])throw new Error(`Invalid tentacles.${key}`);
 if(!Number.isFinite(o.maxHeight))throw new Error('Invalid tentacle maxHeight');
 const rng=randomGenerator(o.seed),tipR=o.tipDiameter/2,limit=Math.tan(o.maxAngle*Math.PI/180),
  minY=Math.min(...network.rootPoints.map(p=>p.y)),maxY=Math.max(...network.targets.map(p=>p.y)),height=maxY-minY;
 const waves=Array.from({length:9},()=>{const k=Array.from({length:3},()=>((rng()-.5)*2)*(1+rng())/o.curlScale),a=Array.from({length:3},()=>rng()*2-1);return {k,c:[k[1]*a[2]-k[2]*a[1],k[2]*a[0]-k[0]*a[2],k[0]*a[1]-k[1]*a[0]],phase:rng()*Math.PI*2};});
 const curl=p=>{const v=[0,0,0];for(const w of waves){const c=Math.cos(w.k[0]*p.x+w.k[1]*p.y+w.k[2]*p.z+w.phase);for(let i=0;i<3;i++)v[i]+=w.c[i]*c;}const n=Math.hypot(v[0],v[2]);return n>1e-9?[v[0]/n,v[2]/n]:[0,0];};
 const project=v=>{const length=Math.hypot(...v),s=length>limit?limit/length:1;return v.map(x=>x*s);};
 const candidates=[];let segmentOffset=0;
 for(let pathIndex=0;pathIndex<network.samples.length;pathIndex++){
  const path=network.samples[pathIndex],points=path.points,tree=network.nodes[path.lowerId].treeIndex??network.nodes[path.lowerId].rootId??pathIndex;
  for(let i=2;i<points.length-2;i++){
   const p=points[i],fraction=(p.y-minY)/height;
   if(fraction<o.spawn[0]||fraction>o.spawn[1]||p.radius*.72<tipR*1.1||o.maxHeight-p.y<o.rise[0]*.6)continue;
   if(environment.distanceToBody&&environment.distanceToBody(p)<tipR+o.clearance+1)continue;
   candidates.push({pathIndex,index:i,tree,p,segmentStart:segmentOffset,segmentEnd:segmentOffset+points.length-1,score:rng()});
  }
  segmentOffset+=points.length-1;
 }
 candidates.sort((a,b)=>a.score-b.score);
 const arms=[],usedTrees=new Set(),extra=[],stopReasons={};
 const bodyDistance=p=>environment.distanceToBody?environment.distanceToBody(p):Infinity;
 const treeDistance=(p,candidate)=>{
  let nearest=Infinity;
  for(let i=0;i<network.segments.length;i+=8){
   if(i/8>=candidate.segmentStart&&i/8<candidate.segmentEnd)continue;
   const s=network.segments,dx=s[i+4]-s[i],dy=s[i+5]-s[i+1],dz=s[i+6]-s[i+2],l=dx*dx+dy*dy+dz*dz,
    t=clamp(((p.x-s[i])*dx+(p.y-s[i+1])*dy+(p.z-s[i+2])*dz)/l,0,1);
   nearest=Math.min(nearest,Math.hypot(p.x-s[i]-t*dx,p.y-s[i+1]-t*dy,p.z-s[i+2]-t*dz)-(s[i+3]+t*(s[i+7]-s[i+3])));
  }
  for(const arm of arms)for(let i=0;i<arm.points.length;i+=2)nearest=Math.min(nearest,distance(p,arm.points[i])-arm.points[i].radius);
  return nearest;
 };
 for(const candidate of candidates){
  if(arms.length>=o.count)break;if(usedTrees.has(candidate.tree))continue;
  const source=candidate.p,path=network.samples[candidate.pathIndex].points,a=path[candidate.index-1],b=path[candidate.index+1],
   initial=project([(b.x-a.x)/(b.y-a.y),(b.z-a.z)/(b.y-a.y)]),rise=o.rise[0]+rng()*(o.rise[1]-o.rise[0]),
   r0=Math.min(source.radius*.72,tipR*1.45),radial=Math.atan2(source.z,source.x)+(rng()-.5)*1.6,hand=rng()<.5?-1:1,
   outward=[Math.cos(radial),Math.sin(radial)],center=[source.x+outward[0]*3.3,source.z+outward[1]*3.3];
  let p={x:source.x,y:source.y,z:source.z,radius:r0},velocity=initial,stop='height';const points=[{...p}];
  for(let index=1;index<=Math.ceil(rise/o.step);index++){
   const dy=Math.min(o.step,source.y+rise-p.y,o.maxHeight-p.y);if(dy<.05)break;
   const t=clamp((p.y-source.y)/rise,0,1),ramp=smooth(clamp((p.y-source.y)/(r0*4),0,1)),noise=curl(p),
    vortex=project([-(p.z-center[1])*hand*.3,(p.x-center[0])*hand*.3]),
    desired=project([initial[0]*(1-ramp*.8)+ramp*(outward[0]*.25+vortex[0]*o.twist+noise[0]*o.chaos*.38),initial[1]*(1-ramp*.8)+ramp*(outward[1]*.25+vortex[1]*o.twist+noise[1]*o.chaos*.38)]);
   const previousVelocity=velocity;velocity=project(velocity.map((v,i)=>v+(desired[i]-v)*.16));
   let best=null,bestScore=-Infinity;
   // Steering remains in the printable cone. At an obstacle try nearby headings;
   // if none is safe, finish the upward tip instead of making an unsupported hook.
   for(const turn of [0,.35,-.35,.7,-.7,1.1,-1.1]){
    const c=Math.cos(turn),s=Math.sin(turn),v=project([velocity[0]*c-velocity[1]*s,velocity[0]*s+velocity[1]*c]),
     q={x:p.x+v[0]*dy,y:p.y+dy,z:p.z+v[1]*dy,radius:r0+(tipR-r0)*smooth(t)},bodyGap=bodyDistance(q)-q.radius;
    if(Math.hypot(v[0]-previousVelocity[0],v[1]-previousVelocity[1])>dy*.2)continue;
    if(bodyGap<o.clearance)continue;
    // Existing branches are a soft steering preference: touching them creates
    // a valid organic reattachment rather than aborting every young shoot.
    const gap=treeDistance(q,candidate)-q.radius;
    const score=-Math.abs(turn)*.7+Math.min(gap,3)*.1;
    if(score>bestScore){bestScore=score;best={q,v};}
   }
   if(!best){stop='clearance';break;}
   p=best.q;velocity=best.v;points.push({...p});
  }
  if(points.at(-1).y-source.y<Math.max(5,r0*4))continue;
  // End the taper smoothly even when an obstacle shortened the planned rise.
  for(let i=0;i<points.length;i++)points[i].radius=r0+(tipR-r0)*smooth(i/(points.length-1));
  const arm={sourcePath:candidate.pathIndex,sourceIndex:candidate.index,sourceRadius:source.radius,points,stop};
  arms.push(arm);usedTrees.add(candidate.tree);stopReasons[stop]=(stopReasons[stop]??0)+1;
  for(let i=1;i<points.length;i++)for(const q of [points[i-1],points[i]])extra.push(q.x,q.y,q.z,q.radius);
 }
 const segments=new Float32Array(network.segments.length+extra.length);segments.set(network.segments);segments.set(extra,network.segments.length);
 let largestSlope=0;
 for(const arm of arms)for(let i=1;i<arm.points.length;i++){const a=arm.points[i-1],b=arm.points[i],s=Math.hypot(b.x-a.x,b.z-a.z)/(b.y-a.y);largestSlope=Math.max(largestSlope,s);if(b.y<=a.y||s>limit+1e-7||b.radius>a.radius+1e-8)throw new Error('Tentacle growth violated print constraints');}
 return {...network,segments,tentacles:arms,tentacleDiagnostics:{requested:o.count,created:arms.length,sourceCandidates:candidates.length,maxAngle:o.maxAngle,measuredMaxAngle:Math.atan(largestSlope)*180/Math.PI,tipDiameter:o.tipDiameter,stopReasons,settings:o}};
}
