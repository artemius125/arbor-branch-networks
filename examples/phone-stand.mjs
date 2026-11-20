import {mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {generateNetwork, randomGenerator, buildImplicitMesh, smoothNetworkPaths, writeBinarySTL, varyBranchPaths, weaveBranchPaths, packBranchPaths, connectFootprint, makeRisingArch} from '../model.js';

const args = process.argv.slice(2);
const smoothExport = args.includes('--smooth');
const [folder, seedInput = '4104'] = args.filter(arg => arg !== '--smooth');
if (!folder || !Number.isInteger(Number(seedInput))) {
  throw new Error('Usage: node examples/phone-stand.mjs <new output directory> [seed] [--smooth]');
}
const destination = resolve(folder);
await mkdir(destination);

const tilt = 24 * Math.PI / 180;
const up = [0, Math.cos(tilt), -Math.sin(tilt)];
const front = [0, Math.sin(tilt), Math.cos(tilt)];
const down = up.map(v => -v);
const back = front.map(v => -v);
const origin = [0, 30, 21];
const triangle = [[-48,49],[48,49],[0,-50]];
const tipDiameter = 2.7;
const rootDiameter = 7.4;
const phoneThickness = 22;
const lipDepth = 23.4;
const flare = .48;
const lipNormal = front.map((v,i)=>(v-flare*up[i])/Math.hypot(1,flare));
const seed = Number(seedInput);
const random = randomGenerator(seed);
const point = ([x,y,z]) => ({x,y,z});
const surface = (x,h,d) => [x,origin[1]+up[1]*h+front[1]*d,origin[2]+up[2]*h+front[2]*d];

function spread(candidates, count, anchors=[]) {
  const selected = [...anchors];
  const available = [...candidates];
  while (selected.length < count) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (const [index,candidate] of available.entries()) {
      const distance = Math.min(...selected.map(p => Math.hypot(p[0]-candidate[0],p[1]-candidate[1])));
      if (distance > bestScore) {
        bestScore = distance;
        bestIndex = index;
      }
    }
    selected.push(available.splice(bestIndex,1)[0]);
  }
  return selected;
}

function sampleTriangle(count) {
  const inset = .13;
  const insetTriangle = triangle.map(([x,z]) => [x*(1-inset), z*(1-inset)+16*inset]);
  const candidates = Array.from({length:960}, () => {
    const a=Math.sqrt(random()), b=random();
    const weights=[1-a,a*(1-b),a*b];
    return [0,1].map(axis => weights.reduce((sum,w,i) => sum+w*insetTriangle[i][axis],0));
  });
  return spread(candidates,count,insetTriangle);
}

function samplePatch(xMin,xMax,hMin,hMax,count) {
  const candidates = Array.from({length:800}, () => [xMin+random()*(xMax-xMin),hMin+random()*(hMax-hMin)]);
  return spread(candidates,count,[candidates.pop()]);
}

function tip(id, x,h,d,normal) {
  const tangent = surface(x,h,d);
  // The swept branch terminates in a sphere tangent to the virtual surface.
  const radius = tipDiameter / 2;
  const center = tangent.map((v,i)=>v+normal[i]*(radius+.075));
  return {id,...point(center),contactPlane:{point:point(tangent),normal:point(normal)}};
}

function root([x,z],i) {
  return {id:'root-'+i,x,y:-.18,z};
}

const roots = sampleTriangle(22).map(root);
const backTips = samplePatch(-33,33,10,72,41).map(([x,h],i)=>tip('back-'+i,x,h,0,back));
const seatTips = samplePatch(-32,32,3.3,20,18).map(([x,d],i)=>tip('seat-'+i,x,0,d,down));
const lipTips = samplePatch(-31,31,4,9,8).map(([x,h],i)=>tip('lip-'+i,x,h,lipDepth+flare*h,lipNormal));
const frontRoots = roots.filter(p=>p.z>36);
const options = {
  seed,assignment:'nearest',maxAngle:44,
  branching:{tipsPerRoot:5,start:[.17,.42],split:[.28,.72],scatter:.22},
  curves:{amount:1,maxOffset:11,sampleStep:.56},
  thickness:{tipDiameter,rootDiameter,pipeExponent:3.1}
};
const main = smoothNetworkPaths(generateNetwork({roots,targets:[...backTips,...seatTips],options}));
const lip = smoothNetworkPaths(generateNetwork({roots:frontRoots,targets:lipTips,
  options:{...options,seed:seed+93,branching:{...options.branching,tipsPerRoot:0}}}));
// Move the swept centerlines around the rounded clearance at the cradle's
// lower edge. The phone remains a guide and is never added to or cut from the STL.
function clearCradle(sample, upperTip, frontSide) {
  const offsetY = sample.y-origin[1], offsetZ = sample.z-origin[2];
  const height = offsetY*up[1]+offsetZ*up[2];
  const depth = offsetY*front[1]+offsetZ*front[2];
  const side = frontSide ? 1 : -1;
  const originalOutsideDepth = frontSide ? depth-phoneThickness : -depth;
  const outsideHeight = -height;
  const clearance = sample.radius+.11;
  // Start turning below the cradle, so a connection does not cross the
  // corner diagonally as it switches from below to behind the phone.
  const blend = Math.max(0,Math.min(1,(height-clearance+8)/8));
  const steer = upperTip?.startsWith('seat-') ? 0 :
    Math.max(0,clearance-originalOutsideDepth)*blend*blend*(3-2*blend);
  const outsideDepth = originalOutsideDepth+steer;
  const distance = Math.hypot(Math.max(0,outsideHeight),Math.max(0,outsideDepth));
  if (distance >= clearance && steer === 0) return sample;
  let moveH = 0, moveD = 0;
  if (distance >= clearance) {
    moveD = 0;
  } else if (outsideHeight >= 0 && outsideDepth >= 0 && distance > 0) {
    const scale = clearance/distance-1;
    moveH = outsideHeight*scale;
    moveD = outsideDepth*scale;
  } else if (outsideDepth >= 0 || (outsideHeight < 0 && !upperTip?.startsWith('seat-'))) {
    moveD = clearance-outsideDepth;
  } else {
    moveH = clearance-outsideHeight;
  }
  return {...sample,y:sample.y-up[1]*moveH+front[1]*side*(moveD+steer),
                   z:sample.z-up[2]*moveH+front[2]*side*(moveD+steer)};
}

