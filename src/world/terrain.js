import * as THREE from 'three';
import { ROAD_Z, ROAD_HALF_WIDTH, TRACK, YARD, BARN, FENCE_Z } from './layout.js';

// The ground: one large plane whose PBR material blends several Poly Haven
// texture sets by masks computed from world position (road, track, yard,
// barnyard dirt, a ploughed field, dry patches). Anti-tiling by mixing two scales
// and a macro colour variation.

export const PLOUGHED = { x0: 70, x1: 330, z0: -265, z1: -120 };

export function createGround(assets) {
  const T = assets.textures;
  const uniforms = {
    gD: { value: T.leafy_grass.map }, gN: { value: T.leafy_grass.normalMap }, gA: { value: T.leafy_grass.arm },
    sD: { value: T.sparse_grass.map },
    wD: { value: T.withered_grass.map }, wN: { value: T.withered_grass.normalMap },
    rD: { value: T.gravel_road.map }, rN: { value: T.gravel_road.normalMap }, rA: { value: T.gravel_road.arm },
    dD: { value: T.brown_mud_dry.map }, dN: { value: T.brown_mud_dry.normalMap },
    fD: { value: T.farm_soil.map }, fN: { value: T.farm_soil.normalMap },
  };

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  mat.name = 'ground';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    const decl = /* glsl */ `
varying vec3 vGW;
uniform sampler2D gD, gN, gA, sD, wD, wN, rD, rN, rA, dD, dN, fD, fN;
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),u.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }
// Two-scale sampling breaks up visible tiling.
vec4 tri(sampler2D t, vec2 uv){ vec4 a = texture2D(t, uv); vec4 b = texture2D(t, uv*0.263 + vec2(0.37,0.11)); return mix(a, b, 0.35); }
vec3 nrm(sampler2D t, vec2 uv){ return texture2D(t, uv).xyz*2.0-1.0; }
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + decl)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
  vec2 wp = vGW.xz;
  vec2 uvG = vec2(wp.x, -wp.y) / 2.6;
  vec2 uvR = vec2(wp.x, -wp.y) / 3.0;
  vec2 uvD = vec2(wp.x, -wp.y) / 4.0;
  float dist = length(vGW - cameraPosition);
  float edgeN = fbm(wp*0.35);
  // Road along X, the track to the yard, the yard, and dirt around the barn.
  float road = 1.0 - smoothstep(${ROAD_HALF_WIDTH.toFixed(2)} - 0.8, ${ROAD_HALF_WIDTH.toFixed(2)} + 0.6, abs(wp.y - (${ROAD_Z.toFixed(1)})) + (edgeN-0.5)*1.4);
  float trackIn = step(${TRACK.z1.toFixed(1)} - 4.0, wp.y) * step(wp.y, ${TRACK.z0.toFixed(1)});
  float track = trackIn * (1.0 - smoothstep(${TRACK.halfWidth.toFixed(2)} - 0.6, ${TRACK.halfWidth.toFixed(2)} + 0.8, abs(wp.x - (${TRACK.x.toFixed(1)}) + sin(wp.y*0.02)*2.0) + (edgeN-0.5)*1.2));
  vec2 yc = vec2(${((YARD.x0 + YARD.x1) / 2).toFixed(1)}, ${((YARD.z0 + YARD.z1) / 2).toFixed(1)});
  vec2 yh = vec2(${((YARD.x1 - YARD.x0) / 2).toFixed(1)}, ${((YARD.z1 - YARD.z0) / 2).toFixed(1)});
  vec2 yd = abs(wp - yc) - yh;
  float yard = 1.0 - smoothstep(-2.0, 3.0, max(yd.x, yd.y) + (edgeN-0.5)*5.0);
  vec2 bd = abs(wp - vec2(0.0, ${(BARN.depth / 2).toFixed(1)})) - vec2(${(BARN.width / 2 + 3).toFixed(1)}, ${(BARN.depth / 2 + 4).toFixed(1)});
  float barnyard = 1.0 - smoothstep(-3.0, 4.0, max(bd.x, bd.y) + (edgeN-0.5)*6.0);
  // Worn path along the fence line at 300 m.
  float fencePath = (1.0 - smoothstep(0.6, 1.8, abs(wp.y - (${(FENCE_Z + 1.5).toFixed(1)})) + (edgeN-0.5)*1.5)) * 0.6;
  vec2 pc = vec2(${((PLOUGHED.x0 + PLOUGHED.x1) / 2).toFixed(1)}, ${((PLOUGHED.z0 + PLOUGHED.z1) / 2).toFixed(1)});
  vec2 ph = vec2(${((PLOUGHED.x1 - PLOUGHED.x0) / 2).toFixed(1)}, ${((PLOUGHED.z1 - PLOUGHED.z0) / 2).toFixed(1)});
  vec2 pd = abs(wp - pc) - ph;
  float plough = 1.0 - smoothstep(-1.0, 1.5, max(pd.x, pd.y) + (edgeN-0.5)*2.0);
  float dry = smoothstep(0.5, 0.75, fbm(wp*0.006 + 3.1)) * 0.7;
  float lush = smoothstep(0.45, 0.7, fbm(wp*0.011 + 7.3));
  float dirt = clamp(max(max(track, yard), max(barnyard, fencePath)), 0.0, 1.0);

  vec4 g = tri(gD, uvG);
  vec4 w = tri(wD, uvG*0.9);
  vec4 r = tri(rD, uvR);
  vec4 d = tri(dD, uvD);
  vec4 f = tri(fD, vec2(uvD.x*0.8, uvD.y*1.6));
  vec4 sg = tri(sD, uvG*1.1);
  // The photo-scanned sets are leaf-litter brown on average: keep their detail
  // (luminance) but colour the field as a green meadow with brown flecks.
  float gl = dot(mix(g.rgb, sg.rgb*3.0, lush*0.6), vec3(0.3, 0.59, 0.11)) / 0.25;
  vec3 meadow = mix(vec3(0.058, 0.088, 0.022), vec3(0.07, 0.092, 0.03), fbm(wp*0.03 + 1.7)) * gl;
  vec3 grass = mix(meadow, g.rgb*0.3, 0.22);
  grass = mix(grass, w.rgb*vec3(0.36,0.31,0.22), dry*0.75);
  // Macro variation: lusher and drier swathes, darker damp hollows.
  float macro = fbm(wp*0.0021);
  grass *= mix(vec3(0.82,0.9,0.75), vec3(1.12,1.04,0.86), macro);
  grass *= 0.88 + 0.24*fbm(wp*0.05);
  vec3 alb = grass;
  alb = mix(alb, f.rgb*vec3(0.95,0.9,0.85), plough);
  alb = mix(alb, d.rgb, dirt);
  alb = mix(alb, r.rgb*vec3(0.95,0.93,0.9), road);
  diffuseColor.rgb *= alb;
  float gRough = texture2D(gA, uvG).g;
  float rRough = texture2D(rA, uvR).g;
  float gAO = texture2D(gA, uvG).r;
  float rAO = texture2D(rA, uvR).r;
  float blendRough = mix(mix(gRough, 0.95, max(dirt, plough)), rRough, road);
  float blendAO = mix(mix(gAO, 1.0, max(dirt, plough)), rAO, road);
  vec3 tn = mix(nrm(gN, uvG), nrm(wN, uvG*0.9), dry);
  tn = mix(tn, nrm(fN, vec2(uvD.x*0.8, uvD.y*1.6)), plough);
  tn = mix(tn, nrm(dN, uvD), dirt);
  tn = mix(tn, nrm(rN, uvR), road);
  float nStrength = mix(1.0, 0.25, smoothstep(60.0, 600.0, dist));
  tn.xy *= nStrength;
`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * blendRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
  vec3 wn = normalize(vec3(tn.x, tn.z, -tn.y));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
`,
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `
  reflectedLight.indirectDiffuse *= blendAO;
  reflectedLight.indirectSpecular *= blendAO;
`,
      );
  };

  const geo = new THREE.PlaneGeometry(9000, 9000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.z = -1500;
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  return mesh;
}
