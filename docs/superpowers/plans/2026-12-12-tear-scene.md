# 「掰开」一幕 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做出第 5 幕：烤好的面包在木台上随滚动被掰开，热气涌出，露出湿润多孔的内瓤，达到小样最后一幕的质感。

**Architecture:** 时间线是纯函数，把滚动进度换算成一组数值；面包、木台、热气只读这些数值。掰开的做法是把同一个面包外形画两遍，各沿一个不规则的面裁掉一半，再各补一张内瓤断面，两半像翻书一样从背后的铰链向镜头打开。

**Tech Stack:** Vite、TypeScript、three 0.170.0（与小样一致）、Vitest、playwright-core（驱动本机 Chrome 截图）。

**Spec:** `docs/superpowers/specs/2026-12-12-bread-scrollytelling-design.md`

## Global Constraints

- 质感标准：不低于小样 `spike/oven/` 最后一幕。`spike/` 只作参考，不修改、不删除。
- 浏览器原生滚动，不吸附、不跳屏。
- 画面只由滚动位置决定，热气等环境动态除外。
- 文字是真正的网页文字，不画在画布里。
- 1440×810、本机集成显卡：滚动时平均不低于 45 帧，清晰度不低于 0.8 倍。
- 首次加载总下载量不超过 1.5 MB。
- 文案原文：「听，它在响」「外壳遇到冷空气，会噼啪地裂。」；「趁热」「先闻一下，再咬。」
- 项目还不是 git 仓库，用户也没有要求提交，所以计划里没有提交步骤；每个任务以截图或测试结果收尾。

**这次不做，留给完整版：** 其余五幕、思源宋体打包、各幕静态图（这次打不开 3D 时只显示文字）、真手机测试、发布。

## Review Focus

1. 在页面中段刷新或直接跳到某处：画面应立刻正确，不从头播放。（任务 1、5）
2. 往回滚：两半合拢后看不出接缝。（任务 3）
3. 中途改变窗口大小或手机横竖屏切换：面包仍完整入镜，不变形。（任务 5）
4. 打不开 3D 或显卡中断：显示文字，不留黑屏。（任务 5）
5. 系统开启"减少动态效果"：热气静止、文字不位移，滚动照常推进。（任务 4）

---

## 文件

| 文件 | 职责 |
|---|---|
| `index.html`、`src/style.css` | 页面结构、文字、样式 |
| `src/timeline.ts` | 进度 → 数值，纯函数 |
| `src/glsl/noise.ts` | 噪声着色器代码，以及预计算的 3D 纹理 |
| `src/glsl/loaf.ts` | 面包外形与表皮上色（从小样整理） |
| `src/glsl/crumb.ts` | 断面形状与内瓤着色 |
| `src/loaf.ts` | 两半面包和内瓤断面的网格、材质 |
| `src/table.ts` | 木台、灯光、背景 |
| `src/steam.ts` | 热气与掉落的脆皮屑 |
| `src/main.ts` | 渲染器、镜头、后期、滚动、文字层 |
| `tests/timeline.test.ts` | 时间线测试 |
| `tools/shot.mjs` | 截图、测帧数、模拟滚动 |

---

### Task 1: 骨架与时间线

**Files:** Create `package.json`、`tsconfig.json`、`index.html`、`src/style.css`、`src/timeline.ts`、`src/main.ts`、`tests/timeline.test.ts`

**Interfaces — Produces:**

```ts
export interface TearState {
  crack: number;  // 0..1 顶部先裂开一线
  open: number;   // 0..1 两半翻开
  steam: number;  // 0..1 热气浓度
  flakes: number; // 0..1 脆皮屑下落进度
  push: number;   // 0..1 镜头推近
  minutes: number;// 当天第几分钟，382(06:22) → 415(06:55)
}
export const clamp01: (x: number) => number;
export const ramp: (a: number, b: number, x: number) => number; // smoothstep
export function tearState(p: number): TearState;
export function formatClock(minutes: number): string;            // 400 → "06:40"
export function progressFromScroll(y: number, trackH: number, viewH: number): number;
```

- [ ] **Step 1:** 装依赖：`three@0.170.0`，开发依赖 `vite typescript vitest @types/three@0.170.0 playwright-core`。脚本：`dev`、`build`（`tsc --noEmit && vite build`）、`test`（`vitest run`）。
- [ ] **Step 2: 写失败的测试**

