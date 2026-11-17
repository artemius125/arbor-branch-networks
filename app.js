import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {generateNetwork} from './core/network-shared-tips.js';
import {preparePrintableModel} from './core/printable-model.js';
import {makeScene,sceneNames} from './examples/scenes.js';
import {treeControls,readControls,applyControls} from './viewer-controls.js';
import {writeBinarySTL} from './core/stl.js';

const viewport = document.getElementById('viewport');
const loading = document.getElementById('loading');
const errorBox = document.getElementById('error');
const stats = document.getElementById('stats');
let seed=1847,input=makeScene(),forest,forestGroup,skeleton,attachments,timer,renderRequested=false,meshWorker,generation=0,currentView='perspective',meshResult;
let sourceInput=structuredClone(input),fitNext=true;
const storageKey='arbor.tree-viewer.v1';
const editor=document.getElementById('input-json');
editor.value=JSON.stringify(input,null,2);
let scene, camera, renderer, orbit, floor;

function persist(){try{localStorage.setItem(storageKey,JSON.stringify({input,sourceInput,example:document.getElementById('example').value}));}catch{}}
function syncTreeControls(){
 const values=readControls(input);
 for(const spec of treeControls){const field=document.querySelector(`[data-tree="${spec.key}"]`),number=document.querySelector(`[data-tree-number="${spec.key}"]`);let v=values[spec.key];field.min=Math.min(spec.min,v);field.max=Math.max(spec.max,v);field.value=v;number.value=Number(v.toFixed(2));}
 document.querySelector('[data-tree="roots"]').max=Math.min(240,Math.max(input.roots.length,(values.tipsPerRoot?240:input.targets.length)));
 document.querySelector('[data-tree="tips"]').min=Math.max(1,(values.tipsPerRoot?1:input.roots.length));
 syncPrintControls();
}
function supportSolidIndex(){
 const candidates=(input.solids??[]).map((s,i)=>({s,i})).filter(({s})=>input.targets.some(p=>Math.abs(p.y-(s.y-s.h/2))<=Math.max(1,s.h))).sort((a,b)=>b.s.y-a.s.y);
 return candidates[0]?.i??-1;
}
function syncPrintControls(){
 const request=input.supportInterfaces?.[0];document.getElementById('support-enabled').checked=!!request;
 document.getElementById('support-enabled').disabled=supportSolidIndex()<0;
 document.getElementById('support-height').value=request?.height??10;document.getElementById('support-angle').value=request?.angle??35;
 document.getElementById('support-height-value').textContent=(request?.height??10)+' мм';document.getElementById('support-angle-value').textContent=(request?.angle??35)+'°';
}
function updateSupport(){
 const enabled=document.getElementById('support-enabled').checked,index=supportSolidIndex();
 input.supportInterfaces=enabled&&index>=0?[{...input.supportInterfaces?.[0],solidIndex:index,height:+document.getElementById('support-height').value,angle:+document.getElementById('support-angle').value}]:[];
 syncPrintControls();editor.value=JSON.stringify(input,null,2);persist();queueRebuild();
}
function installTreeControls(){
 const panel=document.getElementById('tree-controls');
 for(const s of treeControls){
  const label=document.createElement('label');label.className='field tree-field';
  label.innerHTML=`<span>${s.label}<span class="tree-value"><input type="number" aria-label="${s.label}: значение" data-tree-number="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}"><span>${s.unit??''}</span></span></span><input type="range" aria-label="${s.label}" data-tree="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}">`;
  panel.append(label);
 }
 const numberTimers=new Map();
 const onControl=event=>{
  if(event.type==='input'&&event.target.dataset.treeNumber){const key=event.target.dataset.treeNumber,target=event.target;clearTimeout(numberTimers.get(key));numberTimers.set(key,setTimeout(()=>onControl({type:'commit',target}),600));return;}
  if(event.target.dataset.treeNumber)clearTimeout(numberTimers.get(event.target.dataset.treeNumber));
  if(event.type==='change'&&event.target.dataset.tree)return;
  const key=event.target.dataset.tree??event.target.dataset.treeNumber;if(!key||event.target.value==='')return;
  const values=readControls(input),spec=treeControls.find(s=>s.key===key);values[key]=Math.min(+event.target.max,Math.max(+event.target.min,+event.target.value));
  if(key==='roots'&&!values.tipsPerRoot)values.roots=Math.min(values.roots,values.tips);
  if(!values.tipsPerRoot)values.tips=Math.max(values.tips,values.roots);
  if(key==='startMin')values.startMax=Math.max(values.startMax,values.startMin);
  if(key==='startMax')values.startMin=Math.min(values.startMin,values.startMax);
  input=applyControls(input,sourceInput,values);syncTreeControls();editor.value=JSON.stringify(input,null,2);persist();queueRebuild();
 };
 panel.addEventListener('input',onControl);panel.addEventListener('change',onControl);
 document.getElementById('tree-style').addEventListener('click',()=>{const values=readControls(input);values.tipsPerRoot=4;values.startMin=12;values.startMax=40;values.scatter=Math.max(20,values.scatter);input=applyControls(input,sourceInput,values);syncTreeControls();editor.value=JSON.stringify(input,null,2);persist();queueRebuild();});
 document.getElementById('reset-trees').addEventListener('click',()=>{input=structuredClone(sourceInput);seed=input.options?.seed??1847;syncTreeControls();editor.value=JSON.stringify(input,null,2);persist();queueRebuild();});
 syncTreeControls();
}
function showError(error) {
  loading.hidden = true; errorBox.hidden = false;
  const message=error?.message||String(error);
  errorBox.textContent = message.includes('cannot reach')?'При таком наклоне ветви не дотягиваются до точек. Увеличьте допустимый наклон от вертикали.':'Не удалось построить 3D-сцену. '+message;
  console.error(error);
}

