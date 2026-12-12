import { describe, it, expect } from 'vitest';
import { WindField, WindMeter, noise3, heightFactor } from '../src/sim/wind.js';

describe('wind field', () => {
  const wf = new WindField({ seed: 7 });

  it('noise stays in range and is deterministic', () => {
    for (let i = 0; i < 500; i++) {
      const n = noise3(i * 0.37, i * 0.11, i * 0.07, 3);
      expect(n).toBeGreaterThanOrEqual(-1);
      expect(n).toBeLessThanOrEqual(1);
    }
    expect(wf.sample(10, 3, -400, 12)).toEqual(new WindField({ seed: 7 }).sample(10, 3, -400, 12));
  });

  it('keeps speeds plausible for a breezy afternoon', () => {
    let min = Infinity, max = 0, sum = 0, n = 0;
    for (let t = 0; t < 1200; t += 1.7) {
      const w = wf.sample(0, 5, -350, t);
      const s = Math.hypot(w.x, w.z);
      min = Math.min(min, s); max = Math.max(max, s); sum += s; n++;
    }
    expect(sum / n).toBeGreaterThan(2);
    expect(sum / n).toBeLessThan(6);
    expect(max).toBeLessThan(13);
    expect(min).toBeGreaterThanOrEqual(0);
  });

  it('wind at the barn differs from wind at 700 m', () => {
    let diff = 0;
    for (let t = 0; t < 600; t += 5) {
      const a = wf.sample(0, 5, -2, t);
      const b = wf.sample(0, 5, -700, t);
      diff += Math.hypot(a.x - b.x, a.z - b.z);
    }
    expect(diff / 120).toBeGreaterThan(0.4);
  });

  it('is slower near the ground', () => {
    expect(heightFactor(0.5)).toBeLessThan(heightFactor(5));
  });

  it('meter reads the local wind after spinning up', () => {
    const m = new WindMeter();
    expect(m.display()).toBeNull();
    for (let i = 0; i < 300; i++) m.update(1 / 60, { x: 4, z: 0 }, 0);
    const d = m.display();
    expect(d.speed).toBeCloseTo(4, 1);
    // Air moving toward +X comes from the left: 9 o'clock.
    expect(d.clock).toBeCloseTo(9, 0);
  });
});

describe('700 m wind call difficulty', () => {
  // The barn meter must be a useful guide to the wind on the way to the yard,
  // but not a perfect one: the player is expected to also read downrange cues.
  it('barn reading differs from the path average by a meaningful but fair amount', () => {
    const wind = new WindField({ seed: 7 });
    const diffs = [];
    for (let i = 0; i < 200; i++) {
      const t = 40 + i * 4.3;
      const barn = wind.sample(0.15, 5.3, -0.5, t).x;
      let path = 0;
      for (let k = 0; k < 20; k++) {
        const f = (k + 0.5) / 20;
        path += wind.sample(-58 * f, 3, -690 * f, t + f * 1.2).x / 20;
      }
      diffs.push(Math.abs(path - barn));
    }
    diffs.sort((a, b) => a - b);
    const median = diffs[100];
    expect(median).toBeGreaterThan(0.3);
    expect(median).toBeLessThan(1.0);
  });
});
