import {constrainLayerGrowth} from './core/print-support.js';
import {footprintDistance,supportRadius} from './core/printable-model.js';
// Continuous union of tapered branch volumes, meshed on a shared lattice.
// Marching tetrahedra welds each crossing of a lattice edge to one vertex.
export function buildImplicitMesh({segments=[],pathEnds=[],branchBlend=0,contactClips=[],contactBounds=[],solids=[],fieldSolids=[],fieldCuts=[],interfaces=[],floorY=null,printSupport=null,voxel=.43,smooth=.75,maxCells=12000000}) {
  if(!segments||segments.length%8||!segments.every(Number.isFinite)||(!segments.length&&!fieldSolids.length))throw new Error('Expected finite tapered segments or a solid distance field');
  for(let i=0;i<segments.length;i+=8)if(segments[i+3]<=0||segments[i+7]<=0||Math.hypot(segments[i]-segments[i+4],segments[i+1]-segments[i+5],segments[i+2]-segments[i+6])<1e-9)throw new Error('Invalid segment radius/length');
  if(!Number.isFinite(voxel)||voxel<.05||voxel>5||!Number.isFinite(smooth)||smooth<0||smooth>1)throw new Error('Invalid voxel/smooth');
  if(!Number.isFinite(branchBlend)||branchBlend<0||branchBlend>10||branchBlend>0&&(
    pathEnds.at(-1)!==segments.length/8||pathEnds.some((end,i)=>!Number.isInteger(end)||end<=(pathEnds[i-1]??0))
  ))throw new Error('Invalid branch blend or segment groups');
  const yPitch = printSupport?.layerHeight ?? voxel;
  if (!Number.isFinite(yPitch) || yPitch < .05 || yPitch > voxel) throw new Error('Invalid support layer height');
  if(floorY!==null&&!Number.isFinite(floorY))throw new Error('Invalid floorY');
  for(const o of solids)if(!['x','y','z','h','sx','sz'].every(k=>Number.isFinite(o[k]))||o.h<=0||o.sx<=0||o.sz<=0||!['box','circle','ring'].includes(o.kind))throw new Error('Invalid solid');
  for(const s of interfaces)if(!s.surface||!Array.isArray(s.contacts)||!s.contacts.length||s.contacts.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.z))||![s.startY,s.endY,s.radius,s.slope,s.ease].every(Number.isFinite)||s.startY>=s.endY||s.radius<=0||s.slope<=0||s.ease<=0)throw new Error('Invalid support interface');
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let i=0;i<segments.length;i+=4){const r=segments[i+3]+1.5;minX=Math.min(minX,segments[i]-r);maxX=Math.max(maxX,segments[i]+r);minY=Math.min(minY,segments[i+1]-r);maxY=Math.max(maxY,segments[i+1]+r);minZ=Math.min(minZ,segments[i+2]-r);maxZ=Math.max(maxZ,segments[i+2]+r);}
  for(const o of solids){minX=Math.min(minX,o.x-o.sx/2-2);maxX=Math.max(maxX,o.x+o.sx/2+2);minZ=Math.min(minZ,o.z-o.sz/2-2);maxZ=Math.max(maxZ,o.z+o.sz/2+2);minY=Math.min(minY,o.y-o.h/2-2);maxY=Math.max(maxY,o.y+o.h/2+2);}
  for(const g of [...fieldSolids,...fieldCuts]){
    if(!Array.isArray(g.origin)||g.origin.length!==3||!g.origin.every(Number.isFinite)||!Array.isArray(g.dimensions)||g.dimensions.length!==3||!g.dimensions.every(n=>Number.isInteger(n)&&n>=2)||!Number.isFinite(g.voxel)||g.voxel<=0||g.values?.length!==g.dimensions.reduce((a,b)=>a*b,1)||!g.values.every(Number.isFinite)||!Number.isFinite(g.blend)||g.blend<0||g.blend>10)throw new Error('Invalid solid distance grid');
    minX=Math.min(minX,g.origin[0]);minY=Math.min(minY,g.origin[1]);minZ=Math.min(minZ,g.origin[2]);maxX=Math.max(maxX,g.origin[0]+(g.dimensions[0]-1)*g.voxel);maxY=Math.max(maxY,g.origin[1]+(g.dimensions[1]-1)*g.voxel);maxZ=Math.max(maxZ,g.origin[2]+(g.dimensions[2]-1)*g.voxel);
  }
  for(const s of interfaces){const o=s.surface;minX=Math.min(minX,o.x-o.sx/2-2);maxX=Math.max(maxX,o.x+o.sx/2+2);minZ=Math.min(minZ,o.z-o.sz/2-2);maxZ=Math.max(maxZ,o.z+o.sz/2+2);minY=Math.min(minY,s.startY-1);maxY=Math.max(maxY,s.endY+1);}
  if(floorY!==null)minY=Math.min(floorY-1,minY);
  const nx=Math.ceil((maxX-minX)/voxel)+3,ny=Math.ceil((maxY-minY)/yPitch)+(printSupport?4:3),nz=Math.ceil((maxZ-minZ)/voxel)+3;
  minX-=voxel;minY-=yPitch;minZ-=voxel;
  if (printSupport && Number.isFinite(floorY)) {
    const origin = floorY + (printSupport.layerHeight === undefined ? 0 : yPitch/2);
    minY = origin + Math.floor((minY-origin)/yPitch)*yPitch;
  }
  const stride=nx*ny,total=stride*nz;if(total>maxCells)throw new Error('Mesh grid too large. Increase voxel size or reduce the input bounds.');
  const junctionBand=Math.max(branchBlend,...fieldSolids.map(g=>g.blend));
  const field=new Float32Array(total);field.fill(3+junctionBand);
  const pathField=branchBlend>0?new Float32Array(total).fill(Infinity):field;
  const touched=[];
  let group=0;
  const clipsBySegment=new Map();
  for(const clip of contactClips){
    if(!Number.isInteger(clip.start)||!Number.isInteger(clip.end)||clip.start<0||clip.end>segments.length/8||clip.end<=clip.start||!Array.isArray(clip.planes))throw new Error('Invalid contact clip range');
    for(const p of clip.planes)if(p.point?.length!==3||p.normal?.length!==3||!p.point.every(Number.isFinite)||!p.normal.every(Number.isFinite)||Math.abs(Math.hypot(...p.normal)-1)>1e-6)throw new Error('Invalid contact clip plane');
    for(let i=clip.start;i<clip.end;i++)clipsBySegment.set(i,[...(clipsBySegment.get(i)??[]),...clip.planes]);
  }
  for(let s=0;s<segments.length;s+=8){
    const planes=clipsBySegment.get(s/8)??[];
    const ax=segments[s],ay=segments[s+1],az=segments[s+2],ar=segments[s+3],bx=segments[s+4],by=segments[s+5],bz=segments[s+6],br=segments[s+7];
    const dx=bx-ax,dy=by-ay,dz=bz-az,length2=dx*dx+dy*dy+dz*dz,maxR=Math.max(ar,br)+Math.max(voxel*2.2,junctionBand+voxel);
    const radiusDelta=br-ar,length=Math.sqrt(length2);
    const contained=radiusDelta*radiusDelta>=length2;
    const taper=contained?0:radiusDelta/(length*Math.sqrt(length2-radiusDelta*radiusDelta));
    const x0=Math.max(0,Math.floor((Math.min(ax,bx)-maxR-minX)/voxel)),x1=Math.min(nx-1,Math.ceil((Math.max(ax,bx)+maxR-minX)/voxel));
    const y0=Math.max(0,Math.floor((Math.min(ay,by)-maxR-minY)/yPitch)),y1=Math.min(ny-1,Math.ceil((Math.max(ay,by)+maxR-minY)/yPitch));
    const z0=Math.max(0,Math.floor((Math.min(az,bz)-maxR-minZ)/voxel)),z1=Math.min(nz-1,Math.ceil((Math.max(az,bz)+maxR-minZ)/voxel));
    for(let iz=z0;iz<=z1;iz++){const z=minZ+iz*voxel-az;for(let iy=y0;iy<=y1;iy++){const y=minY+iy*yPitch-ay;let index=iz*stride+iy*nx+x0;
      for(let ix=x0;ix<=x1;ix++,index++){
        const x=minX+ix*voxel-ax,projection=(x*dx+y*dy+z*dz)/length2;
        // Minimize distance to the balls swept by the varying-radius segment.
        const lateral=taper===0?0:Math.sqrt(Math.max(0,x*x+y*y+z*z-projection*projection*length2));
        const t=contained?Number(radiusDelta>0):Math.max(0,Math.min(1,projection+taper*lateral));
        let distance=Math.hypot(x-t*dx,y-t*dy,z-t*dz)-(ar+radiusDelta*t);
        for(const p of planes)distance=Math.max(distance,-((x+ax-p.point[0])*p.normal[0]+(y+ay-p.point[1])*p.normal[1]+(z+az-p.point[2])*p.normal[2]));
        if(distance<pathField[index]){
          if(branchBlend>0&&pathField[index]===Infinity)touched.push(index);
          pathField[index]=distance;
        }}
    }}
    // Blend whole paths once. Blending their individual samples would inflate
    // a branch as the sampling step got smaller.
    if(branchBlend>0&&s/8+1===pathEnds[group]){
      for(const index of touched){
        field[index]=smoothUnion(field[index],pathField[index],branchBlend);
        pathField[index]=Infinity;
      }
      touched.length=0;
      group++;
    }
  }
  function applyGrid(g, combine){
    const [gx,gy,gz]=g.dimensions,step=g.voxel,values=g.values,k=g.blend;
    const x0=Math.max(0,Math.ceil((g.origin[0]-minX)/voxel)),x1=Math.min(nx-1,Math.floor((g.origin[0]+(gx-1)*step-minX)/voxel));
    const y0=Math.max(0,Math.ceil((g.origin[1]-minY)/yPitch)),y1=Math.min(ny-1,Math.floor((g.origin[1]+(gy-1)*step-minY)/yPitch));
    const z0=Math.max(0,Math.ceil((g.origin[2]-minZ)/voxel)),z1=Math.min(nz-1,Math.floor((g.origin[2]+(gz-1)*step-minZ)/voxel));
    for(let iz=z0;iz<=z1;iz++){const z=(minZ+iz*voxel-g.origin[2])/step,jz=Math.min(gz-2,Math.floor(z)),tz=z-jz;
      for(let iy=y0;iy<=y1;iy++){const y=(minY+iy*yPitch-g.origin[1])/step,jy=Math.min(gy-2,Math.floor(y)),ty=y-jy;
        for(let ix=x0;ix<=x1;ix++){const x=(minX+ix*voxel-g.origin[0])/step,jx=Math.min(gx-2,Math.floor(x)),tx=x-jx;let distance=0;
          for(let dz=0;dz<2;dz++)for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)distance+=values[(jz+dz)*gx*gy+(jy+dy)*gx+jx+dx]*(dx?tx:1-tx)*(dy?ty:1-ty)*(dz?tz:1-tz);
          const i=iz*stride+iy*nx+ix;field[i]=combine(field[i],distance,k);
        }
      }
    }
  }
  // Smooth union with a body's signed distance makes a branch flare into its surface.
  for(const g of fieldSolids)applyGrid(g,smoothUnion);
  for(const o of solids){
    const x0=Math.max(0,Math.floor((o.x-o.sx/2-voxel*3-minX)/voxel)),x1=Math.min(nx-1,Math.ceil((o.x+o.sx/2+voxel*3-minX)/voxel));
    const z0=Math.max(0,Math.floor((o.z-o.sz/2-voxel*3-minZ)/voxel)),z1=Math.min(nz-1,Math.ceil((o.z+o.sz/2+voxel*3-minZ)/voxel));
    const y0=Math.max(0,Math.floor((o.y-o.h/2-voxel*3-minY)/yPitch)),y1=Math.min(ny-1,Math.ceil((o.y+o.h/2+voxel*3-minY)/yPitch));
    for(let iz=z0;iz<=z1;iz++)for(let ix=x0;ix<=x1;ix++){const x=minX+ix*voxel-o.x,z=minZ+iz*voxel-o.z,r=Math.hypot(x,z);
      const side=o.kind==='box'?Math.max(Math.abs(x)-o.sx/2,Math.abs(z)-o.sz/2):Math.max(r-o.sx/2,o.kind==='ring'?(o.innerRadius??o.sx*.28)-r:-Infinity);
      for(let iy=y0;iy<=y1;iy++){const d=Math.max(side,Math.abs(minY+iy*yPitch-o.y)-o.h/2),i=iz*stride+iy*nx+ix;field[i]=Math.min(field[i],d);}
    }
  }
  for(const spec of interfaces){
    const o=spec.surface;
    const x0=Math.max(0,Math.floor((o.x-o.sx/2-voxel*3-minX)/voxel)),x1=Math.min(nx-1,Math.ceil((o.x+o.sx/2+voxel*3-minX)/voxel));
    const z0=Math.max(0,Math.floor((o.z-o.sz/2-voxel*3-minZ)/voxel)),z1=Math.min(nz-1,Math.ceil((o.z+o.sz/2+voxel*3-minZ)/voxel));
    const y0=Math.max(0,Math.floor((spec.startY-voxel*3-minY)/yPitch)),y1=Math.min(ny-1,Math.ceil((spec.endY+voxel*3-minY)/yPitch));
    const scale=1/Math.sqrt(1+spec.slope*spec.slope);
    for(let iz=z0;iz<=z1;iz++)for(let ix=x0;ix<=x1;ix++){
      const x=minX+ix*voxel,z=minZ+iz*voxel,side=footprintDistance(o,x,z);if(side>voxel*3)continue;
      let nearest=Infinity;for(const p of spec.contacts)nearest=Math.min(nearest,Math.hypot(x-p.x,z-p.z));
      for(let iy=y0;iy<=y1;iy++){const y=minY+iy*yPitch,d=Math.max((nearest-supportRadius(spec,y))*scale,spec.startY-y,y-spec.endY,side),i=iz*stride+iy*nx+ix;field[i]=Math.min(field[i],d);}
    }
  }
  // A short separable diffusion rounds intersections without adding overlapping balls.
  if(smooth>0){let source=field,temp=new Float32Array(total);const weight=.055+.065*smooth;
    for(const offset of [1,nx,stride]){temp.set(source);for(let z=1;z<nz-1;z++)for(let y=1;y<ny-1;y++){let i=z*stride+y*nx+1;for(let x=1;x<nx-1;x++,i++)if(Math.abs(source[i])<voxel*2.5)temp[i]=source[i]*(1-2*weight)+weight*(source[i-offset]+source[i+offset]);}
      const swap=source;source=temp;temp=swap;
    }
    if(source!==field)field.set(source);
  }
  if (printSupport) {
    constrainLayerGrowth(field,{nx,ny,nz,minX,minY,minZ,voxel,yPitch,floorY},printSupport);
  }
  // Flat lower cut keeps the roots/plate on the print bed.
  // Reapply shared endpoint planes after diffusion for a branch-only mesh.
  // External solids intentionally extend behind their own contact planes.
  if(!solids.length&&!interfaces.length&&!fieldSolids.length)for(const p of contactBounds){
    if(p.point?.length!==3||p.normal?.length!==3||!p.point.every(Number.isFinite)||!p.normal.every(Number.isFinite)||Math.abs(Math.hypot(...p.normal)-1)>1e-6)throw new Error('Invalid contact boundary');
    for(let iz=0;iz<nz;iz++)for(let iy=0;iy<ny;iy++){let i=iz*stride+iy*nx;for(let ix=0;ix<nx;ix++,i++)field[i]=Math.max(field[i],-((minX+ix*voxel-p.point[0])*p.normal[0]+(minY+iy*yPitch-p.point[1])*p.normal[1]+(minZ+iz*voxel-p.point[2])*p.normal[2]));}
  }
  if(floorY!==null)for(let iz=0;iz<nz;iz++)for(let iy=0;iy<ny;iy++){const floor=floorY-(minY+iy*yPitch);if(floor<-3)continue;let i=iz*stride+iy*nx;for(let ix=0;ix<nx;ix++,i++)field[i]=Math.max(field[i],floor);}
  // Remove enclosed air pockets from overlapping branches. The open lattice
  // remains connected to the exterior and is therefore preserved.
  if(!fieldSolids.length&&!printSupport){
    const exterior=new Uint8Array(total),queue=new Uint32Array(total);let head=0,tail=0;
    function visit(i){if(!exterior[i]&&field[i]>=0){exterior[i]=1;queue[tail++]=i;}}
    for(let z=0;z<nz;z++)for(let y=0;y<ny;y++){visit(z*stride+y*nx);visit(z*stride+y*nx+nx-1);}
    for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){visit(z*stride+x);visit(z*stride+(ny-1)*nx+x);}
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){visit(y*nx+x);visit((nz-1)*stride+y*nx+x);}
    while(head<tail){const i=queue[head++],z=Math.floor(i/stride),y=Math.floor((i-z*stride)/nx),x=i-z*stride-y*nx;
      if(x>0)visit(i-1);if(x<nx-1)visit(i+1);if(y>0)visit(i-nx);if(y<ny-1)visit(i+nx);if(z>0)visit(i-stride);if(z<nz-1)visit(i+stride);
    }
    for(let i=0;i<total;i++)if(field[i]>=0&&!exterior[i])field[i]=-voxel*.5;
  }
  // Apply protected holes after all blending and enclosed-pocket filling.
  for(const g of fieldCuts)applyGrid(g,(a,distance)=>Math.max(a,-distance));
  // Keep the isosurface away from lattice vertices. Sub-micron field values
  // create slivers which can cross after coordinates are rounded to STL float32.
  const epsilon=voxel*.001;
  for(let i=0;i<total;i++)if(Math.abs(field[i])<epsilon)field[i]=field[i]<0?-epsilon:epsilon;
  const positions=[],normals=[],indices=[],cache=new Map();
  const cornerOffsets=[0,1,1+nx,nx,stride,stride+1,stride+1+nx,stride+nx];
  const tetrahedra=[[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
  const cubePoints=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  // Outward direction is determined from the tetrahedron's actual inside/outside
  // classification, not from a smoothed shading normal near a junction.
  const outward=tetrahedra.map(tet=>Array.from({length:16},(_,mask)=>{
    const inside=tet.filter((_,i)=>mask&(1<<i)),outside=tet.filter((_,i)=>!(mask&(1<<i)));
    if(!inside.length||!outside.length)return [0,0,0];
    return [0,1,2].map(axis=>outside.reduce((s,c)=>s+cubePoints[c][axis],0)/outside.length-inside.reduce((s,c)=>s+cubePoints[c][axis],0)/inside.length);
  }));
  function gradient(id){const z=Math.floor(id/stride),rem=id-z*stride,y=Math.floor(rem/nx),x=rem-y*nx;return [(field[id+(x<nx-1?1:0)]-field[id-(x>0?1:0)])/(x>0&&x<nx-1?2:1),(field[id+(y<ny-1?nx:0)]-field[id-(y>0?nx:0)])/(y>0&&y<ny-1?2:1)*voxel/yPitch,(field[id+(z<nz-1?stride:0)]-field[id-(z>0?stride:0)])/(z>0&&z<nz-1?2:1)];}
  function vertex(a,b){if(a>b)[a,b]=[b,a];const key=a*total+b;let existing=cache.get(key);if(existing!==undefined)return existing;
    const va=field[a],vb=field[b],t=va/(va-vb),za=Math.floor(a/stride),zb=Math.floor(b/stride),ya=Math.floor((a-za*stride)/nx),yb=Math.floor((b-zb*stride)/nx),xa=a-za*stride-ya*nx,xb=b-zb*stride-yb*nx;
    const id=positions.length/3;positions.push(minX+(xa+(xb-xa)*t)*voxel,minY+(ya+(yb-ya)*t)*yPitch,minZ+(za+(zb-za)*t)*voxel);
    const ga=gradient(a),gb=gradient(b),gx=ga[0]+(gb[0]-ga[0])*t,gy=ga[1]+(gb[1]-ga[1])*t,gz=ga[2]+(gb[2]-ga[2])*t,len=Math.hypot(gx,gy,gz)||1;normals.push(gx/len,gy/len,gz/len);cache.set(key,id);return id;
  }
  function triangle(a,b,c,direction){const ax=positions[a*3],ay=positions[a*3+1],az=positions[a*3+2],ux=positions[b*3]-ax,uy=positions[b*3+1]-ay,uz=positions[b*3+2]-az,vx=positions[c*3]-ax,vy=positions[c*3+1]-ay,vz=positions[c*3+2]-az;const dot=(uy*vz-uz*vy)*direction[0]+(uz*vx-ux*vz)*direction[1]+(ux*vy-uy*vx)*direction[2];if(dot<0)indices.push(a,c,b);else indices.push(a,b,c);}
  for(let iz=0;iz<nz-1;iz++)for(let iy=0;iy<ny-1;iy++){let cell=iz*stride+iy*nx;for(let ix=0;ix<nx-1;ix++,cell++){
    let lo=Infinity,hi=-Infinity;for(const offset of cornerOffsets){const value=field[cell+offset];lo=Math.min(lo,value);hi=Math.max(hi,value);}if(lo>=0||hi<0)continue;
    for(let ti=0;ti<tetrahedra.length;ti++){const tetra=tetrahedra[ti],inside=[],outside=[];let mask=0;for(let k=0;k<tetra.length;k++){const id=cell+cornerOffsets[tetra[k]];if(field[id]<0){inside.push(id);mask|=1<<k;}else outside.push(id);}if(!inside.length||!outside.length)continue;const direction=outward[ti][mask];
      if(inside.length===1){const a=inside[0];triangle(vertex(a,outside[0]),vertex(a,outside[1]),vertex(a,outside[2]),direction);}
      else if(inside.length===3){const a=outside[0];triangle(vertex(a,inside[0]),vertex(a,inside[1]),vertex(a,inside[2]),direction);}
      else{const a=vertex(inside[0],outside[0]),b=vertex(inside[0],outside[1]),c=vertex(inside[1],outside[0]),d=vertex(inside[1],outside[1]);triangle(a,b,c,direction);triangle(b,d,c,direction);}
    }
  }}
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),indices:new Uint32Array(indices),voxel,gridCells:total};
}

function smoothUnion(a,b,k){
  const h=k>0?Math.max(k-Math.abs(a-b),0)/k:0;
  return Math.min(a,b)-h*h*k*.25;
}

if(typeof self!=='undefined')self.onmessage=event=>{try{const mesh=buildImplicitMesh(event.data);self.postMessage({ok:true,...mesh},[mesh.positions.buffer,mesh.normals.buffer,mesh.indices.buffer]);}catch(error){self.postMessage({ok:false,error:error.message});}};
