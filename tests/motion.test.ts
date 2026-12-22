import { expect, test } from 'vitest';
import { blendKeys, follow, type Follower } from '../src/motion';

const run = (dt: number, seconds: number, from: Follower, to: number) => {
  let f = from;
  for (let t = 0; t < seconds - 1e-9; t += dt) f = follow(f, to, dt);
  return f;
};

test('跟随：到位、不越过、与帧率无关', () => {
  let f: Follower = { at: 0, speed: 0 };
  for (let i = 0; i < 240; i++) {
    const n = follow(f, 1, 1 / 60);
    expect(n.at).toBeGreaterThanOrEqual(f.at);
    expect(n.at).toBeLessThanOrEqual(1);
    f = n;
  }
  expect(f).toEqual({ at: 1, speed: 0 });
  const slow = run(1 / 30, 0.2, { at: 0, speed: 0 }, 1), fast = run(1 / 120, 0.2, { at: 0, speed: 0 }, 1);
  expect(slow.at).toBeCloseTo(fast.at, 9);
});

test('跟随：目标突然跳开时，速度是慢慢加上去的', () => {
  const first = follow({ at: 0, speed: 0 }, 1, 1 / 60).at;
  expect(first).toBeLessThan(0.02); // 旧的缓动第一帧就走 0.11
});

test('形状过渡：占比之和为 1，经过每个形状时正好是它，速度连续', () => {
  const keys = [0, 0.1, 0.25, 0.3, 0.5], off = [false, false, false, false];
  const value = (at: number) => { // 用一条曲线当作「形状」
    const { index, weight } = blendKeys(keys, at, off, off);
    expect(weight.reduce((a, b) => a + b)).toBeCloseTo(1, 9);
    return index.reduce((sum, k, i) => sum + weight[i] * Math.sin(keys[k] * 5), 0);
  };
  for (const k of keys) expect(value(k)).toBeCloseTo(Math.sin(k * 5), 9);
  const e = 1e-5;
  for (const k of keys.slice(1, -1)) expect((value(k + e) - value(k)) / e).toBeCloseTo((value(k) - value(k - e)) / e, 2);
});

test('形状过渡：匀速段是直线，静止段不动', () => {
  expect(blendKeys([0, 1, 2], 1.25, [false, true], [false, false]).weight).toEqual([0, 0.75, 0.25, 0]);
  const w = blendKeys([0, 1, 2, 3], 1.5, [false, false, false], [false, true, false]).weight;
  expect(w[0]).toBe(0);
  expect(w[3]).toBe(0);
});
