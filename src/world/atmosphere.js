import * as THREE from 'three';

// Sky, sun and haze. The HDR sky is a real photographed late-afternoon sky; the
// sun light is aimed at the brightest point of that image so shadows agree with it.

// Brightest pixel of qwantani_late_afternoon_puresky (u=0.600, elevation 19.2 deg),
// converted with three.js' equirectangular convention.
const SUN_ELEV = THREE.MathUtils.degToRad(48.0);
const SUN_PHI = (0.5947 - 0.5) * Math.PI * 2;
export const SUN_DIR = new THREE.Vector3(
  Math.cos(SUN_ELEV) * Math.cos(SUN_PHI),
  Math.sin(SUN_ELEV),
  Math.cos(SUN_ELEV) * Math.sin(SUN_PHI),
).normalize();

export const HAZE_COLOR = new THREE.Color(0.36, 0.385, 0.45);

export function setupAtmosphere(renderer, scene, assets, { low = false } = {}) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(assets.sky);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.9;
  scene.background = assets.sky;
  scene.backgroundIntensity = 1.0;
  scene.backgroundBlurriness = 0.0;
  pmrem.dispose();

  // Aerial perspective: exponential-squared haze, a touch warm from the low sun.
  scene.fog = new THREE.FogExp2(HAZE_COLOR, 0.00042);

  const sun = new THREE.DirectionalLight(0xfff0dc, 3.6);
  sun.position.copy(SUN_DIR).multiplyScalar(400);
  sun.castShadow = true;
  sun.shadow.mapSize.set(low ? 1024 : 4096, low ? 1024 : 4096);
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.03;
  const cam = sun.shadow.camera;
  cam.near = 1;
  cam.far = 1600;
  cam.left = -60;
  cam.right = 60;
  cam.top = 60;
  cam.bottom = -60;
  scene.add(sun);
  scene.add(sun.target);

  // Bounce off the sunlit fields into shaded faces.
  const bounce = new THREE.HemisphereLight(0x9fb3c8, 0x5a5236, 0.35);
  scene.add(bounce);

  return {
    sun,
    /**
     * Keep the shadow map's high-resolution box over what the player is looking at:
     * the barn and foreground with the naked eye, the target area through the scope.
     */
    focusShadows(center, halfSize) {
      const s = Math.max(12, halfSize);
      cam.left = -s;
      cam.right = s;
      cam.top = s;
      cam.bottom = -s;
      cam.updateProjectionMatrix();
      // Snap to shadow texels so shadows don't shimmer as the view moves.
      const texel = (2 * s) / sun.shadow.mapSize.x;
      const cx = Math.round(center.x / texel) * texel;
      const cz = Math.round(center.z / texel) * texel;
      sun.target.position.set(cx, 0, cz);
      sun.position.set(cx, 0, cz).addScaledVector(SUN_DIR, 600);
      sun.shadow.normalBias = 0.02 + s * 0.0006;
    },
  };
}