function requestRender() { if (!renderRequested) { renderRequested = true; requestAnimationFrame(render); } }
function render() {
  renderRequested = false;
  if (!renderer) return;
  orbit.update(); renderer.render(scene, camera);
}

function initScene() {
  scene = new THREE.Scene(); scene.background = new THREE.Color('#f3f2eb');
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.28;
  viewport.prepend(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'Вращаемая 3D-модель ветвящихся опор');
  camera = new THREE.PerspectiveCamera(36, 1, .1, 1400);
  orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true; orbit.dampingFactor = .09;
  orbit.minDistance = 38; orbit.maxDistance = 900; orbit.maxPolarAngle = Math.PI * .51;
  orbit.addEventListener('change', requestRender);
  scene.add(new THREE.HemisphereLight('#ffffff', '#8b9a77', 2.2));
  const key = new THREE.DirectionalLight('#fffcf1', 3.2); key.position.set(-50, 110, 80);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -80, right: 80, top: 95, bottom: -65, near: 1, far: 280 });
  key.shadow.normalBias = .10; key.shadow.bias = -.0002; key.shadow.radius = 3;
  key.target.position.set(0, 28, 0); scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#d8e3ef', 2.1); rim.position.set(65, 65, -75); scene.add(rim);
  floor = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: '#f3f2eb', roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -.10; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.GridHelper(180, 18, '#d4dacd', '#e1e4d9'); grid.position.y = -.06;
  grid.material.transparent = true; grid.material.opacity = .38; scene.add(grid);
  const resize = () => {
    const w = viewport.clientWidth, h = viewport.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); setView(currentView); requestRender();
  };
  new ResizeObserver(resize).observe(viewport); resize(); setView('perspective');
}

function disposeGroup(group) { if (!group) return; scene.remove(group); group.traverse(o => { o.geometry?.dispose(); if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose(); }); }

