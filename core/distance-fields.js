// Trilinear sampling of the same body grids used by the implicit mesher.
export function distanceToFields(grids,p){
 let result=Infinity;
 for(const g of grids){
  const coordinates=[p.x,p.y,p.z].map((v,i)=>(v-g.origin[i])/g.voxel);
  if(coordinates.some((v,i)=>v<0||v>g.dimensions[i]-1))continue;
  const lower=coordinates.map((v,i)=>Math.min(g.dimensions[i]-2,Math.floor(v))),t=coordinates.map((v,i)=>v-lower[i]),[nx,ny]=g.dimensions;let value=0;
  for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++)value+=g.values[(lower[2]+z)*nx*ny+(lower[1]+y)*nx+lower[0]+x]*(x?t[0]:1-t[0])*(y?t[1]:1-t[1])*(z?t[2]:1-t[2]);
  result=Math.min(result,value);
 }
 return result;
}
