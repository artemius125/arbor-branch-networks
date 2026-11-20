import {randomGenerator} from './network.js';
import {contactPlane} from './contact-planes.js';
import {packBranchPaths, varyBranchPaths, weaveBranchPaths} from './branch-weave.js';

const horizontal = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const mix = (a,b,t) => a+(b-a)*t;

function contactSlope(point, sign, limit) {
  const plane = point.contactPlane;
  if (!plane) return [0,0];
  const [x,y,z] = contactPlane(point,sign===1 ? 'root' : 'target').normal;
  const scale = Math.min(1/Math.max(.01,Math.abs(y)),limit/(Math.hypot(x,z)||1));
  return y*sign>0 ? [sign*x*scale,sign*z*scale] : [0,0];
}

function sweep(a,b,start,end,options,slope,random) {
  const height = b.y-a.y;
  const chord = [(b.x-a.x)/height,(b.z-a.z)/height];
  const direction = random()*2*Math.PI;
  const offset = Math.min(options.curves.maxOffset,height*.16)*options.curves.amount;
  const sway = [Math.cos(direction),Math.sin(direction)].map(value => value*offset/height);
  let u,v;
  // Each edge of the cubic control polygon must point up inside the cone.
  for (let t=options.curves.amount; ; t*=.5) {
    u = chord.map((value,i) => mix(value,start[i]+sway[i]*.3,t));
    v = chord.map((value,i) => mix(value,end[i]-sway[i]*.35,t));
    const middle = chord.map((value,i) => 3*value-u[i]-v[i]);
    if ([u,v,middle].every(vector => Math.hypot(...vector)<=slope)) break;
  }
  const steps = Math.max(4,Math.ceil(height*Math.hypot(1,slope)/options.curves.sampleStep));
  return Array.from({length:steps+1},(_,i) => {
    if (i===0) return {...a};
    if (i===steps) return {...b};
    const t=i/steps, s=1-t;
    const axis=(key,j) => s**3*a[key]+3*s*s*t*(a[key]+u[j]*height/3)
      +3*s*t*t*(b[key]-v[j]*height/3)+t**3*b[key];
    return {x:axis('x',0),y:mix(a.y,b.y,t),z:axis('z',1),
      radius:mix(a.radius,b.radius,t*t*(3-2*t))};
  });
}

/** Replace the assigned forest with upward paths that can sprout from any
 * earlier path. The input network supplies validated contacts and root fallback. */
