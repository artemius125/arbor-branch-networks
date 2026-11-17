// UI adapters only; the network generator stays independent of the browser.
import {defaultOptions} from './core/network.js';
import {sampleAnnulus,sampleRectangle} from './core/sampling.js';

export const treeControls=[
 {key:'tipsPerRoot',label:'Верхушек на дерево · минимум',min:0,max:16,step:1},
 {key:'roots',label:'Корни снизу',min:4,max:240,step:1},
 {key:'tips',label:'Окончания сверху',min:16,max:400,step:1},
 {key:'tipDiameter',label:'Диаметр верхушек',min:1.2,max:4,step:.1,unit:'мм'},
 {key:'rootDiameter',label:'Диаметр оснований · минимум',min:2,max:12,step:.2,unit:'мм'},
 {key:'strength',label:'Усиление развилок',min:0,max:100,step:.5,unit:'%'},
 {key:'amount',label:'Изгиб ветвей',min:0,max:100,step:1,unit:'%'},
 {key:'maxOffset',label:'Размах изгиба',min:0,max:12,step:.2,unit:'мм'},
 {key:'maxAngle',label:'Наклон от вертикали',min:15,max:65,step:1,unit:'°'},
 {key:'startMin',label:'Развилки · нижняя граница',min:3,max:70,step:1,unit:'%'},
 {key:'startMax',label:'Развилки · верхняя граница',min:3,max:85,step:1,unit:'%'},
 {key:'scatter',label:'Разброс высот развилок',min:0,max:35,step:1,unit:'%'},
 {key:'split',label:'Неравномерность ветвления',min:0,max:90,step:1,unit:'%'},
];
export function readControls(input){
 const p=input.options??{},t={...defaultOptions.thickness,...p.thickness},b={...defaultOptions.branching,...p.branching},c={...defaultOptions.curves,...p.curves};
 return {tipsPerRoot:b.tipsPerRoot??(b.rootsPerTree>1?4:0),roots:input.roots.length,tips:input.targets.length,tipDiameter:t.tipDiameter,rootDiameter:t.rootDiameter,strength:(5-t.pipeExponent)/4*100,amount:c.amount*100,maxOffset:c.maxOffset,maxAngle:p.maxAngle??defaultOptions.maxAngle,startMin:b.start[0]*100,startMax:b.start[1]*100,scatter:b.scatter*100,split:(b.split[1]-b.split[0])*100};
}
const dist=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2;
// Subsets preserve supplied geometry exactly. Extra points are sampled within
// explicit contact primitives; generic clouds use local neighbour interpolation.
export function resampleContacts(points,count,solids=[],seed=1){
 if(count===points.length)return structuredClone(points);
 if(count<points.length){const chosen=[points[0]],used=new Set([0]);
  while(chosen.length<count){let best=-1,score=-1;for(let i=0;i<points.length;i++)if(!used.has(i)){const d=Math.min(...chosen.map(p=>dist(p,points[i])));if(d>score){score=d;best=i;}}used.add(best);chosen.push(points[best]);}
  return chosen.map((p,i)=>({...p,id:`contact-${i}`}));
 }
 const groups=new Map();
 for(const p of points){let index=-1,best=Infinity;for(let j=0;j<solids.length;j++){const s=solids[j],d=Math.abs(p.y-s.y)-s.h/2;if(d<best){best=d;index=j;}}if(!groups.has(index))groups.set(index,[]);groups.get(index).push(p);}
 const result=[];let allocated=0,seen=0;
 for(const [index,list]of groups){seen+=list.length;const n=Math.round(count*seen/points.length)-allocated;allocated+=n;if(!n)continue;
  const solid=solids[index],y=list.reduce((s,p)=>s+p.y,0)/list.length;
  if(solid&&['circle','ring'].includes(solid.kind)&&list.every(p=>Math.abs(p.y-y)<1e-5)){
   const radii=list.map(p=>Math.hypot(p.x-solid.x,p.z-solid.z));
   result.push(...sampleAnnulus({center:{x:solid.x,y,z:solid.z},radius:Math.max(...radii),innerRadius:solid.kind==='ring'?Math.min(...radii):0,count:n,seed:seed+index}));
  }else if(solid?.kind==='box'&&list.every(p=>Math.abs(p.y-y)<1e-5)){
   const xs=list.map(p=>p.x),zs=list.map(p=>p.z),columns=Math.ceil(Math.sqrt(n)),rows=Math.ceil(n/columns);
   result.push(...sampleRectangle({center:{x:(Math.min(...xs)+Math.max(...xs))/2,y,z:(Math.min(...zs)+Math.max(...zs))/2},width:Math.max(.1,Math.max(...xs)-Math.min(...xs)),depth:Math.max(.1,Math.max(...zs)-Math.min(...zs)),rows,columns,seed:seed+index}).slice(0,n));
  }else{
   result.push(...list.slice(0,n));let k=0;
   while(result.length<allocated){const a=list[k%list.length],b=[...list].filter(p=>p!==a).sort((p,q)=>dist(a,p)-dist(a,q))[k%Math.max(1,list.length-1)]??a,t=.2+.6*((k*.61803398875)%1);result.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});k++;}
  }
 }
 return result.map((p,i)=>({...p,id:`contact-${i}`}));
}
export function applyControls(input,source,values){
 const next=structuredClone(input),p=next.options??={};
 p.thickness={...defaultOptions.thickness,...p.thickness,tipDiameter:values.tipDiameter,rootDiameter:values.rootDiameter,pipeExponent:5-values.strength*.04};
 p.curves={...defaultOptions.curves,...p.curves,amount:values.amount/100,maxOffset:values.maxOffset};
 p.branching={...defaultOptions.branching,...p.branching,rootsPerTree:1,tipsPerRoot:values.tipsPerRoot,start:[values.startMin/100,values.startMax/100],scatter:values.scatter/100,split:[.5-values.split/200,.5+values.split/200]};
 p.maxAngle=values.maxAngle;
 // Thickness sliders leave all attachment coordinates untouched.
 if(values.roots!==next.roots.length)next.roots=resampleContacts(source.roots,values.roots,source.solids,p.seed??1847);
 if(values.tips!==next.targets.length)next.targets=resampleContacts(source.targets,values.tips,source.solids,(p.seed??1847)+1);
 return next;
}
