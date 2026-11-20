import {randomGenerator} from './network.js';

/** Join nearby feet with an open Gabriel graph in the x-z plane. */
export function connectFootprint(points, {
  seed = 1847, diameter = 4.4, bend = 4, maxLift = .42, liftPerMm = .035, sampleStep = .45,
} = {}) {
  if (![diameter,sampleStep].every(value=>Number.isFinite(value)&&value>0) ||
      ![bend,maxLift,liftPerMm].every(value=>Number.isFinite(value)&&value>=0)) {
    throw new Error('Invalid footprint link settings');
  }
  const random = randomGenerator(seed);
  const links = [];
  for (const [i,a] of points.entries()) {
    for (const [j,b] of points.entries()) {
      if (j<=i) continue;
      // An edge survives if no other foot lies in the circle with a-b as diameter.
      if (points.some((c,k)=>k!==i && k!==j &&
        (c.x-a.x)*(c.x-b.x)+(c.z-a.z)*(c.z-b.z)<-1e-8)) continue;
      const dx=b.x-a.x, dz=b.z-a.z;
      const length=Math.hypot(dx,dz);
      if (length<.2) continue;
      const sweep=(random()*2-1)*Math.min(bend,length*.16);
      const rise=Math.min(maxLift,length*liftPerMm);
      const steps=Math.max(4,Math.ceil(length/sampleStep));
      const path=Array.from({length:steps+1},(_,k)=>{
        const t=k/steps, arch=Math.sin(Math.PI*t);
        return {x:a.x+dx*t-sweep*dz/length*arch**2,
                y:a.y+(b.y-a.y)*t+rise*arch,
                z:a.z+dz*t+sweep*dx/length*arch**2,radius:diameter/2};
      });
      links.push({points:path,from:i,to:j});
    }
  }
  return links;
}

/** Join embedded endpoints via two rising legs. Both legs obey the given angle. */
export function makeRisingArch(a,b, {
  diameter = 3.56, maxAngle = 32, sampleStep = .42, isClear = () => true,
} = {}) {
  if (![diameter,sampleStep].every(value=>Number.isFinite(value)&&value>0) ||
      !Number.isFinite(maxAngle) || maxAngle<=0 || maxAngle>=75) {
    throw new Error('Invalid rising arch settings');
  }
  const slope=Math.tan(maxAngle*Math.PI/180);
  const dx=b.x-a.x, dz=b.z-a.z, length=Math.hypot(dx,dz);
  const radius=diameter/2;
  if (length<1e-8 || a.radius<radius || b.radius<radius) return [];
  const fraction=Math.max(0,Math.min(1,(1+(b.y-a.y)*slope/length)/2));
  const peak={x:a.x+dx*fraction,z:a.z+dz*fraction,
    y:Math.max(a.y+length*fraction/slope,b.y+length*(1-fraction)/slope)};
  const links=[];
  for (const [start,end] of [[a,peak],[peak,b]]) {
    const steps=Math.ceil(Math.hypot(start.x-end.x,start.y-end.y,start.z-end.z)/sampleStep);
    if (!steps) continue;
    const points=Array.from({length:steps+1},(_,i)=>{
      if (i===0 || i===steps) return {...(i===0 ? start : end),radius};
      const t=i/steps;
      return {x:start.x+(end.x-start.x)*t,y:start.y+(end.y-start.y)*t,z:start.z+(end.z-start.z)*t,radius};
    });
    if (!points.every(point=>isClear(point,radius))) return [];
    links.push({points});
  }
  return links;
}
