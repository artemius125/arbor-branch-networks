import {randomGenerator} from './network.js';

/** Dependency-free best-candidate sampling. Density is uniform in the supplied
 * parameterisation, not necessarily in physical area for an arbitrary map. */
export function sampleSurface(map,{count,seed=1,candidates=24}={}) {
  if(!Number.isInteger(count)||count<1||count>1500||!Number.isInteger(candidates)||candidates<1)throw new Error('Invalid sampling count/candidates');
  const random=randomGenerator(seed),points=[];
  for(let i=0;i<count;i++){
    let best,score=-Infinity;
    for(let k=0;k<candidates;k++){
      const q=map(random(),random());if(!q||!['x','y','z'].every(key=>Number.isFinite(q[key])))throw new Error('Surface map must return finite x,y,z');
      let d=Infinity;for(const p of points)d=Math.min(d,(q.x-p.x)**2+(q.y-p.y)**2+(q.z-p.z)**2);
      if(d>score){score=d;best=q;}
    }
    points.push({...best});
  }
  return points;
}
export function sampleRectangle({center={x:0,y:0,z:0},width,depth,rows=3,columns=3,seed=1,jitter=.16}) {
  if(!(width>0&&depth>0)||!Number.isInteger(rows)||rows<1||!Number.isInteger(columns)||columns<1||jitter<0||jitter>.5)throw new Error('Invalid rectangle sampling');
  const random=randomGenerator(seed),points=[];
  for(let z=0;z<rows;z++)for(let x=0;x<columns;x++)points.push({x:center.x+width*((x+.5+(random()-.5)*2*jitter)/columns-.5),y:center.y,z:center.z+depth*((z+.5+(random()-.5)*2*jitter)/rows-.5)});
  return points;
}
export function sampleAnnulus({center={x:0,y:0,z:0},radius,innerRadius=0,count,seed=1}) {
  if(!(radius>innerRadius&&innerRadius>=0))throw new Error('Invalid annulus radii');
  return sampleSurface((u,v)=>{const r=Math.sqrt(innerRadius**2+u*(radius**2-innerRadius**2)),a=v*Math.PI*2;return {x:center.x+r*Math.cos(a),y:center.y,z:center.z+r*Math.sin(a)};},{count,seed});
}
