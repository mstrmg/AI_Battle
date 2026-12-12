import * as THREE from 'three';
import { Projectile } from './ballistics.js';

// Bullets in flight. Each is a real point-mass trajectory integrated in game
// time (no hitscan): soldiers keep moving while it flies, the wind it meets is
// the wind where it is, and it lands where physics puts it.

const SUBSTEP = 1 / 1000;

export class Bullets {
  constructor({ wind, colliders, soldiers, effects, audio }) {
    this.wind = wind;
    this.colliders = colliders;
    this.soldiers = soldiers;
    this.effects = effects;
    this.audio = audio;
    this.live = [];
    this.log = [];
    this.windAt = (x, y, z, t) => this.wind.sample(x, y, z, t);
  }

  fire({ origin, direction, speed, time, meta = {} }) {
    const v = direction.clone().normalize().multiplyScalar(speed);
    const proj = new Projectile({ position: origin, velocity: v, time });
    this.live.push({ proj, meta, heard: new Set() });
  }

  update(dt, time) {
    const done = [];
    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    for (const b of this.live) {
      const target = time; // advance until bullet's clock catches up with game time
      let hit = null;
      while (b.proj.worldTime + b.proj.t < target && !hit) {
        b.proj.effectivePosition(p0);
        b.proj.step(SUBSTEP, this.windAt);
        b.proj.effectivePosition(p1);
        // Batch collision checks: every 10 substeps (~6 m) is plenty for the static world
        // but soldiers need the exact segment.
        const sHit = this.soldiers.testSegment(p0, p1);
        const wHit = this.colliders.raycast(p0, p1);
        if (sHit && (!wHit || sHit.t <= wHit.t)) hit = { kind: 'soldier', ...sHit };
        else if (wHit) hit = { kind: 'world', ...wHit };
        if (b.proj.t > 0.15) this.soldiers.crackNear(p0, p1, b.proj.worldTime + b.proj.t, b.heard);
        if (b.proj.t > 6 || p1.y < -2) {
          hit = { kind: 'lost', point: p1.clone() };
        }
      }
      if (hit) {
        const v = new THREE.Vector3(b.proj.v.x, b.proj.v.y, b.proj.v.z);
        const dist = hit.point.length();
        const record = {
          time: b.proj.worldTime,
          tof: b.proj.t,
          point: hit.point.clone(),
          kind: hit.kind,
          surface: hit.kind === 'soldier' ? 'flesh' : hit.surface,
          part: hit.part,
          speed: v.length(),
          meta: b.meta,
        };
        this.log.push(record);
        if (this.log.length > 50) this.log.shift();
        if (hit.kind === 'soldier') {
          this.effects.impact(hit.point, 'flesh', v);
          this.soldiers.wound(hit.soldier, hit.part, time);
          this.audio.impact(dist, 'flesh', 0);
        } else if (hit.kind === 'world') {
          this.effects.impact(hit.point, hit.surface, v);
          this.soldiers.onImpact(hit.point, time);
          this.audio.impact(dist, hit.surface, 0);
        }
        done.push(b);
        this.onRecord?.(record);
      }
    }
    if (done.length) this.live = this.live.filter((b) => !done.includes(b));
  }
}
