import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { Assets } from './assets.js';
import { setupAtmosphere } from './world/atmosphere.js';
import { createGround } from './world/terrain.js';
import { createBarn } from './world/barn.js';
import { createProps } from './world/props.js';
import { EYE, BARN } from './world/layout.js';
import { WindField } from './sim/wind.js';
import { WindTexture } from './world/windtex.js';
import { createGrass, cullGrass, createHedgesAndTrees, createTreeImpostors, createRidges, TREE_SPOTS } from './world/vegetation.js';
import { Colliders } from './sim/colliders.js';
import { Bullets } from './sim/bullets.js';
import { Effects } from './fx/effects.js';
import { Audio } from './fx/audio.js';
import { Truck } from './actors/truck.js';
import { SoldierManager } from './actors/soldiers.js';
import { Player } from './player/player.js';
import { Overlay, MirageShader, SCOPE } from './player/scope.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
export const LOW = params.get('q') === 'low';

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(LOW ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.05, 9000);
camera.position.set(EYE.x, EYE.y, EYE.z);
camera.rotation.order = 'YXZ';

const overlay = new Overlay(document.getElementById('overlay'));
const assets = new Assets(renderer);
const audio = new Audio();
const seed = Number(params.get('seed')) || 7;
const wind = new WindField({ seed });
const windTex = new WindTexture(wind);
const colliders = new Colliders();

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const mirage = new ShaderPass(MirageShader);
composer.addPass(mirage);
composer.addPass(new OutputPass());
const smaa = new SMAAPass();
composer.addPass(smaa);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  overlay.resize();
  mirage.uniforms.uRes.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
}
window.addEventListener('resize', resize);
resize();

const bar = document.getElementById('bar');
const hint = document.getElementById('hint');
const title = document.getElementById('title');
const debugEl = document.getElementById('debug');

let time = 0;
let player;
let started = false;

function barnColliders() {
  // Front gable wall around the hay door: you can only shoot out of the door.
  const w = BARN.window;
  const half = BARN.width / 2;
  const add = (cx, cy, sx, sy) => colliders.addBox({ matrix: new THREE.Matrix4(), center: [cx, cy, 0], size: [sx, sy, 0.12], surface: 'wood' });
  add((-half + w.x0) / 2, BARN.ridge / 2, w.x0 + half, BARN.ridge);
  add((half + w.x1) / 2, BARN.ridge / 2, half - w.x1, BARN.ridge);
  add(0, w.y0 / 2, w.x1 - w.x0, w.y0);
  add(0, (w.y1 + BARN.ridge) / 2, w.x1 - w.x0, BARN.ridge - w.y1);
  // Side walls and roof so stray shots don't leave the barn.
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [-half, 4, 8], size: [0.12, 9, 16], surface: 'wood' });
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [half, 4, 8], size: [0.12, 9, 16], surface: 'wood' });
  colliders.addBox({ matrix: new THREE.Matrix4(), center: [0, 7.6, 8], size: [12, 0.12, 16], surface: 'metal' });
}

