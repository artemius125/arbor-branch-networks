/** Export the indexed mesh as binary STL. Rotate +Y into the printer's +Z. */
export function writeBinarySTL({positions,indices},{printUp=true}={}){
  if(!positions||!indices||indices.length%3)throw new Error('Expected an indexed triangle mesh');
  const count=indices.length/3,buffer=new ArrayBuffer(84+count*50),view=new DataView(buffer);
  const header=new TextEncoder().encode('Arbor generic branch network; millimetres; Z up');new Uint8Array(buffer,0,header.length).set(header);view.setUint32(80,count,true);
  const point=id=>printUp?[positions[id*3],-positions[id*3+2],positions[id*3+1]]:[positions[id*3],positions[id*3+1],positions[id*3+2]];
  for(let i=0;i<count;i++){
    const a=point(indices[i*3]),b=point(indices[i*3+1]),c=point(indices[i*3+2]);
    const u=b.map((n,j)=>n-a[j]),v=c.map((n,j)=>n-a[j]),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],len=Math.hypot(...n)||1;
    const values=[...n.map(x=>x/len),...a,...b,...c];for(let j=0;j<12;j++)view.setFloat32(84+i*50+j*4,values[j],true);
  }
  return buffer;
}
