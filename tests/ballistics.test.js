import { describe, it, expect } from 'vitest';
import { g7Cd, flyRange, solveZeroAngle, dopeTable, spinDrift, RIFLE } from '../src/sim/ballistics.js';

describe('G7 drag table', () => {
  it('interpolates and peaks just above Mach 1', () => {
    expect(g7Cd(0.5)).toBeCloseTo(0.1194, 4);
    expect(g7Cd(1.05)).toBeGreaterThan(g7Cd(0.8));
    expect(g7Cd(2.3)).toBeCloseTo(0.2807, 4);
    expect(g7Cd(2.325)).toBeCloseTo((0.2807 + 0.2779) / 2, 4);
  });
});

describe('trajectory', () => {
  const zero = solveZeroAngle();

  it('crosses the line of sight at the 100 m zero', () => {
    const [s] = flyRange({ angle: zero, ranges: [100], includeSpinDrift: false });
    expect(Math.abs(s.drop)).toBeLessThan(0.001);
  });

  it('matches published 175 gr .308 dope within reason', () => {
    const t = Object.fromEntries(dopeTable([300, 500, 700]).map((r) => [r.range, r]));
    // Published 175 SMK @ ~2600 fps, 100 m zero: ~1.7 / ~4.1 / ~7.2 mil.
    expect(t[300].elevationMil).toBeGreaterThan(1.4);
    expect(t[300].elevationMil).toBeLessThan(1.9);
    expect(t[500].elevationMil).toBeGreaterThan(3.7);
    expect(t[500].elevationMil).toBeLessThan(4.5);
    expect(t[700].elevationMil).toBeGreaterThan(6.6);
    expect(t[700].elevationMil).toBeLessThan(8.0);
    // Still supersonic at 700 m, about 1.2 s of flight.
    expect(t[700].speed).toBeGreaterThan(380);
    expect(t[700].tof).toBeGreaterThan(1.1);
    expect(t[700].tof).toBeLessThan(1.35);
    // About half a mil of drift per m/s of full-value wind at 700 m.
    expect(t[700].windMilPerMs).toBeGreaterThan(0.4);
    expect(t[700].windMilPerMs).toBeLessThan(0.55);
  });

  it('is pushed downwind and drifts right with a right-hand twist', () => {
    const [calm] = flyRange({ angle: zero, ranges: [700], includeSpinDrift: false });
    const [windy] = flyRange({
      angle: zero, ranges: [700], includeSpinDrift: false, windAt: () => ({ x: 3, y: 0, z: 0 }),
    });
    expect(windy.lateral).toBeGreaterThan(calm.lateral + 0.8);
    expect(spinDrift(1.2)).toBeGreaterThan(0.08);
    expect(spinDrift(1.2)).toBeLessThan(0.2);
  });

  it('a head wind makes the bullet drop more than a tail wind', () => {
    const [head] = flyRange({ angle: zero, ranges: [700], windAt: () => ({ x: 0, y: 0, z: 5 }) });
    const [tail] = flyRange({ angle: zero, ranges: [700], windAt: () => ({ x: 0, y: 0, z: -5 }) });
    expect(head.drop).toBeLessThan(tail.drop);
  });

  it('slower muzzle velocity hits lower', () => {
    const [fast] = flyRange({ angle: zero, ranges: [700], muzzleVelocity: RIFLE.muzzleVelocity + 10 });
    const [slow] = flyRange({ angle: zero, ranges: [700], muzzleVelocity: RIFLE.muzzleVelocity - 10 });
    expect(slow.drop).toBeLessThan(fast.drop);
  });
});
