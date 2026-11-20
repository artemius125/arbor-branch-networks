/** Recover distances in each horizontal section before applying a slope limit.
 * Distances start at interpolated zero crossings, then propagate over the grid.
 */
function sectionDistances(field, y, nx, nz, voxel, distances) {
  const stride = field.length / nz;
  const offset = y * nx;
  distances.fill(Infinity);
  // Slices on a lattice plane use the same diagonal as marching tetrahedra.
  // Seed distances from its actual contour segments, including diagonal edges.
  const corners = [[0,0],[1,0],[1,1],[0,1]];
  const triangles = [[0,1,2],[0,2,3]];
  for (let z=0;z<nz-1;z++) for (let x=0;x<nx-1;x++) {
    const index = offset+z*stride+x;
    const a=field[index],b=field[index+1],c=field[index+stride+1],d=field[index+stride];
    if (Math.min(a,b,c,d)>=0 || Math.max(a,b,c,d)<0) continue;
    const values=[a,b,c,d];
    for (const triangle of triangles) {
      const ends=[];
      for (let k=0;k<3;k++) {
        const i=triangle[k],j=triangle[(k+1)%3];
        if ((values[i]<0)===(values[j]<0)) continue;
        const t=values[i]/(values[i]-values[j]);
        ends.push([x+corners[i][0]+t*(corners[j][0]-corners[i][0]),
          z+corners[i][1]+t*(corners[j][1]-corners[i][1])]);
      }
      if (ends.length!==2) continue;
      const [[ax,az],[bx,bz]]=ends;
      const dx=bx-ax,dz=bz-az,length2=dx*dx+dz*dz;
      for (let rz=Math.max(0,z-1);rz<=Math.min(nz-1,z+2);rz++) {
        for (let rx=Math.max(0,x-1);rx<=Math.min(nx-1,x+2);rx++) {
          const t=length2>0 ? Math.max(0,Math.min(1,((rx-ax)*dx+(rz-az)*dz)/length2)) : 0;
          const i=rz*nx+rx;
          distances[i]=Math.min(distances[i],voxel*Math.hypot(rx-ax-t*dx,rz-az-t*dz));
        }
      }
    }
  }
  const diagonal = Math.SQRT2 * voxel;
  for (const step of [1,-1]) {
    for (let z = step===1 ? 0 : nz-1; z >= 0 && z < nz; z += step) {
      for (let x = step===1 ? 0 : nx-1; x >= 0 && x < nx; x += step) {
        const i = z*nx+x;
        let distance = distances[i];
        const previousX = x-step;
        const previousZ = z-step;
        if (previousX>=0 && previousX<nx) distance = Math.min(distance,distances[i-step]+voxel);
        if (previousZ>=0 && previousZ<nz) {
          const row = previousZ*nx+x;
          distance = Math.min(distance,distances[row]+voxel);
          if (x>0) distance = Math.min(distance,distances[row-1]+diagonal);
          if (x+1<nx) distance = Math.min(distance,distances[row+1]+diagonal);
        }
        distances[i] = distance;
      }
    }
  }
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      if (field[offset+z*stride+x] < 0) distances[z*nx+x] *= -1;
    }
  }
}

/** Add material below widening contours, then trim expansions that cannot
 * be reached from the bed (for example where a keep-out blocks the repair).
 */
export function constrainLayerGrowth(field, lattice, settings) {
  const {nx,ny,nz,minX,minY,minZ,voxel,yPitch,floorY} = lattice;
  const {angle = 28, maxExpansion = 1.4, clearance} = settings;
  if (!Number.isFinite(floorY) || !Number.isFinite(angle) || angle<=0 || angle>=70 ||
      !Number.isFinite(maxExpansion) || maxExpansion<0 ||
      (clearance !== undefined && typeof clearance !== 'function')) {
    throw new Error('Print support requires a floor, an angle from vertical in (0,70) and finite nonnegative expansion');
  }
  const stride = nx*ny;
  const first = Math.max(0,Math.min(ny-2,Math.ceil((floorY-minY)/yPitch-1e-8)));
  const allowance = Math.tan(angle*Math.PI/180)*yPitch;
  const distances = new Float32Array(nx*nz);
  if (clearance) {
    for (let z=1;z<nz-1;z++) for (let y=first;y<ny-1;y++) for (let x=1;x<nx-1;x++) {
      const i=z*stride+y*nx+x;
      if (field[i] > maxExpansion) continue;
      const gap=clearance(minX+x*voxel,minY+y*yPitch,minZ+z*voxel);
      if (!Number.isFinite(gap)) throw new Error('Nonfinite support clearance');
      field[i]=Math.max(field[i],-gap);
    }
  }
  for (let y=ny-2;y>=first;y--) {
    sectionDistances(field,y+1,nx,nz,voxel,distances);
    for (let z=1;z<nz-1;z++) for (let x=1;x<nx-1;x++) {
      const i=z*stride+y*nx+x;
      const support=distances[z*nx+x]+allowance;
      if (support>=field[i] || field[i]>maxExpansion+voxel) continue;
      const avoid=clearance ? -clearance(minX+x*voxel,minY+y*yPitch,minZ+z*voxel) : -Infinity;
      field[i]=Math.max(Math.min(field[i],support),field[i]-maxExpansion,avoid);
    }
  }
  // Keep the bed and the first pitch of material vertically aligned. This
  // also avoids a wedge where meshing clips a moving contour against the bed.
  const baseLayers = first>0 ? [first-1,first+1] : [first+1];
  for (let z=1;z<nz-1;z++) for (let x=1;x<nx-1;x++) {
    const i=z*stride+first*nx+x;
    for (const layer of baseLayers) {
      const avoid = clearance ? -clearance(minX+x*voxel,minY+layer*yPitch,minZ+z*voxel) : -Infinity;
      field[z*stride+layer*nx+x]=Math.max(field[i],avoid);
    }
  }
  for (let y=first+2;y<ny-1;y++) {
    sectionDistances(field,y-1,nx,nz,voxel,distances);
    for (let z=1;z<nz-1;z++) for (let x=1;x<nx-1;x++) {
      const i=z*stride+y*nx+x;
      if (field[i]>voxel) continue;
      field[i]=Math.max(field[i],Math.min(3,distances[z*nx+x]-allowance));
    }
  }
}
