# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

《四点》：一只面包的滚动故事。单页静态网站，Vite + TypeScript + three.js，没有框架。线上地址 <https://bread.mymaples.com>。文案、注释、文档和提交说明都用中文，提交格式是 `feat: …` / `fix: …` / `chore: …`。

## 命令

```powershell
npm run dev -- --host 127.0.0.1               # 开发，端口 5173；tools/ 里的脚本默认连这个地址
npm test                                      # Vitest，只测纯函数和数据，不开浏览器
npx vitest run tests/timeline.test.ts         # 只跑一个文件；加 -t '首尾状态' 只跑一项
npm run build                                 # tsc 类型检查 + 打包到 dist/；没有 lint
npm run build && npx wrangler deploy          # 发布到 Cloudflare（对外，先得到用户同意）
```

- 要带 `--host 127.0.0.1`：Windows 上 Vite 默认只监听 `[::1]`，`tools/` 的脚本会连不上。
- Vite 不许同一个项目同时开两个 dev（或两个 preview）。
- 发布步骤、缓存规则和踩过的坑见 `docs/deploy-cloudflare.md`。

### 浏览器检查（`tools/`，用 playwright-core 驱动本机 Chrome）

没有测试框架，逐项打印「通过／失败」，有失败则退出码为 1。除了注明的以外，都要先启动 dev 或 preview，用环境变量 `URL` 换地址，`BROWSER` 换浏览器。

| 脚本 | 查什么 |
|---|---|
| `check.mjs` | 总验收：切换、帧率、转屏、4K、入镜。约 5 分钟。「面包入镜」靠 `window.dbg`，只在 dev 有效 |
| `check-fallback.mjs [位置\|失败\|恢复\|太慢\|刷新]` | 显卡中断与恢复、中途改成静态图、刷新后的位置。`ENGINE=webkit` 只查静态图 |
| `check-script.mjs` | 文字或 3D 脚本下载慢、下载失败 |
| `check-still.mjs` | 「减少动态效果」下画面不动就不重画 |
| `check-noise.mjs` | 生成噪声贴图不卡页面。只能对 dev 跑 |
| `check-single.mjs` | 单文件版本。不用启动服务器 |
| `check-cache.mjs` | 响应头。要先 build，再 `npx wrangler dev` |
| `smooth.mjs` | 滚动掉帧，默认 1920×945 |
| `shot.mjs 1440x810 oven:0.5 tear:1` | 定格截图到 `tools/out/`，有控制台报错则失败 |
| `prof.mjs oven:0.3` | 逐个物体量显卡用时。只能对 dev 跑 |

`check.mjs`、`smooth.mjs` 量帧率，`check-script.mjs` 量先后，要单独跑，和别的检查同时跑会误报。

网址参数可以定格画面：`?p=0.5` 按全程，`?bench=`、`?oven=`、`?tear=`、`?dawn=` 按本幕进度。

## 改了什么，就要重做什么

- **`index.html` 正文的文字** → `python tools/font.py`。字体只打包了用到的字，漏了 `font.test.ts` 会失败。
- **画面** → 重做 `public/stills/`，命令在 `tools/stills.py` 开头。
- **各幕长度（`timeline.ts` 的 `SCENES`）** → `tools/` 的脚本里写死了 18 屏和各幕起点（0/7/12/16），要一起改。
- **静态图或脚本的数量** → `tools/shown.mjs` 写死 6 张图，`check-cache.mjs` 写死 2 份脚本。

## 架构

**画面只由滚动位置决定。** 数据流是单向的：

滚动距离 → `page.ts` 的 `place()` 得到全程进度 → `motion.ts` 的 `follow()` 弹簧跟随 → `timeline.ts` 的 `sceneAt()` 换算成「哪一幕、本幕进度」→ `benchState`／`ovenState`／`tearState`／`dawnState` 算出全部动画数值 → 各幕的 `Stage.update()` 和 `aim()` → `picture.ts` 合成上屏。

