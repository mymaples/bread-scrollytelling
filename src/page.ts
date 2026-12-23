/** 页面上不靠 3D 的部分：文字、时钟、读到哪了。要尽快出现，所以这里不能引用 three */
import { rewind } from './rewind';
import { benchState, captionMiddle, captionNear, dawnState, formatClock, globalProgress, ovenState, progressFromScroll, ramp, sceneAt, SCENE_NAMES, SCREENS, tearState, type SceneName } from './timeline';

export const params = new URLSearchParams(location.search);
/** 定格，截图用：?p=0.5 按全程算，?bench=0.5、?oven=0.5、?tear=0.5 按本幕算 */
const pinned = (() => {
  for (const name of SCENE_NAMES) if (params.has(name)) return globalProgress(name, Number(params.get(name)) || 0);
  return params.has('p') ? Number(params.get('p')) || 0 : null;
})();
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const root = document.documentElement;
export const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const track = document.querySelector<HTMLElement>('#track')!;
const clock = document.querySelector<HTMLElement>('#clock')!;
const again = document.querySelector<HTMLButtonElement>('#again')!;
const captions = [...document.querySelectorAll<HTMLElement>('.cap')].map((el) => ({
  el, scene: el.dataset.scene as SceneName, from: Number(el.dataset.from), to: Number(el.dataset.to),
}));
track.style.setProperty('--screens', String(SCREENS + 1));

/** 改用静态图加文字，停在进度 at 时看的那一段：页面短了很多，原来的滚动距离对不上。还在开头就不用动 */
export const textOnly = (at: number) => {
  root.classList.add('no-gl');
  history.scrollRestoration = 'manual'; // 页面这时可能还没加载完，Chrome 加载完会再恢复一次位置
  if (!at) return;
  const { bottom, height } = captions[captionNear(captions, at)].el.getBoundingClientRect();
  scrollTo(0, scrollY + bottom - innerHeight + Math.max(24, (innerHeight - height) / 2)); // 居中；比屏幕还高时，保证下面的文字露出来
};
export const goal = () => pinned ?? progressFromScroll(scrollY, track.offsetHeight, innerHeight);
// 上次是在静态图版本里离开的（index.html 记下了第几段）：滚到 3D 版的同一段。这次 3D 又失败的话，textOnly 也会停在这一段
if (root.dataset.caption) scrollTo(0, captionMiddle(captions[Number(root.dataset.caption)]) * (track.offsetHeight - innerHeight));
again.addEventListener('click', () => rewind(() => calm || root.classList.contains('no-gl'), document.querySelector('h1')!));
export const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

let trackHeight = track.offsetHeight, kept = goal();
/** 每一帧先问一声：读者滚到哪了 */
export const place = (): number => {
  // 转屏后页面总长变了，滚动距离还是老的：按原来的进度重新对位。手机地址栏收放不影响总长，不会触发
  if (track.offsetHeight !== trackHeight) {
    trackHeight = track.offsetHeight;
    scrollTo(0, kept * (trackHeight - innerHeight));
  }
  return (kept = goal());
};

/** 显示全程进度 progress 时的文字和时钟 */
export function showText(progress: number): void {
  const { name, local: p } = sceneAt(progress);
  for (const c of captions) {
    const o = c.scene === name ? ramp(c.from, c.from + 0.05, p) * (1 - ramp(c.to - 0.04, c.to, p)) : 0;
    c.el.style.opacity = o.toFixed(3);
    c.el.style.transform = calm ? '' : `translateY(${((1 - o) * 14).toFixed(1)}px)`;
    if (c.el.contains(again)) again.style.visibility = o > 0.5 ? 'visible' : 'hidden'; // 看不见时也点不到
  }
  if (name === 'oven') {
    const s = ovenState(p);
    clock.textContent = `${formatClock(s.minutes)}　${s.celsius}°C`;
  } else clock.textContent = formatClock({ bench: benchState, tear: tearState, dawn: dawnState }[name](p).minutes);
}
