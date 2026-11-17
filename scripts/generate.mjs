import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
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
 const prepared=preparePrintableModel(input),net=prepared.network;if(net.diagnostics.issues.length)throw new Error(net.diagnostics.issues[0]);
 // The headless Boolean assembler applies common plane cuts exactly after
 // meshing. Defer those cuts so diffusion cannot leave a microscopic air gap.
 const deferred=args.includes('--defer-shared-cuts');
 const matches=(a,b)=>a.normal.every((v,i)=>Math.abs(v-b.normal[i])<1e-8)&&Math.abs(a.point.reduce((d,v,i)=>d+(v-b.point[i])*b.normal[i],0))<1e-7;
 const clips=deferred?net.contactClips.map(c=>({...c,planes:c.planes.filter(p=>!net.contactBounds.some(b=>matches(p,b)))})):net.contactClips;
 const mesh=buildImplicitMesh({...input.mesh,segments:net.segments,contactClips:clips,contactBounds:deferred?[]:net.contactBounds,interfaces:prepared.interfaces,solids:input.solids??[]});
 await writeFile(path,new Uint8Array(writeBinarySTL(mesh)));
 const report={output:path,roots:net.roots.length,tips:net.tips.length,forks:net.diagnostics.forks,triangles:mesh.indices.length/3,axisAndTaperIssues:net.diagnostics.issues.length,interfaces:prepared.reports};
 const reportAt=args.indexOf('--report');
 if(reportAt>=0){if(!args[reportAt+1])throw new Error('--report requires a file path');await writeFile(resolve(args[reportAt+1]),JSON.stringify({...report,contactClips:net.contactClips,diagnostics:net.diagnostics,options:net.options,graph:{nodes:net.nodes,branches:net.branches,rootMemberships:net.rootMemberships}},null,2)+'\n');}
 console.log(JSON.stringify(report));
}catch(error){console.error(error.message);process.exitCode=1;}
