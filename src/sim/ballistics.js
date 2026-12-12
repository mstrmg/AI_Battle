// Point-mass external ballistics with the standard G7 drag model.
// Everything is SI: metres, seconds, kilograms. World axes follow three.js:
// +Y up, the barn looks down -Z. Wind is a velocity of the air (where it blows TO).
//
// Deliberately NOT modelled (see design doc "Not in this game"): temperature,
// altitude, humidity. Air is ICAO standard sea level.

export const GRAVITY = 9.80665;
export const AIR_DENSITY = 1.225; // kg/m^3, ICAO sea level
export const SPEED_OF_SOUND = 340.29; // m/s at 15 C

// Standard G7 drag table (Mach, Cd). Source: published G7 reference function
// as used by JBM / Litz. Interpolated linearly.
const G7 = [
  [0.0, 0.1198], [0.05, 0.1197], [0.1, 0.1196], [0.15, 0.1194], [0.2, 0.1193],
  [0.25, 0.1194], [0.3, 0.1194], [0.35, 0.1194], [0.4, 0.1193], [0.45, 0.1193],
  [0.5, 0.1194], [0.55, 0.1193], [0.6, 0.1194], [0.65, 0.1197], [0.7, 0.1202],
  [0.725, 0.1207], [0.75, 0.1215], [0.775, 0.1226], [0.8, 0.1242], [0.825, 0.1266],
  [0.85, 0.1306], [0.875, 0.1368], [0.9, 0.1464], [0.925, 0.166], [0.95, 0.2054],
  [0.975, 0.2993], [1.0, 0.3803], [1.025, 0.4015], [1.05, 0.4043], [1.075, 0.4034],
  [1.1, 0.4014], [1.125, 0.3987], [1.15, 0.3955], [1.2, 0.3884], [1.25, 0.381],
  [1.3, 0.3732], [1.35, 0.3657], [1.4, 0.358], [1.5, 0.344], [1.55, 0.3376],
  [1.6, 0.3315], [1.65, 0.326], [1.7, 0.3209], [1.75, 0.316], [1.8, 0.3117],
  [1.85, 0.3078], [1.9, 0.3042], [1.95, 0.301], [2.0, 0.298], [2.05, 0.2951],
  [2.1, 0.2922], [2.15, 0.2892], [2.2, 0.2864], [2.25, 0.2835], [2.3, 0.2807],
  [2.35, 0.2779], [2.4, 0.2752], [2.45, 0.2725], [2.5, 0.2697], [2.55, 0.267],
  [2.6, 0.2643], [2.65, 0.2615], [2.7, 0.2588], [2.75, 0.2561], [2.8, 0.2533],
  [2.85, 0.2506], [2.9, 0.2479], [2.95, 0.2451], [3.0, 0.2424], [3.1, 0.2368],
  [3.2, 0.2313], [3.3, 0.2258], [3.4, 0.2205], [3.5, 0.2154], [3.6, 0.2106],
  [3.7, 0.206], [3.8, 0.2017], [3.9, 0.1975], [4.0, 0.1935], [4.2, 0.1861],
  [4.4, 0.1793], [4.6, 0.173], [4.8, 0.1672], [5.0, 0.1618],
];

export function g7Cd(mach) {
  if (mach <= G7[0][0]) return G7[0][1];
  const last = G7[G7.length - 1];
  if (mach >= last[0]) return last[1];
  let lo = 0;
  let hi = G7.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (G7[mid][0] <= mach) lo = mid; else hi = mid;
  }
  const [m0, c0] = G7[lo];
  const [m1, c1] = G7[hi];
  return c0 + ((mach - m0) / (m1 - m0)) * (c1 - c0);
}

const LB_PER_IN2_TO_KG_PER_M2 = 703.0696;

// The rifle: a 7.62x51 bolt gun with 175 gr match bullets, 1:10" twist.
export const RIFLE = {
  name: '7.62x51 bolt action, 175 gr HPBT',
  muzzleVelocity: 790, // m/s (~2590 fps)
  muzzleVelocitySD: 4, // m/s shot to shot
  bcG7: 0.243, // lb/in^2
  massKg: 0.01134,
  diameterM: 0.00782,
  sightHeight: 0.045, // scope centre above bore, metres
  zeroRange: 100,
  // Rifle + ammo precision as angular SD (mrad, per axis). ~0.75 MOA groups.
  dispersionMil: 0.055,
  // Spin drift (Litz' empirical fit) with gyroscopic stability Sg ~1.6.
  stabilitySg: 1.6,
  twistRightHand: true,
};

export function dragCoefficientK(bcG7) {
  // a = (pi/8) * rho * Cd_ref(M) * v^2 / BC   (BC in kg/m^2)
  return (Math.PI / 8) * AIR_DENSITY / (bcG7 * LB_PER_IN2_TO_KG_PER_M2);
}

/**
 * Litz spin-drift approximation. Returns lateral drift in metres after `t` seconds
 * of flight (positive = to the right for a right-hand twist).
 */
export function spinDrift(t, sg = RIFLE.stabilitySg) {
  const inches = 1.25 * (sg + 1.2) * Math.pow(Math.max(t, 0), 1.83);
  return inches * 0.0254;
}

/**
 * Mutable projectile state. Integrates with a 2nd-order (Heun) scheme.
 * windAt(x, y, z, t) -> {x, y?, z} must return the air velocity at a point.
 */
