// Pure ES module: no DOM, Three.js, shapes or application-specific dimensions.
export const defaultOptions = {
  seed: 1847,
  assignment: 'balanced',
  maxAngle: 40,
  branching: { start: [.14, .43], scatter: .16, split: [.35, .65] },
  curves: { amount: .75, maxOffset: 8, sampleStep: .65 },
  thickness: { tipDiameter: 1.8, rootDiameter: 5.8, pipeExponent: 2.5 },
};

export function randomGenerator(seed) {
  let s=seed>>>0;
  return ()=>{s+=0x6d2b79f5;let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};
}
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const blend=t=>t*t*(3-2*t);
function optionsWith(input={}) {
  const o={...defaultOptions,...input};
  for(const k of ['branching','curves','thickness'])o[k]={...defaultOptions[k],...input[k]};
  const finite=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
  if(!finite(o.maxAngle,1,75)||!Number.isInteger(o.seed)||!['balanced','nearest'].includes(o.assignment))throw new Error('Invalid maxAngle, seed or assignment');
  for(const [k,min,max]of [['tipDiameter',.1,100],['rootDiameter',.1,200],['pipeExponent',1,5]])if(!finite(o.thickness[k],min,max))throw new Error(`Invalid thickness.${k}`);
  for(const [k,min,max]of [['amount',0,1],['maxOffset',0,100],['sampleStep',.05,5]])if(!finite(o.curves[k],min,max))throw new Error(`Invalid curves.${k}`);
  for(const k of ['start','split'])if(!Array.isArray(o.branching[k])||o.branching[k].length!==2||!o.branching[k].every(n=>finite(n,.02,.95))||o.branching[k][0]>o.branching[k][1])throw new Error(`Invalid branching.${k}`);
  if(!finite(o.branching.scatter,0,.4))throw new Error('Invalid branching.scatter');
  return o;
}
function pointsWithIds(points,label) {
  if(!Array.isArray(points)||!points.length)throw new Error(`${label} must contain points`);
  const seen=new Set();
  return points.map((p,i)=>{if(!['x','y','z'].every(k=>Number.isFinite(p[k])&&Math.abs(p[k])<=1e9))throw new Error(`${label}[${i}] must have finite x,y,z`);
    const id=p.id??`${label}-${i}`;if(!['string','number'].includes(typeof id)||seen.has(id))throw new Error(`Duplicate/invalid ${label} id`);seen.add(id);
    return {...p,id};});
}

// Rectangular Hungarian assignment. Equal quotas keep every root populated.
// Invalid edges have prohibitive costs and are explicitly rejected afterwards.
function balancedAssignment(costs,rootCount) {
  const n=costs.length,slots=[];
  for(let r=0;r<rootCount;r++)for(let k=0;k<Math.floor(n/rootCount)+(r<n%rootCount?1:0);k++)slots.push(r);
  const u=new Float64Array(n+1),v=new Float64Array(n+1),p=new Int32Array(n+1),way=new Int32Array(n+1);
  for(let i=1;i<=n;i++){
    p[0]=i;let j0=0;const min=new Float64Array(n+1).fill(Infinity),used=new Uint8Array(n+1);
    do{used[j0]=1;const i0=p[j0];let delta=Infinity,j1=0;
      for(let j=1;j<=n;j++)if(!used[j]){const cur=costs[i0-1][slots[j-1]]-u[i0]-v[j];if(cur<min[j]){min[j]=cur;way[j]=j0;}if(min[j]<delta){delta=min[j];j1=j;}}
      for(let j=0;j<=n;j++){if(used[j]){u[p[j]]+=delta;v[j]-=delta;}else min[j]-=delta;}
      j0=j1;
    }while(p[j0]!==0);
    do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0!==0);
  }
  const result=new Int32Array(n);for(let j=1;j<=n;j++)result[p[j]-1]=slots[j-1];return [...result];
}

