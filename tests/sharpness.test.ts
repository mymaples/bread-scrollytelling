import { expect, test } from 'vitest';
import { canvasRatio, easeOff, FEWER_PIXELS, FRAME, sharp, type Sharpness } from '../src/sharpness';

const FLOOR = 0.8 / 1.75; // 手机：像素比 1.75，最低降到 0.8

/** 让一台假设备跑一阵：device 按清晰度给出一帧要几毫秒 */
const run = (device: (scale: number) => number, { floor = FLOOR, times = 80, s = sharp(), normal = FRAME } = {}) => {
  const seen: number[] = [];
  for (let i = 0; i < times; i++) {
    ({ next: s, normal } = easeOff(s, device(s.scale), normal, floor));
    seen.push(s.scale);
  }
  return { s, normal, seen, lowest: Math.min(...seen) };
};
/** 屏幕每 16.7 毫秒刷新一次，画不完就要等下一次，所以帧间隔是一档一档跳的 */
const screen = (cost: number) => Math.ceil(cost / FRAME) * FRAME;

test('限制 30 帧：试过一轮没有用，恢复原来的清晰度，之后不再降', () => {
  const { s, seen } = run(() => 33.3);
  expect(s.scale).toBe(1);
  expect(seen.slice(20)).toEqual(Array(60).fill(1)); // 只试一轮
});

test('限制 30 帧：帧间隔有些抖动也一样', () => {
  let i = 0;
  const { s, seen } = run(() => 33.3 + [0, 2, -1.5, 1, -2][i++ % 5]);
  expect(s.scale).toBe(1);
  expect(seen.slice(20)).toEqual(Array(60).fill(1));
});

test('像素比 1 的屏幕限制 30 帧：同样恢复', () => {
  expect(run(() => 33.3, { floor: 0.8 }).s.scale).toBe(1);
});

test('显卡确实慢：降到不掉帧为止', () => {
  const { s, normal } = run((scale) => screen(30 * scale * scale)); // 要降到 0.7 左右才看得到改善
  expect(s.scale).toBeLessThan(0.75);
  expect(s.scale).toBeGreaterThan(0.65);
  expect(normal).toBe(FRAME);
});

test('显卡慢到降到底仍然掉帧，但确实快了：留在最低', () => {
  const { s, normal } = run((scale) => 25 + 40 * scale * scale);
  expect(s.scale).toBe(FLOOR);
  expect(normal).toBe(FRAME); // 不能当成限帧，否则别的场景也不降了
});

test('不掉帧就不降', () => {
  expect(run(() => FRAME).lowest).toBe(1);
});

test('只慢一两次不算', () => {
  let i = 0;
  expect(run(() => (i++ % 3 < 2 ? 40 : FRAME)).lowest).toBe(1);
});

test('限帧时，比限帧还慢的场景仍然会降，降到跟得上就停', () => {
  const { s } = run((scale) => Math.max(33.3, 50 * scale), { normal: 33.3 });
  expect(s.scale).toBeLessThan(0.8);
  expect(s.scale).toBeGreaterThan(0.7);
});

test('试到一半去了别的场景，那边先得出结论：回来时直接恢复', () => {
  const half = run(() => 33.3, { times: 8 }).s;
  expect(half.scale).toBeLessThan(1);
  expect(run(() => 33.3, { s: half, normal: 33.3, times: 1 }).s).toEqual<Sharpness>(sharp());
});

test('本来就快到底了，只降一两档没用不能下结论', () => {
  const { s, normal } = run(() => 33.3, { s: sharp(FLOOR + 0.07) });
  expect(s.scale).toBe(FLOOR);
  expect(normal).toBe(FRAME);
});

/** 画布实际有多少像素。和 three 一样向下取整 */
const pixels = (w: number, h: number, screen: number) => {
  const r = canvasRatio(w, h, screen);
  return Math.floor(w * r) * Math.floor(h * r);
};

test('4K 屏：不论系统缩放多少，画布都不超过 2560×1440，也不会小很多', () => {
  for (const [w, h, screen] of [[3840, 2160, 1], [2560, 1440, 1.5], [2194, 1234, 1.75], [1920, 1080, 2]]) {
    expect(pixels(w, h, screen)).toBeLessThanOrEqual(2560 * 1440);
    expect(pixels(w, h, screen)).toBeGreaterThan(2560 * 1440 * 0.99);
  }
});

test('超宽屏也按总像素算，不是按宽度算', () => {
  expect(pixels(5120, 1440, 1)).toBeLessThanOrEqual(2560 * 1440);
  expect(pixels(3440, 1440, 1)).toBeGreaterThan(2560 * 1440 * 0.99);
});

test('显卡吃力时改用低一档的上限：4K 降到 2048×1152，1920×945 和手机仍然不变', () => {
  expect(canvasRatio(2560, 1440, 1.5, FEWER_PIXELS)).toBe(0.8); // 场景的下限也是 0.8，所以场景的清晰度不变
  expect(canvasRatio(1920, 945, 1, FEWER_PIXELS)).toBe(1);
  expect(canvasRatio(390, 844, 3, FEWER_PIXELS)).toBe(1.75);
});

test('没超过上限的不变：1920×945、2560×1440 和手机', () => {
  expect(canvasRatio(1920, 945, 1)).toBe(1);
  expect(canvasRatio(1920, 945, 1.25)).toBe(1.25);
  expect(canvasRatio(2560, 1440, 1)).toBe(1);
  for (const [w, h] of [[390, 844], [844, 390], [430, 932]]) expect(canvasRatio(w, h, 3)).toBe(1.75);
});