async function start() {
  await assets.load((f) => { bar.style.width = `${Math.round(f * 100)}%`; });
  hint.textContent = 'Building the world...';
  await new Promise((r) => setTimeout(r, 20));

  const atmo = setupAtmosphere(renderer, scene, assets, { low: LOW });
  scene.add(createGround(assets));
  scene.add(createBarn(assets));
  barnColliders();
  const props = createProps(assets, colliders);
  scene.add(props.group);
  const grass = createGrass(windTex.uniforms, LOW ? 0.25 : 1);
  scene.add(grass);
  scene.add(createHedgesAndTrees(assets, windTex.uniforms));
  scene.add(createTreeImpostors(renderer, scene, assets, windTex.uniforms));
  scene.add(createRidges());
  for (const [x, z, s] of TREE_SPOTS) colliders.addCylinder(x, z, 0.12 * s, 2.2 * s, 'wood');

  const effects = new Effects(scene, wind);
  const truck = new Truck(assets, colliders, audio);
  scene.add(truck.root);
  const soldiers = new SoldierManager({ assets, scene, colliders, audio, effects, truck });
  soldiers.populate();
  const bullets = new Bullets({ wind, colliders, soldiers, effects, audio });
  player = new Player({ camera, scene, assets, audio, bullets, soldiers, colliders, wind, overlay, debug: DEBUG });

  // Compile shaders up front so the first look through the scope doesn't hitch.
  renderer.compile(scene, camera);

  hint.textContent = 'Click to take position';
  const lookPt = new THREE.Vector3();
  let frontTimer = 5;
  const timer = new THREE.Timer();

  const state = { atmo, truck, soldiers, bullets, effects, player, props, grass, audio };
  window.__fl = {
    THREE, scene, camera, renderer, wind, colliders, ...state, ready: true,
    get time() { return time; },
    start() { started = true; title.classList.add('hidden'); },
    step(seconds) { for (let i = 0; i < seconds * 60; i++) tick(1 / 60, true); },
  };

  function tick(dt, simOnly = false) {
    if (started) time += dt;
    player.update(dt, time);
    windTex.update(time);
    truck.update(started ? dt : 0, time);
    soldiers.update(started ? dt : 0, time);
    colliders.update();
    bullets.update(dt, time);
    effects.updateFront(dt, time, (p) => audio.farBoom(p.length()));
    effects.update(dt, time, camera, renderer);
    if (simOnly) return;
    props.update(time, wind);

    frontTimer -= dt;
    if (frontTimer < 0 && started) {
      frontTimer = 1.5 + Math.random() * 6;
      audio.farGunfire();
    }
    const air = wind.sample(0, 5, -1, time);
    audio.updateWind(Math.hypot(air.x, air.z), wind.gust(0, -1, time));

    // Shadows follow the eye: the barn up close, the target area through the scope.
    if (player.state === 'scope' || player.state === 'lrf') {
      player.lookPoint(lookPt);
      const d = lookPt.distanceTo(camera.position);
      atmo.focusShadows(lookPt, Math.max(30, d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * 1.6));
    } else {
      atmo.focusShadows(new THREE.Vector3(camera.position.x, 0, camera.position.z - 30), 45);
    }
    cullGrass(grass, camera);

    // Mirage: visible at magnification, drifting with the crosswind near the aim point.
    if (player.state === 'scope') {
      player.lookPoint(lookPt);
      const dist = lookPt.distanceTo(camera.position);
      const from = camera.position.clone().lerp(lookPt, 0.55);
      const cw = wind.averageCrosswind(from, lookPt, time, 10);
      const strength = THREE.MathUtils.clamp((player.mag - 6) / 19, 0, 1) * THREE.MathUtils.clamp(dist / 400, 0, 1) * 2.2;
      // Mirage fades in strong wind and boils straight up in calm air.
      const fadeWind = THREE.MathUtils.clamp(1.25 - Math.abs(cw) / 7, 0.25, 1);
      mirage.uniforms.uStrength.value = strength * fadeWind * renderer.getPixelRatio();
      mirage.uniforms.uFlow.value.set(cw * 0.5, Math.max(0, 1.2 - Math.abs(cw)) * 0.8);
      mirage.uniforms.uTime.value = time;
    } else {
      mirage.uniforms.uStrength.value = 0;
    }

    composer.render();
    player.draw();
    if (DEBUG) drawDebug();
  }

  renderer.setAnimationLoop(() => {
    timer.update();
    tick(Math.min(timer.getDelta(), 0.05));
  });
}

function drawDebug() {
  const fl = window.__fl;
  const p = fl.player;
  const at = (x, z) => {
    const w = fl.wind.sample(x, 3, z, time);
    return `${Math.hypot(w.x, w.z).toFixed(1)} (x ${w.x.toFixed(1)})`;
  };
  const last = fl.bullets.log[fl.bullets.log.length - 1];
  let lastTxt = '';
  if (last) {
    const d = last.point.length();
    lastTxt = `last: ${last.kind} ${last.surface ?? ''} ${last.part ?? ''} @ ${d.toFixed(0)} m  tof ${last.tof.toFixed(2)} s  v ${last.speed.toFixed(0)} m/s`;
  }
  debugEl.textContent = [
    `t ${time.toFixed(1)}  ${p.state}  ${p.mag.toFixed(1)}x  dial ${(p.clicks * SCOPE.milPerClick).toFixed(1)} mil  rounds ${p.rounds}`,
    `wind m/s  barn ${at(0, -1)}  300 ${at(0, -300)}  500 ${at(0, -500)}  700 ${at(-55, -700)}`,
    `truck ${fl.truck.state} ${fl.truck.s.toFixed(0)} m   soldiers up ${fl.soldiers.alive.length}`,
    lastTxt,
  ].join('\n');
}

// Pointer lock gives unlimited mouse look. Some embeds (sandboxed frames) refuse
// it: then the game falls back to plain mouse movement over the canvas.
let lockOK = true;
function tryLock() {
  if (!lockOK) return;
  try {
    const p = canvas.requestPointerLock?.();
    if (p && p.catch) p.catch(() => noLock());
  } catch {
    noLock();
  }
}
function noLock() {
  lockOK = false;
  document.body.classList.add('nolock');
}
document.addEventListener('pointerlockerror', noLock);
const playing = () => started && (document.pointerLockElement === canvas || !lockOK);

title.addEventListener('click', () => {
  if (!player) return;
  audio.init();
  started = true;
  title.classList.add('hidden');
  tryLock();
});
canvas.addEventListener('click', () => {
  if (started && lockOK && document.pointerLockElement !== canvas) tryLock();
});
function pause() {
  title.classList.remove('hidden');
  hint.textContent = 'Paused. Click to continue';
  started = false;
}
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && started) pause();
});
document.addEventListener('mousemove', (e) => {
  if (playing()) player?.onMouseMove(e.movementX, e.movementY);
});
document.addEventListener('mousedown', (e) => {
  if (playing()) player?.onMouseDown(e.button);
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('wheel', (e) => player?.onWheel(e.deltaY), { passive: true });
document.addEventListener('keydown', (e) => {
  if (!lockOK && e.code === 'Escape' && started) return pause();
  if (!e.repeat && playing()) player?.onKeyDown(e.code);
});
document.addEventListener('keyup', (e) => player?.onKeyUp(e.code));

start().catch((e) => {
  console.error(e);
  hint.textContent = `Failed to load: ${e.message}`;
});
