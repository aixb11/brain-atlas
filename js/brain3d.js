// The 3D brain: loading the model, lighting, camera moves, highlighting and
// clicking. Uses three.js (vendor/three/three.bundle.js, a local copy).

import * as THREE from '../vendor/three/three.bundle.js';
import { reducedMotion } from './dom.js';

const { OrbitControls, GLTFLoader, MeshoptDecoder } = THREE;
const V = (a) => new THREE.Vector3().fromArray(a);

let renderer, scene, camera, controls, root, stageEl;
let ready = false, dirty = true;
let homeCentre = new THREE.Vector3(), homeHalf = { v: 1.12, h: 1.12 };   // what the starting view frames
const meshes = [];                 // every visible piece of the brain
const meshPart = new Map();        // mesh -> part id
const partMeshes = new Map();      // part id -> [mesh]
let partsById = new Map();
let focusedId = null, hoveredId = null;
let homeDir = new THREE.Vector3(1, 0.3, 0.3).normalize();
let up = new THREE.Vector3(0, 1, 0);
let tween = null;
let inset = { x: 0, y: 0 }, insetFrom = { x: 0, y: 0 }, insetTo = { x: 0, y: 0 }, insetT0 = 0;
let callbacks = {};
const raycaster = new THREE.Raycaster();

// ---- Materials ---------------------------------------------------------------
const FLESH = new THREE.Color('#e9a897');
function flesh(color, emissive = null, emissiveIntensity = 0) {
  return new THREE.MeshPhysicalMaterial({
    color, roughness: 0.5, metalness: 0,
    clearcoat: 0.5, clearcoatRoughness: 0.38,
    sheen: 0.6, sheenRoughness: 0.55, sheenColor: new THREE.Color('#ffd3c6'),
    emissive: emissive || new THREE.Color(0), emissiveIntensity,
  });
}
const baseMat = flesh(FLESH);
const dimMat = flesh(new THREE.Color('#9b7a74'));
const BONE = new THREE.Color('#eadfc8');
const boneMat = new THREE.MeshPhysicalMaterial({ color: BONE, roughness: 0.62, metalness: 0, clearcoat: 0.15, clearcoatRoughness: 0.6 });
const boneDimMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#8f877a'), roughness: 0.7, metalness: 0 });
const restMat = (m) => (m.userData.bone ? boneMat : baseMat);
const dimFor = (m) => (m.userData.bone ? boneDimMat : dimMat);
const ghostMat = new THREE.MeshStandardMaterial({
  color: '#cfdcf3', roughness: 0.7, transparent: true, opacity: 0.09, depthWrite: false,
});
const tintCache = new Map();
function tint(hex, amount) {
  const key = hex + amount;
  if (!tintCache.has(key)) {
    const c = new THREE.Color(hex);
    tintCache.set(key, flesh(FLESH.clone().lerp(c, amount), c, amount * 0.25));
  }
  return tintCache.get(key);
}

// ---- Setup -------------------------------------------------------------------
export async function initBrain(stage, cbs) {
  stageEl = stage;
  callbacks = cbs;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  const canvas = renderer.domElement;
  canvas.className = 'brain-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D brain. Drag to rotate, scroll or pinch to zoom. Use "All parts" for a list of parts.');
  stage.prepend(canvas);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0xe8efff, 0x3b2523, 1.15));
  const key = new THREE.DirectionalLight(0xfff3ea, 2.3);
  key.position.set(-2, 2.5, 3);          // relative to the camera, so light follows your view
  camera.add(key);
  const rim = new THREE.DirectionalLight(0x9bb8ff, 1.4);
  rim.position.set(2.5, 1.5, -6);        // behind the brain: soft blue edge light
  camera.add(rim);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.085;
  controls.rotateSpeed = 0.8;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = true;
  controls.minDistance = 0.5;
  controls.maxDistance = 40;
  controls.addEventListener('start', () => { tween = null; callbacks.onInteract?.(); });
  controls.addEventListener('change', () => { dirty = true; });

  new ResizeObserver(resize).observe(stage);
  resize();
  bindPointer(canvas);
  requestAnimationFrame(frame);

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // Brain and spinal cord come from the same atlas and share one body coordinate
  // system (metres), so the cord lines up under the brainstem as it is.
  const BRAIN = 3_411_608, CORD = 490_652, SPINE = 1_725_112;
  let got = { brain: 0, cord: 0, spine: 0 };
  const progress = () => callbacks.onProgress?.(got.brain + got.cord + got.spine, BRAIN + CORD + SPINE);
  const load = (url, key) => new Promise((resolve, reject) =>
    loader.load(url, resolve, (e) => { got[key] = e.loaded; progress(); }, reject));
  const cordLoad = load('assets/spinal-cord.glb', 'cord').catch((err) => { console.warn('Spinal cord not loaded', err); return null; });
  // The vertebrae were fitted around this cord beforehand, so they need no moving here.
  const spineLoad = load('assets/spine.glb', 'spine').catch((err) => { console.warn('Spine not loaded', err); return null; });
  const gltf = await load('assets/brain.glb', 'brain');
  setupModel(gltf.scene);
  root.visible = false;               // stay hidden until everything is framed
  const cord = await cordLoad;
  if (cord) {
    // The two atlas models are made from different people: lift the cord ~9 mm so
    // its top (C1) meets the bottom of the medulla instead of leaving a gap.
    cord.scene.position.set(0.0028, 0.0092, 0.0015);
    addToModel(cord.scene);
  }
  const spine = await spineLoad;
  if (spine) addToModel(spine.scene);
  frameWhole();
  root.visible = true;
  ready = true;
  resetView({ instant: true });
  dirty = true;
}

