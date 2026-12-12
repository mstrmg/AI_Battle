import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const BASE = import.meta.env.BASE_URL + 'assets/';
// The claude.ai artifact build (`npm run build:artifact`) can't serve .glb or
// .hdr files, so they ship base64-encoded as .txt and are decoded here.
const PACKED = import.meta.env.MODE === 'artifact';

async function fetchBytes(url) {
  if (!PACKED) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.arrayBuffer();
  }
  const r = await fetch(url + '.txt');
  if (!r.ok) throw new Error(`${url}.txt: ${r.status}`);
  const b64 = (await r.text()).trim();
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64).buffer;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export const MODEL_NAMES = [
  'bolt_action_rifle_7_62', 'shrub_02', 'shrub_04', 'tree_small_02', 'old_military_crate',
  'wooden_military_crate', 'ammo_box', 'metal_jerrycan_green', 'barrel_03', 'wooden_crate_01',
  'old_tyre', 'concrete_road_barrier', 'wooden_ladder', 'Lantern_01', 'truck', 'soldier',
];

export const TEXTURE_SETS = [
  'sparse_grass', 'leafy_grass', 'farm_soil', 'gravel_road',
  'weathered_plank_siding', 'old_planks_02', 'rusty_corrugated_iron', 'green_metal_rust',
  'corrugated_iron_02', 'withered_grass', 'brown_mud_dry', 'rough_wood',
];

export class Assets {
  constructor(renderer) {
    this.renderer = renderer;
    this.manager = new THREE.LoadingManager();
    this.gltf = new GLTFLoader(this.manager);
    // Decode embedded images through <img> (TextureLoader) rather than
    // fetch + createImageBitmap, which strict content policies can block.
    this.gltf.register((parser) => {
      parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
      return { name: 'fl_img_textures' };
    });
    this.tex = new THREE.TextureLoader(this.manager);
    this.models = {};
    this.textures = {};
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
  }

  async load(onProgress) {
    let done = 0;
    const total = MODEL_NAMES.length + TEXTURE_SETS.length * 3 + 1;
    const tick = () => onProgress?.(++done / total);

    const modelJobs = MODEL_NAMES.map((name) =>
      fetchBytes(`${BASE}models/${name}.glb`).then((buf) => this.gltf.parseAsync(buf, `${BASE}models/`)).then((g) => {
        // Blender exports can carry a stray default cube; drop it.
        const stray = [];
        g.scene.traverse((o) => { if (o.name === 'Cube') stray.push(o); });
        stray.forEach((o) => o.parent.remove(o));
        this.models[name] = g;
        tick();
      }),
    );

    const texJobs = [];
    for (const set of TEXTURE_SETS) {
      this.textures[set] = {};
      for (const [key, file, srgb] of [['map', 'diff', true], ['normalMap', 'nor', false], ['arm', 'arm', false]]) {
        texJobs.push(
          this.tex.loadAsync(`${BASE}tex/${set}/${file}.jpg`).then((t) => {
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.anisotropy = this.maxAniso;
            this.textures[set][key] = t;
            tick();
          }),
        );
      }
    }

    const hdrJob = fetchBytes(`${BASE}hdri/sky_2k.hdr`).then((buf) => {
      const d = new HDRLoader().parse(buf);
      const t = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type);
      t.colorSpace = THREE.LinearSRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.flipY = true;
      t.needsUpdate = true;
      t.mapping = THREE.EquirectangularReflectionMapping;
      this.sky = t;
      tick();
    });

    await Promise.all([...modelJobs, ...texJobs, hdrJob]);
  }

  /**
   * PBR material from a Poly Haven texture set. `scale` is metres per tile when the
   * geometry has world-scaled UVs (1 UV unit = 1 m).
   */
  pbr(set, { scale = 1, color, roughness = 1, metalness = 1, normalScale = 1, envMapIntensity = 1, clone = true } = {}) {
    const src = this.textures[set];
    const prep = (t) => {
      if (!t) return null;
      const c = clone ? t.clone() : t;
      c.repeat.set(1 / scale, 1 / scale);
      c.needsUpdate = true;
      return c;
    };
    const arm = prep(src.arm);
    const mat = new THREE.MeshStandardMaterial({
      map: prep(src.map),
      normalMap: prep(src.normalMap),
      aoMap: arm,
      roughnessMap: arm,
      metalnessMap: arm,
      roughness,
      metalness,
      envMapIntensity,
    });
    mat.normalScale.set(normalScale, normalScale);
    if (color) mat.color.set(color);
    return mat;
  }
}
