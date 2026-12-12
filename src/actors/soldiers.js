import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { segSegDistance } from '../sim/colliders.js';
import {
  SENTRY_POST, FENCE_Z, ROADBLOCK, ROAD_Z, YARD, SHED, STACK_SPOTS, TRACK, EYE,
} from '../world/layout.js';
import { rng } from '../world/geom.js';

// Enemy soldiers. Each has a job; nobody knows about the barn until the first
// shot. After that they react on what they actually perceive: the muzzle report
// arriving at the speed of sound, the crack and dust of a near miss, a friend
// going down. They take cover, drag wounded, peek, search, and pull back if
// they lose too many. No waves, no markers.

const SOUND = 343;
const UP = new THREE.Vector3(0, 1, 0);
const BARN_POS = new THREE.Vector3(EYE.x, EYE.y, EYE.z);

const BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End',
  'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
];

// Hit capsules: [from bone, to bone, radius, part]
const CAPSULES = [
  ['Neck', 'Head', 0.1, 'head'], // extended past the Head bone below
  ['Spine1', 'Neck', 0.165, 'chest'],
  ['Hips', 'Spine1', 0.15, 'abdomen'],
  ['LeftArm', 'LeftForeArm', 0.055, 'arm'],
  ['LeftForeArm', 'LeftHand', 0.045, 'arm'],
  ['RightArm', 'RightForeArm', 0.055, 'arm'],
  ['RightForeArm', 'RightHand', 0.045, 'arm'],
  ['LeftUpLeg', 'LeftLeg', 0.085, 'leg'],
  ['LeftLeg', 'LeftFoot', 0.062, 'leg'],
  ['RightUpLeg', 'RightLeg', 0.085, 'leg'],
  ['RightLeg', 'RightFoot', 0.062, 'leg'],
];

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

/** Rotate a bone about a world-space axis through its own pivot. */
function rotateBoneWorld(bone, axis, angle) {
  if (!bone || angle === 0) return;
  bone.parent.getWorldQuaternion(_q2);
  _q.setFromAxisAngle(axis, angle);
  // local' = parentInv * R * parent * local
  const pInv = _q2.clone().invert();
  bone.quaternion.premultiply(pInv.multiply(_q).multiply(_q2));
  bone.updateMatrixWorld(true);
}

