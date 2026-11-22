import * as THREE from 'three';
import {OrbitControls} from 'three/controls';

const samples = {
  'graded-lattice': {
    model: 'graded-lattice',
    tab: 'Градиентная решётка', title: 'Градиентная крона',
    summary: 'Крупные ячейки у основания переходят в мелкие у вершины. Шаг сечений и диаметр рёбер меняются вдоль формы.',
    color: 0x435d8c, view: [.52, .46, 2.1], framing: .44,
    metrics: d => 'Сечений ' + d.stations + ' · диагоналей ' + d.struts,
  },
  'inverse-truss': {
    model: 'inverse-truss',
    tab: 'ИИ и графы', title: 'Ферма обратного дизайна',
    summary: 'Обученная модель отбирает связи по отклику на две нагрузки. Лучшие кандидаты перепроверяются стержневым расчётом.',
    color: 0x65517e, view: [1.15, .56, 2.1], framing: .42,
    metrics: d => 'Кандидатов ' + number(d.candidates) + ' · перепроверено ' + d.rechecked + ' · стержней ' + d.struts,
  },
  'sculpture-double': {
    tab: 'Встречные ленты', title: 'Встречные ленты', model: 'sculpture-double-frame',
    summary: 'Винтовые рёбра соединяют кольца. Между ними открыта пространственная решётка из ромбов.',
    color: 0x46786d, view: [-.45, .52, 2.1], framing: .45,
    metrics: d => 'Наружных рёбер ' + d.ribs + ' · рёбер решётки ' + d.latticeEdges,
  },
  'sculpture-arch': {
    tab: 'Дуга-прилив', title: 'Дуга-прилив', model: 'sculpture-arch-frame',
    summary: 'Наружные рёбра соединяют кольцевые опоры. Внутренняя решётка повторяет изгиб дуги.',
    color: 0x9f623e, view: [.72, .64, 2.1], framing: .47,
    metrics: d => 'Рёбер решётки ' + d.latticeEdges + ' · сопряжений ' + d.grafts,
  },
  lattice: {
    tab: 'Ромбическая решётка', title: 'Пространственная ромбическая решётка', model: 'lattice',
    summary: 'Смещённые сечения образуют крупные ромбы. Ячейки раскрываются к середине, а центральный канал остаётся свободным.',
    color: 0x647994, view: [.75, .67, 2.1],
    metrics: d => d.layers + ' сечений · ' + d.struts + ' диагоналей',
  },
  bridge: {
    tab: 'Между фланцами', title: 'Плавные развилки между фланцами',
    summary: 'Четыре изогнутых ребра с касательными ответвлениями соединяют монтажные площадки. Внутри оставлен свободный цилиндр.',
    color: 0x568273, view: [1, .72, 1.65],
    metrics: d => 'Наклон ' + d.plateTiltDegrees + '° · свободный диаметр ' + 2*d.keepoutRadiusMm + ' мм',
  },
};
const bridgeVariants = {
  original: {
    title: 'Соединение наклонных фланцев',
    summary: 'Шесть ветвей и боковые перемычки обходят центральный свободный цилиндр. В каждой площадке четыре отверстия.',
  },
  branched: {
    title: 'Разветвлённое соединение фланцев',
    summary: 'Дополнительные ветви делят крупные просветы. Центральный проход остаётся свободным.',
    metrics: d => d.mainRibs + ' основных ребра · ' + d.offshoots + ' ответвлений и перемычек',
  },
  print: {
    title: 'Соединение фланцев для FFF',
    summary: 'Перемычки поднимаются на большую высоту. Плоскости фланцев, крепёж и центральный проход сохранены.',
    metrics: d => d.secondOrder + ' ветвей второго порядка',
  },
};

const output = '../../output/generative-gallery/';
const get = id => document.getElementById(id);
const number = x => x.toLocaleString('ru-RU', {maximumFractionDigits: 1});
const viewport = document.querySelector('.viewport');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9eeea);
scene.fog = new THREE.FogExp2(0xe9eeea, .0035);
const camera = new THREE.PerspectiveCamera(34, 1, .1, 1400);
let renderer;
try {
  renderer = new THREE.WebGLRenderer({antialias: true});
} catch (error) {
  get('metrics').textContent = 'WebGL недоступен в этом браузере.';
  get('metrics').dataset.error = 'true';
  throw error;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.domElement.setAttribute('aria-label', 'Модель Arbor');
viewport.prepend(renderer.domElement);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x98a2a0, 2.4));
for (const [color, intensity, position] of [
  [0xfff2dd, 2.5, [90, 140, 75]], [0xdcecff, 2.0, [-80, 50, -100]],
]) {
  const light = new THREE.DirectionalLight(color, intensity);
  light.position.set(...position);
  scene.add(light);
}
const grid = new THREE.GridHelper(190, 19, 0xb9c8bd, 0xcbd7ce);
scene.add(grid);

const buttons = new Map();
const nav = document.querySelector('nav');
for (const [id, sample] of Object.entries(samples)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = sample.tab;
  button.setAttribute('aria-pressed', 'false');
  nav.append(button);
  buttons.set(id, button);
  button.addEventListener('click', () => select(id, 'revised'));
}

const treeLink = document.createElement('a');
treeLink.href = '../../index.html';
treeLink.textContent = 'Древовидные опоры';
nav.append(treeLink);

let current, version = 'revised', mesh, skeleton, center, boxSize, pending, activeSample;
function modelName(id, version) {
  if (samples[id].model) return samples[id].model;
  const suffixes = {original: '', branched: '-branched', revised: '-organic', print: '-print'};
  return id + suffixes[version];
}

