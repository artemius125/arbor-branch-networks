import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {generateNetwork} from '../core/network.js';
import {buildImplicitMesh} from '../implicit-mesh.js';
import {writeBinarySTL} from '../core/stl.js';
import {makeScene} from '../examples/scenes.js';
const args=process.argv.slice(2);
if(!args.length){console.log('Usage: node scripts/generate.mjs input.json output.stl\n       node scripts/generate.mjs --example patches output.stl');process.exit(1);}
try{
 const demo=args[0]==='--example';
 const input=demo?makeScene(args[1]):JSON.parse(await readFile(resolve(args[0]),'utf8'));
 const path=resolve(args[demo?2:1]??'branch-network.stl');
 const net=generateNetwork(input);if(net.diagnostics.issues.length)throw new Error(net.diagnostics.issues[0]);
 const mesh=buildImplicitMesh({...input.mesh,segments:net.segments,solids:input.solids??[]});
 await writeFile(path,new Uint8Array(writeBinarySTL(mesh)));
 console.log(JSON.stringify({output:path,roots:net.roots.length,tips:net.tips.length,forks:net.diagnostics.forks,triangles:mesh.indices.length/3,axisAndTaperIssues:net.diagnostics.issues.length}));
}catch(error){console.error(error.message);process.exitCode=1;}
