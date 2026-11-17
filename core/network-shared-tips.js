// Branches grow independently from each real root. Upper contact points may be
// shared, so dense lower anchors do not require artificial mid-height necks.
import {generateNetwork as singleRootNetwork,validateNetwork} from './network.js';
import {withContactClips} from './contact-planes.js';
const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function generateNetwork(input={}){
 const b=input.options?.branching??{};
 const fan=b.tipsPerRoot??(b.rootsPerTree>1?4:0);
 if(!Number.isInteger(fan)||fan<0||fan>16)throw new Error('branching.tipsPerRoot must be an integer from 0 to 16');
 if(!fan)return withContactClips(singleRootNetwork(input));
 const options={...input.options,branching:{...b,rootsPerTree:1,tipsPerRoot:fan}};
 let primary;
 try{primary=singleRootNetwork({...input,options:{...options,assignment:input.roots?.length>input.targets?.length?'nearest':options.assignment??'balanced'}});}
 catch(error){if(!/cannot reach|Insufficient vertical/.test(error.message))throw error;primary=singleRootNetwork({...input,options:{...options,assignment:'nearest'}});}
 const {rootPoints,targets}=primary,limit=primary.slope*.9;
 const memberships=rootPoints.map(()=>[]),targetOwners=targets.map(()=>[]);
 primary.assignments.forEach((r,i)=>memberships[r].push(i));
 for(let r=0;r<rootPoints.length;r++){
  const root=rootPoints[r];
  const candidates=targets.map((t,i)=>({i,d:horizontal(root,t),t})).filter(({t,d})=>(t.rootId===undefined||t.rootId===root.id)&&t.y>root.y+.5&&d<=(t.y-root.y)*limit).sort((a,b)=>a.d-b.d||a.i-b.i);
  const needed=Math.min(Math.max(fan,memberships[r].length),candidates.length);
  for(const {i} of candidates){if(memberships[r].length>=needed)break;if(!memberships[r].includes(i))memberships[r].push(i);}
  if(!memberships[r].length)throw new Error(`Root ${root.id} cannot reach any upper contact`);
  for(const i of memberships[r])targetOwners[i].push(r);
 }
 const nodes=[],roots=[],tips=[],branches=[],samples=[],canonicalTips=new Map(),segmentParts=[];
 for(let r=0;r<rootPoints.length;r++){
  const selected=memberships[r].map(i=>targets[i]);
  const tree=singleRootNetwork({roots:[rootPoints[r]],targets:selected,options:{...options,seed:primary.options.seed+r*7919,assignment:'nearest'}});
  const ids=new Map();
  for(const old of tree.nodes){
   if(old.kind==='tip'&&canonicalTips.has(old.targetId)){ids.set(old.id,canonicalTips.get(old.targetId));continue;}
   const id=nodes.length,n={...old,id,children:[],parents:[],parent:null,treeIndex:r};nodes.push(n);ids.set(old.id,id);
   if(old.kind==='tip'){canonicalTips.set(old.targetId,id);tips.push(id);}
  }
  for(const [a,b]of tree.branches){const lower=ids.get(a),upper=ids.get(b);branches.push([lower,upper]);nodes[lower].children.push(upper);nodes[upper].parents.push(lower);nodes[upper].parent??=lower;}
  roots.push(ids.get(tree.roots[0]));
  samples.push(...tree.samples.map(p=>({...p,lowerId:ids.get(p.lowerId),upperId:ids.get(p.upperId)})));
  segmentParts.push(tree.segments);
 }
 const segments=new Float32Array(segmentParts.reduce((sum,a)=>sum+a.length,0));let offset=0;for(const p of segmentParts){segments.set(p,offset);offset+=p.length;}
 const result={...primary,options:{...primary.options,branching:{...primary.options.branching,rootsPerTree:1,tipsPerRoot:fan}},nodes,roots,tips,branches,samples,segments,treeCount:roots.length,targetOwners,rootMemberships:memberships};
 result.diagnostics=validateNetwork(result);result.diagnostics.unusedRootIds=[];result.diagnostics.treeCount=roots.length;result.diagnostics.sharedTips=targetOwners.filter(a=>a.length>1).length;result.diagnostics.joinCount=0;
 return withContactClips(result);
}
