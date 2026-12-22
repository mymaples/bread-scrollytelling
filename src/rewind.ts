const SECONDS = 5;
const HANDS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** 「从头再看一遍」：整个故事倒着走回开头。读者一动手就停下，把滚动还给读者。instant 每帧都问：途中改成了静态图，就直接到开头 */
export function rewind(instant: () => boolean, title: HTMLElement): void {
  const arrive = () => title.focus({ preventScroll: true }); // 按钮已经看不见了，焦点不能留在那里
  if (instant()) {
    scrollTo(0, 0);
    arrive();
    return;
  }
  const from = scrollY, began = performance.now(), hands = new AbortController();
  for (const h of HANDS) addEventListener(h, () => hands.abort(), { passive: true, signal: hands.signal });
  const step = (now: number) => {
    if (hands.signal.aborted) return;
    const t = instant() ? 1 : Math.min(1, Math.max(0, (now - began) / 1000 / SECONDS));
    scrollTo(0, from * (1 - t * t * t * (t * (t * 6 - 15) + 10)));
    if (t < 1) requestAnimationFrame(step);
    else {
      hands.abort();
      arrive();
    }
  };
  requestAnimationFrame(step);
}