function select(id, selectedVersion) {
  const url = new URL(location.href);
  url.searchParams.set('model', id);
  if (selectedVersion !== 'revised') url.searchParams.set('version', selectedVersion);
  else url.searchParams.delete('version');
  history.replaceState(null, '', url);
  openModel(id, selectedVersion);
}
function fit() {
  if (!boxSize) return;
  const direction = new THREE.Vector3(...activeSample.view).normalize();
  const sight = Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.min(1, camera.aspect);
  orbit.target.copy(center);
  camera.position.copy(center).addScaledVector(direction, boxSize.length()*(activeSample.framing ?? .49)/sight);
  orbit.update();
}
get('fit').onclick = fit;
get('original').onclick = () => select('bridge', version === 'original' ? 'revised' : 'original');
get('branching').onclick = () => select('bridge', version === 'branched' ? 'revised' : 'branched');
get('print').onclick = () => select(current, version === 'print' ? 'revised' : 'print');
get('axes').onclick = () => {
  const show = !skeleton.visible;
  skeleton.visible = show;
  mesh.visible = !show;
  get('axes').setAttribute('aria-pressed', String(show));
};
const observer = new ResizeObserver(() => {
  const {clientWidth: width, clientHeight: height} = viewport;
  if (!width || !height) return;
  camera.aspect = width/height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  fit();
});
observer.observe(viewport);

async function required(url, signal) {
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error('Файл образца недоступен (' + response.status + ').');
  return response;
}
function release(object) {
  if (!object) return;
  scene.remove(object);
  object.geometry.dispose();
  object.material.dispose();
}
async function openModel(id, requestedVersion = 'revised') {
  if (id === current && requestedVersion === version) return;
  const keepView = id === current && !!mesh;
  pending?.abort();
  const request = new AbortController();
  pending = request;
  const {signal} = request;
  current = id;
  version = requestedVersion;
  const original = version === 'original';
  const sample = id === 'bridge' ? {...samples[id], ...bridgeVariants[version]} : samples[id];
  activeSample = sample;
  get('original').hidden = id !== 'bridge';
  get('original').setAttribute('aria-pressed', String(original));
  get('original').textContent = original ? 'Новый вариант' : 'Исходный вариант';
  get('branching').hidden = id !== 'bridge';
  get('branching').setAttribute('aria-pressed', String(version === 'branched'));
  get('branching').textContent = version === 'branched' ? 'Меньше ветвлений' : 'Больше ветвлений';
  get('print').hidden = id !== 'bridge';
  get('print').setAttribute('aria-pressed', String(version === 'print'));
  get('print').textContent = version === 'print' ? 'Обычная версия' : 'Версия для FFF';
  for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === id));
  release(mesh);
  release(skeleton);
  mesh = skeleton = boxSize = null;
  get('title').textContent = sample.title;
  get('summary').textContent = sample.summary;
  get('metrics').textContent = 'Загрузка модели…';
  get('metrics').dataset.error = 'false';
  get('stl').hidden = get('axes').hidden = true;
  get('axes').setAttribute('aria-pressed', 'false');
  const model = modelName(id, version);
  const folder = output + model + '/';
  try {
    const [bytes, design, audit, printAudit] = await Promise.all([
      required(folder+'preview.bin', signal).then(res => res.arrayBuffer()),
      required(folder+'design.json', signal).then(res => res.json()),
      fetch(folder+'audit.json', {signal}).then(res => res.ok ? res.json() : null),
      requestedVersion === 'print' || id !== 'bridge'
        ? fetch(folder+'print-audit.json', {signal}).then(res => res.ok ? res.json() : null)
        : null,
    ]);
    if (signal.aborted) return;
    const [vertices, indices] = new Uint32Array(bytes, 0, 2);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes, 8, vertices*3), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bytes, 8+vertices*12, vertices*3), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes, 8+vertices*24, indices), 1));
    geometry.computeBoundingBox();
    mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: sample.color, roughness: .53, metalness: .13,
    }));
    scene.add(mesh);
    if (design.paths.length) {
      const lines = design.paths.flatMap(({points}) =>
        points.slice(1).flatMap((point, i) => [...points[i], ...point]));
      const axes = new THREE.BufferGeometry();
      axes.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      skeleton = new THREE.LineSegments(axes, new THREE.LineBasicMaterial({color: 0x244b3d}));
      skeleton.visible = false;
      scene.add(skeleton);
      get('axes').hidden = false;
    }
    center = geometry.boundingBox.getCenter(new THREE.Vector3());
    boxSize = geometry.boundingBox.getSize(new THREE.Vector3());
    grid.position.y = geometry.boundingBox.min.y-.2;
    if (!keepView) fit();
    get('metrics').textContent = sample.metrics(design.metrics)
      + ' · ' + (audit?.passed ? 'STL проверен' : number(indices/3) + ' треугольников')
      + (printAudit && !printAudit.passed ? ' · в слайсере проверьте поддержки' : '');
    get('stl').href = folder+'model.stl';
    get('stl').download = 'arbor-'+model+'.stl';
    get('stl').hidden = false;
  } catch (error) {
    if (signal.aborted) return;
    get('metrics').textContent = error.message;
    get('metrics').dataset.error = 'true';
    current = null;
  }
}
const params = new URLSearchParams(location.search);
const family = params.get('model')?.replace(/-(organic|frame)$/, '');
const initialModel = Object.hasOwn(samples, family) ? family : 'graded-lattice';
const initialVersion = params.get('version');
openModel(initialModel, initialModel === 'bridge' && Object.hasOwn(bridgeVariants, initialVersion)
  ? initialVersion : 'revised');
renderer.setAnimationLoop(() => {
  orbit.update();
  renderer.render(scene, camera);
});
