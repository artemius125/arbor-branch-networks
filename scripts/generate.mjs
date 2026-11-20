import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {packBranchPaths, varyBranchPaths, weaveBranchPaths} from '../core/branch-weave.js';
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
 const prepared=preparePrintableModel(input),net=input.organicPaths?smoothNetworkPaths(prepared.network):prepared.network;if(net.diagnostics.issues.length)throw new Error(net.diagnostics.issues[0]);
 const fieldSolids=[];
 for(const g of input.fieldSolids??[]){const buffer=await readFile(resolve(dirname(args[0]),g.path));if(buffer.byteLength!==g.dimensions.reduce((a,b)=>a*b,1)*4)throw new Error('Distance grid file has incorrect size');fieldSolids.push({...g,values:new Float32Array(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength))});}
 // The headless Boolean assembler applies common plane cuts exactly after
 // meshing. Defer those cuts so diffusion cannot leave a microscopic air gap.
 const deferred=args.includes('--defer-shared-cuts');
 const matches=(a,b)=>a.normal.every((v,i)=>Math.abs(v-b.normal[i])<1e-8)&&Math.abs(a.point.reduce((d,v,i)=>d+(v-b.point[i])*b.normal[i],0))<1e-7;
 const clips=fieldSolids.length?[]:deferred?net.contactClips.map(c=>({...c,planes:c.planes.filter(p=>!net.contactBounds.some(b=>matches(p,b)))})):net.contactClips;
 let segments = net.segments;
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
 const report={output:path,roots:net.roots.length,tips:net.tips.length,forks:net.diagnostics.forks,triangles:mesh.indices.length/3,axisAndTaperIssues:net.diagnostics.issues.length,interfaces:prepared.reports};
 const reportAt=args.indexOf('--report');
 if(reportAt>=0){if(!args[reportAt+1])throw new Error('--report requires a file path');await writeFile(resolve(args[reportAt+1]),JSON.stringify({...report,organicPaths:!!input.organicPaths,...(weave ? {weave} : {}),contactClips:net.contactClips,diagnostics:net.diagnostics,options:net.options,graph:{nodes:net.nodes,branches:net.branches,samples:net.samples.map(p=>({lowerId:p.lowerId,upperId:p.upperId,controls:p.controls})),rootMemberships:net.rootMemberships}},null,2)+'\n');}
 console.log(JSON.stringify(report));
}catch(error){console.error(error.message);process.exitCode=1;}
