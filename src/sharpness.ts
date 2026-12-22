/** 决定画多清晰：画布有多大；量不到显卡用时的浏览器里，掉帧时降多少。纯函数，不碰画面。 */

/** 画布最多画多少像素，相当于 2560×1440。光晕和合成按整块画布算，自动降清晰度管不到，4K 屏上不限制就掉帧 */
export const MOST_PIXELS = 2560 * 1440;
/** 场景降到最低、显卡还是吃力时改用这个，相当于 2048×1152。4K 屏缩放 150% 时，场景这时本来就只画这么大，不会更糊 */
export const FEWER_PIXELS = 2048 * 1152;

/** 网页的一个像素，画布上画几个。超过上限就按比例缩小，再由浏览器放大到原来的尺寸 */
export const canvasRatio = (width: number, height: number, screen: number, most = MOST_PIXELS): number => Math.min(screen || 1, 1.75, Math.sqrt(most / (width * height)));

export const FRAME = 1000 / 60;

/** 一帧 ms 毫秒算不算慢。normal 是这台设备不受显卡拖累时的速度；60 帧时约 19 毫秒 */
export const lagging = (ms: number, normal: number): boolean => ms > normal * 1.14;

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
  if (!lagging(s.before, normal)) return { next: sharp(s.from), normal }; // 试到一半，别的场景已经得出结论
  if (!lagging(ms, normal) || s.from <= floor) return { next: sharp(s.scale), normal };
  const slow = s.slow + 1, before = slow <= 3 ? Math.min(s.before, ms) : s.before;
  if (slow < 3) return { next: { ...s, slow, before }, normal };
  if (s.scale > floor) return { next: { ...s, slow, before, scale: Math.max(floor, s.scale - 0.05) }, normal };
  if (ms < before * 0.9 || s.from - floor < 0.15) return { next: sharp(s.scale), normal }; // 确实有用，或者降得太少、说明不了什么
  return { next: sharp(s.from), normal: Math.max(before, ms) };
}