const paths = [];
for (const [network,frontSide] of [[main,false],[lip,true]]) {
  const varied = varyBranchPaths(network.samples,{seed:seed+(frontSide ? 97 : 19),maxAngle:44,amplitude:3.6});
  for (const branch of varied) {
    const upperTip = network.nodes[branch.upperId].targetId;
    const points = branch.points.map(p => clearCradle(p,upperTip,frontSide));
    paths.push({
      target: upperTip,
      tree: network.rootPoints[network.nodes[branch.lowerId].treeIndex]?.id ?? network.nodes[branch.lowerId].rootId,
      points,
    });
  }
}

function clearsPhone(p,radius) {
  const dy=p.y-origin[1],dz=p.z-origin[2];
  const h=dy*up[1]+dz*up[2],d=dy*front[1]+dz*front[2];
  return Math.hypot(Math.max(0,Math.abs(p.x)-38),Math.max(0,-h,h-160),Math.max(0,-d,d-phoneThickness)) >= radius+.35;
}

const baseLinks = connectFootprint(roots.map(p=>({...p,y:.85})),{seed:seed+239});
// Meet two upward legs at a common apex below the phone instead of
// stretching a shallow unsupported arch across the cradle.
const seatLinks=[];
const seatRoots=paths.filter(path=>path.target?.startsWith('seat-')).flatMap(path=>{
  const tip=path.points.at(-1);
  const point=path.points.find(p=>p.y>=tip.y-15 && p.y<tip.y-10 && p.radius>=1.84);
  return point ? [{point,tree:path.tree,target:path.target}] : [];
});
const usedSeatTargets=new Set();
for (const {point:a,tree,target} of seatRoots) {
  if (seatLinks.length>=9) break;
  if (usedSeatTargets.has(target)) continue;
  const candidates=seatRoots.filter(b=>b.tree!==tree && b.target!==target && !usedSeatTargets.has(b.target))
    .map(b=>({...b,length:Math.hypot(b.point.x-a.x,b.point.z-a.z)}))
    .filter(p=>p.length>=6 && p.length<=13).sort((a,b)=>a.length-b.length);
  for (const {point:b,target:other} of candidates) {
    const sections = makeRisingArch(a,b,{isClear:clearsPhone});
    if (sections.length) {
      seatLinks.push(...sections);
      usedSeatTargets.add(target);
      usedSeatTargets.add(other);
      break;
    }
  }
}
const links = weaveBranchPaths(paths,{seed:seed+511,maxAngle:40,count:22,diameter:3.3,maxSpan:22,maxRise:46,minY:6,maxY:72,isClear:clearsPhone});
const backLinks = weaveBranchPaths(paths.filter(p=>p.target?.startsWith('back-')),
  {seed:seed+961,maxAngle:40,count:10,diameter:3.2,maxSpan:20,maxRise:39,minY:29,maxY:79,isClear:clearsPhone});
const segments = packBranchPaths([...paths,...baseLinks,...seatLinks,...links,...backLinks]);
function clearance(x,y,z) {
  const dy=y-origin[1],dz=z-origin[2];
  const h=dy*up[1]+dz*up[2],d=dy*front[1]+dz*front[2];
  const bounds=[Math.abs(x)-38,Math.abs(h-80)-80,Math.abs(d-phoneThickness/2)-phoneThickness/2];
  return Math.hypot(...bounds.map(value=>Math.max(0,value)))+Math.min(0,Math.max(...bounds))-.10;
}
const printSupport={angle:38,maxExpansion:2.2,...(smoothExport ? {} : {layerHeight:.2}),clearance};
const mesh = buildImplicitMesh({segments,floorY:0,voxel:.46,smooth:1,maxCells:40000000,printSupport});
await writeFile(resolve(destination,'arbor-phone-stand.stl'),new Uint8Array(writeBinarySTL(mesh)));
const allTargets = [...backTips,...seatTips,...lipTips];
await writeFile(resolve(destination,'design.json'),JSON.stringify({
  seed,triangle,origin,tiltDeg:24,phoneDimensions:[76,160,phoneThickness],lipDepth,flare,rootDiameter,tipDiameter,
  roots,targets:allTargets,links,baseLinks,seatLinks,backLinks,
  forkCount:main.diagnostics.forks+lip.diagnostics.forks,
  graphs:[main,lip].map(net=>({nodes:net.nodes,paths:net.samples.map(p=>p.controls)}))
},null,2)+'\n');
console.log(JSON.stringify({roots:roots.length,tips:allTargets.length,links:links.length,baseLinks:baseLinks.length,seatLinks:seatLinks.length,backLinks:backLinks.length,forks:main.diagnostics.forks+lip.diagnostics.forks,
  rootRadii:[...new Set([...main.roots.map(i=>main.nodes[i].radius),...lip.roots.map(i=>lip.nodes[i].radius)])],
  triangles:mesh.indices.length/3}));
