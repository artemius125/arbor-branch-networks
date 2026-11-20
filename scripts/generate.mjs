import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {packBranchPaths, varyBranchPaths, weaveBranchPaths} from '../core/branch-weave.js';
import {growBranchNetwork} from '../core/branch-growth.js';
import {smoothNetworkPaths} from '../core/organic-paths.js';
import {preparePrintableModel} from '../core/printable-model.js';
import {buildImplicitMesh} from '../implicit-mesh.js';
import {writeBinarySTL} from '../core/stl.js';
import {makeScene} from '../examples/scenes.js';
const args=process.argv.slice(2);
if(!args.length){console.log('Usage: node scripts/generate.mjs input.json output.stl\n       node scripts/generate.mjs --example patches output.stl');process.exit(1);}
try{
 const demo=args[0]==='--example';
 const input=demo?makeScene(args[1]):JSON.parse(await readFile(resolve(args[0]),'utf8'));
 const path=resolve(args[demo?2:1]??'branch-network.stl');
 if (input.growth && input.weave) throw new Error('Use growth.merges for links in growth mode');
 const prepared=preparePrintableModel(input);
 const net=input.organicPaths&&!input.growth?smoothNetworkPaths(prepared.network):prepared.network;
 if(net.diagnostics.issues.length)throw new Error(net.diagnostics.issues[0]);
 const growth=input.growth ? growBranchNetwork(net,input.growth) : null;
 const fieldSolids=[];
 for(const g of input.fieldSolids??[]){const buffer=await readFile(resolve(dirname(args[0]),g.path));if(buffer.byteLength!==g.dimensions.reduce((a,b)=>a*b,1)*4)throw new Error('Distance grid file has incorrect size');fieldSolids.push({...g,values:new Float32Array(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength))});}
 // The headless Boolean assembler applies common plane cuts exactly after
 // meshing. Defer those cuts so diffusion cannot leave a microscopic air gap.
 const deferred=args.includes('--defer-shared-cuts');
 const matches=(a,b)=>a.normal.every((v,i)=>Math.abs(v-b.normal[i])<1e-8)&&Math.abs(a.point.reduce((d,v,i)=>d+(v-b.point[i])*b.normal[i],0))<1e-7;
 const pathClips=growth?.contactClips??net.contactClips;
 const clips=fieldSolids.length?[]:deferred?pathClips.map(c=>({...c,planes:c.planes.filter(p=>!net.contactBounds.some(b=>matches(p,b)))})):pathClips;
 let segments = growth?.segments??net.segments;
 let weave;
 if (input.weave) {
  const {amplitude = 0, ...linkOptions} = input.weave;
  const settings = {seed: net.options.seed, maxAngle: net.options.maxAngle};
  const paths = varyBranchPaths(net.samples.map(path => ({
   ...path, tree: net.nodes[path.lowerId].treeIndex ?? net.nodes[path.lowerId].rootId,
  })), {...settings, amplitude});
  const links = weaveBranchPaths(paths, {
   ...settings, minY: Math.min(...net.rootPoints.map(p => p.y)) + 7, ...linkOptions,
  });
  segments = packBranchPaths([...paths, ...links]);
  weave = {amplitude, requested: linkOptions.count ?? 0, created: links.length, links,
   ...(amplitude ? {paths: paths.map(({lowerId,upperId,points}) => ({lowerId,upperId,points}))} : {})};
 }
 const mesh=buildImplicitMesh({...input.mesh,segments,contactClips:clips,contactBounds:deferred||fieldSolids.length?[]:net.contactBounds,fieldSolids,interfaces:prepared.interfaces,solids:input.solids??[]});
 await writeFile(path,new Uint8Array(writeBinarySTL(mesh)));
 const report={output:path,roots:growth?.diagnostics.usedRoots??net.roots.length,tips:growth?.diagnostics.tips??net.tips.length,forks:growth?.diagnostics.forks??net.diagnostics.forks,triangles:mesh.indices.length/3,axisAndTaperIssues:net.diagnostics.issues.length,interfaces:prepared.reports,...(growth ? {growth:growth.diagnostics} : {})};
 const reportAt=args.indexOf('--report');
 if(reportAt>=0){
  if(!args[reportAt+1])throw new Error('--report requires a file path');
  const graph=growth ? {nodes:growth.nodes,paths:growth.paths,merges:growth.links} :
   {nodes:net.nodes,branches:net.branches,samples:net.samples.map(p=>({lowerId:p.lowerId,upperId:p.upperId,controls:p.controls})),rootMemberships:net.rootMemberships};
  await writeFile(resolve(args[reportAt+1]),JSON.stringify({...report,organicPaths:!!input.organicPaths,...(weave ? {weave} : {}),
   contactClips:pathClips,diagnostics:growth?.diagnostics??net.diagnostics,options:net.options,graph},null,2)+'\n');
 }
 console.log(JSON.stringify(report));
}catch(error){console.error(error.message);process.exitCode=1;}