/** Input coordinates are millimetres; +Y is print height. Explicit targets may
 * include rootId. Source arrays are never modified. This builds directed trees,
 * not a stress-optimised structure or a complete layerwise printability proof. */
export function generateNetwork({ roots:rootInput, targets:targetInput, options={} }={}) {
  const o=optionsWith(options),rootPoints=pointsWithIds(rootInput,'root'),targets=pointsWithIds(targetInput,'target');
  if(targets.length>1500||rootPoints.length>1500)throw new Error('At most 1500 roots/targets per network');
  if(rootPoints.length>targets.length&&o.assignment==='balanced')throw new Error('Balanced assignment requires at least one target per root');
  const slope=Math.tan(o.maxAngle*Math.PI/180),limit=slope*.90,INF=1e30;
  const costs=targets.map(t=>rootPoints.map(r=>{
    const dy=t.y-r.y;
    return (t.rootId!==undefined&&t.rootId!==r.id)||dy<=.5||distance(t,r)>dy*limit ? INF : distance(t,r)**2;
  }));
  const assignments=o.assignment==='balanced'?balancedAssignment(costs,rootPoints.length):costs.map(row=>row.indexOf(Math.min(...row)));
  for(let i=0;i<targets.length;i++)if(costs[i][assignments[i]]>=INF)throw new Error(`Target ${targets[i].id} cannot reach its root under the angle/assignment constraints. Increase height/angle, move points, or use nearest assignment.`);
  const random=randomGenerator(o.seed),nodes=[],roots=[],tips=[],edges=[];
  const uniform=range=>range[0]+(range[1]-range[0])*random();
  function node(point,children=[],meta={}){
    const n={id:nodes.length,...point,children:children.map(c=>c.id),parent:null,...meta};nodes.push(n);
    for(const c of children){c.parent=n.id;edges.push([n.id,c.id]);}return n;
  }
  for(let r=0;r<rootPoints.length;r++){
    const site=rootPoints[r],group=targets.filter((_,i)=>assignments[i]===r);if(!group.length)continue;
    const total=group.length,start=uniform(o.branching.start);
    function grow(points){
      if(points.length===1){const t=points[0],tip=node({x:t.x,y:t.y,z:t.z});tips.push(tip.id);tip.targetId=t.id;tip.kind='tip';tip.radius=o.thickness.tipDiameter/2;return tip;}
      const xs=points.map(t=>t.x),zs=points.map(t=>t.z),wideX=Math.max(...xs)-Math.min(...xs),wideZ=Math.max(...zs)-Math.min(...zs);
      const angle=(wideX>wideZ?0:Math.PI/2)+(random()-.5)*.7,ux=Math.cos(angle),uz=Math.sin(angle);
      const sorted=[...points].sort((a,b)=>(a.x-b.x)*ux+(a.z-b.z)*uz);
      const half=Math.max(1,Math.min(points.length-1,Math.round(points.length*uniform(o.branching.split))));
      const children=[grow(sorted.slice(0,half)),grow(sorted.slice(half))];
      const center={x:0,y:0,z:0};for(const t of points)for(const k of ['x','y','z'])center[k]+=t[k]/points.length;
      const H=Math.min(...points.map(t=>t.y))-site.y,level=1-Math.log(points.length)/Math.log(Math.max(2,total));
      const fraction=Math.max(.04,Math.min(.88,start+(.82-start)*level+(random()-.5)*2*o.branching.scatter*(.3+.7*level)));
      let y=Math.min(site.y+H*fraction,Math.min(...children.map(c=>c.y))-.25);
      const at=h=>({x:site.x+(center.x-site.x)*(h-site.y)/(center.y-site.y),y:h,z:site.z+(center.z-site.z)*(h-site.y)/(center.y-site.y)});
      const valid=h=>children.every(c=>c.y>h&&distance(c,at(h))<=(c.y-h)*limit+1e-9);
      // Move a candidate down only when its daughters require more vertical run.
      if(!valid(y)){let lo=site.y+.001,hi=y;if(!valid(lo))throw new Error('Insufficient vertical space for a fork');for(let k=0;k<35;k++){const mid=(lo+hi)/2;if(valid(mid))lo=mid;else hi=mid;}y=lo;}
      const n=node(at(y),children,{kind:'fork',rootId:site.id,leafCount:points.length});
      // Pipe demand is a geometric allocation rule, not a mechanical simulation.
      n.radius=children.reduce((sum,c)=>sum+c.radius**o.thickness.pipeExponent,0)**(1/o.thickness.pipeExponent);
      return n;
    }
    const crown=grow(group),root=node({x:site.x,y:site.y,z:site.z},[crown],{kind:'root',rootId:site.id,leafCount:total});
    root.radius=Math.max(crown.radius,o.thickness.rootDiameter/2);roots.push(root.id);
  }
  const branches=[],segmentData=[],samples=[];
  for(const [lowerId,upperId] of edges){
    const a=nodes[lowerId],b=nodes[upperId],dy=b.y-a.y,dx=b.x-a.x,dz=b.z-a.z;
    const phase=random()*Math.PI*2,ux=Math.cos(phase),uz=Math.sin(phase);
    let amplitude=o.curves.amount*Math.min(o.curves.maxOffset,dy*.22);
    // Exact derivative bound for this sinusoidal bow (cos ranges [-1,1]).
    const valid=amp=>[-1,1].every(sign=>Math.hypot(dx/dy+sign*ux*amp*Math.PI/dy,dz/dy+sign*uz*amp*Math.PI/dy)<=slope*.98+1e-9);
    if(!valid(amplitude)){let lo=0,hi=amplitude;for(let k=0;k<30;k++){const mid=(lo+hi)/2;if(valid(mid))lo=mid;else hi=mid;}amplitude=lo;}
    const count=Math.max(2,Math.ceil(Math.hypot(dx,dy,dz)/o.curves.sampleStep)),path=[];
    for(let k=0;k<=count;k++){const t=k/count;
      // Smoothstep gives a monotone radius on every edge with flat end tangents.
      const q={x:a.x+dx*t+ux*amplitude*Math.sin(Math.PI*t),y:a.y+dy*t,z:a.z+dz*t+uz*amplitude*Math.sin(Math.PI*t),radius:a.radius+(b.radius-a.radius)*blend(t)};
      path.push(q);if(k){const p=path[k-1];segmentData.push(p.x,p.y,p.z,p.radius,q.x,q.y,q.z,q.radius);}
    }
    branches.push([lowerId,upperId]);samples.push({lowerId,upperId,amplitude,points:path});
  }
  const result={options:o,rootPoints,targets,assignments,nodes,roots,tips,branches,samples,slope,segments:new Float32Array(segmentData)};
  result.diagnostics=validateNetwork(result);
  return result;
}

export function validateNetwork(net) {
  const issues=[];
  for(const n of net.nodes){
    if(!['x','y','z','radius'].every(k=>Number.isFinite(n[k]))||n.radius<=0)issues.push(`Invalid node ${n.id}`);
    if(n.parent!==null){const p=net.nodes[n.parent];if(n.y<=p.y||distance(n,p)>(n.y-p.y)*net.slope+1e-7)issues.push(`Axis overhang ${n.id}`);if(n.radius>p.radius+1e-8)issues.push(`Upward swelling ${n.id}`);}
  }
  for(const path of net.samples)for(let i=1;i<path.points.length;i++){
    const a=path.points[i-1],b=path.points[i];if(distance(a,b)>(b.y-a.y)*net.slope+1e-7)issues.push(`Curve overhang ${path.lowerId}`);
    if(b.radius>a.radius+1e-8)issues.push(`Curve swelling ${path.lowerId}`);
  }
  return {issues,forks:net.nodes.filter(n=>n.children.length>1).length,usedRoots:net.roots.length,unusedRootIds:net.rootPoints.filter((_,i)=>!net.assignments.includes(i)).map(r=>r.id)};
}
