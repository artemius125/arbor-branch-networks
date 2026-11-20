import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {generateNetwork,growBranchNetwork,connectFootprint,packBranchPaths,buildImplicitMesh,writeBinarySTL} from '../model.js';

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('Usage: node examples/branch-growth.mjs <new output directory>');
const output=resolve(folder);
await mkdir(output);
const input=JSON.parse(await readFile(new URL('branch-growth.json',import.meta.url),'utf8'));
const {roots,targets,options}=input;
const network=generateNetwork(input);
const growth=growBranchNetwork(network,input.growth);
// Only the branch model is exported. The crown targets are virtual guides.
const baseLinks=connectFootprint(roots.map(root=>({...root,y:.8})),{seed:1235,diameter:4.6});
const segments=packBranchPaths([...growth.paths,...growth.links,...baseLinks]);
const mesh=buildImplicitMesh({segments,floorY:0,voxel:.45,smooth:.9,maxCells:24000000,
  printSupport:{angle:39,maxExpansion:2,layerHeight:.2}});
await writeFile(resolve(output,'raw.stl'),new Uint8Array(writeBinarySTL(mesh)));
await writeFile(resolve(output,'design.json'),JSON.stringify({roots,targets,options,
  diagnostics:growth.diagnostics,paths:growth.paths,links:growth.links,baseLinks},null,2)+'\n');
console.log(JSON.stringify({...growth.diagnostics,triangles:mesh.indices.length/3}));
