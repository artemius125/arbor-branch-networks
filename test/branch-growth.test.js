import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateNetwork,growBranchNetwork} from '../model.js';

const input=JSON.parse(readFileSync(new URL('../examples/branch-growth.json',import.meta.url),'utf8'));
const {roots,targets,growth:settings}=input;
const network=generateNetwork(input);
const sameCenter=(a,b)=>['x','y','z'].every(key=>a[key]===b[key]);

test('growth recursively leaves existing branches and rejoins embedded stems',()=>{
  const growth=growBranchNetwork(network,settings);
  const {paths,links,contactClips,diagnostics}=growth;
  assert.equal(diagnostics.usedRoots,roots.length);
  assert.deepEqual(new Set(paths.map(path=>path.targetId)),new Set(targets.map(target=>target.id)));
  assert.ok(diagnostics.nestedForks>0);
  assert.equal(links.length,3);
  let segment=0;
  for (const [i,path] of paths.entries()) {
    const start=path.points[0], end=path.points.at(-1);
    assert.ok(sameCenter(end,targets.find(target=>target.id===path.targetId)));
    assert.equal(end.radius,1.6);
    assert.equal(contactClips[i].start,segment);
    segment+=path.points.length-1;
    assert.equal(contactClips[i].end,segment);
    if (path.depth===0) continue;
    assert.ok(path.from.path<i);
    const parent=paths[path.from.path];
    const anchor=parent.points[path.from.sample];
    assert.equal(path.depth,parent.depth+1);
    assert.equal(path.tree,parent.tree);
    assert.ok(sameCenter(start,anchor)&&start.radius<anchor.radius);
  }
  for (const {points,fromPath,toPath} of links) {
    assert.notEqual(paths[fromPath].tree,paths[toPath].tree);
    for (const [end,pathId] of [[points[0],fromPath],[points.at(-1),toPath]]) {
      assert.ok(paths[pathId].points.some(anchor=>sameCenter(end,anchor)&&anchor.radius>end.radius));
    }
  }
  for (const {points} of [...paths,...links]) {
    for (let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i];
      assert.ok(b.y>a.y);
      assert.ok(Math.hypot(b.x-a.x,b.z-a.z)<=(b.y-a.y)*network.slope+1e-7);
      assert.ok(b.radius<=a.radius+1e-7);
    }
  }
  assert.deepEqual(growBranchNetwork(network,settings).segments,growth.segments);
});

test('the depth cap and explicit root ownership apply to new offshoots',()=>{
  const points=targets.map((target,i)=>({...target,rootId:roots[network.assignments[i]].id}));
  const owned=generateNetwork({roots,targets:points,options:network.options});
  const {paths,diagnostics}=growBranchNetwork(owned,{...settings,maxDepth:1});
  assert.equal(diagnostics.maxDepth,1);
  for (const path of paths) assert.equal(path.tree,points.find(point=>point.id===path.targetId).rootId);
  assert.throws(()=>growBranchNetwork(owned,{isClear:()=>false}),/No clear upward growth path/);
});

test('a root with a shared contact can seed a stem without duplicating the reported tip',()=>{
  const roots=[{x:0,y:0,z:0},{x:8,y:0,z:0}];
  const targets=[{x:0,y:30,z:0}];
  const network=generateNetwork({roots,targets,options:{assignment:'nearest',branching:{tipsPerRoot:1}}});
  const growth=growBranchNetwork(network);
  assert.equal(growth.paths.length,2);
  assert.equal(growth.diagnostics.usedRoots,2);
  assert.equal(growth.diagnostics.tips,1);
  assert.deepEqual(growth.diagnostics.unusedRootIds,[]);
});
