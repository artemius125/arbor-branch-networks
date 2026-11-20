import test from 'node:test';
import assert from 'node:assert/strict';
import {connectFootprint, makeRisingArch} from '../model.js';

test('a footprint connects all feet and leaves the square diagonals open', () => {
  const feet = [[0,0],[10,0],[10,10],[0,10],[5,5]].map(([x,z])=>({x,y:1,z}));
  const links=connectFootprint(feet,{seed:9});
  assert.deepEqual(links,connectFootprint(feet,{seed:9}));
  assert(links.length>=feet.length-1);
  const reached=new Set([0]);
  for (const _ of feet) {
    for (const {from,to} of links) {
      if (reached.has(from) || reached.has(to)) {
        reached.add(from);
        reached.add(to);
      }
    }
  }
  assert.equal(reached.size,feet.length);
  assert(!links.some(({from,to})=>from===0 && to===2 || from===1 && to===3));
});

test('an arch has two embedded legs and honors slope and clearance', () => {
  const a={x:0,y:3,z:0,radius:2}, b={x:10,y:4,z:2,radius:2};
  const [first,second]=makeRisingArch(a,b);
  assert.deepEqual(first.points.at(-1),second.points[0]);
  assert.deepEqual(first.points[0],{...a,radius:1.78});
  assert.deepEqual(second.points.at(-1),{...b,radius:1.78});
  const slope=Math.tan(32*Math.PI/180);
  for (const {points} of [first,second]) {
    points.slice(1).forEach((p,i)=>{
      const q=points[i];
      assert(Math.hypot(p.x-q.x,p.z-q.z)<=Math.abs(p.y-q.y)*slope+1e-8);
    });
  }
  assert.deepEqual(makeRisingArch(a,b,{isClear:p=>p.x<3}),[]);
});
