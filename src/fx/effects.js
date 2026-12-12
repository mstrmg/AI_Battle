import * as THREE from 'three';
import { FRONT_Z } from '../world/layout.js';

// Particle effects: bullet impacts (dust, wood, metal sparks, concrete, cloth),
// and the smoke over the distant fighting. Dust drifts with the real wind field,
// so a miss also tells you something about the wind where it landed.

const MAX = 6000;

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
attribute vec4 aColor;
varying vec4 vColor;
varying float vFog;
uniform float uScale;
uniform float uFogDensity;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, aSize * uScale / -mv.z);
  vColor = aColor;
  float d = -mv.z;
  vFog = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  #include <logdepthbuf_vertex>
}
`;
const FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec4 vColor;
varying float vFog;
uniform vec3 uFogColor;
void main() {
  #include <logdepthbuf_fragment>
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = dot(c, c);
  if (r > 1.0) discard;
  float soft = vColor.a < 0.0 ? 1.0 : smoothstep(1.0, 0.15, r);
  float a = abs(vColor.a) * soft;
  vec3 col = mix(vColor.rgb, uFogColor, vFog);
  gl_FragColor = vec4(col, a);
}
`;

export class Effects {
  constructor(scene, wind) {
    this.wind = wind;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 3);
    this.size = new Float32Array(MAX);
    this.color = new Float32Array(MAX * 4);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uScale: { value: 800 },
        uFogDensity: { value: scene.fog ? scene.fog.density : 0 },
        uFogColor: { value: scene.fog ? scene.fog.color : new THREE.Color() },
      },
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.parts = [];
    this.smokeTimer = 0;
    this.flashes = [];
  }

  /** Spawn one particle. */
  add(p) {
    if (this.parts.length >= MAX) this.parts.shift();
    this.parts.push(p);
  }

  impact(point, surface, incoming) {
    const P = point.clone();
    const back = incoming ? incoming.clone().normalize().multiplyScalar(-1) : new THREE.Vector3(0, 1, 0);
    const R = Math.random;
    const puff = (n, col, s0, s1, life, up, spread, alpha = 0.55) => {
      for (let i = 0; i < n; i++) {
        this.add({
          p: P.clone().add(new THREE.Vector3((R() - 0.5) * 0.2, R() * 0.1, (R() - 0.5) * 0.2)),
          v: new THREE.Vector3((R() - 0.5) * spread, up * (0.4 + R()), (R() - 0.5) * spread).addScaledVector(back, spread * 0.6 * R()),
          col, s0: s0 * (0.7 + R() * 0.6), s1: s1 * (0.7 + R() * 0.6), life: life * (0.7 + R() * 0.6), age: 0,
          alpha, drag: 2.2, grav: -0.25, wind: 1,
        });
      }
    };
    const debris = (n, col, speed, size = 0.05) => {
      for (let i = 0; i < n; i++) {
        this.add({
          p: P.clone(),
          v: new THREE.Vector3((R() - 0.5) * speed, speed * (0.5 + R()), (R() - 0.5) * speed).addScaledVector(back, speed * 0.5 * R()),
          col, s0: size, s1: size, life: 0.9 + R() * 0.6, age: 0, alpha: -1, drag: 0.3, grav: 9.8, wind: 0.05, hard: true,
        });
      }
    };
    switch (surface) {
      case 'ground':
      case 'sandbag':
        puff(26, [0.42, 0.36, 0.27], 0.35, 1.9, 3.4, 2.2, 1.6, 0.62);
        puff(8, [0.3, 0.26, 0.2], 0.25, 0.9, 1.4, 4.5, 0.7, 0.7);
        debris(14, [0.16, 0.13, 0.1], 5);
        break;
      case 'wood':
        puff(12, [0.55, 0.48, 0.38], 0.15, 0.8, 1.6, 1.2, 1.2, 0.5);
        debris(12, [0.6, 0.52, 0.4], 4, 0.04);
        break;
      case 'metal':
        for (let i = 0; i < 14; i++) {
          this.add({
            p: P.clone(), v: new THREE.Vector3((R() - 0.5) * 14, R() * 8, (R() - 0.5) * 14).addScaledVector(back, 6 * R()),
            col: [3.5, 2.4, 1.2], s0: 0.035, s1: 0.02, life: 0.12 + R() * 0.15, age: 0, alpha: -1, drag: 0.5, grav: 9.8, wind: 0,
          });
        }
        puff(8, [0.45, 0.45, 0.43], 0.12, 0.7, 1.2, 1.0, 1.0, 0.4);
        break;
      case 'concrete':
        puff(16, [0.62, 0.6, 0.56], 0.2, 1.1, 2.0, 1.4, 1.4, 0.55);
        debris(10, [0.5, 0.5, 0.48], 5, 0.04);
        break;
      case 'flesh':
        puff(6, [0.22, 0.07, 0.05], 0.08, 0.45, 0.5, 0.6, 0.9, 0.55);
        break;
      case 'rubber':
        puff(6, [0.2, 0.2, 0.2], 0.1, 0.5, 0.8, 0.8, 0.9, 0.4);
        break;
      default:
        puff(10, [0.45, 0.42, 0.36], 0.2, 0.9, 1.5, 1.2, 1.0, 0.5);
    }
  }

  /** The fighting far off: smoke columns and the odd flash. */
  updateFront(dt, time, onFlash) {
    this.smokeTimer -= dt;
    const R = Math.random;
    const sources = [[-900, FRONT_Z - 200], [-350, FRONT_Z], [420, FRONT_Z - 120], [1100, FRONT_Z - 350]];
    if (this.smokeTimer <= 0) {
      this.smokeTimer = 0.18;
      for (const [x, z] of sources) {
        this.add({
          p: new THREE.Vector3(x + (R() - 0.5) * 12, 2, z + (R() - 0.5) * 12),
          v: new THREE.Vector3(0, 3.5 + R() * 2, 0),
          col: [0.33, 0.33, 0.32], s0: 14, s1: 70, life: 40 + R() * 20, age: 0, alpha: 0.32, drag: 0.08, grav: -0.02, wind: 0.85,
        });
      }
    }
    if (R() < dt * 0.25) {
      const [x, z] = sources[Math.floor(R() * sources.length)];
      const p = new THREE.Vector3(x + (R() - 0.5) * 300, 3, z + (R() - 0.5) * 200);
      this.add({ p, v: new THREE.Vector3(), col: [6, 4.2, 2.2], s0: 18, s1: 30, life: 0.12, age: 0, alpha: -1, drag: 0, grav: 0, wind: 0 });
      for (let i = 0; i < 6; i++) {
        this.add({
          p: p.clone(), v: new THREE.Vector3((R() - 0.5) * 6, 6 + R() * 6, (R() - 0.5) * 6),
          col: [0.25, 0.23, 0.21], s0: 10, s1: 45, life: 25, age: 0, alpha: 0.4, drag: 0.15, grav: -0.05, wind: 0.85,
        });
      }
      onFlash?.(p);
    }
  }

  update(dt, time, camera, renderer) {
    const h = renderer.domElement.height;
    this.mat.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const keep = [];
    let n = 0;
    for (const q of this.parts) {
      q.age += dt;
      if (q.age >= q.life) continue;
      if (q.wind) {
        const w = this.wind.sample(q.p.x, Math.max(q.p.y, 0.5), q.p.z, time);
        q.v.x += (w.x * q.wind - q.v.x) * Math.min(1, q.drag * dt);
        q.v.z += (w.z * q.wind - q.v.z) * Math.min(1, q.drag * dt);
        q.v.y -= q.v.y * Math.min(1, q.drag * 0.5 * dt);
      } else {
        q.v.multiplyScalar(1 - Math.min(1, q.drag * dt));
      }
      q.v.y -= q.grav * dt;
      q.p.addScaledVector(q.v, dt);
      if (q.p.y < 0.02) {
        q.p.y = 0.02;
        if (q.hard) { q.v.set(0, 0, 0); q.age = Math.max(q.age, q.life - 0.2); }
      }
      keep.push(q);
      const f = q.age / q.life;
      this.pos[n * 3] = q.p.x;
      this.pos[n * 3 + 1] = q.p.y;
      this.pos[n * 3 + 2] = q.p.z;
      this.size[n] = q.s0 + (q.s1 - q.s0) * Math.sqrt(f);
      this.color[n * 4] = q.col[0];
      this.color[n * 4 + 1] = q.col[1];
      this.color[n * 4 + 2] = q.col[2];
      const fade = q.alpha < 0 ? -(1 - f) : q.alpha * (1 - f) * Math.min(1, q.age * 8);
      this.color[n * 4 + 3] = fade;
      n++;
    }
    this.parts = keep;
    this.geo.setDrawRange(0, n);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }
}
