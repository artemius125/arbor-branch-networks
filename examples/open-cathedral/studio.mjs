import * as THREE from 'three';
import {OrbitControls} from 'three/addons/OrbitControls.js';

const byId = x => document.getElementById(x);
const stage = byId('stage');
const scene = new THREE.Scene();
const background = 0x101b1c;
scene.background = new THREE.Color(background);
const camera = new THREE.PerspectiveCamera(31, 1, .2, 2500);
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(stage.clientWidth, stage.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
renderer.domElement.setAttribute('aria-label','Вращаемая модель Собор пустоты');
stage.prepend(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.autoRotateSpeed = .62;
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xe0f2fc,0x4d3c30,2.15));
function light(color, intensity, position) {
  const lamp = new THREE.DirectionalLight(color,intensity);
  lamp.position.set(...position);
  scene.add(lamp);
}
light(0xffdfba,3.4,[160,390,240]);
light(0x95d3ef,2.7,[-160,320,-210]);
light(0x8deee2,1.2,[220,130,-210]);

let box, center, span;
function fit() {
  if (!box) return;
  const direction = new THREE.Vector3(.67,.23,2.1).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction,right).normalize();
  const sight = Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  let distance = 0;
  for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y])
    for (const z of [box.min.z,box.max.z]) {
      const point = new THREE.Vector3(x,y,z).sub(center);
      const required = 1.18*Math.max(Math.abs(point.dot(up))/sight,
        Math.abs(point.dot(right))/(sight*camera.aspect));
      distance = Math.max(distance,point.dot(direction)+required);
    }
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(direction,distance);
  controls.update();
}
new ResizeObserver(() => {
  camera.aspect = stage.clientWidth/stage.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(stage.clientWidth,stage.clientHeight);
  fit();
}).observe(stage);
byId('fit').onclick = fit;
byId('turn').onclick = () => {
  controls.autoRotate = !controls.autoRotate;
  byId('turn').setAttribute('aria-pressed',String(controls.autoRotate));
};

try {
  const response = await fetch('../../output/generative-gallery/open-cathedral/preview.bin');
  if (!response.ok) throw new Error('Файл 3D-модели недоступен');
  const buffer = await response.arrayBuffer();
  const [vertices,indices] = new Uint32Array(buffer,0,2);
  if (8+vertices*24+indices*4 !== buffer.byteLength) throw new Error('Неполный файл 3D-модели');
  const geometry = new THREE.BufferGeometry();
  const points = new Float32Array(buffer,8,vertices*3);
  geometry.setAttribute('position',new THREE.BufferAttribute(points,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(buffer,8+vertices*12,vertices*3),3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer,8+vertices*24,indices),1));
  geometry.computeBoundingBox();
  box = geometry.boundingBox;
  center = box.getCenter(new THREE.Vector3());
  span = box.getSize(new THREE.Vector3());
  const colors = new Float32Array(points.length);
  const lower = new THREE.Color(0xa66f47);
  const upper = new THREE.Color(0x2b9083);
  const edge = new THREE.Color(0xa9bc95);
  const color = new THREE.Color();
  for(let i=0;i<points.length;i+=3){
    const t = THREE.MathUtils.clamp((points[i+1]-box.min.y)/span.y,0,1);
    const a = Math.atan2(points[i+2]-center.z,points[i]-center.x);
    const shift = .45+.42*Math.sin(3*a-6*t);
    color.copy(lower).lerp(upper,THREE.MathUtils.smoothstep(t,.12,.78))
      .lerp(edge,shift*THREE.MathUtils.smoothstep(t,.27,.84)*.38);
    colors.set([color.r,color.g,color.b],i);
  }
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  scene.add(new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,metalness:.19,roughness:.49,
  })));
  const ground = new THREE.Mesh(new THREE.CircleGeometry(430,96),new THREE.MeshStandardMaterial({
    color:0x152323,roughness:1
  }));
  ground.rotation.x=-Math.PI/2;
  ground.position.y=box.min.y-.13;
  scene.add(ground);
  byId('status').hidden = true;
  byId('size').textContent = [span.x,span.z,span.y].map(x=>x.toLocaleString('ru-RU',{maximumFractionDigits:1})).join(' × ')+' мм';
  fit();
  renderer.setAnimationLoop(()=>{
    controls.update();
    renderer.render(scene,camera);
  });
} catch (error) {
  byId('status').textContent = error.message;
}
