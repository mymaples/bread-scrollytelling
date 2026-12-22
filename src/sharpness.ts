/** 量不到显卡用时的浏览器里，凭帧间隔决定画多清晰。纯函数，不碰画面。 */

export const FRAME = 1000 / 60;

/** 一个场景的清晰度，和正在进行的一轮尝试 */
export interface Sharpness {
  scale: number;
  /** 连续几次偏慢 */
  slow: number;
  /** 这一轮从哪个清晰度开始降，当时一帧要几毫秒 */
  from: number;
  before: number;
}

export const sharp = (scale = 1): Sharpness => ({ scale, slow: 0, from: scale, before: Infinity });

/**
 * 掉帧就一档档降，直到不掉帧。降到底也没变快，说明慢的不是显卡（例如 iPhone 低电量模式限制 30 帧）：
 * 恢复原来的清晰度，并把这个速度记为 normal，各场景以后只有比它更慢才降。
 * 要降到底才下结论：屏幕按固定节拍刷新，显卡真慢时，头几档往往也看不出变快。
 */
export function easeOff(s: Sharpness, ms: number, normal: number, floor: number): { next: Sharpness; normal: number } {
  const lagging = (t: number) => t > normal * 1.14; // 60 帧时约 19 毫秒
  if (!lagging(s.before)) return { next: sharp(s.from), normal }; // 试到一半，别的场景已经得出结论
  if (!lagging(ms) || s.from <= floor) return { next: sharp(s.scale), normal };
  const slow = s.slow + 1, before = slow <= 3 ? Math.min(s.before, ms) : s.before;
  if (slow < 3) return { next: { ...s, slow, before }, normal };
  if (s.scale > floor) return { next: { ...s, slow, before, scale: Math.max(floor, s.scale - 0.05) }, normal };
  if (ms < before * 0.9 || s.from - floor < 0.15) return { next: sharp(s.scale), normal }; // 确实有用，或者降得太少、说明不了什么
  return { next: sharp(s.from), normal: Math.max(before, ms) };
}
