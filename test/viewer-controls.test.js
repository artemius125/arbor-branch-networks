import test from 'node:test';
import assert from 'node:assert/strict';
import {makeScene} from '../examples/scenes.js';
import {readControls,applyControls} from '../viewer-controls.js';
import {generateNetwork} from '../core/network.js';

test('tree thickness and curvature controls preserve all surface contacts and source input',()=>{
 const input=makeScene('rings'),before=structuredClone(input),values=readControls(input);
 values.tipDiameter=2.4;values.rootDiameter=7;values.amount=35;values.scatter=25;values.strength=70;
 const next=applyControls(input,input,values);
 assert.deepEqual(next.roots,input.roots);assert.deepEqual(next.targets,input.targets);assert.deepEqual(next.solids,input.solids);assert.deepEqual(input,before);
 const graph=generateNetwork(next);assert.deepEqual(graph.diagnostics.issues,[]);for(const id of graph.tips)assert.equal(graph.nodes[id].radius,1.2);
});
test('lower density changes independently and remains within the original annular contact area',()=>{
 const input=makeScene('rings'),values=readControls(input);values.roots=36;
 const next=applyControls(input,input,values);assert.equal(next.roots.length,36);assert.deepEqual(next.targets,input.targets);
 const min=Math.min(...input.roots.map(p=>Math.hypot(p.x,p.z))),max=Math.max(...input.roots.map(p=>Math.hypot(p.x,p.z)));
 for(const p of next.roots)assert.ok(Math.hypot(p.x,p.z)>=min-1e-8&&Math.hypot(p.x,p.z)<=max+1e-8);
 const graph=generateNetwork(next);assert.deepEqual(graph.diagnostics.issues,[]);assert.equal(graph.roots.length,36);assert.equal(graph.tips.length,150);
});
