// Example geometry only. The generator imports nothing from this module.
import {defaultOptions} from '../core/network.js';
import {sampleRectangle,sampleAnnulus,sampleSurface} from '../core/sampling.js';
export const sceneNames={patches:'Три области → круг',rings:'Кольцо → кольцо',clouds:'Точки на разных высотах'};
export function makeScene(name='patches',seed=1847){
  let roots,targets,solids=[];
  if(name==='patches'){
    roots=[];
    for(let i=0;i<3;i++){const a=-Math.PI/2+i*Math.PI*2/3,center={x:22*Math.cos(a),y:2,z:22*Math.sin(a)};
      roots.push(...sampleRectangle({center,width:17,depth:17,seed:seed+i}));
      solids.push({kind:'box',...center,y:1,h:2,sx:18,sz:18});
    }
    targets=sampleAnnulus({center:{x:0,y:67,z:0},radius:37,count:170,seed});
    solids.push({kind:'circle',x:0,y:68.2,z:0,h:3,sx:76,sz:76});
  }else if(name==='rings'){
    roots=sampleAnnulus({center:{x:0,y:2,z:0},radius:28,innerRadius:19,count:24,seed});
    targets=sampleAnnulus({center:{x:0,y:67,z:0},radius:38,innerRadius:24,count:150,seed:seed+3});
    solids=[{kind:'ring',x:0,y:1,z:0,h:2,sx:62,sz:62,innerRadius:16},{kind:'ring',x:0,y:68.2,z:0,h:3,sx:80,sz:80,innerRadius:22}];
  }else if(name==='clouds'){
    roots=sampleSurface((u,v)=>({x:(u-.5)*56,y:2+5*Math.sin(u*4)**2,z:(v-.5)*34}),{count:20,seed});
    targets=sampleSurface((u,v)=>({x:(u-.5)*70+3,y:60+10*Math.sin(u*5)*Math.cos(v*4),z:(v-.5)*46}),{count:130,seed:seed+3});
  }else throw new Error('Unknown example');
  roots=roots.map((p,i)=>({...p,id:`root-${i}`}));targets=targets.map((p,i)=>({...p,id:`tip-${i}`}));
  return {roots,targets,options:{...structuredClone(defaultOptions),seed},solids,mesh:{voxel:.43,smooth:.75,floorY:0}};
}
