import * as THREE from 'three';

// Simple analytic bullet colliders: oriented boxes, vertical cylinders and the
// ground plane. Soldiers use their own bone capsules (see actors/soldiers.js).

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class Colliders {
  constructor() {
    this.boxes = []; // {inv: Matrix4, half: Vector3, surface, owner, object?, local?}
    this.cylinders = []; // {x, z, r, h, surface}
  }

  /** Box given by a centre/size in the local frame of `object` (kept in sync if dynamic). */
  addBox({ object = null, matrix = null, center = [0, 0, 0], size = [1, 1, 1], surface = 'wood', owner = null, dynamic = false }) {
    const local = new THREE.Matrix4().makeTranslation(center[0], center[1], center[2]);
    const entry = { inv: new THREE.Matrix4(), half: new THREE.Vector3(size[0] / 2, size[1] / 2, size[2] / 2), surface, owner, object, local, dynamic, matrix };
    this._refresh(entry);
    this.boxes.push(entry);
    return entry;
  }

  _refresh(e) {
    const m = new THREE.Matrix4();
    if (e.object) {
      e.object.updateWorldMatrix(true, false);
      m.copy(e.object.matrixWorld);
    } else if (e.matrix) m.copy(e.matrix);
    m.multiply(e.local);
    e.inv.copy(m).invert();
  }

  /** Box from a world-space AABB of an object (static props). */
  addObjectBounds(object, surface, shrink = 0.9) {
    object.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(object);
    const c = bb.getCenter(new THREE.Vector3());
    const s = bb.getSize(new THREE.Vector3()).multiplyScalar(shrink);
    return this.addBox({ matrix: new THREE.Matrix4(), center: [c.x, c.y, c.z], size: [s.x, s.y, s.z], surface });
  }

  addCylinder(x, z, r, h, surface = 'wood') {
    this.cylinders.push({ x, z, r, h, surface });
  }

  update() {
    for (const e of this.boxes) if (e.dynamic) this._refresh(e);
  }

  /**
   * First hit along segment p0->p1 (world). Returns {t, point, normal, surface, owner} or null.
   */
  raycast(p0, p1) {
    let best = null;
    const dir = _b.subVectors(p1, p0);
    // Ground plane y = 0
    if (p1.y <= 0 && p0.y > 0) {
      const t = p0.y / (p0.y - p1.y);
      best = { t, point: p0.clone().addScaledVector(dir, t), normal: new THREE.Vector3(0, 1, 0), surface: 'ground', owner: null };
    }
    for (const e of this.boxes) {
      const lp0 = _a.copy(p0).applyMatrix4(e.inv);
      const lp1 = new THREE.Vector3().copy(p1).applyMatrix4(e.inv);
      const hit = segBox(lp0, lp1, e.half);
      if (hit && (!best || hit.t < best.t)) {
        best = { t: hit.t, point: p0.clone().addScaledVector(dir, hit.t), normal: null, surface: e.surface, owner: e.owner };
      }
    }
    for (const c of this.cylinders) {
      const t = segCylinder(p0, dir, c);
      if (t !== null && (!best || t < best.t)) {
        best = { t, point: p0.clone().addScaledVector(dir, t), normal: null, surface: c.surface, owner: null };
      }
    }
    return best;
  }
}

function segBox(p0, p1, half) {
  let tmin = 0;
  let tmax = 1;
  for (const ax of ['x', 'y', 'z']) {
    const d = p1[ax] - p0[ax];
    if (Math.abs(d) < 1e-9) {
      if (p0[ax] < -half[ax] || p0[ax] > half[ax]) return null;
    } else {
      let t1 = (-half[ax] - p0[ax]) / d;
      let t2 = (half[ax] - p0[ax]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return { t: tmin };
}

function segCylinder(p0, d, c) {
  const ox = p0.x - c.x;
  const oz = p0.z - c.z;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-12) return null;
  const b = 2 * (ox * d.x + oz * d.z);
  const cc = ox * ox + oz * oz - c.r * c.r;
  const disc = b * b - 4 * a * cc;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) return null;
  const y = p0.y + d.y * t;
  if (y < 0 || y > c.h) return null;
  return t;
}

/** Closest distance between segment p0->p1 and segment a->b; returns {dist, t}. */
export function segSegDistance(p0, p1, a, b) {
  const d1 = new THREE.Vector3().subVectors(p1, p0);
  const d2 = new THREE.Vector3().subVectors(b, a);
  const r = new THREE.Vector3().subVectors(p0, a);
  const A = d1.dot(d1);
  const E = d2.dot(d2);
  const F = d2.dot(r);
  let s;
  let t;
  if (A <= 1e-12 && E <= 1e-12) return { dist: r.length(), t: 0 };
  if (A <= 1e-12) { s = 0; t = THREE.MathUtils.clamp(F / E, 0, 1); }
  else {
    const C = d1.dot(r);
    if (E <= 1e-12) { t = 0; s = THREE.MathUtils.clamp(-C / A, 0, 1); }
    else {
      const B = d1.dot(d2);
      const den = A * E - B * B;
      s = den !== 0 ? THREE.MathUtils.clamp((B * F - C * E) / den, 0, 1) : 0;
      t = (B * s + F) / E;
      if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-C / A, 0, 1); }
      else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((B - C) / A, 0, 1); }
    }
  }
  const c1 = p0.clone().addScaledVector(d1, s);
  const c2 = a.clone().addScaledVector(d2, t);
  return { dist: c1.distanceTo(c2), t: s };
}
