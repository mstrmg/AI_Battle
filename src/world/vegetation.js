import * as THREE from 'three';
import { WIND_GLSL } from './windtex.js';
import { rng, coverageAlpha, noFaceFlip } from './geom.js';
import { ROAD_Z, ROAD_HALF_WIDTH, TRACK, YARD, BARN, FENCE_Z } from './layout.js';
import { PLOUGHED } from './terrain.js';

// Grass tufts, hedges and trees, all swaying with the shared wind field.

function onGround(x, z) {
  if (Math.abs(z - ROAD_Z) < ROAD_HALF_WIDTH + 0.6) return false;
  if (z > TRACK.z1 - 4 && z < TRACK.z0 && Math.abs(x - TRACK.x) < TRACK.halfWidth + 0.8) return false;
  if (x > YARD.x0 - 1 && x < YARD.x1 + 1 && z > YARD.z0 - 1 && z < YARD.z1 + 1) return false;
  if (x > -BARN.width / 2 - 4 && x < BARN.width / 2 + 4 && z > -5 && z < BARN.depth + 4) return false;
  if (x > PLOUGHED.x0 && x < PLOUGHED.x1 && z > PLOUGHED.z0 && z < PLOUGHED.z1) return false;
  if (Math.abs(z - (FENCE_Z + 1.5)) < 0.9) return false;
  return true;
}

export const TREE_SPOTS = [
  [40, -610, 2.6], [-118, -748, 2.2], [-8, -772, 2.4], [-135, -705, 2.0], [205, -310, 2.3],
  [-210, -330, 2.5], [95, -505, 1.9], [-240, -505, 2.2], [260, -720, 2.6],
  // Field trees that frame the view from the loft.
  [-52, -78, 4.2], [74, -122, 3.8], [-118, -205, 3.9], [128, -238, 3.5], [-150, -132, 3.4],
];

// ---------------------------------------------------------------- grass ----

function tuftGeometry(seed, blades = 8) {
  const r = rng(seed);
  const pos = [];
  const col = [];
  const bend = [];
  const nrm = [];
  const idx = [];
  const base = new THREE.Color();
  const tip = new THREE.Color();
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2;
    const rad = Math.sqrt(r()) * 0.3;
    const bx = Math.cos(a) * rad;
    const bz = Math.sin(a) * rad;
    const h = 0.2 + r() * 0.36;
    const w = 0.022 + r() * 0.02;
    const face = r() * Math.PI;
    const fx = Math.cos(face);
    const fz = Math.sin(face);
    const lean = (r() - 0.3) * 0.35;
    const lx = Math.cos(a) * lean;
    const lz = Math.sin(a) * lean;
    const dry = r();
    const isDry = dry > 0.75;
    base.setRGB(0.035, 0.055, 0.012).lerp(new THREE.Color(0.08, 0.07, 0.03), isDry ? 0.8 : 0);
    tip.setRGB(0.1, 0.16, 0.03).lerp(new THREE.Color(0.17, 0.21, 0.05), r());
    if (isDry) tip.setRGB(0.26, 0.22, 0.1).lerp(new THREE.Color(0.34, 0.29, 0.15), r());
    const start = pos.length / 3;
    const segs = [0, 0.35, 0.7, 1];
    segs.forEach((t, i) => {
      const cx = bx + lx * t * t * h;
      const cz = bz + lz * t * t * h;
      const y = t * h;
      const ww = w * (1 - t * 0.85);
      if (i < segs.length - 1) {
        pos.push(cx - fx * ww, y, cz - fz * ww, cx + fx * ww, y, cz + fz * ww);
        for (let k = 0; k < 2; k++) {
          const c = base.clone().lerp(tip, t);
          col.push(c.r, c.g, c.b);
          bend.push(t * t * h);
          nrm.push(0, 1, 0);
        }
      } else {
        pos.push(cx, y, cz);
        const c = tip;
        col.push(c.r, c.g, c.b);
        bend.push(t * t * h);
        nrm.push(0, 1, 0);
      }
    });
    // two quads + tip triangle
    idx.push(start, start + 1, start + 3, start, start + 3, start + 2);
    idx.push(start + 2, start + 3, start + 5, start + 2, start + 5, start + 4);
    idx.push(start + 4, start + 5, start + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('bend', new THREE.Float32BufferAttribute(bend, 1));
  g.setIndex(idx);
  return g;
}

function swayMaterial(material, windUniforms, { amount = 1, flutter = 1, useBendAttr = false, heightRef = 1 }) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_GLSL}\n${useBendAttr ? 'attribute float bend;' : ''}`)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
{
  #ifdef USE_INSTANCING
    mat4 im = instanceMatrix;
  #else
    mat4 im = mat4(1.0);
  #endif
  vec3 ip = (modelMatrix * im * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 w = windAt(ip.xz);
  float sp = length(w.xy);
  float k = ${useBendAttr ? 'bend' : `max(position.y, 0.0) / ${heightRef.toFixed(2)}`};
  // Steady lean grows with wind pressure; flutter rides on top.
  float lean = (0.10 * sp + 0.012 * sp * sp) * ${amount.toFixed(3)};
  float ph = uTime * (1.6 + sp * 0.35) + ip.x * 0.37 + ip.z * 0.29;
  float flut = (0.25 + 0.08 * sp) * ${flutter.toFixed(3)} * (sin(ph) * 0.6 + sin(ph * 2.3 + 1.7) * 0.4) * w.z;
  vec2 dir = sp > 0.001 ? w.xy / sp : vec2(1.0, 0.0);
  vec2 disp = dir * (lean * (0.7 + 0.3 * w.z) + flut * 0.12) * k;
  vec3 lw = transpose(mat3(modelMatrix * im)) * vec3(disp.x, 0.0, disp.y);
  float s2 = dot((modelMatrix * im)[0].xyz, (modelMatrix * im)[0].xyz);
  lw /= max(s2, 1e-4);
  transformed += lw;
  transformed.y -= length(lw.xz) * 0.35 * k;
}
`,
      );
  };
  material.customProgramCacheKey = () => `sway-${amount}-${flutter}-${useBendAttr}-${heightRef}`;
  return material;
}

