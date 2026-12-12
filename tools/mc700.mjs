// Monte Carlo of the 700 m yard shot: how often does a wind call made from the
// barn meter hit a torso? Usage: node tools/mc700.mjs [seed] [samples]
import { WindField } from '../src/sim/wind.js';
import { Projectile, RIFLE, solveZeroAngle } from '../src/sim/ballistics.js';
const seed = Number(process.argv[2] || 7);
const N = Number(process.argv[3] || 400);
const wind = new WindField({ seed });
const EYE = { x: 0, y: 4.6, z: 1.3 };
const TGT = { x: -58.5, y: 1.3, z: -690.3 };
const dx = TGT.x - EYE.x, dz = TGT.z - EYE.z, dy = TGT.y - EYE.y;
const R = Math.hypot(dx, dz);
const fwd = { x: dx / R, z: dz / R };
const right = { x: -fwd.z, z: fwd.x };
let rnd = 12345; const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
const windAt = (x, y, z, t) => wind.sample(x, y, z, t);
const calm = () => ({ x: 0, y: 0, z: 0 });

// Fly with given horizontal/vertical aim angles (rad, relative to line of sight)
function fly(yawOff, pitchOff, t0, wf, mv = RIFLE.muzzleVelocity) {
  const los = Math.atan2(dy, R);
  const pitch = los + pitchOff;
  const yaw = Math.atan2(fwd.z, fwd.x) + yawOff; // in xz
  const v = { x: Math.cos(pitch) * Math.cos(yaw) * mv, y: Math.sin(pitch) * mv, z: Math.cos(pitch) * Math.sin(yaw) * mv };
  const p = new Projectile({ position: { x: EYE.x + fwd.x * 1.05, y: EYE.y - 0.045, z: EYE.z + fwd.z * 1.05 }, velocity: v, time: t0 });
  const e = {};
  for (;;) { p.step(0.001, wf); p.effectivePosition(e); const along = (e.x - EYE.x) * fwd.x + (e.z - EYE.z) * fwd.z; if (along >= R) break; }
  const lat = (e.x - TGT.x) * right.x + (e.z - TGT.z) * right.z;
  return { lat, vert: e.y - TGT.y, tof: p.t };
}
// Elevation from calm-air flight (what the dope card gives) and lateral per m/s
let pitch = 0;
for (let i = 0; i < 6; i++) { const r = fly(0, pitch, 0, calm); pitch -= r.vert / R; }
const calmRes = fly(0, pitch, 0, calm);
const spinMil = calmRes.lat / R * 1000;
const dopeWindMil = 0.475; // per m/s full value at 700 (from card)
console.log(`R ${R.toFixed(0)} m  elev ${(pitch*1000).toFixed(2)} mil rel LOS  spin ${spinMil.toFixed(2)} mil  tof ${calmRes.tof.toFixed(2)}`);

// Barn meter reading: last ~2 s average at the window, speed and crosswind relative to LOS.
function barnCross(t) {
  let cx = 0; for (let k = 0; k < 8; k++) { const w = wind.sample(0.15, 5.3, -0.5, t - k * 0.25); cx += w.x * right.x + w.z * right.z; } return cx / 8;
}
function pathCross(t) {
  let cx = 0; const n = 30; for (let k = 0; k < n; k++) { const f = (k + 0.5) / n; const x = EYE.x + dx * f, z = EYE.z + dz * f, y = 4.6 + (1.3 - 4.6) * f + 3 * Math.sin(Math.PI * f); const w = wind.sample(x, y, z, t + f * 1.2); cx += w.x * right.x + w.z * right.z; } return cx / n;
}
const W = 0.21, H = 0.32; // torso half-width / half-height (chest+abdomen)
const stats = { barn: [], skill: [], path: [], nowind: [] };
const truth = [];
for (let i = 0; i < N; i++) {
  const tRead = 40 + rand() * 900;
  const tFire = tRead + 3.5; // lower meter, shoulder, settle
  const cBarn = barnCross(tRead);
  const cPath = pathCross(tFire);
  // fire with hold from a call (mil), spin drift corrected from card
  const shoot = (callMs) => {
    const hold = callMs * dopeWindMil + spinMil; // mil to hold INTO the wind (aim right if wind blows left)
    const yaw = (hold) / 1000; // aim right = positive lateral in our right frame
    const r = fly(-yaw + gauss() * RIFLE.dispersionMil / 1000, pitch + gauss() * RIFLE.dispersionMil / 1000, tFire, windAt, RIFLE.muzzleVelocity + gauss() * RIFLE.muzzleVelocitySD);
    return r;
  };
  // NOTE yaw sign: positive yawOff rotates toward +right? check with calm test below
  const rb = shoot(cBarn), rs = shoot(cBarn + gauss() * 0.7), rp = shoot(cPath), rn = shoot(0);
  for (const [k, r] of [['barn', rb], ['skill', rs], ['path', rp], ['nowind', rn]]) stats[k].push(r);
  truth.push({ cBarn, cPath });
}
// sanity: sign of yaw
const test = fly(0.001, pitch, 0, calm);
console.log('yaw +1 mil -> lat', (test.lat - calmRes.lat).toFixed(3), 'm');
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
for (const [k, arr] of Object.entries(stats)) {
  const hits = arr.filter(r => Math.abs(r.lat) < W && Math.abs(r.vert) < H).length;
  const lats = arr.map(r => Math.abs(r.lat));
  console.log(`${k.padEnd(7)} hit ${(100 * hits / arr.length).toFixed(0)}%   |lat| median ${pct(lats, 0.5).toFixed(2)} m  p90 ${pct(lats, 0.9).toFixed(2)} m`);
}
const diffs = truth.map(t => t.cPath - t.cBarn);
console.log('path-barn crosswind diff m/s: median |d|', pct(diffs.map(Math.abs), 0.5).toFixed(2), ' p90', pct(diffs.map(Math.abs), 0.9).toFixed(2), ' mean barn cross', (truth.reduce((a, t) => a + Math.abs(t.cBarn), 0) / N).toFixed(2), ' mean path', (truth.reduce((a, t) => a + Math.abs(t.cPath), 0) / N).toFixed(2));
