import * as THREE from 'three';
import { TRUCK_ROUTE } from '../world/layout.js';

// The 6x6 cargo truck built in Blender (truck.glb). In three.js its forward axis
// is +X, left is -Z, wheels spin about Z. It drives the road, turns up the track,
// stops in the supply yard and drops its tailgate. If shooting starts on the way,
// the driver brakes and the troops get out wherever the truck is.

const WHEEL_R = 0.58;

export class Truck {
  constructor(assets, colliders, audio) {
    this.audio = audio;
    const src = assets.models.truck.scene.clone(true);
    this.root = new THREE.Group();
    this.root.name = 'truck';
    this.root.add(src);
    this.wheels = [];

    const paint = assets.pbr('green_metal_rust', { scale: 1.4, color: 0x9aa58a, envMapIntensity: 0.9 });
    const paintDark = assets.pbr('green_metal_rust', { scale: 1.4, color: 0x5f6655, envMapIntensity: 0.8 });
    const canvasNormal = assets.textures.withered_grass.normalMap.clone();
    canvasNormal.repeat.set(2, 2);
    const canvas = new THREE.MeshStandardMaterial({ color: 0x3d3d2b, roughness: 0.96, metalness: 0, normalMap: canvasNormal, side: THREE.DoubleSide });
    canvas.normalScale.set(0.35, 0.35);
    const rubber = new THREE.MeshStandardMaterial({ color: 0x1b1b1a, roughness: 0.92, metalness: 0 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0b0d0e, roughness: 0.06, metalness: 0.1, envMapIntensity: 1.6 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c2d2a, roughness: 0.55, metalness: 0.7 });
    const byName = {
      FL_paint: paint, FL_paint_dark: paintDark, FL_canvas: canvas, FL_rubber: rubber, FL_glass: glass,
      FL_metal: metal, FL_hub: paintDark,
      FL_lens: new THREE.MeshStandardMaterial({ color: 0xc8c4b0, roughness: 0.15 }),
      FL_redlens: new THREE.MeshStandardMaterial({ color: 0x5a0c0a, roughness: 0.25 }),
    };
    src.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const repl = mats.map((m) => byName[m.name] || m);
        o.material = Array.isArray(o.material) ? repl : repl[0];
      }
      if (/^wheel_[FMR][LR]$/.test(o.name)) this.wheels.push(o);
      if (o.name === 'tailgate') this.tailgate = o;
    });

    // Re-pivot the tailgate on its bottom hinge.
    if (this.tailgate) {
      const hinge = new THREE.Group();
      hinge.position.set(-3.48, 1.24, 0);
      this.tailgate.parent.add(hinge);
      hinge.attach(this.tailgate);
      this.hinge = hinge;
    }

    // Route as a smooth curve with arc-length parameterisation.
    this.curve = new THREE.CatmullRomCurve3(TRUCK_ROUTE.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal', 0.3);
    this.length = this.curve.getLength();
    this.s = 0;
    this.speed = 0;
    // Arc length at the road/track junction, for slowing down through the turn.
    let best = Infinity;
    for (let k = 0; k <= 2000; k++) {
      const p = this.curve.getPointAt(k / 2000);
      const d = Math.hypot(p.x + 72, p.z - TRUCK_ROUTE[2][1]);
      if (d < best) { best = d; this.junctionS = (k / 2000) * this.length; }
    }
    this.state = 'waiting'; // waiting -> driving -> stopping -> stopped
    this.startAt = 8;
    this.stopEarly = false;
    this.tailgateAngle = 0;
    this.placeAt(0);

    // Bullet colliders in the truck's own frame (canvas canopy lets rounds through).
    const add = (center, size, surface) => colliders.addBox({ object: this.root, center, size, surface, owner: this, dynamic: true });
    add([2.45, 1.33, 0], [1.5, 0.8, 1.25], 'metal'); // engine
    add([1.0, 1.75, 0], [1.5, 1.55, 2.24], 'metal'); // cab
    add([-1.65, 1.5, 0], [3.6, 0.7, 2.45], 'metal'); // bed and sides
    add([-0.2, 0.8, 0], [6.5, 0.25, 1.0], 'metal'); // chassis
    for (const w of this.wheels) {
      add([w.position.x, w.position.y, w.position.z], [1.1, 1.1, 0.36], 'rubber');
    }
  }

  placeAt(s) {
    const u = THREE.MathUtils.clamp(s / this.length, 0, 1);
    const p = this.curve.getPointAt(u);
    const t = this.curve.getTangentAt(u);
    this.root.position.copy(p);
    this.root.rotation.y = Math.atan2(-t.z, t.x);
  }

  /** Rear of the truck in world space (where troops climb down). */
  tailPoint(out = new THREE.Vector3()) {
    return out.set(-4.3, 0, 0).applyMatrix4(this.root.matrixWorld);
  }

  sideDoorPoint(out = new THREE.Vector3()) {
    return out.set(1.0, 0, -1.6).applyMatrix4(this.root.matrixWorld);
  }

  alarm() {
    // Far out on the road the driver can't place the shots and pushes on to the
    // yard. Once the truck is inside the target area it stops where it is and
    // the troops bail out.
    if (this.state === 'waiting' || this.state === 'driving') {
      if (this.root.position.x > -260) this.stopEarly = true;
      else this.alarmedEarly = true;
    }
  }

  update(dt, time) {
    if (this.state === 'waiting' && time >= this.startAt) {
      this.state = 'driving';
      this.speed = 15;
      this.audio?.startEngine(this);
    }
    if (this.state === 'driving') {
      const remaining = this.length - this.s;
      let target = 15;
      // Slow for the junction and the yard.
      const u = this.s / this.length;
      if (this.s > this.junctionS - 60 && this.s < this.junctionS + 30) target = 4.5;
      if (remaining < 70) target = Math.max(0.7, remaining * 0.15);
      if (this.stopEarly) target = 0;
      if (this.alarmedEarly && this.root.position.x < -260) target = 17;
      const accel = target > this.speed ? 1.6 : 3.2;
      this.speed += THREE.MathUtils.clamp(target - this.speed, -accel * dt, accel * dt);
      this.s += this.speed * dt;
      if (remaining < 0.3 || u >= 0.9995 || (this.stopEarly && this.speed < 0.05)) {
        this.s = Math.min(this.s, this.length);
        this.speed = 0;
        this.state = 'stopped';
        this.stoppedAt = time;
      }
      this.placeAt(this.s);
      for (const w of this.wheels) w.rotation.z -= (this.speed * dt) / WHEEL_R;
    }
    if (this.state === 'stopped' && this.hinge && time - this.stoppedAt > 1.5) {
      this.tailgateAngle = Math.min(Math.PI / 2 * 0.95, this.tailgateAngle + dt * 1.8);
      this.hinge.rotation.z = this.tailgateAngle;
    }
    this.audio?.updateEngine(this, this.speed);
  }

  get unloadReady() {
    return this.state === 'stopped' && this.tailgateAngle > 1.2;
  }
}