export function growBranchNetwork(network, {
  maxDepth=4, minRise=9, junctionSpacing=7, minDiameter,
  merges={}, isClear=()=>true,
} = {}) {
  const {rootPoints,targets,options,slope,assignments} = network;
  const tipRadius=options.thickness.tipDiameter/2;
  const minRadius=(minDiameter??options.thickness.tipDiameter)/2;
  if (!Number.isInteger(maxDepth)||maxDepth<1||maxDepth>12||
      ![minRise,junctionSpacing,minRadius].every(value=>Number.isFinite(value)&&value>0)||
      minRadius<tipRadius||!merges||typeof merges!=='object'||Array.isArray(merges)||
      (merges.maxAngle!==undefined&&(!Number.isFinite(merges.maxAngle)||merges.maxAngle<=0))||
      typeof isClear!=='function') throw new Error('Invalid growth settings');
  const random=randomGenerator(options.seed);
  const paths=[], branchesAt=new Map(), started=new Set();
  const ranked=targets.map((target,index)=>({target,index,root:rootPoints[assignments[index]]}))
    .sort((a,b)=>(b.target.y-b.root.y)-(a.target.y-a.root.y)||a.index-b.index);
  const rootNodes=new Map(network.nodes.filter(node=>node.kind==='root').map(node=>[node.rootId,node]));
  const reach=slope*.9;
  const tipNodes=new Map();
  const roots=[];
  function add(entry, anchor) {
    const {target,root}=entry;
    const tree=anchor ? anchor.path.tree : root.id;
    const source=anchor ? anchor.point : root;
    const radius=anchor ? Math.max(minRadius,source.radius*.84) : rootNodes.get(root.id).radius;
    const start=anchor ? anchor.tangent : contactSlope(root,1,reach);
    const a={x:source.x,y:source.y,z:source.z,radius};
    const b={x:target.x,y:target.y,z:target.z,radius:tipRadius};
    const direct=sweep(a,b,start,contactSlope(target,-1,reach),options,slope*.98,random);
    const [{points}]=varyBranchPaths([{points:direct}],{
      seed:Math.floor(random()*2**32),maxAngle:options.maxAngle*.98,
      amplitude:options.curves.amount*options.curves.maxOffset,
    });
    const clear=points=>points.every(point=>isClear(point,point.radius));
    const accepted=clear(points) ? points : clear(direct) ? direct : null;
    if (!accepted) return false;
    const id=paths.length;
    const depth=anchor ? anchor.path.depth+1 : 0;
    paths.push({id,tree,depth,targetId:target.id,points:accepted,
      from:anchor ? {path:anchor.path.id,sample:anchor.index} : {rootId:root.id}});
    tipNodes.set(target.id,{...b,kind:'tip',targetId:target.id});
    if (anchor) branchesAt.get(anchor.path.id).push(source.y);
    else if (!roots.some(node=>node.rootId===root.id)) roots.push(rootNodes.get(root.id));
    branchesAt.set(id,[]);
    return true;
  }

  // Establish one stem per assigned root, using the highest reachable contact.
  for (const entry of ranked) {
    if (started.has(entry.root.id)) continue;
    if (add(entry)) {
      started.add(entry.root.id);
      entry.done=true;
    }
  }

  // Shared-tip networks may use a root with no uniquely assigned contact.
  for (const [i,root] of rootPoints.entries()) {
    if (started.has(root.id) || !network.rootMemberships?.[i]?.length) continue;
    const candidates=network.rootMemberships[i].map(index=>targets[index])
      .sort((a,b)=>b.y-a.y);
    if (!candidates.some(target=>add({target,root}))) {
      throw new Error(`No clear upward growth path from root ${root.id}`);
    }
  }

  for (const entry of ranked) {
    if (entry.done) continue;
    const {target}=entry;
    const candidates=[];
    for (const path of paths) {
      if (path.depth>=maxDepth||(target.rootId!==undefined&&target.rootId!==path.tree)) continue;
      const points=path.points;
      for (let i=1; i<points.length-1; i++) {
        const point=points[i],rise=target.y-point.y,span=horizontal(target,point);
        if (rise<minRise||span>rise*reach||point.radius<minRadius*1.18||
            point.y-points[0].y<Math.max(point.radius*2,junctionSpacing*.7)||
            points.at(-1).y-point.y<point.radius*2||
            branchesAt.get(path.id).some(y=>Math.abs(y-point.y)<junctionSpacing)) continue;
        const before=points[i-1],after=points[i+1];
        const tangent=[(after.x-before.x)/(after.y-before.y),(after.z-before.z)/(after.y-before.y)];
        const separation=Math.hypot(target.x-point.x-tangent[0]*rise,target.z-point.z-tangent[1]*rise);
        if (separation<minRadius*3) continue;
        const score=rise+.45*span+2.5*(span/rise/reach)**4-6*path.depth+random()*1.2;
        candidates.push({path,index:i,point,tangent,score});
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    if (!candidates.some(candidate=>add(entry,candidate))&&!add(entry)) {
      throw new Error(`No clear upward growth path to target ${target.id}`);
    }
  }

  const links=weaveBranchPaths(paths,{seed:options.seed+991,
    ...merges,maxAngle:Math.min(merges.maxAngle??options.maxAngle,options.maxAngle),isClear,minY:merges.minY??Math.min(...rootPoints.map(point=>point.y))+minRise});
  const rootById=new Map(rootPoints.map(point=>[point.id,point]));
  const targetById=new Map(targets.map(point=>[point.id,point]));
  let cursor=0;
  const contactClips=paths.map(path=>{
    const start=cursor;
    cursor+=path.points.length-1;
    const planes=[contactPlane(targetById.get(path.targetId),'target')];
    if ('rootId' in path.from) planes.push(contactPlane(rootById.get(path.from.rootId),'root'));
    return {start,end:cursor,planes};
  });
  const nodes=[...roots,...tipNodes.values()].map((node,id) => ({
    id,kind:node.kind,x:node.x,y:node.y,z:node.z,radius:node.radius,
    ...(node.kind==='root' ? {rootId:node.rootId} : {targetId:node.targetId}),
  }));
  const usedRoots = new Set(roots.map(root=>root.rootId));
  return {paths,links,nodes,contactClips,segments:packBranchPaths([...paths,...links]),
    diagnostics:{
      usedRoots:roots.length, tips:tipNodes.size,
      unusedRootIds:rootPoints.filter(root=>!usedRoots.has(root.id)).map(root=>root.id),
      forks:paths.filter(path=>path.depth>0).length,
      nestedForks:paths.filter(path=>path.depth>1).length,
      maxDepth:Math.max(...paths.map(path=>path.depth)),
      merges:links.length, requestedMerges:merges.count??0,
    }};
}
