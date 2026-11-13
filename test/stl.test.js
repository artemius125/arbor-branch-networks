import test from 'node:test';
import assert from 'node:assert/strict';
import {writeBinarySTL} from '../core/stl.js';
test('STL stores triangles in millimetres with print height along Z',()=>{
 const bytes=writeBinarySTL({positions:new Float32Array([0,2,0,1,2,0,0,3,0]),indices:new Uint32Array([0,1,2])}),v=new DataView(bytes);
 assert.equal(bytes.byteLength,134);assert.equal(v.getUint32(80,true),1);assert.equal(v.getFloat32(84+20,true),2);assert.equal(v.getFloat32(84+44,true),3);
});