```ts
const keys = ['crack','open','steam','flakes','push'] as const;
test('首尾状态', () => {
  expect(tearState(0)).toMatchObject({ crack: 0, open: 0, flakes: 0, push: 0, minutes: 382 });
  expect(tearState(1)).toMatchObject({ crack: 1, open: 1, flakes: 1, push: 1, minutes: 415 });
});
test('任意进度都不越界，越界输入被夹住', () => {
  for (let p = -0.5; p <= 1.5; p += 0.01) for (const k of keys) {
    expect(tearState(p)[k]).toBeGreaterThanOrEqual(0); expect(tearState(p)[k]).toBeLessThanOrEqual(1);
  }
});
test('连续：相邻 0.001 的变化小于 0.02', () => {
  for (let p = 0; p < 1; p += 0.001) for (const k of keys)
    expect(Math.abs(tearState(p + 0.001)[k] - tearState(p)[k])).toBeLessThan(0.02);
});
test('先裂后开，热气在翻开途中最浓', () => {
  expect(tearState(0.35).crack).toBeGreaterThan(tearState(0.35).open);
  expect(tearState(0.62).steam).toBeGreaterThan(tearState(0.1).steam);
  expect(tearState(0.62).steam).toBeGreaterThan(tearState(1).steam);
});
test('时钟', () => { expect(formatClock(382)).toBe('06:22'); expect(formatClock(415)).toBe('06:55'); });
test('滚动换算：页面不够长时返回 0，不产生 NaN', () => {
  expect(progressFromScroll(1500, 4000, 1000)).toBe(0.5);
  expect(progressFromScroll(0, 800, 800)).toBe(0);
});
```

- [ ] **Step 3:** 运行 `npm test`，应失败：找不到 `timeline`。
- [ ] **Step 4:** 实现 `timeline.ts`。区间：crack .18–.40，open .32–.78，flakes .25–.70，push .40–1，steam 在 .20–.60 升到 1、.75–1 降到 .35。minutes 线性。
- [ ] **Step 5:** 运行 `npm test`，应全部通过。
- [ ] **Step 6:** `index.html` 写 500vh 的滚动轨道、固定画面、两段文案、时钟、`<noscript>` 文字；样式沿用小样的排版。`npm run build` 应成功。

### Task 2: 完整的面包放上木台

**Files:** Create `src/glsl/noise.ts`、`src/glsl/loaf.ts`、`src/loaf.ts`、`src/table.ts`、`tools/shot.mjs`；Modify `src/main.ts`

**Interfaces:**
- Consumes: `tearState`、`progressFromScroll`
- Produces:

```ts
// glsl/noise.ts
export const NOISE_GLSL: string;            // vn, vs, fbm；新增 pore(vec3):float，0=孔心 1=孔壁
export function makeNoiseTexture(): THREE.Data3DTexture; // R=梯度噪声 G=细胞噪声
// glsl/loaf.ts
export const LOAF_GLSL: string;             // score, relief, surf(vec3 d):vec3
export const CRUST_GLSL: string;            // 表皮颜色、粗糙度、法线
// loaf.ts
export interface Loaf { group: THREE.Group; update(s: TearState): void }
export function createLoaf(noise: THREE.Data3DTexture): Loaf;
// table.ts
export interface Table { group: THREE.Group; update(p: number): void }
export function createTable(noise: THREE.Data3DTexture): Table;
```

- [ ] **Step 1:** 把小样的噪声、`score`、`relief`、`surf` 和上色代码搬进 `glsl/`，参数固定在小样 `p=1` 的数值（uRise=uOpen=uCrust=1，uBake≈.99）。形状公式不改。
- [ ] **Step 2:** 木台：深色旧木板，木纹加少量散落面粉，背景是虚化的暗室。主光是侧后方的冷白晨光，前侧一点暖色补光，光从后面来才照得亮热气。
- [ ] **Step 3:** `tools/shot.mjs <宽x高> <p...>`：打开 `?p=` 定格截图到 `tools/out/`，打印平均帧时间和所有控制台错误；有错误时退出码为 1。
- [ ] **Step 4:** 运行 `node tools/shot.mjs 1440x810 0`。应无错误，截图里的面包与小样最后一幕同等逼真，底部与木台贴合、有接触阴影。

### Task 3: 掰开与内瓤

**Files:** Modify `src/loaf.ts`、`src/glsl/noise.ts`；Create `src/glsl/crumb.ts`