function setupModel(model) {
  root = model;
  const pivot = new THREE.Group();
  pivot.add(root);
  scene.add(pivot);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  root.position.sub(box.getCenter(new THREE.Vector3()));
  pivot.scale.setScalar(2 / Math.max(size.x, size.y, size.z));
  pivot.updateMatrixWorld(true);

  registerMeshes(root);

  // Work out which way is front, left and up from the anatomy itself.
  const centre = (test) => {
    const b = new THREE.Box3();
    meshes.filter(test).forEach((m) => b.expandByObject(m));
    return b.getCenter(new THREE.Vector3());
  };
  const front = centre((m) => /frontal_pole|frontomarginal/.test(m.userData.key))
    .sub(centre((m) => /occipital_pole/.test(m.userData.key))).normalize();
  const left = centre((m) => m.userData.side === 'L').sub(centre((m) => m.userData.side === 'R')).normalize();
  up = new THREE.Vector3().crossVectors(front, left).normalize();
  const stem = centre((m) => /pons|medulla/.test(m.userData.key));
  if (up.dot(stem) > 0) up.negate();
  camera.up.copy(up);
  homeDir = left.clone().multiplyScalar(0.84).addScaledVector(front, 0.34).addScaledVector(up, 0.36).normalize();
}

const PREFIX = /^(Allen|VH_M|SPINE)_/;
function registerMeshes(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    let n = o;
    while (n && !PREFIX.test(n.name)) n = n.parent;
    const raw = (n?.name || o.name).replace(PREFIX, '');
    o.userData.bone = /^SPINE_/.test(n?.name || '');
    o.userData.side = /_L$/.test(raw) ? 'L' : /_R$/.test(raw) ? 'R' : '';
    o.userData.key = raw.replace(/_[LR]$/, '');
    if (/ventricle|aqueduct|central_canal/.test(raw)) { o.visible = false; return; }
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    o.material = restMat(o);
    meshes.push(o);
  });
}

/** Add another model (same coordinates as the brain file) to the scene. */
function addToModel(model) {
  root.add(model);
  root.updateMatrixWorld(true);
  registerMeshes(model);
}

/** The starting view shows everything: brain and spinal cord. */
function frameWhole() {
  const box = new THREE.Box3();
  meshes.forEach((m) => box.expandByObject(m));
  box.getCenter(homeCentre);
  // Height along "up", and how far it reaches sideways from the centre line.
  let lo = Infinity, hi = -Infinity, side = 0;
  const p = new THREE.Vector3();
  for (const m of meshes) {
    const b = new THREE.Box3().setFromObject(m);
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(homeCentre);
      const v = p.dot(up);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      side = Math.max(side, p.addScaledVector(up, -v).length());
    }
  }
  homeCentre.addScaledVector(up, (lo + hi) / 2);
  homeHalf = { v: Math.max(1.12, (hi - lo) / 2), h: Math.max(1.12, side) };
}

function resize() {
  const w = stageEl.clientWidth, h = stageEl.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  applyInset();
  dirty = true;
}