function rebuild() {
  try {
    const currentGeneration=++generation;
    meshWorker?.terminate();document.getElementById('export-stl').disabled=true;
    const t0=performance.now(),prepared=preparePrintableModel(input); forest=prepared.network;
    const issues=forest.diagnostics.issues;if(issues.length)throw new Error(issues[0]);
    loading.textContent='Формируем единую поверхность…';loading.hidden=false;
    const data=forest.segments.slice();
    meshWorker=new Worker(new URL('./implicit-mesh.js',import.meta.url),{type:'module'});
    meshWorker.onerror=event=>showError(new Error(event.message||'Ошибка построения поверхности'));
    meshWorker.onmessage=event=>{
    if(currentGeneration!==generation)return;
    if(!event.data.ok){showError(new Error(event.data.error));return;}
    const surface=event.data,group=new THREE.Group(),geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(surface.positions,3));geometry.setAttribute('normal',new THREE.BufferAttribute(surface.normals,3));geometry.setIndex(new THREE.BufferAttribute(surface.indices,1));geometry.computeBoundingSphere();geometry.computeBoundingBox();floor.position.y=Math.min(-.1,geometry.boundingBox.min.y-.1);
    const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:'#dadfd0',roughness:.68,metalness:.02}));mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
    const skelPositions=forest.samples.flatMap(path=>path.points.slice(1).flatMap((p,i)=>[p.x,p.y,p.z,path.points[i].x,path.points[i].y,path.points[i].z]));
    const sg=new THREE.BufferGeometry();sg.setAttribute('position',new THREE.Float32BufferAttribute(skelPositions,3));
    const lines=new THREE.LineSegments(sg,new THREE.LineBasicMaterial({color:'#374c3b',transparent:true,opacity:.8,depthTest:false}));lines.renderOrder=3;group.add(lines);
    const pointsGeometry=new THREE.BufferGeometry();pointsGeometry.setAttribute('position',new THREE.Float32BufferAttribute(forest.nodes.filter(n=>n.children.length>1||n.parents?.length>1).flatMap(n=>[n.x,n.y,n.z]),3));
    const points=new THREE.Points(pointsGeometry,new THREE.PointsMaterial({color:'#b27d4c',size:1.6,depthTest:false}));points.renderOrder=4;group.add(points);
    lines.visible=points.visible=document.getElementById('show-skeleton').checked;
    const attachmentGroup=new THREE.Group();
    for(const [list,color]of [[forest.rootPoints,'#b98145'],[forest.targets,'#547b85']]){
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(list.flatMap(p=>[p.x,p.y,p.z]),3));
      const m=new THREE.Points(g,new THREE.PointsMaterial({color,size:2,depthTest:false}));m.renderOrder=5;attachmentGroup.add(m);
    }
    attachmentGroup.visible=document.getElementById('show-points').checked;group.add(attachmentGroup);
    disposeGroup(forestGroup);forestGroup=group;skeleton={lines,points};attachments=attachmentGroup;scene.add(group);
    stats.textContent=`${forest.roots.length} корней${forest.treeCount&&forest.treeCount!==forest.roots.length?' · '+forest.treeCount+' дерева':''} → ${forest.tips.length} окончаний · ${forest.diagnostics.forks} развилок`;
    document.getElementById('profile-info').textContent=`Минимальный диаметр ${forest.options.thickness.tipDiameter} мм. Толщина одиночных ветвей убывает вверх. ${prepared.interfaces.length?'Верхняя площадка полностью опирается на расширяющийся переход.':''} Прочность и параметры конкретного принтера не рассчитывались.`;
    viewport.dataset.ready='true';viewport.dataset.buildMs=String(Math.round(performance.now()-t0));
    meshResult=surface;document.getElementById('export-stl').disabled=false;
    window.arborLab={input,summary:{...forest.diagnostics,supportInterfaces:prepared.reports,triangles:geometry.index.count/3,voxel:surface.voxel},getGraph:()=>forest,getMesh:()=>geometry};
    errorBox.hidden=true;loading.hidden=true;if(fitNext){setView(currentView);fitNext=false;}requestRender();
    meshWorker.terminate();meshWorker=null;
    };
    meshWorker.postMessage({floorY:null,...input.mesh,segments:data,contactClips:forest.contactClips,contactBounds:forest.contactBounds,interfaces:prepared.interfaces,solids:input.solids??[]},[data.buffer]);
  } catch(error){showError(error);}
}