export function createGrass(windUniforms, densityScale = 1) {
  const group = new THREE.Group();
  group.name = 'grass';
  const geos = [tuftGeometry(1, 12), tuftGeometry(2, 14), tuftGeometry(3, 10), tuftGeometry(4, 13)];
  const mat = swayMaterial(
    new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }),
    windUniforms,
    { amount: 1, flutter: 1, useBendAttr: true },
  );

  // Areas worth dense grass: the foreground and around each target area.
  const areas = [
    { x0: -60, x1: 60, z0: -90, z1: -4, density: 3.2 },
    { x0: -110, x1: 110, z0: -150, z1: -90, density: 1.3 },
    { x0: -140, x1: 170, z0: -330, z1: -270, density: 1.5 },
    { x0: -170, x1: 170, z0: -525, z1: -475, density: 1.4 },
    { x0: -140, x1: 20, z0: -775, z1: -655, density: 1.0 },
    { x0: -40, x1: 120, z0: -640, z1: -580, density: 0.8 },
    { x0: -200, x1: 200, z0: -270, z1: -110, density: 0.25 },
    { x0: -200, x1: 200, z0: -470, z1: -330, density: 0.22 },
    { x0: -200, x1: 200, z0: -655, z1: -530, density: 0.22 },
  ];
  const CH = 40;
  const r = rng(99);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const chunks = [];
  for (const a of areas) {
    for (let cx = a.x0; cx < a.x1; cx += CH) {
      for (let cz = a.z0; cz < a.z1; cz += CH) {
        const w = Math.min(CH, a.x1 - cx);
        const d = Math.min(CH, a.z1 - cz);
        const count = Math.floor(w * d * a.density * densityScale);
        const perGeo = geos.map(() => []);
        for (let i = 0; i < count; i++) {
          // Clumpy distribution: reject by a cheap noise.
          const x = cx + r() * w;
          const z = cz + r() * d;
          if (!onGround(x, z)) continue;
          const clump = Math.sin(x * 0.21) * Math.sin(z * 0.17) + Math.sin(x * 0.05 + z * 0.07);
          if (clump < -0.6 && r() < 0.7) continue;
          q.setFromAxisAngle(up, r() * Math.PI * 2);
          const sc = 0.75 + r() * 0.45 + (clump > 0.8 ? 0.15 : 0);
          s.set(sc, sc * (0.75 + r() * 0.4), sc);
          p.set(x, 0, z);
          m4.compose(p, q, s);
          perGeo[Math.floor(r() * geos.length)].push(m4.clone());
        }
        perGeo.forEach((list, gi) => {
          if (!list.length) return;
          const im = new THREE.InstancedMesh(geos[gi], mat, list.length);
          list.forEach((mm, k) => im.setMatrixAt(k, mm));
          im.receiveShadow = true;
          im.castShadow = false;
          im.computeBoundingSphere();
          im.userData.center = new THREE.Vector3(cx + w / 2, 0, cz + d / 2);
          im.userData.radius = Math.hypot(w, d) / 2;
          chunks.push(im);
          group.add(im);
        });
      }
    }
  }
  group.userData.chunks = chunks;
  return group;
}