function applyInset() {
  const w = stageEl.clientWidth, h = stageEl.clientHeight;
  if (inset.x || inset.y) camera.setViewOffset(w, h, inset.x / 2, inset.y / 2, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}

/** Keep the brain centred in the space the side panel or bottom sheet leaves free. */
export function setInset(x, y) {
  if (x === insetTo.x && y === insetTo.y) return;
  insetFrom = { ...inset };
  insetTo = { x, y };
  insetT0 = performance.now();
}

// ---- Render loop ---------------------------------------------------------------
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function frame(now) {
  requestAnimationFrame(frame);
  if (insetT0) {
    const t = reducedMotion() ? 1 : Math.min(1, (now - insetT0) / 420);
    const e = ease(t);
    inset = { x: insetFrom.x + (insetTo.x - insetFrom.x) * e, y: insetFrom.y + (insetTo.y - insetFrom.y) * e };
    applyInset();
    if (t === 1) insetT0 = 0;
    dirty = true;
  }
  if (tween) stepTween(now);
  if (controls.update()) dirty = true;
  if (!dirty) return;
  dirty = false;
  renderer.render(scene, camera);
  callbacks.onFrame?.();
}

function flyTo(target, position, duration = 950) {
  const fromT = controls.target.clone(), fromP = camera.position.clone();
  const toDir = position.clone().sub(target).normalize();
  const fromDist = fromP.distanceTo(fromT);
  tween = {
    t0: performance.now(), dur: reducedMotion() || fromDist < 1e-6 ? 0 : duration,
    fromT, toT: target.clone(),
    fromDir: fromDist < 1e-6 ? toDir.clone() : fromP.clone().sub(fromT).normalize(), toDir,
    fromDist, toDist: position.distanceTo(target),
  };
  if (!tween.dur) stepTween(Infinity);
}

function stepTween(now) {
  const tw = tween;
  const t = tw.dur ? Math.min(1, (now - tw.t0) / tw.dur) : 1;
  if (t >= 1) {
    controls.target.copy(tw.toT);
    camera.position.copy(tw.toT).addScaledVector(tw.toDir, tw.toDist);
    tween = null;
    dirty = true;
    return;
  }
  const e = ease(t);
  const target = tw.fromT.clone().lerp(tw.toT, e);
  // Swing around the brain instead of cutting through it.
  const q = new THREE.Quaternion().setFromUnitVectors(tw.fromDir, tw.toDir);
  const dir = tw.fromDir.clone().applyQuaternion(new THREE.Quaternion().slerp(q, e));
  const dist = tw.fromDist + (tw.toDist - tw.fromDist) * e;
  controls.target.copy(target);
  camera.position.copy(target).addScaledVector(dir, dist);
  dirty = true;
  if (t >= 1) tween = null;
}

/** Camera distance that fits a sphere of `radius` into the area not covered by the panel. */
function fitDistance(radius) {
  const W = stageEl.clientWidth, H = Math.max(1, stageEl.clientHeight);
  const freeW = Math.max(120, W - insetTo.x), freeH = Math.max(120, H - insetTo.y);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return Math.max(radius * H / (tanHalf * freeH), radius * H / (tanHalf * freeW));
}

/** Camera distance that fits something `halfV` tall and `halfH` wide (half sizes) into the free area. */
function fitBox(halfV, halfH) {
  const W = stageEl.clientWidth, H = Math.max(1, stageEl.clientHeight);
  const freeW = Math.max(120, W - insetTo.x), freeH = Math.max(120, H - insetTo.y);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return Math.max(halfV * H / (tanHalf * freeH), halfH * H / (tanHalf * freeW));
}

// ---- Public: views -------------------------------------------------------------
export function resetView({ instant = false } = {}) {
  focusedId = null;
  applyLook();
  if (!ready) return;
  const dist = fitBox(homeHalf.v * 1.08, homeHalf.h * 0.9) + homeHalf.h * 0.5;
  flyTo(homeCentre.clone(), homeCentre.clone().addScaledVector(homeDir, dist), instant ? 0 : 950);
}

export function focusPart(part) {
  focusedId = part?.id || null;
  applyLook();
  if (!ready || !part) return;
  let target;
  const whole = part.viewRadius && partMeshes.get(part.id)?.length;   // long parts: frame all of it
  if (whole) target = centreOf(partMeshes.get(part.id));
  else if (part.position) target = root.localToWorld(V(part.position));
  else if (partMeshes.get(part.id)?.length) target = centreOf(partMeshes.get(part.id));
  else return;
  const dir = part.normal
    ? V(part.normal).transformDirection(root.matrixWorld)
    : camera.position.clone().sub(controls.target).normalize();
  const dist = fitDistance(part.viewRadius || (part.deep ? 0.85 : 0.82));
  flyTo(target, target.clone().addScaledVector(dir, dist));
}

function centreOf(list, side = null) {
  const b = new THREE.Box3();
  list.filter((m) => !side || m.userData.side === side).forEach((m) => b.expandByObject(m));
  return b.getCenter(new THREE.Vector3());
}

/** Tell the viewer about the current parts, so it can link model pieces to them. */
export function setParts(parts) {
  partsById = new Map(parts.map((p) => [p.id, p]));
  meshPart.clear();
  partMeshes.clear();
  for (const p of parts) {
    if (!p.meshPattern) continue;
    let re;
    try { re = new RegExp(p.meshPattern); } catch { continue; }
    const list = meshes.filter((m) => !meshPart.has(m) && re.test(m.userData.key));
    list.forEach((m) => meshPart.set(m, p.id));
    partMeshes.set(p.id, list);
  }
  applyLook();
}

function applyLook() {
  const focused = partsById.get(focusedId);
  const ghost = !!focused?.deep;
  for (const m of meshes) {
    const pid = meshPart.get(m);
    const part = pid && partsById.get(pid);
    if (focused) {
      if (pid === focusedId) m.material = tint(part.color, 0.62);
      else m.material = ghost ? ghostMat : dimFor(m);
    } else if (hoveredId && pid === hoveredId) {
      m.material = tint(part.color, 0.32);
    } else {
      m.material = restMat(m);
    }
    m.renderOrder = m.material === ghostMat ? 1 : 0;
  }
  dirty = true;
}

/** Point on the brain surface for a part's default label (computed once). */
export function computeAnchor(part) {
  let list = partMeshes.get(part.id) || [];
  if (part.anchorPattern) {
    const re = new RegExp(part.anchorPattern);
    const preferred = list.filter((m) => re.test(m.userData.key));
    if (preferred.length) list = preferred;
  }
  if (!list.length) return null;
  const leftSide = list.filter((m) => m.userData.side === 'L');
  const use = leftSide.length ? leftSide : list;
  const c = centreOf(use);
  const toLocal = (v) => root.worldToLocal(v.clone()).toArray().map((x) => +x.toFixed(6));
  if (part.deep) return { position: toLocal(c), normal: null };
  // Shoot a ray from outside the brain towards the part's centre; first hit on the part = surface.
  // Parts below the brain (spinal cord) are approached from the side instead of from below.
  let dir = c.clone().normalize();
  if (part.anchorFromSide) {
    dir = homeDir.clone().addScaledVector(up, -up.dot(homeDir)).normalize();   // the side seen at the start
  }
  raycaster.set(c.clone().addScaledVector(dir, 4), dir.clone().negate());
  const hit = raycaster.intersectObjects(use, false)[0];
  if (!hit) return { position: toLocal(c), normal: null };
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (n.dot(dir) < 0) n.negate();
  const nLocal = n.clone().transformDirection(root.matrixWorld.clone().invert());
  return { position: toLocal(hit.point), normal: nLocal.toArray().map((x) => +x.toFixed(4)) };
}

/** Screen position of a stored point, and whether it faces the viewer. */
export function project(position, normal) {
  if (!ready) return null;
  const world = root.localToWorld(V(position));
  const ndc = world.clone().project(camera);
  const w = stageEl.clientWidth, h = stageEl.clientHeight;
  let facing = true;
  if (normal) {
    const n = V(normal).transformDirection(root.matrixWorld);
    facing = n.dot(camera.position.clone().sub(world)) > 0;
  }
  return {
    x: (ndc.x + 1) / 2 * w, y: (1 - ndc.y) / 2 * h,
    onScreen: ndc.z < 1 && Math.abs(ndc.x) < 1.2 && Math.abs(ndc.y) < 1.2,
    facing,
  };
}

/** What's under a screen point: model piece, part, and the spot on the surface. */
export function hitTest(clientX, clientY) {
  if (!ready) return null;
  const r = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const pickable = meshes.filter((m) => m.material !== ghostMat);
  const hit = raycaster.intersectObjects(pickable, false)[0];
  if (!hit) return null;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (n.dot(raycaster.ray.direction) > 0) n.negate();
  const nLocal = n.transformDirection(root.matrixWorld.clone().invert());
  return {
    partId: meshPart.get(hit.object) || null,
    structure: prettyName(hit.object.userData.key),
    position: root.worldToLocal(hit.point.clone()).toArray().map((x) => +x.toFixed(6)),
    normal: nLocal.toArray().map((x) => +x.toFixed(4)),
  };
}

export function prettyName(key = '') {
  const s = key.replace(/^ingulo/, 'cingulo').replace(/_/g, ' ').replace(/\bHeschls\b/, "Heschl's").replace(/\bHTH\b/, 'hypothalamus');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const setControlsEnabled = (on) => { if (controls) controls.enabled = on; };
export const isReady = () => ready;
export const requestRender = () => { dirty = true; };

// ---- Pointer: tap to pick, hover to preview -----------------------------------
function bindPointer(canvas) {
  let down = null, hoverTimer = 0;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 700;
    down = null;
    if (moved < 7 && quick) callbacks.onTap?.(hitTest(e.clientX, e.clientY), e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || down || e.buttons) return;
    const now = performance.now();
    if (now - hoverTimer < 90) return;
    hoverTimer = now;
    const hit = hitTest(e.clientX, e.clientY);
    const id = hit?.partId || null;
    if (id !== hoveredId) { hoveredId = id; if (!focusedId) applyLook(); }
    callbacks.onHover?.(hit, e);
  });
  canvas.addEventListener('pointerleave', () => {
    if (hoveredId) { hoveredId = null; applyLook(); }
    callbacks.onHover?.(null);
  });
}
