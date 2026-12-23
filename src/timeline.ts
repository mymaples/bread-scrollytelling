/** 时间线：滚动进度 → 画面数值。纯函数，不碰画面。 */
export type SceneName = 'bench' | 'oven' | 'tear' | 'dawn';

/** 各幕依次占几屏滚动 */
const SCENES: readonly { name: SceneName; screens: number }[] = [
  { name: 'bench', screens: 7 },
  { name: 'oven', screens: 5 },
  { name: 'tear', screens: 4 },
  { name: 'dawn', screens: 2 },
];
export const SCENE_NAMES = SCENES.map((s) => s.name);
export const SCREENS = SCENES.reduce((sum, s) => sum + s.screens, 0);

/** 木台三幕：面粉、醒发、割口，一镜到底 */
export interface BenchState {
  flour: number; // 落到台面上的面粉
  falling: number; // 空中面粉的浓淡
  cloud: number; // 扬起的粉雾，最浓时面团悄悄就位
  spread: number; // 粉雾散开的程度
  dough: boolean;
  slack: number; // 1 = 没发起来，0 = 发好
  dawn: number; // 窗外由深蓝到灰蓝
  low: number; // 镜头压低靠近
  knife: number; // 刀片：0 还没来，0.25..0.75 划过去，1 离开
  uncut: number; // 1 = 没割，0 = 割完
  push: number; // 送进炉口
  dark: number;
  minutes: number;
}

export interface OvenState {
  rise: number; // 鼓起
  open: number; // 割口张开
  crust: number; // 结出脆皮
  bake: number; // 上色
  path: number; // 镜头沿路径走到哪
  fire: number; // 炉火强弱
  dark: number; // 1 = 全黑
  minutes: number;
  celsius: number;
}

export interface TearState {
  crack: number; // 顶部先裂开一线
  open: number; // 两半翻开
  steam: number; // 热气浓度
  flakes: number; // 脆皮屑下落进度
  push: number; // 镜头推近
  dark: number; // 1 = 全黑
  minutes: number; // 当天第几分钟
}

/** 紧接「掰开」：东西都不动了，只有光和镜头在变 */
export interface DawnState {
  light: number; // 晨光铺满木台
  away: number; // 镜头拉远
  steam: number;
  minutes: number;
}

const FOUR = 240; // 04:00
const DOOR = 340; // 05:40
const START = 382; // 06:22
const END = 415; // 06:55
const LAST = 419; // 06:59

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

export const ramp = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function tearState(progress: number): TearState {
  const p = clamp01(progress);
  return {
    crack: ramp(0.18, 0.4, p),
    open: ramp(0.32, 0.78, p),
    steam: ramp(0.2, 0.6, p) * (1 - 0.65 * ramp(0.75, 1, p)),
    flakes: ramp(0.25, 0.7, p),
    push: ramp(0.4, 1, p),
    dark: 1 - ramp(0, 0.08, p),
    minutes: START + (END - START) * p,
  };
}

export function dawnState(progress: number): DawnState {
  const p = clamp01(progress);
  return { // 都在滚到底之前停住，最后一段画面是静的
    light: ramp(0, 0.75, p),
    away: ramp(0, 0.85, p),
    steam: tearState(1).steam * (1 - 0.8 * ramp(0, 0.8, p)),
    minutes: END + (LAST - END) * p,
  };
}

/** 折线：依次经过各点 [进度, 数值] */
const along = (points: [number, number][], x: number): number => {
  const i = points.findIndex(([at]) => x < at);
  if (i === 0) return points[0][1];
  if (i < 0) return points[points.length - 1][1];
  const [a, u] = points[i - 1], [b, v] = points[i];
  return u + ((v - u) * (x - a)) / (b - a);
};

export function benchState(progress: number): BenchState {
  const p = clamp01(progress);
  const stroke = clamp01((p - 0.8) / 0.075); // 下刀轻起、收刀轻落
  const knife = along([[0.755, 0], [0.8, 0.25], [0.875, 0.75], [0.92, 1]], p) + 0.5 * 0.7 * (ramp(0, 1, stroke) - stroke);
  return {
    flour: ramp(0, 0.26, p),
    falling: 1 - 0.93 * ramp(0.28, 0.46, p),
    cloud: ramp(0.17, 0.265, p) * (1 - ramp(0.285, 0.42, p)),
    spread: ramp(0.17, 0.42, p),
    dough: p > 0.275,
    slack: 1 - ramp(0.36, 0.69, p),
    dawn: ramp(0.3, 0.78, p),
    low: ramp(0.64, 0.8, p),
    knife,
    uncut: 1 - clamp01((knife - 0.25) / 0.5),
    push: ramp(0.89, 1, p),
    dark: ramp(0.915, 1, p),
    minutes: along([[0, FOUR], [0.28, 245], [0.7, 320], [0.8, 330], [1, DOOR]], p),
  };
}

/** 刚割完时刀口绽开的程度 */
export const SLIT = 0.12;

/** 形状只取决于镜头路径的进度，面包的关键形态据此预先算好 */
export const ovenShape = (b: number) => ({
  rise: ramp(0.06, 0.52, b),
  open: SLIT + (1 - SLIT) * ramp(0.12, 0.56, b),
  crust: ramp(0.35, 0.85, b),
});

export function ovenState(progress: number): OvenState {
  const p = clamp01(progress);
  const b = clamp01(p / 0.86); // 留出最后一段：看一眼烤好的面包，炉火再暗下去
  return {
    ...ovenShape(b),
    bake: ramp(0.17, 1.02, b),
    path: b,
    fire: 1 - 0.85 * ramp(0.88, 0.99, p),
    dark: Math.max(1 - ramp(0, 0.08, p), ramp(0.9, 1, p)),
    minutes: DOOR + (START - DOOR) * b,
    celsius: Math.round(250 - 20 * ramp(0.3, 0.6, b)),
  };
}

/** 全程进度 → 正在演哪一幕、演到哪 */
export function sceneAt(progress: number): { name: SceneName; local: number } {
  let at = clamp01(progress) * SCREENS;
  for (const s of SCENES.slice(0, -1)) {
    if (at < s.screens) return { name: s.name, local: at / s.screens };
    at -= s.screens;
  }
  const last = SCENES[SCENES.length - 1];
  return { name: last.name, local: clamp01(at / last.screens) };
}

/** sceneAt 的反向换算 */
export function globalProgress(name: SceneName, local: number): number {
  const i = SCENES.findIndex((s) => s.name === name);
  const before = SCENES.slice(0, i).reduce((sum, s) => sum + s.screens, 0);
  return (before + clamp01(local) * SCENES[i].screens) / SCREENS;
}

/** 一段说明在本幕的哪一段进度里显示 */
interface Span {
  scene: SceneName;
  from: number;
  to: number;
}

/** 一段说明显示到正中时的全程进度 */
export const captionMiddle = ({ scene, from, to }: Span): number => globalProgress(scene, (clamp01(from) + clamp01(to)) / 2);

/** 离得最近的一段说明，返回第几段。正在显示的距离是 0；同时有几段时取前面的 */
export function captionNear(captions: readonly Span[], progress: number): number {
  const away = captions.map((c) => Math.max(0, globalProgress(c.scene, c.from) - progress, progress - globalProgress(c.scene, c.to)));
  return away.indexOf(Math.min(...away));
}

export function formatClock(minutes: number): string {
  const m = Math.round(minutes);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
}

export function progressFromScroll(y: number, trackH: number, viewH: number): number {
  const range = trackH - viewH;
  return range > 0 ? clamp01(y / range) : 0;
}