class Soldier {
  constructor(mgr, template, { name, group, role, x, z, heading = 0 }) {
    this.mgr = mgr;
    this.name = name;
    this.group = group;
    this.role = role;
    this.rand = rng(name.length * 977 + Math.floor(x * 13) + Math.floor(z * 7));
    this.root = new THREE.Group();
    this.root.name = name;
    this.model = skeletonClone(template.scene);
    this.root.add(this.model);
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        o.material = mgr.materials[o.material.name] || o.material;
      }
    });
    this.bones = {};
    this.model.traverse((o) => {
      if (o.isBone) {
        const n = o.name.replace(/^mixamorig:?/, '');
        if (BONES.includes(n)) this.bones[n] = o;
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const clip of template.animations) {
      if (clip.name === 'TPose') continue;
      const a = this.mixer.clipAction(clip);
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions[clip.name] = a;
    }
    this.anim = null;
    this.setAnim('Idle', 0);
    // Desynchronise idle loops.
    for (const a of Object.values(this.actions)) a.time = this.rand() * a.getClip().duration;

    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.headingTarget = heading;
    this.speed = 0;
    this.health = 'ok';
    this.posture = 'stand';
    this.postureW = { crouch: 0 };
    this.fall = 0; // 0..1 progress of falling to the ground
    this.fallDir = 1; // +1 face down, -1 on back
    this.alert = 0;
    this.goal = null;
    this.timer = 0;
    this.carry = null;
    this.visible = true;
    this.lookYaw = 0;
    this.hiddenUntilUnload = false;
    this.capsules = CAPSULES.map(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3() }));
    this.root.position.copy(this.pos);
    mgr.scene.add(this.root);
    this._attachRifle(template);
  }

  _attachRifle() {
    const rifle = this.mgr.slungRifle.clone(true);
    this.root.updateMatrixWorld(true);
    // Slung across the back, muzzle up over the right shoulder.
    rifle.position.set(0.03, 1.22, -0.17);
    rifle.rotation.set(0, Math.PI / 2, 1.1);
    this.root.add(rifle);
    rifle.updateMatrixWorld(true);
    if (this.bones.Spine2) this.bones.Spine2.attach(rifle);
  }

  setAnim(name, fade = 0.35) {
    if (this.anim === name) return;
    const next = this.actions[name];
    if (!next) return;
    if (this.anim && this.actions[this.anim]) {
      const prev = this.actions[this.anim];
      prev.fadeOut(fade);
    }
    next.reset();
    next.setEffectiveWeight(1);
    next.fadeIn(fade);
    this.anim = name;
  }

  get alive() {
    return this.health !== 'dead';
  }

  get down() {
    return this.health === 'dead' || this.posture === 'downed' || this.posture === 'dragged';
  }

  forward(out = _v) {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  right(out = _v2) {
    // Axis for pitching forward: up x forward.
    return out.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  faceToward(p) {
    this.headingTarget = Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
  }

  /** Move toward a point; returns true when there. */
  moveTo(dt, target, speed) {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.35) {
      this.speed = 0;
      return true;
    }
    this.headingTarget = Math.atan2(dx, dz);
    // Turn before running off.
    const turn = Math.abs(Math.atan2(Math.sin(this.headingTarget - this.heading), Math.cos(this.headingTarget - this.heading)));
    const s = turn > 1.2 ? speed * 0.3 : speed;
    this.speed = s;
    const step = Math.min(d, s * dt);
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    return false;
  }

  update(dt, time) {
    if (!this.visible) return;
    // Turn smoothly.
    const dh = Math.atan2(Math.sin(this.headingTarget - this.heading), Math.cos(this.headingTarget - this.heading));
    if (!this.down) this.heading += THREE.MathUtils.clamp(dh, -4 * dt, 4 * dt);

    // Choose animation from motion and posture.
    if (this.health === 'dead' || this.posture === 'downed' || this.posture === 'dragged' || this.posture === 'prone') {
      this.setAnim('Idle', 0.2);
    } else if (this.speed > 2.6) this.setAnim('Run', 0.25);
    else if (this.speed > 0.05) this.setAnim('Walk', 0.3);
    else this.setAnim('Idle', 0.4);
    if (this.actions.Walk) this.actions.Walk.timeScale = this.goal?.backward ? -0.8 : THREE.MathUtils.clamp(this.speed / 1.35, 0.5, 1.4);
    if (this.health !== 'dead') this.mixer.update(dt);

    const crouchTarget = this.posture === 'crouch' ? 1 : 0;
    this.postureW.crouch += (crouchTarget - this.postureW.crouch) * Math.min(1, dt * 5);
    const lying = this.health === 'dead' || this.posture === 'downed' || this.posture === 'dragged' || this.posture === 'prone';
    this.fall = THREE.MathUtils.clamp(this.fall + (lying ? dt * 2.2 : -dt * 2.5), 0, 1);

    this.root.position.copy(this.pos);
    this.root.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    this.model.rotation.set(0, this.heading, 0);
    this.model.position.set(0, 0, 0);
    this.model.updateMatrixWorld(true);
    this.applyPose(dt, time);
    if (this.carry) {
      const f = this.forward(new THREE.Vector3());
      this.carry.position.copy(this.pos).addScaledVector(f, 0.42).setY(1.02 - this.postureW.crouch * 0.35);
      this.carry.rotation.y = this.heading;
    }
  }

  applyPose(dt, time) {
    const b = this.bones;
    const right = this.right(new THREE.Vector3());
    const c = this.postureW.crouch;
    const t = this.fall;
    // Falling/lying: pitch the whole body about the feet. Ease out.
    const e = 1 - (1 - t) * (1 - t);
    if (t > 0) {
      const ang = (this.fallDir > 0 ? 1 : -1) * e * (Math.PI / 2);
      _q.setFromAxisAngle(right, ang);
      this.model.quaternion.premultiply(_q);
      // Knees buckle first, then the body settles on the ground.
      const lift = 0.13 * e;
      this.model.position.y = lift;
      // Slide the pivot so the body lies over where the soldier stood.
      const f = this.forward(new THREE.Vector3());
      this.model.position.addScaledVector(f, -this.fallDir * 0.05 * e);
      this.model.updateMatrixWorld(true);
    }
    if (c > 0.001 && t < 0.99) {
      this.model.position.y -= 0.42 * c;
      this.model.updateMatrixWorld(true);
      rotateBoneWorld(b.Spine, right, 0.35 * c);
      rotateBoneWorld(b.LeftUpLeg, right, -1.25 * c);
      rotateBoneWorld(b.RightUpLeg, right, -1.05 * c);
      rotateBoneWorld(b.LeftLeg, right, 1.75 * c);
      rotateBoneWorld(b.RightLeg, right, 1.55 * c);
    }
    if (t > 0.01) {
      const k = e;
      if (this.health === 'dead') {
        const r = this.deadPose;
        rotateBoneWorld(b.Spine, right, r[0] * k);
        rotateBoneWorld(b.LeftArm, right, r[1] * k);
        rotateBoneWorld(b.RightArm, right, r[2] * k);
        rotateBoneWorld(b.LeftUpLeg, right, r[3] * k);
        rotateBoneWorld(b.RightLeg, right, r[4] * k);
        rotateBoneWorld(b.Head, UP, r[5] * k);
      } else if (this.posture === 'prone') {
        // Arms forward on the rifle, legs a little apart.
        rotateBoneWorld(b.LeftArm, right, -2.3 * k);
        rotateBoneWorld(b.RightArm, right, -2.1 * k);
        rotateBoneWorld(b.LeftForeArm, right, 0.6 * k);
        rotateBoneWorld(b.RightForeArm, right, 0.5 * k);
        rotateBoneWorld(b.Head, right, -0.6 * k);
      } else {
        // Downed, crawling or being dragged.
        const crawl = this.speed > 0.02 && this.posture === 'downed' ? Math.sin(time * 4) : 0;
        if (this.posture === 'dragged') {
          rotateBoneWorld(b.LeftArm, right, -2.6 * k);
          rotateBoneWorld(b.RightArm, right, -2.5 * k);
        } else {
          rotateBoneWorld(b.LeftArm, right, (-1.9 + crawl * 0.5) * k);
          rotateBoneWorld(b.RightArm, right, (-1.4 - crawl * 0.5) * k);
          rotateBoneWorld(b.LeftUpLeg, right, (-0.5 - crawl * 0.3) * k);
          rotateBoneWorld(b.LeftLeg, right, (1.0 + crawl * 0.3) * k);
        }
      }
    }
    if (this.goal?.carrying && t < 0.5) {
      rotateBoneWorld(b.LeftArm, right, -0.9);
      rotateBoneWorld(b.RightArm, right, -0.9);
      rotateBoneWorld(b.LeftForeArm, right, -0.6);
      rotateBoneWorld(b.RightForeArm, right, -0.6);
    }
    if (this.goal?.dragging && t < 0.5) {
      rotateBoneWorld(b.Spine, right, 0.7);
      rotateBoneWorld(b.LeftArm, right, -0.8);
      rotateBoneWorld(b.RightArm, right, -0.8);
    }
    // Looking around / toward a sound.
    if (this.lookYaw && t < 0.5) rotateBoneWorld(b.Neck, UP, this.lookYaw);
  }

  updateCapsules() {
    for (let i = 0; i < CAPSULES.length; i++) {
      const [from, to] = CAPSULES[i];
      const c = this.capsules[i];
      if (this.bones[from]) this.bones[from].getWorldPosition(c.a);
      if (this.bones[to]) this.bones[to].getWorldPosition(c.b);
      if (i === 0) {
        // The rig has no head-top bone: run the head capsule from the base of
        // the skull up through the crown along the neck direction.
        _v2.subVectors(c.b, c.a).normalize();
        c.a.copy(c.b).addScaledVector(_v2, 0.02);
        c.b.addScaledVector(_v2, 0.17);
      }
    }
  }
}

