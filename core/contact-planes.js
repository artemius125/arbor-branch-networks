// A contact is a planar cut of the branch volume, not a rounded capsule tip.
// Normals point from the attached body towards the free branch space.
export function contactPlane(point,side){
 const plane=point.contactPlane??{point,normal:{x:0,y:side==='root'?1:-1,z:0}};
 const origin=plane.point??point,n=plane.normal;
 if(!origin||!n||!['x','y','z'].every(k=>Number.isFinite(origin[k])&&Number.isFinite(n[k])))throw new Error('Contact plane requires finite point and normal');
 const length=Math.hypot(n.x,n.y,n.z);if(length<1e-12)throw new Error('Contact plane normal must be nonzero');
 return {point:[origin.x,origin.y,origin.z],normal:[n.x/length,n.y/length,n.z/length]};
}
export function deriveContactClips(net){
 const roots=new Map(net.rootPoints.map(p=>[p.id,p])),targets=new Map(net.targets.map(p=>[p.id,p]));
 const clips=[];let cursor=0;
 for(const path of net.samples){
  const lower=net.nodes[path.lowerId],upper=net.nodes[path.upperId],planes=[];
  if(lower.kind==='root')planes.push(contactPlane(roots.get(lower.rootId),'root'));
  if(upper.kind==='tip')planes.push(contactPlane(targets.get(upper.targetId),'target'));
  const end=cursor+path.points.length-1;
  if(planes.length)clips.push({start:cursor,end,planes});cursor=end;
 }
 return clips;
}
export function withContactClips(net){
 net.contactClips=deriveContactClips(net);net.contactBounds=[];
 for(const [points,side]of [[net.rootPoints,'root'],[net.targets,'target']]){
  const planes=points.map(p=>contactPlane(p,side)),first=planes[0];
  if(planes.every(p=>p.normal.every((v,i)=>Math.abs(v-first.normal[i])<1e-8)&&Math.abs(p.point.reduce((d,v,i)=>d+(v-first.point[i])*first.normal[i],0))<1e-7))net.contactBounds.push(first);
 }
 return net;
}