function queueRebuild(){generation++;meshWorker?.terminate();meshWorker=null;loading.hidden=false;errorBox.hidden=true;document.getElementById('export-stl').disabled=true;clearTimeout(timer);timer=setTimeout(()=>{loading.hidden=false;requestAnimationFrame(()=>requestAnimationFrame(rebuild));},450);}
function setView(name){
  currentView=name;
  const all=forest?.nodes??input.roots.concat(input.targets),minY=Math.min(...all.map(p=>p.y)),maxY=Math.max(...all.map(p=>p.y)),middle=(minY+maxY)/2;
  const centerX=(Math.min(...all.map(p=>p.x))+Math.max(...all.map(p=>p.x)))/2,centerZ=(Math.min(...all.map(p=>p.z))+Math.max(...all.map(p=>p.z)))/2;
  orbit.target.set(centerX,middle,centerZ);
  const halfVertical=THREE.MathUtils.degToRad(camera.fov/2),halfHorizontal=Math.atan(Math.tan(halfVertical)*camera.aspect);
  const radius=Math.max(15,...all.map(p=>Math.hypot(p.x-centerX,p.y-middle,p.z-centerZ)+(p.radius??0)));
  const distance=radius/Math.sin(Math.min(halfHorizontal,halfVertical))*1.12;
  orbit.maxDistance=Math.max(900,distance*3);camera.far=Math.max(1400,distance*6);camera.updateProjectionMatrix();
  if(name==='top')camera.position.set(centerX+.01,middle+distance,centerZ+.01);
  else if(name==='front')camera.position.set(centerX,middle+3,centerZ+distance);
  else camera.position.copy(new THREE.Vector3(115,60,135).normalize().multiplyScalar(distance).add(orbit.target));
  orbit.update();requestRender();for(const b of document.querySelectorAll('[data-view]'))b.classList.toggle('active',b.dataset.view===name);
}

async function loadExample(){
  try{
    const selected=document.getElementById('example');if(selected.value==='custom')return;
    input=makeScene(selected.value,seed);
    sourceInput=structuredClone(input);fitNext=true;syncTreeControls();editor.value=JSON.stringify(input,null,2);persist();queueRebuild();
  }catch(error){showError(error);}
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
try {
  initScene();
  for(const [key,label] of Object.entries(sceneNames)){const option=document.createElement('option');option.value=key;option.textContent=label;document.getElementById('example').append(option);}
  const custom=document.createElement('option');custom.value='custom';custom.textContent='Свои точки · JSON';document.getElementById('example').append(custom);
  document.getElementById('example').addEventListener('change',loadExample);
  document.getElementById('new-seed').addEventListener('click',()=>{seed+=7919;input={...input,options:{...input.options,seed}};editor.value=JSON.stringify(input,null,2);persist();queueRebuild();});
  document.getElementById('apply-input').addEventListener('click',()=>{try{const parsed=JSON.parse(editor.value);generateNetwork(parsed);input=parsed;seed=input.options?.seed??1847;sourceInput=structuredClone(input);fitNext=true;document.getElementById('example').value='custom';syncTreeControls();persist();queueRebuild();}catch(e){showError(e);}});
  document.getElementById('download-input').addEventListener('click',()=>download(new Blob([editor.value],{type:'application/json'}),'branch-network.json'));
  document.getElementById('export-stl').addEventListener('click',()=>{if(meshResult)download(new Blob([writeBinarySTL(meshResult)]),'branch-network.stl');});
  document.getElementById('reset').addEventListener('click',()=>{seed=1847;if(document.getElementById('example').value==='custom')document.getElementById('example').value='patches';loadExample();setView('perspective');});
  document.getElementById('show-points').addEventListener('change',e=>{if(attachments)attachments.visible=e.target.checked;requestRender();});
  document.getElementById('show-skeleton').addEventListener('change',e=>{if(skeleton)skeleton.lines.visible=skeleton.points.visible=e.target.checked;requestRender();});
  for(const button of document.querySelectorAll('[data-view]'))button.addEventListener('click',()=>setView(button.dataset.view));
  document.getElementById('support-enabled').addEventListener('change',updateSupport);
  document.getElementById('support-height').addEventListener('input',updateSupport);
  document.getElementById('support-angle').addEventListener('input',updateSupport);
  installTreeControls();
  async function start(){
    try{const saved=localStorage.getItem(storageKey);if(saved){const state=JSON.parse(saved);if(!Array.isArray(state.input?.roots)||!Array.isArray(state.input?.targets))throw new Error('Invalid saved input');input=state.input;sourceInput=state.sourceInput??structuredClone(input);document.getElementById('example').value=state.example??'custom';}

    }catch{}
    seed=input.options?.seed??1847;syncTreeControls();editor.value=JSON.stringify(input,null,2);persist();requestAnimationFrame(rebuild);
  }
  start();
}catch(error){showError(error);}
