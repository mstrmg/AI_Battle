import * as THREE from 'three';

/**
 * Box-project world-scaled UVs (1 UV unit = 1 m) onto any geometry, in the
 * geometry's local space. Converts indexed geometry to non-indexed so each
 * triangle can pick its own projection axis.
 */
export function boxUV(geometry, { offset = [0, 0, 0], rotate90 = false } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k) + offset[0];
      const y = pos.getY(i + k) + offset[1];
      const z = pos.getZ(i + k) + offset[2];
      let u;
      let v;
      if (ax >= ay && ax >= az) { u = z * Math.sign(n.x); v = y; }
      else if (ay >= ax && ay >= az) { u = x; v = z * Math.sign(n.y); }
      else { u = -x * Math.sign(n.z); v = y; }
      if (rotate90) [u, v] = [v, u];
      uv[(i + k) * 2] = u;
      uv[(i + k) * 2 + 1] = v;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

export function box(w, h, d, opts) {
  return boxUV(new THREE.BoxGeometry(w, h, d), opts);
}

export function mesh(geometry, material, { cast = true, receive = true, name } = {}) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Clone a loaded glTF scene and enable shadows on its meshes. */
export function instanceModel(gltf, { cast = true, receive = true, scale = 1 } = {}) {
  const o = gltf.scene.clone(true);
  o.traverse((m) => {
    if (m.isMesh) {
      m.castShadow = cast;
      m.receiveShadow = receive;
    }
  });
  o.scale.setScalar(scale);
  return o;
}

/**
 * Re-colour a textured material: desaturate its base map and multiply by `tint`
 * (linear RGB array). Used to turn stock props (e.g. blue oil drums) into
 * believable military olive without re-authoring textures.
 */
export function retint(material, tint, key) {
  material.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      {
        float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l), 0.85) * vec3(${tint.map((v) => v.toFixed(3)).join(',')});
      }`,
    );
  };
  material.customProgramCacheKey = () => 'retint-' + key;
  material.needsUpdate = true;
}

/**
 * Keep alpha-tested foliage from thinning out with distance. Mipmapping averages
 * leaf alpha towards zero, so distant leaves fail the alpha test and trees go
 * bald. Scale alpha up with the mip level being sampled (Golus' technique).
 * Chains onto any existing onBeforeCompile.
 */
export function coverageAlpha(material, strength = 0.28) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (sh, r) => {
    prev?.call(material, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `#if defined( USE_MAP ) && defined( USE_ALPHATEST )
      {
        vec2 tuv = vMapUv * vec2(textureSize(map, 0));
        vec2 ddx = dFdx(tuv), ddy = dFdy(tuv);
        float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
        diffuseColor.a *= 1.0 + lod * ${strength.toFixed(3)};
      }
      #endif
      #include <alphatest_fragment>`,
    );
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '-cov' + strength;
  material.needsUpdate = true;
  return material;
}

/** Foliage cards: keep the authored (radial) normal on back faces too. */
export function noFaceFlip(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (sh, r) => {
    prev?.call(material, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n  normal = normalize(vNormal);',
    );
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '-noflip';
  return material;
}
