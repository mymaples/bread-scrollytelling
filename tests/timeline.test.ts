import { expect, test } from 'vitest';
import { benchState, captionMiddle, captionNear, dawnState, formatClock, globalProgress, ovenState, progressFromScroll, sceneAt, SLIT, tearState } from '../src/timeline';

const keys = ['crack', 'open', 'steam', 'flakes', 'push', 'dark'] as const;
const benchKeys = ['flour', 'cloud', 'spread', 'slack', 'dawn', 'low', 'knife', 'uncut', 'dark'] as const;
const dawnKeys = ['light', 'away', 'steam'] as const;
const ovenKeys = ['rise', 'open', 'crust', 'bake', 'path', 'fire', 'dark'] as const;

test('首尾状态', () => {
  expect(tearState(0)).toMatchObject({ crack: 0, open: 0, flakes: 0, push: 0, minutes: 382 });
  expect(tearState(1)).toMatchObject({ crack: 1, open: 1, flakes: 1, push: 1, minutes: 415 });
});

test('任意进度都不越界，越界输入被夹住', () => {
  for (let p = -0.5; p <= 1.5; p += 0.01)
    for (const k of keys) {
      expect(tearState(p)[k]).toBeGreaterThanOrEqual(0);
      expect(tearState(p)[k]).toBeLessThanOrEqual(1);
    }
});

test('连续：相邻 0.001 的变化小于 0.02', () => {
  for (let p = 0; p < 1; p += 0.001)
    for (const k of keys)
      expect(Math.abs(tearState(p + 0.001)[k] - tearState(p)[k])).toBeLessThan(0.02);
});

test('先裂后开，热气在翻开途中最浓', () => {
  expect(tearState(0.35).crack).toBeGreaterThan(tearState(0.35).open);
  expect(tearState(0.62).steam).toBeGreaterThan(tearState(0.1).steam);
  expect(tearState(0.62).steam).toBeGreaterThan(tearState(1).steam);
});

test('时钟', () => {
  expect(formatClock(382)).toBe('06:22');
  expect(formatClock(415)).toBe('06:55');
});

test('滚动换算：页面不够长时返回 0，不产生 NaN', () => {
  expect(progressFromScroll(1500, 4000, 1000)).toBe(0.5);
  expect(progressFromScroll(0, 800, 800)).toBe(0);
});

test('进炉：首尾状态', () => {
  expect(ovenState(0)).toMatchObject({ rise: 0, open: SLIT, crust: 0, bake: 0, fire: 1, dark: 1, minutes: 340, celsius: 250 });
  expect(ovenState(1)).toMatchObject({ rise: 1, open: 1, crust: 1, dark: 1, minutes: 382, celsius: 230 });
});

test('进炉：不越界，变化连续', () => {
  for (let p = -0.5; p <= 1.5; p += 0.001)
    for (const k of ovenKeys) {
      const v = ovenState(p)[k];
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(ovenState(p + 0.001)[k] - v)).toBeLessThan(0.02);
    }
});

test('进炉：变暗之前面包已经烤好', () => {
  for (let p = 0.5; p <= 1; p += 0.001) if (ovenState(p).dark > 0) expect(ovenState(p).bake).toBeGreaterThan(0.97);
});

test('木台三幕：首尾状态与「进炉」开场相接', () => {
  expect(benchState(0)).toMatchObject({ flour: 0, cloud: 0, dough: false, slack: 1, uncut: 1, dark: 0, minutes: 240 });
  expect(benchState(1)).toMatchObject({ flour: 1, cloud: 0, dough: true, slack: 0, uncut: 0, dark: 1, minutes: 340 });
  expect(ovenState(0).dark).toBe(1);
  expect(ovenState(0).minutes).toBe(benchState(1).minutes);
});

test('木台三幕：不越界，变化连续，时间只往前走', () => {
  for (let p = -0.2; p <= 1.2; p += 0.001) {
    const a = benchState(p), b = benchState(p + 0.001);
    for (const k of benchKeys) {
      expect(a[k]).toBeGreaterThanOrEqual(0);
      expect(a[k]).toBeLessThanOrEqual(1);
      expect(Math.abs(b[k] - a[k])).toBeLessThan(0.025);
    }
    expect(b.minutes).toBeGreaterThanOrEqual(a.minutes);
  }
});