**Interfaces — Produces:** `export const CRUMB_GLSL: string`，含 `float tearX(vec2 yz)`（断面的 x 偏移）。uniform `uRough`：1 为撕开，0 为刀切平面。

算法（签名不能决定的部分）：

- 外壳画两遍，`uSide=±1`，片元里 `uSide*(pos.x - tearX(pos.yz)) < 0` 时丢弃。阴影材质做同样的丢弃。
- 断面是极坐标网格 `(r,θ)`：轮廓取 `surf(vec3(0,cosθ,sinθ)).yz`，顶点为 `r*轮廓`，x 为 `tearX + 孔洞凹陷`。`r` 在 .95–1 是外壳厚度，颜色由焦糖过渡到内瓤。
- 孔洞用三层大小不同、略微拉长的 `pore` 叠加，越靠近外壳越密越小。孔底压暗，孔壁薄处加暖色透光和低粗糙度的湿润微光。
- 每半绕背侧底边的竖直铰链转动 `∓52°*open`，同时外移 `.16*open`；`crack` 阶段只绕底边向外倾 `4°*crack`，所以顶部先裂开一线。

- [ ] **Step 1:** 实现裁切、断面与转动，先用纯色断面。截图 `p=0 0.3 0.6 1`。应满足：`p=0` 看不出接缝，两半不互相穿插，断面与外壳之间不漏光。
- [ ] **Step 2:** 加上内瓤着色。截图 `p=0.6 1`，对照检查：气孔大小不一、边缘毛糙、外壳有厚度、内瓤湿润而不像海绵或奶酪。
- [ ] **Step 3:** 最多改三轮。三轮后断口仍不像，就截一张 `uRough=0` 的刀切版，停下来把两张图都给用户选。

### Task 4: 热气、脆皮屑、镜头与文字

**Files:** Create `src/steam.ts`；Modify `src/main.ts`

**Interfaces — Produces:**

```ts
export interface Steam { group: THREE.Group; update(s: TearState, time: number): void }
export function createSteam(noise: THREE.Data3DTexture, calm: boolean): Steam;
```

- [ ] **Step 1:** 热气：若干张面向镜头的柔边噪声片，从断口升起，被背光照亮，浓度读 `steam`。`calm` 为真时 time 固定。
- [ ] **Step 2:** 脆皮屑：约 40 片小碎屑，位置是 `flakes` 的函数（抛物线落到台面后停住），所以往回滚会倒着飞回去。
- [ ] **Step 3:** 镜头：开头能看到整只面包，随 `push` 推近到断面占画面一半以上。竖屏按宽度反推距离，沿用小样规则。
- [ ] **Step 4:** 文字：第一段在 p .05–.38，第二段在 .72 之后一直保留；时钟读 `minutes`。文字不得压住断面。
- [ ] **Step 5:** 截图 `1440x810` 和 `390x844` 各取 `0.2 0.5 0.8 1`，逐张检查。再以 `prefers-reduced-motion` 间隔 1 秒截两张 `p=0.6`，画面应一致。

### Task 5: 稳定性与交付

**Files:** Modify `src/main.ts`、`tools/shot.mjs`

- [ ] **Step 1:** 打不开 3D 或触发 `webglcontextlost` 时，给 `<html>` 加 `no-gl` 类，隐藏画布，两段文案顺序排开。
- [ ] **Step 2:** 给 `shot.mjs` 加 `--check`，依次断言：
  - 滚到一半后刷新，1 秒内时钟读数与刷新前一致；
  - 滚到底再滚回顶部，时钟为 `06:22`；
  - 窗口从 1440×810 变为 390×844，画布宽高比与窗口相差小于 1%，没有横向滚动条；
  - 用 `--disable-gpu --disable-webgl --disable-webgl2` 启动，两段文案都可见；
  - 1440×810 连续滚动时平均帧时间不超过 22 毫秒，清晰度倍率不低于 0.8。
- [ ] **Step 3:** 运行 `npm test && npm run build && node tools/shot.mjs --check`，应全部通过。核对 `dist/` 总大小不超过 1.5 MB。
- [ ] **Step 4:** 帧数不达标时，依次降低：热气片数、断面网格密度、多重采样。不降内瓤的着色质量。
- [ ] **Step 5:** 把预览地址和关键截图交给用户，问是否继续做其余五幕。
