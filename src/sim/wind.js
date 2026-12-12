// Spatially and temporally varying wind. One field drives everything that shows
// or feels wind: bullets, grass, trees, smoke, dust, mirage and the wind meter.
//
// Structure (all deterministic from a seed):
//   mean wind     slowly wandering direction and speed (minutes)
//   gusts/lulls   a temporal envelope carried downwind with the mean flow,
//                 so a gust reaches different places at different times
//   patches       spatial noise ~200 m across, also advected with the flow,
//                 so the wind at the barn is not the wind at 700 m
//   boundary layer  log profile: slower near the ground

function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h & 0xffffff) / 0xffffff; // [0,1]
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth value noise in [-1, 1]. */
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz, seed);
  const x00 = c(0, 0, 0) + u * (c(1, 0, 0) - c(0, 0, 0));
  const x10 = c(0, 1, 0) + u * (c(1, 1, 0) - c(0, 1, 0));
  const x01 = c(0, 0, 1) + u * (c(1, 0, 1) - c(0, 0, 1));
  const x11 = c(0, 1, 1) + u * (c(1, 1, 1) - c(0, 1, 1));
  const y0 = x00 + v * (x10 - x00);
  const y1 = x01 + v * (x11 - x01);
  return (y0 + w * (y1 - y0)) * 2 - 1;
}

export function noise1(t, seed = 0) {
  return noise3(t, 0.5, 0.5, seed);
}

const Z0 = 0.05; // roughness length of short grass, m
const REF_H = 10;

/** Boundary-layer speed factor relative to 10 m height. */
export function heightFactor(y) {
  const h = Math.max(y, 0.15);
  return Math.min(1.15, Math.max(0.25, Math.log(h / Z0) / Math.log(REF_H / Z0)));
}

export class WindField {
  constructor({ seed = 7, baseSpeed = 4.2, baseDirection = 0.15 } = {}) {
    this.seed = seed;
    this.baseSpeed = baseSpeed; // m/s at 10 m
    // Direction the air moves TOWARD, radians in the XZ plane measured from +X
    // toward -Z (downrange). 0 = full-value wind blowing left to right.
    this.baseDirection = baseDirection;
  }

  /** Mean flow at time t: {dir, speed, x, z}. */
  mean(t) {
    const s = this.seed;
    const dir =
      this.baseDirection +
      0.55 * noise1(t / 95, s + 1) +
      0.2 * noise1(t / 31, s + 2);
    const speed = Math.max(
      0.6,
      this.baseSpeed * (1 + 0.35 * noise1(t / 80, s + 3) + 0.15 * noise1(t / 23, s + 4)),
    );
    return { dir, speed, x: Math.cos(dir) * speed, z: -Math.sin(dir) * speed };
  }

  /** Gust envelope multiplier at a point (carried downwind). */
  gust(x, z, t) {
    const m = this.mean(t);
    const ux = m.x / m.speed;
    const uz = m.z / m.speed;
    // Retarded time: a gust front moves with the mean wind.
    const along = x * ux + z * uz;
    const tr = t - along / Math.max(m.speed, 1);
    const s = this.seed;
    const g =
      0.32 * noise1(tr / 9.0, s + 11) +
      0.18 * noise1(tr / 3.7, s + 12) +
      0.08 * noise1(tr / 1.3, s + 13);
    // Gusts are sharper than lulls.
    return 1 + (g > 0 ? g * 1.25 : g);
  }

  /** Air velocity {x, y, z} at a point. */
  sample(x, y, z, t) {
    const m = this.mean(t);
    const s = this.seed;
    // Advect the spatial pattern with the flow (Taylor's frozen turbulence).
    const ax = x - m.x * t;
    const az = z - m.z * t;
    const L = 170;
    const patch = 0.42 * noise3(ax / L, az / L, t / 45, s + 21) + 0.14 * noise3(ax / 70, az / 70, t / 12, s + 22);
    const turn = 0.45 * noise3(ax / 230, az / 230, t / 60, s + 23) + 0.12 * noise3(ax / 90, az / 90, t / 15, s + 24);
    const speed = m.speed * Math.max(0.05, (1 + patch) * this.gust(x, z, t)) * heightFactor(y);
    const dir = m.dir + turn;
    return { x: Math.cos(dir) * speed, y: 0, z: -Math.sin(dir) * speed };
  }

  /** Crosswind (+ = blowing left-to-right for a shooter facing -Z) averaged along a path. */
  averageCrosswind(from, to, t, n = 24) {
    let sum = 0;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    // Right-hand unit vector when looking along (dx, dz).
    const rx = -dz / len;
    const rz = dx / len;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const y = from.y + (to.y - from.y) * f + 1.5 * Math.sin(Math.PI * f);
      const w = this.sample(from.x + dx * f, y, from.z + dz * f, t);
      sum += w.x * rx + w.z * rz;
    }
    return sum / n;
  }
}

/**
 * Handheld wind meter (vane-mounted impeller). Reads only where it is held,
 * lags the air with a first-order response and has a little sensor noise.
 */
export class WindMeter {
  constructor() {
    this.speed = 0;
    this.dirFrom = 0;
    this.spinUp = 0;
    this.avgSum = 0;
    this.avgN = 0;
    this.avgTimer = 0;
  }

  reset() {
    this.speed = 0;
    this.spinUp = 0;
    this.avgSum = 0;
    this.avgN = 0;
    this.avgTimer = 0;
  }

  /** Integrate the reading. `air` is the true air velocity at the meter. */
  update(dt, air, facingYaw) {
    const trueSpeed = Math.hypot(air.x, air.z);
    this.spinUp = Math.min(1, this.spinUp + dt / 1.2);
    const tau = 0.9;
    this.speed += (trueSpeed - this.speed) * Math.min(1, dt / tau);
    // Direction the wind comes FROM, as an angle relative to where the shooter faces.
    const fromX = -air.x;
    const fromZ = -air.z;
    const worldFrom = Math.atan2(fromX, -fromZ); // 0 = from straight ahead (downrange)
    let rel = worldFrom - facingYaw;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const k = Math.min(1, dt / 1.5);
    const d = Math.atan2(Math.sin(rel - this.dirFrom), Math.cos(rel - this.dirFrom));
    this.dirFrom += d * k;
    this.avgTimer += dt;
    if (this.spinUp >= 1) {
      this.avgSum += this.speed * dt;
      this.avgN += dt;
    }
  }

  /** Values shown on the LCD, or null while the impeller spins up. */
  display() {
    if (this.spinUp < 1) return null;
    const clock = ((this.dirFrom / (Math.PI * 2)) * 12 + 12) % 12;
    return {
      speed: this.speed,
      avg: this.avgN > 2 ? this.avgSum / this.avgN : null,
      clock: clock < 0.5 ? 12 : clock,
    };
  }
}