所以刷新、跳转、往回滚都必须直接正确，不能在场景里累积状态；只有火苗、热气、粉尘这类环境动态可以用时间。动画节奏一律在 `timeline.ts` 里改。

**分两份脚本加载。** `main.ts` + `page.ts` 先让文字和时钟出来，再动态引入 `film.ts`（所有依赖 three 的代码）。

- `page.ts` 和它引用的文件不能引用 three，否则首屏脚本会大几十倍。
- `main.ts` 不能用顶层 await，打包后两份脚本会互相等，3D 永远出不来。

**四幕，三个场景。** 每幕实现 `stage.ts` 的 `Stage` 接口，只认自己的进度 0..1。

- `bench.ts`（面粉、醒发、割口）和 `oven.ts` 共用 `dough.ts` 这只会变形的面团。
- `morning.ts` 同时给出「掰开」和「天亮」：同一个场景、同一盏影子灯，切换处必须看不出来。另外两处切换都发生在全黑时。
- 每幕 `scene.children[0]` 必须是面包，`check.mjs` 靠它判断入镜。

**形状在显卡上预先算好。** `bake.ts` 用 GLSL（`glsl/loaf.ts` 的 `surf()`）算出几个关键时刻的顶点再读回来，之后每帧只在相邻形状间混合（`motion.ts` 的 `blendKeys`）。内瓤断面同样预先算成贴图（`crumb.ts`）。

**three 锁定在 0.170.0。** 材质靠 `onBeforeCompile` 替换 three 内置着色器里的字符串，`picture.ts` 也这样改 `UnrealBloomPass`。升级后字符串对不上时，`.replace` 不会报错，只会悄悄失效。

**`film.ts` 负责一直放得下去：**

- 先准备读者正在看的那一幕，再在后台准备其余的。
- 每个场景各自记住清晰度，掉帧就降、有余力再加（规则在 `sharpness.ts`）。
- 显卡中断后等它恢复并重建；等不到、反复中断、着色器出错或设备太慢，就调用 `textOnly()` 改用静态图。
- 准备过程中每次 `await` 之后都要 `stopIfLost()`，否则旧的准备会和重建的抢显卡。

**静态图是正式的第二版本，不是报错页。** 有两个入口：`page.ts` 的 `textOnly()`，以及 `index.html` 里的内联脚本（主脚本没跑起来时用，要让旧浏览器也能读懂，所以用老语法）。两处的滚动定位算法相同，要一起改。

`<html>` 上的类名是各部分之间的约定，样式和检查脚本都依赖它们：`running` 主脚本已运行，`ready` 画面已亮出，`settled` 各幕都备好，`no-gl` 静态图版本。

**`timeline.ts`、`motion.ts`、`sharpness.ts` 是纯函数**，不碰 DOM 和 three，新的判断逻辑尽量放在这里，才能用 Vitest 测。

**另有单文件版本**：`node tools/inline.mjs <输出>/index.html` 把全部内容并成一个 HTML，发布到 claude.ai 用，和 Cloudflare 那份分开更新。它靠正则匹配 Vite 的输出，改了 `index.html` 的 `<head>` 或构建配置后要跑 `check-single.mjs`。

## 已经定稿的东西

画面和手感用户已经确认，不要顺手改：

- 噪声贴图的 SHA-256 锁在 `tests/noise.test.ts` 和 `check-noise.mjs` 里，变了就说明画面变了。
- `glsl/loaf.ts` 的外形和上色公式，`motion.ts` 的跟随松紧 `STIFF`。
- 内瓤气孔要少而散、大小悬殊，密排会让人不适（`glsl/crumb.ts`）。
- 用浏览器原生滚动：不吸附，不跳屏。

设计依据见 `docs/superpowers/specs/`。`spike/` 是最初的小样，只作参考，不修改；要删除先问用户。
