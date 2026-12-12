import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const BASE = import.meta.env.BASE_URL + 'assets/';

export const MODEL_NAMES = [
  'bolt_action_rifle_7_62', 'binoculars', 'grass_medium_01', 'grass_medium_02',
  'shrub_01', 'shrub_02', 'shrub_04', 'tree_small_02', 'dead_tree_trunk', 'old_military_crate',
  'wooden_military_crate', 'ammo_box', 'metal_jerrycan_green', 'barrel_03', 'wooden_crate_01',
  'old_tyre', 'concrete_road_barrier', 'wooden_ladder', 'Lantern_01', 'nettle_plant',
  'weed_plant_02', 'truck', 'soldier',
];

export const TEXTURE_SETS = [
  'sparse_grass', 'leafy_grass', 'farm_soil', 'muddy_tracks', 'gravel_road',
  'weathered_plank_siding', 'old_planks_02', 'rusty_corrugated_iron', 'green_metal_rust',
  'corrugated_iron_02', 'bark_brown_02', 'withered_grass', 'brown_mud_dry', 'rough_wood',
  'dry_ground_01',
];

export class Assets {
  constructor(renderer) {
    this.renderer = renderer;
    this.manager = new THREE.LoadingManager();
    const draco = new DRACOLoader(this.manager);
    draco.setDecoderPath(import.meta.env.BASE_URL + 'draco/');
    this.gltf = new GLTFLoader(this.manager);
    this.gltf.setDRACOLoader(draco);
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
      this.gltf.loadAsync(`${BASE}models/${name}.glb`).then((g) => {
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

    const hdrJob = new HDRLoader(this.manager).loadAsync(`${BASE}hdri/sky_2k.hdr`).then((t) => {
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
