import * as THREE from 'three';

// GPU copy of the wind field so grass, shrubs and trees sway with exactly the
// wind the bullets fly through. RG = air velocity (x, z) at ~1 m, B = gust factor.

export const WIND_AREA = { x0: -1000, x1: 1000, z0: -1700, z1: 100 };
const N = 128;

export class WindTexture {
  constructor(wind) {
    this.wind = wind;
    this.data = new Float32Array(N * N * 4);
    this.texture = new THREE.DataTexture(this.data, N, N, THREE.RGBAFormat, THREE.FloatType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.row = 0;
    this.uniforms = {
      uWindTex: { value: this.texture },
      uWindArea: { value: new THREE.Vector4(WIND_AREA.x0, WIND_AREA.z0, WIND_AREA.x1 - WIND_AREA.x0, WIND_AREA.z1 - WIND_AREA.z0) },
      uTime: { value: 0 },
    };
    this.fill(0, N);
  }

  fill(r0, r1, t = 0) {
    const { x0, x1, z0, z1 } = WIND_AREA;
    for (let j = r0; j < r1; j++) {
      const z = z0 + ((j + 0.5) / N) * (z1 - z0);
      for (let i = 0; i < N; i++) {
        const x = x0 + ((i + 0.5) / N) * (x1 - x0);
        const w = this.wind.sample(x, 1.0, z, t);
        const k = (j * N + i) * 4;
        this.data[k] = w.x;
        this.data[k + 1] = w.z;
        this.data[k + 2] = this.wind.gust(x, z, t);
        this.data[k + 3] = 1;
      }
    }
  }

  /** Refresh a slice of rows each frame; the whole field every ~4 frames. */
  update(t) {
    this.uniforms.uTime.value = t;
    const rows = N / 4;
    this.fill(this.row, this.row + rows, t);
    this.row = (this.row + rows) % N;
    this.texture.needsUpdate = true;
  }
}

/** GLSL helper shared by the swaying vegetation shaders. */
export const WIND_GLSL = /* glsl */ `
uniform sampler2D uWindTex;
uniform vec4 uWindArea;
uniform float uTime;
vec3 windAt(vec2 xz) {
  vec2 uv = (xz - uWindArea.xy) / uWindArea.zw;
  return texture2D(uWindTex, clamp(uv, 0.0, 1.0)).rgb;
}
`;