/** Hide grass chunks too small on screen to matter (big win in the naked-eye view). */
export function cullGrass(group, camera) {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  for (const c of group.userData.chunks) {
    const dist = c.userData.center.distanceTo(camera.position);
    c.visible = 0.6 / (Math.max(dist, 1) * t) > 0.004;
  }
}

// ------------------------------------------------------- hedges & shrubs ----

function meshesOf(gltf) {
  const out = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (o.isMesh) {
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      // Recentre each variant on its own base.
      g.computeBoundingBox();
      const bb = g.boundingBox;
      g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
      g.computeBoundingBox();
      out.push({ geometry: g, material: o.material, size: bb.getSize(new THREE.Vector3()), name: o.name });
    }
  });
  return out;
}

export function createHedgesAndTrees(assets, windUniforms) {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const r = rng(5);

  // Shrubs for hedgerows.
  const shrubVariants = [
    ...meshesOf(assets.models.shrub_02),
    ...meshesOf(assets.models.shrub_04),
  ];
  for (const v of shrubVariants) {
    v.material = v.material.clone();
    v.material.alphaTest = 0.45;
    v.material.transparent = false;
    v.material.side = THREE.DoubleSide;
    swayMaterial(v.material, windUniforms, { amount: 0.25, flutter: 0.6, heightRef: Math.max(1, v.size.y) });
    coverageAlpha(v.material);
  }
  const placements = shrubVariants.map(() => []);
  const blobs = [];
  const hedge = (x0, z0, x1, z1, spacing, gaps = [], height = 1.5) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    // Dense core of the hedge: overlapping foliage masses.
    for (let d = 0; d < len; d += 1.3 + r() * 0.6) {
      if (gaps.some(([g0, g1]) => d > g0 - 1 && d < g1 + 1)) continue;
      const f = d / len;
      blobs.push({
        x: x0 + (x1 - x0) * f + (r() - 0.5) * 0.6,
        z: z0 + (z1 - z0) * f + (r() - 0.5) * 0.6,
        h: height * (0.75 + r() * 0.5),
        w: 1.1 + r() * 0.6,
        ry: r() * Math.PI * 2,
        v: Math.floor(r() * 3),
      });
    }
    for (let d = 0; d < len; d += spacing * 3.5 * (0.6 + r() * 0.8)) {
      const f = d / len;
      const x = x0 + (x1 - x0) * f + (r() - 0.5) * 1.2;
      const z = z0 + (z1 - z0) * f + (r() - 0.5) * 1.2;
      if (gaps.some(([g0, g1]) => d > g0 && d < g1)) continue;
      const vi = Math.floor(r() * shrubVariants.length);
      const target = height * (0.9 + r() * 0.6); // metres tall
      const sc = target / Math.max(0.3, shrubVariants[vi].size.y);
      placements[vi].push({ x, z, s: Math.min(sc, 4), ry: r() * Math.PI * 2 });
    }
  };
  // Cut farm hedges, low enough to see the 300 m line over from the loft.
  hedge(-160, -150, 110, -152, 3.2, [[130, 142]], 1.35);
  hedge(150, -60, 158, -480, 3.4, [[150, 160]], 2.2);
  hedge(-175, -30, -190, -540, 3.6, [[260, 270]], 2.4);
  hedge(-190, -560, -150, -830, 3.6, [], 2.6);
  hedge(-120, -760, 30, -768, 3.0, [], 2.2);
  hedge(170, -540, 320, -545, 3.6, [], 2.2);
  hedge(-420, -260, -200, -262, 3.6, [], 2.4);
  hedge(160, -820, 420, -830, 3.6, [], 2.6);

  // Foliage masses: displaced, vertex-shaded blobs. From the loft hedges are
  // 150 m+ away, where solid masses read far better than sparse leaf cards.
  const blobGeos = [11, 23, 37].map((seed) => {
    const g = new THREE.IcosahedronGeometry(1, 3);
    const pos = g.attributes.position;
    const col = [];
    const rr = rng(seed);
    const ph = [rr() * 10, rr() * 10, rr() * 10];
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = Math.sin(v.x * 3.1 + ph[0]) * Math.sin(v.y * 2.7 + ph[1]) * Math.sin(v.z * 3.3 + ph[2]);
      const n2 = Math.sin(v.x * 9.0 + v.z * 7.0 + ph[1]) * Math.sin(v.y * 8.0 - ph[2]);
      v.multiplyScalar(1 + n * 0.18 + n2 * 0.07);
      v.y = v.y * 0.9 + 0.55;
      if (v.y < 0) v.y *= 0.3;
      pos.setXYZ(i, v.x, v.y, v.z);
      const ao = THREE.MathUtils.clamp(v.y / 1.4, 0.25, 1);
      const tint = 0.85 + rr() * 0.3 + n2 * 0.15;
      col.push(0.04 * ao * tint, 0.06 * ao * tint, 0.02 * ao * tint);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  });
  const blobMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, color: 0xffffff });
  // Leaf-clump detail: procedural bumps, dark gaps between clumps, lit tips.
  blobMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLW;