export class Projectile {
  constructor({ position, velocity, time = 0, bc = RIFLE.bcG7 }) {
    this.p = { x: position.x, y: position.y, z: position.z };
    this.v = { x: velocity.x, y: velocity.y, z: velocity.z };
    this.t = 0; // time of flight
    this.worldTime = time; // absolute game time at launch + t
    this.k = dragCoefficientK(bc);
    // Unit vector to the shooter's right when fired, for spin drift.
    const hx = velocity.x;
    const hz = velocity.z;
    const hl = Math.hypot(hx, hz) || 1;
    this.right = { x: -hz / hl, z: hx / hl };
  }

  _accel(px, py, pz, vx, vy, vz, t, windAt) {
    const w = windAt(px, py, pz, t);
    const rx = vx - w.x;
    const ry = vy - (w.y || 0);
    const rz = vz - w.z;
    const speed = Math.hypot(rx, ry, rz);
    const cd = g7Cd(speed / SPEED_OF_SOUND);
    const f = this.k * cd * speed;
    return { x: -f * rx, y: -f * ry - GRAVITY, z: -f * rz };
  }

  speed() {
    return Math.hypot(this.v.x, this.v.y, this.v.z);
  }

  /** Advance one step of `dt` seconds. */
  step(dt, windAt) {
    const { p, v } = this;
    const t0 = this.worldTime + this.t;
    const a0 = this._accel(p.x, p.y, p.z, v.x, v.y, v.z, t0, windAt);
    const pxe = p.x + v.x * dt;
    const pye = p.y + v.y * dt;
    const pze = p.z + v.z * dt;
    const vxe = v.x + a0.x * dt;
    const vye = v.y + a0.y * dt;
    const vze = v.z + a0.z * dt;
    const a1 = this._accel(pxe, pye, pze, vxe, vye, vze, t0 + dt, windAt);
    p.x += 0.5 * (v.x + vxe) * dt;
    p.y += 0.5 * (v.y + vye) * dt;
    p.z += 0.5 * (v.z + vze) * dt;
    v.x += 0.5 * (a0.x + a1.x) * dt;
    v.y += 0.5 * (a0.y + a1.y) * dt;
    v.z += 0.5 * (a0.z + a1.z) * dt;
    this.t += dt;
  }

  /** Position including spin drift (what actually hits things). */
  effectivePosition(out = {}) {
    const d = spinDrift(this.t);
    out.x = this.p.x + this.right.x * d;
    out.y = this.p.y;
    out.z = this.p.z + this.right.z * d;
    return out;
  }
}

const NO_WIND = () => ({ x: 0, y: 0, z: 0 });

/**
 * Fly a bullet down a flat range along -Z from the bore at (0, -sightHeight, 0)
 * with bore elevation `angle` (rad) above the line of sight. Returns samples at
 * each requested downrange distance: height relative to the line of sight,
 * lateral offset, time of flight and remaining speed.
 */
export function flyRange({
  angle,
  ranges,
  rifle = RIFLE,
  muzzleVelocity = rifle.muzzleVelocity,
  windAt = NO_WIND,
  dt = 0.0005,
  includeSpinDrift = true,
}) {
  const proj = new Projectile({
    position: { x: 0, y: -rifle.sightHeight, z: 0 },
    velocity: { x: 0, y: muzzleVelocity * Math.sin(angle), z: -muzzleVelocity * Math.cos(angle) },
    bc: rifle.bcG7,
  });
  const sorted = [...ranges].sort((a, b) => a - b);
  const out = [];
  let i = 0;
  let prev = { ...proj.p, t: 0 };
  const maxT = 5;
  while (i < sorted.length && proj.t < maxT) {
    proj.step(dt, windAt);
    const dist = -proj.p.z;
    while (i < sorted.length && dist >= sorted[i]) {
      const target = sorted[i];
      const f = (target - -prev.z) / (dist - -prev.z);
      const t = prev.t + f * (proj.t - prev.t);
      const y = prev.y + f * (proj.p.y - prev.y);
      let x = prev.x + f * (proj.p.x - prev.x);
      if (includeSpinDrift) x += spinDrift(t, rifle.stabilitySg);
      out.push({ range: target, drop: y, lateral: x, tof: t, speed: proj.speed() });
      i++;
    }
    prev = { ...proj.p, t: proj.t };
  }
  return out;
}

/** Bore angle (rad above line of sight) that zeroes the rifle at `zeroRange`. */
export function solveZeroAngle(rifle = RIFLE, zeroRange = rifle.zeroRange) {
  let lo = -0.01;
  let hi = 0.02;
  for (let k = 0; k < 60; k++) {
    const mid = 0.5 * (lo + hi);
    const [s] = flyRange({ angle: mid, ranges: [zeroRange], rifle, includeSpinDrift: false });
    if (s.drop > 0) hi = mid; else lo = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Data card: elevation (mil, up) needed at each range with the rifle zeroed at
 * 100 m, time of flight, and wind drift for a 1 m/s full-value crosswind.
 */
export function dopeTable(ranges, rifle = RIFLE) {
  const zero = solveZeroAngle(rifle);
  const calm = flyRange({ angle: zero, ranges, rifle, includeSpinDrift: true });
  const windy = flyRange({
    angle: zero,
    ranges,
    rifle,
    includeSpinDrift: true,
    windAt: () => ({ x: 1, y: 0, z: 0 }),
  });
  return calm.map((s, idx) => ({
    range: s.range,
    elevationMil: (-s.drop / s.range) * 1000,
    tof: s.tof,
    speed: s.speed,
    spinDriftMil: (s.lateral / s.range) * 1000,
    windMilPerMs: ((windy[idx].lateral - s.lateral) / s.range) * 1000,
  }));
}