export class SoldierManager {
  constructor({ assets, scene, colliders, audio, effects, truck }) {
    this.scene = scene;
    this.colliders = colliders;
    this.audio = audio;
    this.effects = effects;
    this.truck = truck;
    this.template = assets.models.soldier;
    this.rand = rng(4242);
    this.soldiers = [];
    this.events = []; // scheduled perception events {time, fn}
    this.threat = { known: false, est: new THREE.Vector3(), err: 1.0, shots: 0, lastShot: -999 };
    this.groups = {};

    // Re-tint the (sci-fi) placeholder soldier to olive drab and a matte face mask.
    this.materials = {};
    this.template.scene.traverse((o) => {
      if (o.isMesh && !this.materials[o.material.name]) {
        const m = o.material.clone();
        if (/visor/i.test(m.name) || /visor/i.test(o.name)) {
          m.color = new THREE.Color(0x15160f);
          m.metalness = 0.1;
          m.roughness = 0.6;
          m.emissive?.set(0x000000);
          m.emissiveMap = null;
        } else {
          // Desaturate the source texture and re-colour it: drab olive uniform,
          // darker webbing where the texture is dark.
          m.color = new THREE.Color(0xffffff);
          m.metalness = 0.0;
          m.roughness = 0.88;
          m.emissive?.set(0x000000);
          m.emissiveMap = null;
          m.onBeforeCompile = (sh) => {
            sh.fragmentShader = sh.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              {
                float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                l = clamp(l * 1.4, 0.0, 1.0);
                vec3 olive = vec3(0.085, 0.09, 0.05);
                vec3 dark = vec3(0.025, 0.027, 0.018);
                diffuseColor.rgb = mix(dark, olive, smoothstep(0.08, 0.55, l)) * (0.75 + 0.5 * l);
              }`,
            );
          };
          m.customProgramCacheKey = () => 'fl-soldier-olive';
        }
        this.materials[o.material.name] = m;
      }
    });

    // A light rifle to sling on each soldier (the player's rifle model, re-used).
    this.slungRifle = assets.models.bolt_action_rifle_7_62.scene.clone(true);
    this.slungRifle.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
    const crateTemplate = assets.models.wooden_military_crate.scene;
    this.crateTemplate = crateTemplate;

    // Cover the soldiers know about: [x, z, radius, tall]
    this.cover = [
      [SENTRY_POST.x + 5, FENCE_Z - 3.2, 1.4, false],
      [SENTRY_POST.x - 2.4, FENCE_Z, 0.3, false],
      [ROADBLOCK.x - 3, ROAD_Z + 1.4, 1.0, false],
      [ROADBLOCK.x + 2.5, ROAD_Z - 1.2, 1.0, false],
      [ROADBLOCK.x + 7, ROAD_Z + 1.6, 1.0, false],
      [ROADBLOCK.x + 4, ROAD_Z - 7, 1.5, false],
      [ROADBLOCK.x - 6.2, ROAD_Z - 4.8, 0.6, false],
      [SHED.x, SHED.z - SHED.d / 2, 3.0, true],
      [SHED.x - 3, SHED.z - 2.2, 0.9, false],
      [YARD.x0 + 8.4, YARD.z1 - 5.5, 0.9, false],
      [YARD.x1 - 6.4, YARD.z0 + 6.2, 0.8, false],
      [YARD.x0 + 22, YARD.z1 + 1.8, 1.4, false],
      [40, -610, 0.5, true],
      [-118, -748, 0.4, true],
      [-8, -772, 0.4, true],
    ];
  }

  get alive() {
    return this.soldiers.filter((s) => s.alive);
  }

  spawn(opts) {
    const s = new Soldier(this, this.template, opts);
    this.soldiers.push(s);
    (this.groups[opts.group] ||= []).push(s);
    return s;
  }

  populate() {
    // Sentry walking the fence by the gate at 300 m.
    const sentry = this.spawn({ name: 'sentry', group: 'fence', role: 'patrol', x: SENTRY_POST.x, z: FENCE_Z - 2, heading: Math.PI / 2 });
    sentry.patrol = [new THREE.Vector3(SENTRY_POST.x - 14, 0, FENCE_Z - 2.2), new THREE.Vector3(SENTRY_POST.x + 16, 0, FENCE_Z - 2.2)];
    // Two at the roadblock at 500 m.
    const rb1 = this.spawn({ name: 'rb1', group: 'road', role: 'idle', x: ROADBLOCK.x - 1, z: ROAD_Z - 3, heading: 0.4 });
    rb1.home = rb1.pos.clone();
    const rb2 = this.spawn({ name: 'rb2', group: 'road', role: 'patrol', x: ROADBLOCK.x + 4, z: ROAD_Z + 0.5, heading: -2.4 });
    rb2.patrol = [new THREE.Vector3(ROADBLOCK.x + 5, 0, ROAD_Z - 3.5), new THREE.Vector3(ROADBLOCK.x + 1, 0, ROAD_Z + 3.0)];
    // Yard guard at 700 m.
    const guard = this.spawn({ name: 'guard', group: 'yard', role: 'guard', x: TRACK.x + 4.5, z: YARD.z1 + 0.5, heading: 2.8 });
    guard.home = guard.pos.clone();
    // Troops in the truck (appear when it unloads).
    for (let i = 0; i < 4; i++) {
      const t = this.spawn({ name: `troop${i}`, group: 'yard', role: 'worker', x: 0, z: 0 });
      t.visible = false;
      t.root.visible = false;
      t.hiddenUntilUnload = true;
      t.workIndex = i;
    }
    const driver = this.spawn({ name: 'driver', group: 'yard', role: 'driver', x: 0, z: 0 });
    driver.visible = false;
    driver.root.visible = false;
    driver.hiddenUntilUnload = true;
    this.crateStock = 12;
    this.stacked = 0;
  }

  // ---------------------------------------------------------- perception ----

  schedule(time, fn) {
    this.events.push({ time, fn });
  }

  /** The player fired. Muzzle report reaches each soldier at the speed of sound. */
  onShot(time, from) {
    this.threat.shots++;
    this.threat.lastShot = time;
    for (const s of this.soldiers) {
      if (!s.visible || !s.alive) continue;
      const d = s.pos.distanceTo(from);
      this.schedule(time + d / SOUND, () => this.hear(s, time));
    }
    // Each report narrows down where the shooter is.
    if (!this.threat.known) {
      this.threat.known = true;
      this.threat.err = 0.9;
    } else {
      this.threat.err *= 0.6;
    }
    const ang = (this.rand() - 0.5) * 2 * this.threat.err;
    const dist = BARN_POS.length() > 0 ? 1 : 1;
    const c = new THREE.Vector3(-40, 0, -600); // where most of them are
    const toBarn = BARN_POS.clone().sub(c).setY(0);
    toBarn.applyAxisAngle(UP, ang).multiplyScalar(dist * (1 + (this.rand() - 0.5) * this.threat.err));
    this.threat.est.copy(c).add(toBarn);
  }

  hear(s, shotTime) {
    if (!s.alive || !s.visible) return;
    if (s.alert < 1) {
      s.alert = 1;
      s.lookYaw = 0;
      // Startle, then act after a beat.
      s.goal = { type: 'startle', until: this.now + 0.6 + this.rand() * 1.2 };
      s.speed = 0;
      this.truck.alarm();
    } else if (s.goal?.type === 'cover' && s.goal.arrived) {
      // Another shot: duck back down.
      s.posture = s.goal.tall ? 'crouch' : 'prone';
      s.peekUntil = 0;
    }
  }

  /** A round passed close or struck near someone: immediate reaction. */
  nearMiss(s, point) {
    if (!s.alive || !s.visible) return;
    const was = s.alert;
    s.alert = 2;
    this.truck.alarm();
    if (s.posture === 'downed' || s.posture === 'dragged') return;
    if (was < 2 || !(s.goal?.type === 'cover')) {
      s.goal = null;
      this.takeCover(s, true);
    } else {
      s.posture = s.goal.tall ? 'crouch' : 'prone';
      s.peekUntil = 0;
    }
  }

  takeCover(s, urgent) {
    const threat = this.threat.known ? this.threat.est : BARN_POS;
    let best = null;
    let bestD = urgent ? 22 : 35;
    // The truck is cover too.
    const covers = [...this.cover];
    if (this.truck.state !== 'waiting') {
      covers.push([this.truck.root.position.x, this.truck.root.position.z, 2.2, true]);
    }
    for (const [x, z, r, tall] of covers) {
      const away = new THREE.Vector3(x - threat.x, 0, z - threat.z).normalize();
      const p = new THREE.Vector3(x, 0, z).addScaledVector(away, r + 0.55);
      p.x += (this.rand() - 0.5) * 0.8;
      const d = p.distanceTo(s.pos);
      // Don't pick cover that means running toward the shooter.
      if (d < bestD) {
        bestD = d;
        best = { p, tall };
      }
    }
    if (best) {
      s.goal = { type: 'cover', point: best.p, tall: best.tall, arrived: false, since: this.now };
      s.posture = 'stand';
    } else {
      s.goal = { type: 'cover', point: s.pos.clone(), tall: false, arrived: true, since: this.now };
      s.posture = 'prone';
      s.faceToward(threat);
    }
  }

  /** A soldier was hit. */
  wound(s, part, time) {
    const lethal = part === 'head' || part === 'chest' || part === 'abdomen' || s.health === 'wounded';
    if (lethal) {
      s.health = 'dead';
      s.posture = 'dead';
      s.fallDir = this.rand() < 0.65 ? 1 : -1;
      s.deadPose = [
        (this.rand() - 0.5) * 0.6, -0.5 - this.rand() * 1.8, -0.3 - this.rand() * 1.5,
        (this.rand() - 0.5) * 0.8, this.rand() * 0.9, (this.rand() - 0.5) * 1.2,
      ];
      s.speed = 0;
      if (s.carry) this.dropCarry(s);
      // Whoever was dragging lets go.
      for (const o of this.soldiers) if (o.goal?.dragging && o.goal.target === s) o.goal = null;
      if (s.goal?.target && s.goal.dragging) s.goal.target.posture = 'downed';
    } else {
      s.health = 'wounded';
      s.posture = 'downed';
      s.fallDir = 1;
      s.speed = 0;
      if (s.carry) this.dropCarry(s);
      s.goal = { type: 'downed', since: time };
    }
    s.alert = 2;
    // Everyone in the group sees it.
    for (const o of this.groups[s.group] || []) {
      if (o !== s && o.alive && o.visible && o.pos.distanceTo(s.pos) < 60) {
        this.schedule(time + 0.3 + this.rand() * 0.6, () => this.nearMiss(o, s.pos));
      }
    }
    if (s.health === 'wounded') {
      // A friend may come to drag him in once things settle for a moment.
      this.schedule(time + 4 + this.rand() * 5, () => this.tryRescue(s));
    }
    this.truck.alarm();
  }

  tryRescue(w) {
    if (w.health !== 'wounded' || w.posture === 'dragged') return;
    const helpers = (this.groups[w.group] || []).filter(
      (o) => o.alive && o.health === 'ok' && o.visible && o.pos.distanceTo(w.pos) < 35 && !o.goal?.dragging,
    );
    if (!helpers.length) return;
    helpers.sort((a, b) => a.pos.distanceTo(w.pos) - b.pos.distanceTo(w.pos));
    const h = helpers[0];
    h.goal = { type: 'rescue', target: w, phase: 'go' };
    h.posture = 'stand';
  }

  dropCarry(s) {
    if (!s.carry) return;
    s.carry.position.y = 0;
    s.carry = null;
  }

  // -------------------------------------------------------------- bullets ----

  /**
   * Test a bullet path segment against every soldier. Also reports near misses.
   * Returns the earliest hit {soldier, part, t, point} or null.
   */
  testSegment(p0, p1) {
    let best = null;
    const mid = _v.addVectors(p0, p1).multiplyScalar(0.5);
    const half = p0.distanceTo(p1) / 2;
    for (const s of this.soldiers) {
      if (!s.visible) continue;
      if (s.pos.distanceTo(mid) > half + 3) continue;
      s.root.updateMatrixWorld(true);
      s.updateCapsules();
      for (let i = 0; i < CAPSULES.length; i++) {
        const c = s.capsules[i];
        const r = CAPSULES[i][2];
        const { dist, t } = segSegDistance(p0, p1, c.a, c.b);
        if (dist < r && (!best || t < best.t)) {
          best = { soldier: s, part: CAPSULES[i][3], t, point: p0.clone().lerp(p1, t) };
        }
      }
    }
    return best;
  }

  /** Called with each bullet segment: anyone within a few metres hears the crack. */
  crackNear(p0, p1, time, heard) {
    for (const s of this.soldiers) {
      if (!s.visible || !s.alive || heard.has(s)) continue;
      if (Math.abs(s.pos.z - p1.z) > 8) continue;
      const c = s.pos.clone().setY(1.2);
      const { dist } = segSegDistance(p0, p1, c, c);
      if (dist < 5) {
        heard.add(s);
        this.schedule(time + 0.05, () => this.nearMiss(s, c));
      }
    }
  }

  onImpact(point, time) {
    for (const s of this.soldiers) {
      if (!s.visible || !s.alive) continue;
      const d = s.pos.distanceTo(point);
      if (d < 12) this.schedule(time + 0.1 + d * 0.02, () => this.nearMiss(s, point));
    }
  }

  // --------------------------------------------------------------- update ----

  update(dt, time) {
    this.now = time;
    // Fire due perception events.
    if (this.events.length) {
      const due = this.events.filter((e) => e.time <= time);
      this.events = this.events.filter((e) => e.time > time);
      for (const e of due) e.fn();
    }
    this.updateTruckCrew(time);
    const yard = this.groups.yard || [];
    for (const s of this.soldiers) {
      if (s.visible && s.alive) this.think(s, dt, time);
      s.update(dt, time);
    }
    // Pull back when a group has lost half its people.
    for (const [name, members] of Object.entries(this.groups)) {
      const seen = members.filter((m) => m.visible);
      if (!seen.length) continue;
      const lost = seen.filter((m) => m.down).length;
      if (lost >= Math.ceil(seen.length / 2) && !this[`retreat_${name}`]) {
        this[`retreat_${name}`] = true;
        for (const m of seen) {
          if (m.alive && m.health === 'ok') {
            this.schedule(time + 2 + this.rand() * 6, () => {
              if (m.alive && m.health === 'ok') m.goal = { type: 'retreat', point: this.retreatPoint(m) };
            });
          }
        }
      }
    }
    void yard;
  }

  retreatPoint(s) {
    // Away from the barn, toward the tree line behind the targets.
    const away = s.pos.clone().sub(BARN_POS).setY(0).normalize();
    const p = s.pos.clone().addScaledVector(away, 140 + this.rand() * 60);
    p.x += (this.rand() - 0.5) * 40;
    return p;
  }

  updateTruckCrew(time) {
    const truck = this.truck;
    if (truck.state !== 'stopped') return;
    const crew = this.soldiers.filter((s) => s.hiddenUntilUnload);
    if (!crew.length) return;
    const early = truck.stopEarly && !truck.unloadReady;
    if (!truck.unloadReady && !early) return;
    if (this.nextDismount && time < this.nextDismount) return;
    const s = crew[0];
    s.hiddenUntilUnload = false;
    s.visible = true;
    s.root.visible = true;
    const p = s.role === 'driver' ? truck.sideDoorPoint(new THREE.Vector3()) : truck.tailPoint(new THREE.Vector3());
    p.x += (this.rand() - 0.5) * 0.6;
    s.pos.copy(p);
    s.heading = s.headingTarget = truck.root.rotation.y - Math.PI / 2;
    this.nextDismount = time + 1.1 + this.rand() * 0.8;
    if (this.threat.known) {
      s.alert = 2;
      this.takeCover(s, false);
    } else {
      s.goal = null;
    }
  }

  think(s, dt, time) {
    const g = s.goal;
    const threat = this.threat.known ? this.threat.est : BARN_POS;

    // Wounded: lie still, then try to crawl to cover.
    if (s.health === 'wounded') {
      if (s.posture === 'dragged') return;
      s.posture = 'downed';
      if (time - (g?.since ?? time) > 3) {
        if (!g.crawlTo) {
          let best = null;
          let bd = 14;
          for (const [x, z, r] of this.cover) {
            const away = new THREE.Vector3(x - threat.x, 0, z - threat.z).normalize();
            const p = new THREE.Vector3(x, 0, z).addScaledVector(away, r + 0.5);
            const d = p.distanceTo(s.pos);
            if (d < bd) { bd = d; best = p; }
          }
          g.crawlTo = best || 'none';
        }
        if (g.crawlTo !== 'none' && g.crawlTo) {
          const was = s.heading;
          s.moveTo(dt, g.crawlTo, 0.22);
          s.heading = was + Math.atan2(Math.sin(s.headingTarget - was), Math.cos(s.headingTarget - was)) * Math.min(1, dt);
        } else s.speed = 0;
      }
      return;
    }

    if (!g) {
      // Routine.
      if (s.alert >= 1) {
        this.takeCover(s, false);
        return;
      }
      this.routine(s, dt, time);
      return;
    }

    switch (g.type) {
      case 'wait':
        s.speed = 0;
        if (time > g.until) s.goal = null;
        break;
      case 'walk':
        if (s.moveTo(dt, g.point, 1.35)) s.goal = g.then || null;
        break;
      case 'startle':
        s.speed = 0;
        s.faceToward(threat);
        s.lookYaw = Math.sin(time * 2.5) * 0.5;
        if (time > g.until) {
          s.lookYaw = 0;
          this.takeCover(s, false);
        }
        break;
      case 'cover': {
        if (!g.arrived) {
          s.posture = 'stand';
          if (s.moveTo(dt, g.point, 3.9)) {
            g.arrived = true;
            g.at = time;
            s.posture = g.tall ? 'crouch' : 'prone';
            s.faceToward(threat);
            s.peekAt = time + 6 + this.rand() * 10;
          }
          break;
        }
        s.speed = 0;
        s.faceToward(threat);
        // Peek now and then to look for the shooter: this is when they are exposed.
        if (s.peekAt && time > s.peekAt) {
          s.posture = g.tall ? 'stand' : 'crouch';
          s.peekUntil = time + 1.5 + this.rand() * 2.5;
          s.peekAt = 0;
        }
        if (s.peekUntil && time > s.peekUntil) {
          s.posture = g.tall ? 'crouch' : 'prone';
          s.peekUntil = 0;
          s.peekAt = time + 7 + this.rand() * 12;
        }
        s.lookYaw = s.peekUntil ? Math.sin(time * 1.3 + s.pos.x) * 0.35 : 0;
        // Long quiet: get up and search, looking toward where the shots came from.
        if (time - this.threat.lastShot > 50 + this.rand() * 0.1 && time - g.at > 40) {
          s.posture = 'stand';
          s.goal = { type: 'search', until: time + 20 + this.rand() * 20, point: g.point.clone().add(new THREE.Vector3((this.rand() - 0.5) * 8, 0, (this.rand() - 0.5) * 8)) };
        }
        break;
      }
      case 'search':
        if (s.moveTo(dt, g.point, 1.0)) {
          s.faceToward(threat);
          s.lookYaw = Math.sin(time * 0.9 + s.pos.z) * 0.6;
        }
        if (time > g.until) {
          s.lookYaw = 0;
          s.goal = null;
          s.alert = 0.5; // uneasy but back to work
          this.routine(s, dt, time);
        }
        break;
      case 'rescue': {
        const w = g.target;
        if (w.health !== 'wounded') {
          s.goal = null;
          this.takeCover(s, false);
          break;
        }
        s.posture = 'stand';
        if (g.phase === 'go') {
          if (s.moveTo(dt, w.pos, 3.6)) {
            g.phase = 'drag';
            g.dragging = true;
            g.backward = true;
            w.posture = 'dragged';
            w.fallDir = -1;
            // Drag toward cover away from the shooter.
            let best = null;
            let bd = 40;
            for (const [x, z, r] of this.cover) {
              const away = new THREE.Vector3(x - threat.x, 0, z - threat.z).normalize();
              const p = new THREE.Vector3(x, 0, z).addScaledVector(away, r + 1.2);
              const d = p.distanceTo(s.pos);
              if (d < bd) { bd = d; best = p; }
            }
            g.to = best || s.pos.clone().add(s.pos.clone().sub(threat).setY(0).normalize().multiplyScalar(15));
          }
        } else {
          // Walk backwards dragging him by the harness.
          const dir = g.to.clone().sub(s.pos).setY(0);
          const d = dir.length();
          if (d < 0.5) {
            g.dragging = false;
            g.backward = false;
            w.posture = 'downed';
            w.goal = { type: 'downed', since: time, crawlTo: 'none' };
            s.goal = { type: 'cover', point: s.pos.clone(), tall: false, arrived: true, at: time, since: time };
            s.posture = 'crouch';
            break;
          }
          dir.normalize();
          s.pos.addScaledVector(dir, Math.min(d, 0.9 * dt));
          s.speed = 0.9;
          s.headingTarget = Math.atan2(-dir.x, -dir.z);
          s.heading = s.headingTarget;
          w.pos.copy(s.pos).addScaledVector(dir, -1.0);
          w.heading = s.heading + Math.PI;
        }
        break;
      }
      case 'retreat':
        s.posture = 'stand';
        if (s.moveTo(dt, g.point, 4.0)) {
          s.goal = { type: 'cover', point: s.pos.clone(), tall: false, arrived: true, at: time, since: time };
          s.posture = 'prone';
          s.retreated = true;
        }
        break;
      case 'work':
        this.work(s, dt, time);
        break;
      default:
        s.goal = null;
    }
  }

  routine(s, dt, time) {
    if (s.role === 'patrol' && s.patrol) {
      const i = s.patrolI || 0;
      s.goal = { type: 'walk', point: s.patrol[i], then: { type: 'wait', until: time + 4 + this.rand() * 6 } };
      s.patrolI = 1 - i;
      return;
    }
    if (s.role === 'guard' || s.role === 'idle') {
      // Stand about; drift between home and a nearby spot, glancing around.
      const home = s.home || s.pos.clone();
      const p = home.clone().add(new THREE.Vector3((this.rand() - 0.5) * 6, 0, (this.rand() - 0.5) * 4));
      s.goal = { type: 'walk', point: p, then: { type: 'wait', until: time + 6 + this.rand() * 10 } };
      return;
    }
    if (s.role === 'worker') {
      s.goal = { type: 'work', phase: 'toTruck' };
      return;
    }
    if (s.role === 'driver') {
      const p = this.truck.sideDoorPoint(new THREE.Vector3());
      p.add(new THREE.Vector3((this.rand() - 0.5) * 5, 0, (this.rand() - 0.5) * 5));
      s.goal = { type: 'walk', point: p, then: { type: 'wait', until: time + 8 + this.rand() * 12 } };
    }
  }

  work(s, dt, time) {
    const g = s.goal;
    const truck = this.truck;
    if (g.phase === 'toTruck') {
      if (this.crateStock <= 0) {
        s.goal = { type: 'wait', until: time + 20 };
        return;
      }
      const tail = truck.tailPoint(new THREE.Vector3());
      tail.x += (s.workIndex - 1.5) * 0.9;
      if (s.moveTo(dt, tail, 1.4)) {
        g.phase = 'pick';
        g.until = time + 1.2 + this.rand();
        s.faceToward(truck.root.position);
      }
    } else if (g.phase === 'pick') {
      s.speed = 0;
      if (time > g.until) {
        this.crateStock--;
        const crate = this.crateTemplate.clone(true);
        crate.scale.setScalar(0.55);
        crate.traverse((o) => { if (o.isMesh) o.castShadow = true; });
        this.scene.add(crate);
        s.carry = crate;
        g.carrying = true;
        const spot = STACK_SPOTS[this.stacked % STACK_SPOTS.length];
        const layer = Math.floor(this.stacked / STACK_SPOTS.length);
        g.drop = new THREE.Vector3(spot[0] + (this.rand() - 0.5) * 0.2, layer * 0.27, spot[1]);
        this.stacked++;
        g.phase = 'carry';
      }
    } else if (g.phase === 'carry') {
      if (s.moveTo(dt, g.drop, 1.15)) {
        g.phase = 'put';
        g.until = time + 0.9;
      }
    } else if (g.phase === 'put') {
      s.speed = 0;
      if (time > g.until && s.carry) {
        s.carry.position.copy(g.drop).addScaledVector(s.forward(new THREE.Vector3()), 0.4);
        s.carry.rotation.y = this.rand() * 0.3;
        s.carry = null;
        g.carrying = false;
        g.phase = 'toTruck';
      }
    }
  }
}
