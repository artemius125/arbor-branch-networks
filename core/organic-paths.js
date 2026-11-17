// Shared node tangents produce continuous flow through the skeleton. Cubic
// control-polygon edges remain inside the print cone, bounding every derivative.
import {validateNetwork} from './network.js';
import {withContactClips} from './contact-planes.js';
const xyz=p=>[p.x,p.y,p.z];
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const unit=v=>{const n=Math.hypot(...v)||1;return v.map(x=>x/n);};
function insideOffsetBound(controls,limit,depth=0){
 if(controls.every(p=>Math.hypot(...p)<=limit+1e-9))return true;
 if(Math.hypot(...controls[0])>limit||Math.hypot(...controls[3])>limit||depth===12)return false;
 const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2),a=mid(controls[0],controls[1]),b=mid(controls[1],controls[2]),c=mid(controls[2],controls[3]),d=mid(a,b),e=mid(b,c),f=mid(d,e);
 return insideOffsetBound([controls[0],a,d,f],limit,depth+1)&&insideOffsetBound([f,e,c,controls[3]],limit,depth+1);
}
export function smoothNetworkPaths(net){
 const slope=net.slope*.98,roots=new Map(net.rootPoints.map(p=>[p.id,p])),tips=new Map(net.targets.map(p=>[p.id,p]));
 const direction=n=>{
  const contact=n.kind==='root'?roots.get(n.rootId):n.kind==='tip'?tips.get(n.targetId):null;
  let v;
  if(contact?.contactPlane){const sign=n.kind==='root'?1:-1;v=xyz(contact.contactPlane.normal).map(x=>x*sign);}
  else if(n.kind==='root'||n.kind==='tip')v=[0,1,0];
  else {const vectors=[];for(const p of n.parents??(n.parent===null?[]:[n.parent]))vectors.push(unit(sub(xyz(n),xyz(net.nodes[p]))));for(const c of n.children)vectors.push(unit(sub(xyz(net.nodes[c]),xyz(n))));v=vectors.reduce((s,q)=>s.map((x,i)=>x+q[i]),[0,0,0]);}
  v=unit(v);const y=Math.max(v[1],.1),horizontal=Math.hypot(v[0],v[2]),scale=horizontal>y*slope?y*slope/horizontal:1;
  return unit([v[0]*scale,y,v[2]*scale]);
 };
 const tangents=net.nodes.map(direction),segments=[];
 for(const path of net.samples){
  const a=net.nodes[path.lowerId],b=net.nodes[path.upperId],p0=xyz(a),p3=xyz(b),dy=b.y-a.y;
  let handle=dy*(.16+.18*net.options.curves.amount),p1,p2;
  const offsetLimit=net.options.curves.amount*net.options.curves.maxOffset;
  const valid=()=>[sub(p1,p0),sub(p2,p1),sub(p3,p2)].every(v=>v[1]>0&&Math.hypot(v[0],v[2])<=v[1]*slope+1e-8)&&insideOffsetBound([p0,p1,p2,p3].map(p=>{const t=(p[1]-a.y)/dy;return [p[0]-a.x-(b.x-a.x)*t,p[2]-a.z-(b.z-a.z)*t];}),offsetLimit);
  if(offsetLimit===0){p1=p0.map((v,i)=>v+(p3[i]-v)/3);p2=p0.map((v,i)=>v+(p3[i]-v)*2/3);}
  else for(let k=0;k<40;k++){p1=p0.map((v,i)=>v+tangents[a.id][i]*handle);p2=p3.map((v,i)=>v-tangents[b.id][i]*handle);if(valid())break;handle*=.75;}
  if(!valid())throw new Error('Cannot fit an organic path inside the print cone');
  const count=Math.max(3,Math.ceil((Math.hypot(...sub(p1,p0))+Math.hypot(...sub(p2,p1))+Math.hypot(...sub(p3,p2)))/net.options.curves.sampleStep));
  const points=[];
  for(let k=0;k<=count;k++){const t=k/count,u=1-t,q=p0.map((v,i)=>u*u*u*v+3*u*u*t*p1[i]+3*u*t*t*p2[i]+t*t*t*p3[i]);const blend=t*t*(3-2*t);points.push({x:q[0],y:q[1],z:q[2],radius:a.radius+(b.radius-a.radius)*blend});}
  path.points=points;path.controls=[p0,p1,p2,p3];
  for(let k=1;k<points.length;k++)for(const p of [points[k-1],points[k]])segments.push(p.x,p.y,p.z,p.radius);
 }
 net.segments=new Float32Array(segments);net.diagnostics= {...net.diagnostics,...validateNetwork(net)};
 return withContactClips(net);
}
