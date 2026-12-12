import * as THREE from 'three';
import { EYE, BARN } from '../world/layout.js';
import { RIFLE, solveZeroAngle } from '../sim/ballistics.js';
import { WindMeter, noise1 } from '../sim/wind.js';
import { SCOPE, LRF, scopeTrueFov, cameraFovFor, eyeRadius } from './scope.js';
import { WindMeterModel } from './tools.js';

// The player: lying behind the rifle on a hay bale in the loft. Four states:
//   rest   rifle on the bale, looking about with the naked eye
//   scope  behind the scope: aim, dial, breathe, fire
//   lrf    rangefinder up (rifle lowered)
//   meter  wind meter held out at the window (rifle lowered)
// Changing state costs time. There is no HUD beyond the tools themselves.

const MIL = 0.001;
const REST_FOV = 62;
const SWITCH_TIME = { scope: 0.45, lrf: 0.8, meter: 0.9, rest: 0.4 };

function gauss(r = Math.random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export class Player {
  constructor({ camera, scene, assets, audio, bullets, soldiers, colliders, wind, overlay, debug }) {
    Object.assign(this, { camera, scene, audio, bullets, soldiers, colliders, wind, overlay, debug });
    this.state = 'rest';
    this.pending = null; // {to, at}
    this.switchStart = 0;
    this.yaw = 0;
    this.pitch = -0.02;
    this.mag = 10;
    this.clicks = 0;
    this.rounds = 5;
    this.boltReadyAt = 0;
    this.reloadUntil = 0;
    this.zeroAngle = solveZeroAngle();
    this.breath = { phase: 0, holding: false, hold: 0, recovery: 0, hr: 72, beatPhase: 0 };
    this.recoil = { t: 9, pitch: 0, yaw: 0, settleP: 0, settleY: 0 };
    this.lrf = { reading: null, until: 0, lasingUntil: 0 };
    this.meter = new WindMeter();
    this.keys = new Set();
    this.time = 0;
    this.shots = [];

    // Rifle resting on the bale for the naked-eye view.
    this.rifle = assets.models.bolt_action_rifle_7_62.scene.clone(true);
    this.rifle.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.material = o.material.clone(); o.material.envMapIntensity = 0.35; } });
    const bb = new THREE.Box3().setFromObject(this.rifle);
    this.rifleLen = bb.getSize(new THREE.Vector3()).x;
    this.rifleRest = new THREE.Group();
    this.rifleRest.add(this.rifle);
    this.rifle.rotation.y = -Math.PI / 2; // long axis (+X) to downrange (-Z)
    this.rifle.position.set(0, -bb.min.y, 0);
    this.rifleRest.position.set(0.04, BARN.loftFloor + 0.42 + 0.06, EYE.z - 0.55);
    scene.add(this.rifleRest);

    this.meterModel = new WindMeterModel();
    this.meterModel.group.visible = false;
    camera.add(this.meterModel.group);
    scene.add(camera);
    this.meterPos = new THREE.Vector3(0.03, -0.045, -0.2);

    // The point the wind meter samples: held out of the hay door.
    this.meterPoint = new THREE.Vector3(0.15, BARN.window.y0 + 0.75, -0.5);
  }

  // ---------------------------------------------------------------- input ----

  onMouseMove(dx, dy) {
    if (this.pending) return;
    let sens = 0.0021;
    if (this.state === 'scope' || this.state === 'lrf') sens *= this.camera.fov / REST_FOV;
    this.yaw -= dx * sens;
    this.pitch -= dy * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -0.7, 0.6);
    this.yaw = THREE.MathUtils.clamp(this.yaw, -1.5, 1.5);
  }

  onWheel(delta) {
    if (this.state === 'scope') {
      this.mag = THREE.MathUtils.clamp(this.mag * (delta > 0 ? 1 / 1.12 : 1.12), SCOPE.minMag, SCOPE.maxMag);
    }
  }

  onKeyDown(code) {
    this.keys.add(code);
    if (this.pending) return;
    if (code === 'KeyW' || code === 'ArrowUp') this.dial(1);
    if (code === 'KeyS' || code === 'ArrowDown') this.dial(-1);
    if (code === 'KeyX') this.dialZero();
    if (code === 'KeyF') this.switchTo(this.state === 'lrf' ? 'rest' : 'lrf');
    if (code === 'KeyG') this.switchTo(this.state === 'meter' ? 'rest' : 'meter');
    if (code === 'KeyR') this.reload();
    if (code === 'ShiftLeft' || code === 'ShiftRight') this.holdBreath(true);
  }

  onKeyUp(code) {
    this.keys.delete(code);
    if (code === 'ShiftLeft' || code === 'ShiftRight') this.holdBreath(false);
  }

  onMouseDown(button) {
    if (button === 2) {
      this.switchTo(this.state === 'scope' ? 'rest' : 'scope');
      return;
    }
    if (button === 0) {
      if (this.state === 'scope') this.fire();
      else if (this.state === 'lrf') this.lase();
    }
  }

  dial(dir) {
    // You can reach the turret from behind the rifle or with it resting.
    if (this.state !== 'scope' && this.state !== 'rest') return;
    const n = THREE.MathUtils.clamp(this.clicks + dir, 0, SCOPE.maxClicks);
    if (n !== this.clicks) {
      this.clicks = n;
      this.audio.turretClick();
    }
  }

  dialZero() {
    if (this.state !== 'scope' && this.state !== 'rest') return;
    if (this.clicks) {
      this.clicks = 0;
      this.audio.turretClick();
    }
  }

  switchTo(to) {
    if (this.pending || to === this.state) return;
    if (this.breath.holding) this.holdBreath(false);
    this.pending = { to, at: this.time + (SWITCH_TIME[to] || 0.5), from: this.state };
    this.switchStart = this.time;
    if (to === 'lrf' || to === 'meter' || this.state === 'lrf' || this.state === 'meter') this.audio.tool();
  }

  holdBreath(on) {
    const b = this.breath;
    if (on) {
      if (this.state !== 'scope' || b.holding || b.recovery > 1.5) return;
      b.holding = true;
      b.hold = 0;
      this.audio.breathIn();
    } else if (b.holding) {
      b.holding = false;
      b.recovery = 1.5 + b.hold * 0.45;
      this.audio.breathOut();
    }
  }

  reload() {
    if (this.reloadUntil > this.time || this.rounds === 5) return;
    if (this.state !== 'scope' && this.state !== 'rest') return;
    this.reloadUntil = this.time + 3.2;
    this.audio.reload();
  }

  // ------------------------------------------------------------- shooting ----

  /** Direction the bore points (line of sight + zero + dial), in world space. */
  boreDirection(out = new THREE.Vector3()) {
    const q = this.camera.quaternion;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = this.zeroAngle + this.clicks * SCOPE.milPerClick * MIL;
    return out.copy(fwd).applyAxisAngle(right, up);
  }

  fire() {
    if (this.pending || this.time < this.boltReadyAt || this.time < this.reloadUntil) return;
    if (this.rounds <= 0) {
      this.audio.turretClick();
      return;
    }
    this.rounds--;
    const q = this.camera.quaternion;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const dir = this.boreDirection();
    // Rifle + ammunition precision.
    dir.applyAxisAngle(up, gauss() * RIFLE.dispersionMil * MIL);
    dir.applyAxisAngle(right, gauss() * RIFLE.dispersionMil * MIL);
    const origin = this.camera.position.clone().addScaledVector(fwd, 1.05).addScaledVector(up, -RIFLE.sightHeight);
    const speed = RIFLE.muzzleVelocity + gauss() * RIFLE.muzzleVelocitySD;
    const aimRay = { origin: this.camera.position.clone(), dir: fwd.clone() };
    this.bullets.fire({ origin, direction: dir, speed, time: this.time, meta: { aimRay, clicks: this.clicks, firedAt: this.time } });
    this.soldiers.onShot(this.time, this.camera.position);
    this.audio.shot();
    this.audio.bolt(0.55);
    this.boltReadyAt = this.time + 1.35;
    const r = this.recoil;
    r.t = 0;
    r.settleP = (Math.random() - 0.35) * 0.35 * MIL;
    r.settleY = (Math.random() - 0.5) * 0.4 * MIL;
    r.kickY = (Math.random() - 0.5) * 3 * MIL;
    this.breath.hr = Math.min(110, this.breath.hr + 6);
    if (this.breath.holding) this.holdBreath(false);
    this.onFire?.();
  }

  lase() {
    if (this.lrf.lasingUntil > this.time) return;
    this.audio.laser();
    const o = this.camera.position.clone();
    const q = this.camera.quaternion;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    // The beam has ~1 mil of divergence: sample a small pattern and report the
    // strongest-return logic of a real unit as "nearest solid return in the box".
    let range = 'none';
    let best = Infinity;
    const offs = [[0, 0], [0, 0.6], [0, -0.6], [0.6, 0], [-0.6, 0], [0, 1.2], [0.4, 0.4], [-0.4, 0.4]];
    for (const [ox, oy] of offs) {
      const d = fwd.clone().addScaledVector(right, ox * 0.001).addScaledVector(up, oy * 0.001).normalize();
      const far = o.clone().addScaledVector(d, 1800);
      const hitS = this.soldiers.testSegment(o, far);
      const hitW = this.colliders.raycast(o, far);
      let t = Infinity;
      if (hitW) t = hitW.t;
      if (hitS && hitS.t < t) t = hitS.t;
      best = Math.min(best, t * 1800);
    }
    if (best > 15 && best < 1600) range = best + (Math.random() - 0.5) * 2;
    this.lrf.lasingUntil = this.time + 0.45;
    this.lrf.reading = range;
    this.lrf.until = this.time + 8;
  }

  // --------------------------------------------------------------- update ----

  update(dt, time) {
    this.time = time;
    // Finish a state change.
    if (this.pending && time >= this.pending.at) {
      this.state = this.pending.to;
      this.pending = null;
      if (this.state === 'meter') this.meter.reset();
    }
    if (this.reloadUntil && time >= this.reloadUntil && this.rounds < 5) {
      this.rounds = 5;
      this.reloadUntil = 0;
    }

    // Breathing, heartbeat, holding breath.
    const b = this.breath;
    b.hr += (72 - b.hr) * Math.min(1, dt * 0.05);
    b.phase += (dt * Math.PI * 2) / 4.2;
    b.beatPhase += (dt * b.hr) / 60;
    if (b.holding) {
      b.hold += dt;
      if (b.hold > 3 && Math.floor(b.beatPhase) !== Math.floor(b.beatPhase - (dt * b.hr) / 60)) this.audio.heartbeat();
      if (b.hold > 10) this.holdBreath(false);
    } else if (b.recovery > 0) {
      b.recovery = Math.max(0, b.recovery - dt);
    }
    let breathAmp = 0.34;
    if (b.holding) breathAmp *= Math.max(0, 1 - b.hold / 0.7);
    if (b.recovery > 0) breathAmp *= 1 + Math.min(1, b.recovery / 3) * 0.9;
    let tremor = 0.03 + (b.holding ? Math.max(0, b.hold - 6) * 0.07 : 0);
    tremor *= b.hr / 72;
    const beat = Math.pow(Math.max(0, Math.sin((b.beatPhase % 1) * Math.PI * 2)), 12) * 0.035 * (b.hr / 72);
    const swayP = (Math.sin(b.phase) * breathAmp + noise1(time * 0.35, 5) * 0.06 + noise1(time * 7, 6) * tremor + beat) * MIL;
    const swayY = (Math.sin(b.phase * 0.5 + 0.7) * breathAmp * 0.28 + noise1(time * 0.3, 7) * 0.07 + noise1(time * 6.3, 8) * tremor) * MIL;

    // Recoil: sharp kick, then the rifle settles back - never quite where it was.
    const r = this.recoil;
    r.t += dt;
    let recP = 0;
    let recY = 0;
    if (r.t < 0.07) {
      const k = r.t / 0.07;
      recP = k * 16 * MIL;
      recY = k * r.kickY;
    } else if (r.t < 1.2) {
      const k = Math.exp(-(r.t - 0.07) * 5.5);
      recP = 16 * MIL * k + r.settleP * (1 - k);
      recY = r.kickY * k + r.settleY * (1 - k);
    } else if (r.t < 9) {
      // Fold the settle error into the aim once it has happened.
      this.pitch += r.settleP;
      this.yaw += r.settleY;
      r.t = 9;
    }

    const scoped = this.state === 'scope';
    const steady = scoped ? 1 : 0.15;
    this.camera.position.set(EYE.x, EYE.y, EYE.z);
    this.camera.rotation.set(this.pitch + (swayP * steady + recP), this.yaw + (swayY * steady + recY), 0, 'YXZ');

    // Field of view per state.
    const w = this.overlay.w;
    const h = this.overlay.h;
    let fov = REST_FOV;
    if (this.state === 'scope') fov = cameraFovFor(scopeTrueFov(this.mag), w, h);
    if (this.state === 'lrf') fov = cameraFovFor(LRF.fov, w, h);
    if (Math.abs(this.camera.fov - fov) > 1e-4) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld(true);

    // Rifle on the bale is visible only with the naked eye.
    this.rifleRest.visible = this.state !== 'scope' && this.state !== 'lrf';
    this.rifleRest.rotation.y = this.state === 'rest' ? THREE.MathUtils.clamp(this.yaw, -0.35, 0.35) : 0;

    // Wind meter.
    const inMeter = this.state === 'meter';
    this.meterModel.group.visible = inMeter || this.pending?.to === 'meter' || this.pending?.from === 'meter';
    if (this.meterModel.group.visible) {
      let k = 1;
      if (this.pending?.to === 'meter') k = (time - this.switchStart) / (this.pending.at - this.switchStart);
      if (this.pending?.from === 'meter') k = 1 - (time - this.switchStart) / (this.pending.at - this.switchStart);
      k = THREE.MathUtils.clamp(k, 0, 1);
      this.meterModel.group.position.copy(this.meterPos).add(new THREE.Vector3(0, -0.12 * (1 - k), 0));
      this.meterModel.group.rotation.set(-0.12 + Math.sin(time * 1.7) * 0.01, 0.05, Math.sin(time * 1.1) * 0.015);
    }
    if (inMeter) {
      const air = this.wind.sample(this.meterPoint.x, this.meterPoint.y, this.meterPoint.z, time);
      this.meter.update(dt, air, this.yaw);
    }
    this.meterModel.update(dt, this.meter, time);
  }

  /** Overlay for the current state. */
  draw() {
    const o = this.overlay;
    o.clear();
    let fade = 0;
    if (this.pending) {
      const k = (this.time - this.switchStart) / (this.pending.at - this.switchStart);
      fade = Math.sin(Math.PI * THREE.MathUtils.clamp(k, 0, 1));
    }
    if (this.state === 'scope') {
      const pxPerMil = (o.h / 2) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * MIL;
      const r = this.recoil;
      const shake = r.t < 1.2 ? Math.exp(-r.t * 4) : 0;
      o.drawScope({
        pxPerMil,
        mag: this.mag,
        dialClicks: this.clicks,
        shadowX: shake * 40 * Math.sin(r.t * 40),
        shadowY: shake * 70,
        dark: this.time < this.reloadUntil ? 0.0 : 0,
      });
    } else if (this.state === 'lrf') {
      o.drawRangefinder({
        reading: this.time < this.lrf.until ? this.lrf.reading : null,
        lasing: this.time < this.lrf.lasingUntil,
      });
    }
    o.fade(fade * 0.92);
  }

  /** Point on the ground the view centre is looking at (for shadow focus). */
  lookPoint(out = new THREE.Vector3()) {
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    if (d.y < -0.0005) {
      const t = -this.camera.position.y / d.y;
      return out.copy(this.camera.position).addScaledVector(d, Math.min(t, 1500));
    }
    return out.copy(this.camera.position).addScaledVector(d, 900).setY(0);
  }
}

export { eyeRadius };