test('木台三幕：面团在粉雾最浓时出现，发好才下刀，割完才变暗', () => {
  for (let p = 0; p <= 1; p += 0.001) {
    const a = benchState(p), b = benchState(p + 0.001);
    if (a.dough !== b.dough) expect(a.cloud).toBeGreaterThan(0.98);
    if (a.uncut < 1) expect(a.slack).toBe(0);
    if (a.dark > 0) expect(a.uncut).toBe(0);
  }
});

test('天亮：紧接「掰开」的最后一刻，停稳之后才到底', () => {
  expect(dawnState(0)).toEqual({ light: 0, away: 0, steam: tearState(1).steam, minutes: tearState(1).minutes });
  expect(dawnState(1)).toMatchObject({ light: 1, away: 1, minutes: 419 });
  expect(dawnState(1).steam).toBeLessThan(0.1);
  for (const k of dawnKeys) expect(dawnState(0.9)[k]).toBe(dawnState(1)[k]);
  for (let p = -0.2; p <= 1.2; p += 0.001)
    for (const k of dawnKeys) {
      const v = dawnState(p)[k];
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(dawnState(p + 0.001)[k] - v)).toBeLessThan(0.02);
    }
});

test('两幕相接：全黑时切换，时钟不跳', () => {
  expect(ovenState(1).dark).toBe(1);
  expect(tearState(0).dark).toBe(1);
  expect(tearState(1).dark).toBe(0);
  expect(ovenState(1).minutes).toBe(tearState(0).minutes);
});

test('全程进度换算成幕内进度，首尾相接', () => {
  expect(sceneAt(0)).toEqual({ name: 'bench', local: 0 });
  expect(sceneAt(1)).toEqual({ name: 'dawn', local: 1 });
  expect(sceneAt(-1)).toEqual({ name: 'bench', local: 0 });
  expect(sceneAt(2)).toEqual({ name: 'dawn', local: 1 });
  for (const [before, after] of [['bench', 'oven'], ['oven', 'tear'], ['tear', 'dawn']] as const) {
    const cut = globalProgress(after, 0);
    expect(sceneAt(cut - 1e-9).name).toBe(before);
    expect(sceneAt(cut - 1e-9).local).toBeCloseTo(1, 6);
    expect(sceneAt(cut + 1e-9).name).toBe(after);
    expect(sceneAt(cut + 1e-9).local).toBeCloseTo(0, 6);
  }
  expect(sceneAt(globalProgress('oven', 0.3)).local).toBeCloseTo(0.3, 9);
  expect(sceneAt(globalProgress('tear', 0.7)).local).toBeCloseTo(0.7, 9);
});

test('离得最近的一段说明：正在显示的优先，没有时看离哪段近', () => {
  const captions = [
    { scene: 'bench', from: -1, to: 0.19 }, { scene: 'bench', from: 0.42, to: 0.66 }, { scene: 'tear', from: 0.72, to: 1 },
    { scene: 'dawn', from: 0.42, to: 2 }, { scene: 'dawn', from: 0.62, to: 2 },
  ] as const;
  const near = (...at: Parameters<typeof globalProgress>) => captionNear(captions, globalProgress(...at));
  expect(near('bench', 0)).toBe(0);
  expect(near('bench', 0.5)).toBe(1);
  expect(near('bench', 0.25)).toBe(0);
  expect(near('bench', 0.36)).toBe(1);
  expect(near('dawn', 0.2)).toBe(2); // 跨幕也按滚动的距离算
  expect(near('dawn', 0.22)).toBe(3);
  expect(near('dawn', 1)).toBe(3); // 结尾同时有两段，取前面的正文，不取脚注
});

test('一段说明的正中：第一段从开头算起，最后一段算到页面底', () => {
  expect(captionMiddle({ scene: 'bench', from: -1, to: 0.19 })).toBeCloseTo(globalProgress('bench', 0.095));
  expect(captionMiddle({ scene: 'oven', from: 0.2, to: 0.38 })).toBeCloseTo(globalProgress('oven', 0.29));
  expect(captionMiddle({ scene: 'dawn', from: 0.42, to: 2 })).toBeCloseTo(globalProgress('dawn', 0.71));
});