float hh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hh(i), hh(i+vec3(1,0,0)), f.x), mix(hh(i+vec3(0,1,0)), hh(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hh(i+vec3(0,0,1)), hh(i+vec3(1,0,1)), f.x), mix(hh(i+vec3(0,1,1)), hh(i+vec3(1,1,1)), f.x), f.y), f.z); }
float leaf(vec3 p){ return vn3(p*5.0)*0.55 + vn3(p*13.0)*0.3 + vn3(p*31.0)*0.15; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float lf = leaf(vLW);
  diffuseColor.rgb *= mix(0.35, 1.35, smoothstep(0.25, 0.75, lf));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.25, 1.1, 0.7), smoothstep(0.55, 0.9, vn3(vLW*1.3)));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    float e = 0.04;
    vec3 gw = vec3(leaf(vLW + vec3(e,0,0)) - lf, leaf(vLW + vec3(0,e,0)) - lf, leaf(vLW + vec3(0,0,e)) - lf) / e;
    vec3 gv = (viewMatrix * vec4(gw, 0.0)).xyz;
    normal = normalize(normal - gv * 0.12);
  }`);
  };
  // Leaf cards over the core: twig-with-leaves cut-outs from the tree's atlas,
  // with radial normals so each mass shades like a soft canopy.
  let leafTex = null;
  assets.models.tree_small_02.scene.traverse((o) => {
    if (o.isMesh && /leaves/i.test(o.material.name) && o.material.map) leafTex = o.material.map;
  });
  const cardGeo = (() => {
    const rr = rng(808);
    const P = [], N = [], U = [], I = [];
    const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3();
    for (let k = 0; k < 90; k++) {
      n.set(rr() * 2 - 1, rr() * 1.6 - 0.45, rr() * 2 - 1).normalize();
      const rad = 0.75 + rr() * 0.3;
      const c = n.clone().multiplyScalar(rad);
      c.y = c.y * 0.9 + 0.55;
      a.set(rr() - 0.5, rr() - 0.5, rr() - 0.5).normalize();
      b.crossVectors(a, n).normalize();
      a.crossVectors(n, b).normalize();
      const sz = 0.42 + rr() * 0.25;
      const base = P.length / 3;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        v.copy(c).addScaledVector(a, sx * sz).addScaledVector(b, sy * sz);
        P.push(v.x, v.y, v.z);
        const nn = v.clone().sub(new THREE.Vector3(0, 0.55, 0)).normalize().lerp(n, 0.5).normalize();
        N.push(nn.x, nn.y, nn.z);
        U.push((sx + 1) / 2 * 0.6, (sy + 1) / 2 * 0.62);
      });
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(I);
    return g;
  })();
  const cardMat = new THREE.MeshStandardMaterial({
    map: leafTex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.85, metalness: 0, color: 0x9aa070,
  });
  swayMaterial(cardMat, windUniforms, { amount: 0.12, flutter: 0.8, heightRef: 1.5 });
  coverageAlpha(cardMat, 0.3);
  noFaceFlip(cardMat);
  {
    const im = new THREE.InstancedMesh(cardGeo, cardMat, blobs.length);
    const mm = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    blobs.forEach((b, k) => {
      qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.ry + 1.3);
      mm.compose(new THREE.Vector3(b.x, 0, b.z), qq, new THREE.Vector3(b.w * 1.05, b.h / 1.35, b.w * 0.9));
      im.setMatrixAt(k, mm);
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  }
  blobGeos.forEach((g, vi) => {
    const list = blobs.filter((b) => b.v === vi);
    if (!list.length) return;
    const im = new THREE.InstancedMesh(g, blobMat, list.length);
    const mm = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    list.forEach((b, k) => {
      qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.ry);
      mm.compose(new THREE.Vector3(b.x, 0, b.z), qq, new THREE.Vector3(b.w * 0.85, b.h / 1.6, b.w * 0.7));
      im.setMatrixAt(k, mm);
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  placements.forEach((list, vi) => {
    if (!list.length) return;
    const v = shrubVariants[vi];
    const im = new THREE.InstancedMesh(v.geometry, v.material, list.length);
    list.forEach((pl, k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pl.ry);
      m4.compose(new THREE.Vector3(pl.x, 0, pl.z), q, new THREE.Vector3(pl.s, pl.s * (0.8 + r() * 0.4), pl.s));
      im.setMatrixAt(k, m4);
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // Full trees: a handful of real meshes where the player will look closely.
  const treeParts = meshesOf(assets.models.tree_small_02);
  for (const p of treeParts) {
    p.material = p.material.clone();
    if (p.material.alphaMode === 'BLEND' || p.material.transparent || /leaves/i.test(p.material.name)) {
      p.material.transparent = false;
      p.material.alphaTest = 0.5;
      p.material.side = THREE.DoubleSide;
      swayMaterial(p.material, windUniforms, { amount: 0.06, flutter: 0.5, heightRef: 4.5 });
      coverageAlpha(p.material);
    }
  }
  // Keep the tree's parts in their original relative placement.
  const treeTemplate = assets.models.tree_small_02.scene;
  const treeSpots = TREE_SPOTS;
  const treeMats = new Map(treeParts.map((p) => [p.name, p.material]));
  for (const [x, z, s] of treeSpots) {
    const t = treeTemplate.clone(true);
    t.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const m = treeMats.get(o.name);
        if (m) o.material = m;
      }
    });
    t.position.set(x, 0, z);
    t.rotation.y = r() * Math.PI * 2;
    t.scale.setScalar(s);
    group.add(t);
  }

  return group;
}

// ------------------------------------------------------ distant tree lines ----

/** Render the tree once into a texture and use it as a camera-facing impostor. */
export function createTreeImpostors(renderer, scene, assets, windUniforms) {
  const size = 512;
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4, type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const tmpScene = new THREE.Scene();
  tmpScene.environment = scene.environment;
  tmpScene.environmentIntensity = 0.8;
  const light = new THREE.DirectionalLight(0xffe2bd, 2.6);
  light.position.set(3, 4, 6);
  tmpScene.add(light);
  tmpScene.add(new THREE.HemisphereLight(0x9fb3c8, 0x4a4630, 0.5));
  const tree = assets.models.tree_small_02.scene.clone(true);
  tree.traverse((o) => {
    if (o.isMesh) {
      o.material = o.material.clone();
      o.material.alphaTest = 0.3;
      o.material.transparent = false;
      o.material.side = THREE.DoubleSide;
    }
  });
  const bb = new THREE.Box3().setFromObject(tree);
  const sz = bb.getSize(new THREE.Vector3());
  const ctr = bb.getCenter(new THREE.Vector3());
  tree.position.sub(ctr);
  tmpScene.add(tree);
  const half = Math.max(sz.x, sz.y, sz.z) / 2 * 1.02;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 100);
  cam.position.set(0, 0, 30);
  cam.lookAt(0, 0, 0);
  const prevTarget = renderer.getRenderTarget();
  const prevClear = renderer.getClearAlpha();
  const prevTone = renderer.toneMapping;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(tmpScene, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearAlpha(prevClear);
  renderer.toneMapping = prevTone;

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshBasicMaterial({ map: rt.texture, alphaTest: 0.5, side: THREE.DoubleSide, color: 0xb8b8b0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
vec3 w = windAt(ip.xz);
float k = max(position.y, 0.0);
transformed.x += (w.x * 0.012 + sin(uTime*1.3 + ip.x)*0.004) * k * k;
`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
// Cylindrical billboard: face the camera around the vertical axis.
vec3 toCam = cameraPosition - ip;
toCam.y = 0.0;
toCam = normalize(toCam);
vec3 right = vec3(toCam.z, 0.0, -toCam.x);
float sx = length(instanceMatrix[0].xyz);
float sy = length(instanceMatrix[1].xyz);
vec3 wpos = ip + right * transformed.x * sx + vec3(0.0, transformed.y * sy, 0.0);
vec4 mvPosition = viewMatrix * vec4(wpos, 1.0);
gl_Position = projectionMatrix * mvPosition;
`,
      );
  };

  coverageAlpha(mat, 0.35);

  const r = rng(77);
  const spots = [];
  const line = (x0, z0, x1, z1, step, jitter) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    for (let d = 0; d < len; d += step * (0.5 + r())) {
      if (r() < 0.12) d += step * 3; // gaps
      const f = d / len;
      spots.push([x0 + (x1 - x0) * f + (r() - 0.5) * jitter, z0 + (z1 - z0) * f + (r() - 0.5) * jitter, 8 + r() * 9]);
    }
  };
  line(-1400, -950, 900, -960, 7, 14);
  line(-1600, -1180, 1500, -1210, 6, 30);
  line(-2500, -1500, 2500, -1560, 6, 60);
  line(-3500, -2100, 3500, -2200, 9, 120);
  line(-450, -280, -470, -900, 9, 10);
  line(430, -250, 450, -940, 9, 10);
  line(-900, 120, -880, -700, 10, 20);
  line(900, 100, 920, -700, 10, 20);
  const im = new THREE.InstancedMesh(geo, mat, spots.length);
  const m4 = new THREE.Matrix4();
  spots.forEach(([x, z, h], i) => {
    m4.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(h * (0.8 + r() * 0.5), h, 1));
    im.setMatrixAt(i, m4);
  });
  im.frustumCulled = false;
  im.castShadow = false;
  im.receiveShadow = false;
  return im;
}

// ---------------------------------------------------------- far ridges ----

export function createRidges() {
  const group = new THREE.Group();
  const r = rng(11);
  const mk = (z, height, color, seed) => {
    const N = 200;
    const W = 16000;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= N; i++) {
      const x = -W / 2 + (i / N) * W;
      const h =
        height *
        (0.45 + 0.3 * Math.sin(x * 0.0011 + seed) + 0.18 * Math.sin(x * 0.0037 + seed * 2) + 0.07 * Math.sin(x * 0.013 + seed * 3));
      pos.push(x, -5, z, x, Math.max(2, h), z + (r() - 0.5) * 40);
    }
    for (let i = 0; i < N; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
    m.frustumCulled = false;
    group.add(m);
  };
  mk(-4200, 90, 0x4a5240, 1);
  mk(-5600, 160, 0x56606a, 4);
  return group;
}
