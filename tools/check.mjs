// 验收检查：node tools/check.mjs   （需要先启动 npm run dev 或 npm run preview，用 URL= 指定地址）
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const clock = (page) => page.textContent('#clock');
const ready = (page) => page.waitForFunction(() => document.documentElement.classList.contains('ready'), null, { timeout: 30000 });
const settled = (page) => page.waitForFunction(() => document.documentElement.classList.contains('settled'), null, { timeout: 90000 });
const bottom = (page) => page.evaluate(() => document.querySelector('#track').offsetHeight - innerHeight);

const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: GPU });
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const opened = Date.now();
await page.goto(URL);
await page.waitForFunction(() => document.querySelector('.cap').style.opacity === '1');
const textAt = Date.now() - opened;
await ready(page);
const readyAt = Date.now() - opened;
await settled(page);
console.log(`启动：文字 ${textAt} 毫秒，画面 ${readyAt} 毫秒，全部就绪 ${Date.now() - opened} 毫秒`);

const max = await bottom(page);
const brightness = async (p) => {
  await p.evaluate(() => document.querySelectorAll('.cap,#clock').forEach((e) => (e.style.visibility = 'hidden')));
  const png = (await p.screenshot()).toString('base64');
  await p.evaluate(() => document.querySelectorAll('.cap,#clock').forEach((e) => (e.style.visibility = '')));
  return p.evaluate(async (src) => {
    const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode();
    const c = new OffscreenCanvas(64, 36).getContext('2d'); c.drawImage(im, 0, 0, 64, 36);
    return Math.max(...c.getImageData(0, 0, 64, 36).data.filter((_, i) => i % 4 < 3));
  }, png);
};
const SCREENS = 18;
for (const [name, at] of [['木台→炉膛', 7], ['炉膛→木台', 12]]) {
const cut = at / SCREENS; // 两幕交界
const around = [];
for (const at of [cut - 0.04, cut - 0.0004, cut + 0.0004, cut + 0.04]) {
  await page.evaluate((y) => scrollTo(0, y), max * at);
  await page.waitForTimeout(1500);
  around.push(await brightness(page));
}
check(`${name}从全黑里切换`, around[1] < 12 && around[2] < 12 && around[0] > 60 && around[3] > 60, around.join(' → '));
}

// 只量切换本身，先把另外两样会变的定住，否则同一位置连拍两次也不一样：
// 热气和颗粒自己会动（差 1～3），用「减少动态效果」定住；显卡忙时清晰度会自动降（差 0.5～0.8），像素比 0.5 已经低于下限，不会再降
{
  const calm = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 0.5, reducedMotion: 'reduce' });
  await calm.goto(URL);
  await settled(calm);
  const length = await bottom(calm);
  const shotAt = async (at) => {
    await calm.evaluate((y) => scrollTo(0, y), length * at);
    await calm.waitForTimeout(500);
    const png = (await calm.screenshot()).toString('base64');
    return calm.evaluate(async (src) => {
      const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode();
      const c = new OffscreenCanvas(64, 36).getContext('2d'); c.drawImage(im, 0, 0, 64, 36);
      return [...c.getImageData(0, 0, 64, 36).data];
    }, png);
  };
  const a = await shotAt(16 / SCREENS - 0.0003), b = await shotAt(16 / SCREENS + 0.0003);
  const off = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  check('掰开→天亮看不出切换', off < 0.5, `平均差 ${off.toFixed(2)} / 255`);
  await calm.close();
}

await page.evaluate((y) => scrollTo(0, y), max * 0.55);
await page.waitForTimeout(2500);
const before = await clock(page);
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 }); // 模拟慢设备
await page.reload();
await ready(page);
const first = await clock(page); // 不等待：一出现就必须是对的
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
check('慢设备上中段刷新后立刻就位', first === before, `${before} → ${first}`);

await page.evaluate((y) => scrollTo(0, y), max);
await page.waitForTimeout(2500);
const end = await clock(page);
await page.evaluate(() => scrollTo(0, 0));
await page.waitForTimeout(2500);
check('滚到底再回顶', end === '06:59' && (await clock(page)) === '04:00', `${end} → ${await clock(page)}`);

const top = () => page.evaluate(() => scrollY);
const toEnd = async () => { await page.evaluate((y) => scrollTo(0, y), max); await page.waitForTimeout(2500); };
check('按钮没露面时点不到', await page.isHidden('#again'));
await toEnd();
await page.click('#again');
await page.waitForTimeout(2500);
const midway = await top();
await page.waitForTimeout(4500);
check('「从头再看一遍」平滑回到开头', midway > max * 0.1 && midway < max * 0.9 && (await top()) === 0 && (await page.evaluate(() => document.activeElement.tagName)) === 'H1' && (await clock(page)) === '04:00', `中途 ${(midway / max).toFixed(2)}，最后 ${await top()}`);
await toEnd();
await page.click('#again');
await page.waitForTimeout(2000);
await page.mouse.wheel(0, 10);
await page.waitForTimeout(300);
const held = await top();
await page.waitForTimeout(1000);
check('回放途中一滚就停', held > 100 && Math.abs((await top()) - held) < 40, `${held} → ${await top()}`);
await page.evaluate(() => scrollTo(0, 0));

await page.waitForTimeout(3000);
await page.evaluate(() => {
  window.gaps = [];
  let last = performance.now();
  const tick = (t) => { window.gaps.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
await page.mouse.move(700, 400);
for (const [name, from, to] of [['木台三幕', 0, 168], ['进炉', 168, 288], ['掰开', 288, 384], ['天亮', 384, 432]]) {
  await page.evaluate(() => (window.gaps = []));
  for (let i = from; i < to; i++) { await page.mouse.wheel(0, max / 432); await page.waitForTimeout(60); }
  const perf = await page.evaluate(() => ({ ms: window.gaps.reduce((a, b) => a + b) / window.gaps.length, worst: Math.max(...window.gaps), ratio: Number(document.documentElement.dataset.ratio) }));
  check(`「${name}」滚动时不低于 45 帧`, perf.ms <= 22.2, `${perf.ms.toFixed(1)} 毫秒/帧，最慢一帧 ${perf.worst.toFixed(0)}，清晰度 ${perf.ratio}`);
}

await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(800);
await page.evaluate(() => scrollTo(0, (document.querySelector('#track').offsetHeight - innerHeight) * 0.6));
await page.waitForTimeout(2500);
const lying = await clock(page);
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
check('手机转屏后停在原处', (await clock(page)) === lying, `${lying} → ${await clock(page)}`);
await page.waitForTimeout(1200);
const fit = await page.evaluate(() => {
  const c = document.querySelector('#scene');
  return { off: Math.abs(c.width / c.height / (c.clientWidth / c.clientHeight) - 1), overflow: document.documentElement.scrollWidth > innerWidth };
});
check('改变窗口大小不变形', fit.off < 0.01 && !fit.overflow, JSON.stringify(fit));
check('3D 正常时不下载静态图', await page.evaluate(() => !performance.getEntriesByType('resource').some((e) => e.name.includes('/stills/'))));
check('用上了打包的字体', await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').length === 2; }));
check('没有脚本错误', errors.length === 0, errors.join(' | ').slice(0, 400));

await page.evaluate(() => document.querySelector('#scene').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
await page.waitForTimeout(800);
const [cap, lostClock, given] = await page.evaluate(() => [Math.max(...[...document.querySelectorAll('.cap')].map((c) => Number(c.style.opacity))), document.querySelector('#clock').checkVisibility(), document.documentElement.classList.contains('no-gl')]);
check('显卡中断后先等着，文字和时钟还在', cap > 0.5 && lostClock && !given, `文字 ${cap}，${given ? '已改成静态图' : '还在等'}`);
await page.waitForFunction(() => document.documentElement.classList.contains('no-gl'), null, { timeout: 10000 }).catch(() => {});
check('显卡一直不恢复：显示文字', await captionsShown(page));

const still = await browser.newPage({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
await still.goto(`${URL}?oven=0.7`);
await settled(still);
await still.waitForTimeout(2500);
const a = await still.screenshot();
await still.waitForTimeout(1000);
check('减少动态效果时画面静止', a.equals(await still.screenshot()));
await still.close();

// 面包是否完整入镜：只有开发版暴露了场景对象
for (const [w, h] of [[1440, 810], [1024, 768], [900, 720], [390, 844]]) {
  const v = await browser.newPage({ viewport: { width: w, height: h } });
  let widest = 0;
  for (const [scene, p] of [['bench', 0.5], ['bench', 0.88], ['oven', 0.1], ['oven', 0.5], ['oven', 0.86], ['tear', 0], ['tear', 0.5], ['tear', 1], ['dawn', 1]]) {
    await v.goto(`${URL}?${scene}=${p}`);
    await settled(v);
    widest = Math.max(widest, await v.evaluate((scene) => {
      if (!window.dbg) return NaN;
      const { stages, camera } = window.dbg, bread = stages[scene].scene.children[0]; // 每幕的第一个物体就是面包
      let m = 0;
      bread.updateWorldMatrix(true, true);
      bread.traverse((o) => {
        if (!o.isMesh || (scene !== 'tear' && scene !== 'dawn' && o !== bread)) return; // 刀不算
        const a = o.geometry.attributes.aKey1 ?? o.geometry.attributes.position, q = o.position.clone();
        for (let i = 0; i < a.count; i += 7) m = Math.max(m, Math.abs(q.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).project(camera).x));
      });
      return m;
    }, scene));
  }
  if (Number.isNaN(widest)) console.log('跳过 面包完整入镜（需用开发版地址）');
  else check(`面包完整入镜 ${w}×${h}`, widest < 1, `最宽占 ${(widest * 100).toFixed(0)}%`);
  await v.close();
}

const tab = await browser.newPage({ viewport: { width: 400, height: 300 } });
await tab.goto(URL);
await settled(tab);
await tab.waitForTimeout(5000);
const sharp = await tab.evaluate(() => document.documentElement.dataset.ratio);
await tab.evaluate(() => { const t = performance.now(); while (performance.now() - t < 2000); }); // 相当于切走再回来
await tab.waitForTimeout(2500);
check('切走再回来不会变糊', sharp === (await tab.evaluate(() => document.documentElement.dataset.ratio)), sharp);
await tab.close();

// iPhone 低电量模式：量不到显卡用时，动画限制在 30 帧
{
  const saver = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  await saver.addInitScript(() => {
    const get = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (n) { return n === 'EXT_disjoint_timer_query_webgl2' ? null : get.call(this, n); };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (done) => raf(() => raf(done));
  });
  await saver.goto(URL);
  await settled(saver);
  const read = () => saver.evaluate(() => ({ ratio: Number(document.documentElement.dataset.ratio), ms: Number(document.documentElement.dataset.ms) }));
  const from = await read();
  let lowest = from.ratio;
  for (let i = 0; i < 40; i++) { await saver.waitForTimeout(500); lowest = Math.min(lowest, (await read()).ratio); }
  const to = await read();
  check('限制 30 帧时不会变糊', from.ratio === 1.75 && to.ratio === from.ratio && to.ms > 30, `${from.ratio} → 最低 ${lowest} → ${to.ratio}，${to.ms} 毫秒/帧`);
  await saver.close();
}

// 「掰开」和「天亮」共用一个场景：停在一幕刷新，后台准备另一幕时会改共用的影子，正在显示的画面不能跟着错
for (const [name, at] of [['掰开', 13], ['天亮', 17]]) {
  const v = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 0.5, reducedMotion: 'reduce' }); // 定住热气、颗粒和清晰度，只剩影子会变
  await v.addInitScript(() => {
    const W = 160, H = 90, small = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
    const seen = (window.seen = { frames: new Map(), shadows: 0 });
    const viewport = WebGL2RenderingContext.prototype.viewport;
    WebGL2RenderingContext.prototype.viewport = function (x, y, w, h) { if (w === 1024 && h === 1024) seen.shadows++; return viewport.call(this, x, y, w, h); }; // 只有影子贴图是 1024×1024
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (done) => raf((t) => {
      done(t);
      if (seen.done || !document.documentElement?.classList.contains('ready')) return;
      small.clearRect(0, 0, W, H);
      small.drawImage(document.querySelector('#scene'), 0, 0, W, H);
      const { data } = small.getImageData(0, 0, W, H);
      if (data[3]) seen.frames.set(t, data); // 透明 = 这一帧还没画；同一帧有几个回调，只留最后一次
    });
  });
  await v.goto(URL);
  await v.evaluate((y) => scrollTo(0, y), (await bottom(v)) * at / SCREENS);
  await v.waitForTimeout(300);
  await v.reload();
  await settled(v);
  await v.waitForTimeout(500);
  const { wrong, total, most } = await v.evaluate(() => {
    window.seen.done = true;
    const all = [...window.seen.frames.values()], last = all.at(-1); // 全部就绪后的画面是对的，逐帧和它比
    const off = all.map((f) => { let n = 0; for (let i = 0; i < f.length; i += 4) if (Math.max(...[0, 1, 2].map((k) => Math.abs(f[i + k] - last[i + k]))) > 8) n++; return (n * 400) / f.length; });
    return { wrong: off.filter((o) => o > 0.05).length, total: all.length, most: Math.max(...off) };
  });
  check(`停在「${name}」刷新，影子一直是对的`, total > 40 && wrong === 0, `${total} 帧里错 ${wrong} 帧，最多影响 ${most.toFixed(1)}% 的像素`);
  const shadows = () => v.evaluate(() => window.seen.shadows);
  const still = await shadows();
  await v.waitForTimeout(1000);
  const idle = (await shadows()) - still;
  await v.evaluate(() => scrollBy(0, 100));
  await v.waitForTimeout(300);
  const moved = (await shadows()) - still - idle;
  check(`「${name}」静止时不重画影子，滚动时才画`, idle === 0 && moved > 0, `静止 1 秒 ${idle} 次，滚一下 ${moved} 次`);
  await v.close();
}

// 缩放网页或换显示器：像素比变了，画布要跟着变。用 CDP 改，和真的缩放一样不刷新页面
const zoom = async (page, width, height, deviceScaleFactor) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
};
// 显卡用时改成假的，结果才不随电脑快慢变：默认很快；window.slow 时按场景和画布的像素算，场景降到最低仍然超时
const fakeGpu = () => {
  const get = WebGL2RenderingContext.prototype.getQueryParameter;
  WebGL2RenderingContext.prototype.getQueryParameter = function (q, n) {
    if (n !== this.QUERY_RESULT) return get.call(this, q, n);
    const c = document.querySelector('#scene'), scene = Number(document.documentElement.dataset.ratio) ** 2 * c.clientWidth * c.clientHeight;
    return (window.slow ? (scene * 4 + c.width * c.height * 2) / 1e6 : 5) * 1e6;
  };
};
// 每帧记下画布宽度和亮度，看有没有闪黑。画面不动就不重画，那些帧屏幕上还是原来那一张，不用记；清空了画布却没画的要记
const watch = () => {
  let touched = false;
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) {
    const real = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...a) { touched = true; return real.apply(this, a); };
  }
  for (const side of ['width', 'height']) { // 一改画布大小就清空
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side);
    Object.defineProperty(HTMLCanvasElement.prototype, side, { configurable: true, get, set(v) { touched = true; set.call(this, v); } });
  }
  const W = 64, H = 36, small = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (done) => raf((t) => {
    touched = false;
    done(t);
    if (!window.seen || !touched) return;
    const c = document.querySelector('#scene');
    small.clearRect(0, 0, W, H);
    small.drawImage(c, 0, 0, W, H);
    window.seen.set(t, { width: c.width, light: small.getImageData(0, 0, W, H).data.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / (W * H * 3) }); // 清空了却没画的一帧是透明的，亮度为 0
  });
};
/** 停住时已经不画了：让它再画一阵 */
const redraw = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
{
  const v = await browser.newPage({ viewport: { width: 1920, height: 945 }, deviceScaleFactor: 1, reducedMotion: 'reduce' }); // 定住热气和颗粒，亮度才好比
  await v.addInitScript(watch);
  await v.addInitScript(fakeGpu);
  await v.goto(URL);
  await settled(v);
  await v.evaluate((y) => scrollTo(0, y), (await bottom(v)) * 0.55);
  await v.waitForTimeout(500);
  const state = () => v.evaluate(() => {
    const c = document.querySelector('#scene');
    return { width: c.width, want: Math.floor(c.clientWidth * Math.min(devicePixelRatio, 1.75)), at: scrollY / (document.querySelector('#track').offsetHeight - innerHeight), clock: document.querySelector('#clock').textContent };
  });
  for (const [name, ...to] of [
    ['100% 放大到 175%', 1097, 540, 1.75],
    ['175% 缩回 100%', 1920, 945, 1],
    ['窗口尺寸不变，只有像素比变', 1920, 945, 1.25],
    ['像素比超过 1.75 时仍按 1.75', 1280, 630, 3], // 窗口小一点，免得先碰到总像素的上限
  ]) {
    const before = await state();
    await v.evaluate(() => (window.seen = new Map()));
    await redraw(v); // 先记下原来的亮度
    await v.waitForTimeout(200);
    await zoom(v, ...to);
    await v.waitForTimeout(800);
    const after = await state(), seen = await v.evaluate(() => { const all = [...window.seen.values()]; window.seen = null; return all; });
    const lights = seen.map((s) => s.light), darkest = Math.min(...lights);
    check(`${name}：画布跟着变`, after.width === after.want && after.width !== before.width, `画布宽 ${before.width} → ${after.width}，应为 ${after.want}`);
    check(`${name}：不闪黑，停在原处`, seen.length > 10 && darkest > lights[0] * 0.9 && Math.abs(after.at - before.at) < 0.001 && after.clock === before.clock, `${seen.length} 帧，亮度 ${lights[0].toFixed(1)}，最暗 ${darkest.toFixed(1)}；位置 ${before.at.toFixed(4)} → ${after.at.toFixed(4)}`);
  }
  await v.close();
}
// 画布总像素有上限：4K 屏上光晕和合成也按整块画布算，不限制就掉帧。没超过的一点都不能变
{
  const v = await browser.newPage({ viewport: { width: 1920, height: 945 }, reducedMotion: 'reduce' });
  await v.addInitScript(watch);
  await v.addInitScript(fakeGpu);
  await v.goto(URL);
  await settled(v);
  const MOST = 2560 * 1440;
  for (const [name, width, height, ratio, want] of [
    ['4K 缩放 150%', 2560, 1440, 1.5],
    ['4K 不缩放', 3840, 2160, 1],
    ['4K 缩放 200%', 1920, 1080, 2],
    ['1920×945', 1920, 945, 1, '1920×945'],
    ['手机竖屏', 390, 844, 3, '682×1477'],
    ['手机横屏', 844, 390, 3, '1477×682'],
  ]) {
    await zoom(v, width, height, ratio);
    await v.waitForTimeout(500);
    const c = await v.evaluate(() => { const c = document.querySelector('#scene'), r = c.getBoundingClientRect(); return { w: c.width, h: c.height, fills: r.width === innerWidth && r.height === innerHeight }; });
    const total = c.w * c.h, size = `${c.w}×${c.h}`;
    if (want) check(`${name}：画布大小不变`, size === want && c.fills, `${size}，应为 ${want}`);
    else check(`${name}：画布不超过像素上限`, total <= MOST && total > MOST * 0.99 && Math.abs(c.w / c.h - width / height) < 0.005 && c.fills, `${size}，${(total / 1e4).toFixed(0)} 万像素，上限 ${(MOST / 1e4).toFixed(0)} 万`);
  }
  // 显卡吃力：场景先降到最低，还不够就把画布降一档
  const state = () => v.evaluate(() => { const c = document.querySelector('#scene'); return { size: `${c.width}×${c.height}`, scene: Math.round(Number(document.documentElement.dataset.ratio) * c.clientWidth), y: scrollY, clock: document.querySelector('#clock').textContent }; });
  await zoom(v, 2560, 1440, 1.5);
  await v.evaluate((y) => scrollTo(0, y), (await bottom(v)) * 0.55);
  await v.waitForTimeout(1500);
  const quick = await state();
  check('4K 显卡够快：画布保持 2560×1440', quick.size === '2560×1440', quick.size);
  await v.evaluate(() => { window.seen = new Map(); window.slow = true; });
  await redraw(v);
  await v.waitForTimeout(3000);
  const eased = await state(), seen = await v.evaluate(() => { const all = [...window.seen.values()]; window.seen = null; return all; });
  const lights = seen.map((s) => s.light), darkest = Math.min(...lights), sizes = [...new Set(seen.map((s) => s.width))];
  check('4K 显卡吃力：画布降到 2048×1152，场景不再变小', eased.size === '2048×1152' && eased.scene === 2048, `${eased.size}，场景宽 ${eased.scene}`);
  check('4K 显卡吃力：只换一次，不闪黑，停在原处', sizes.length === 2 && darkest > lights[0] * 0.9 && eased.y === quick.y && eased.clock === quick.clock, `画布宽 ${sizes.join(' → ')}，亮度 ${lights[0].toFixed(1)}，最暗 ${darkest.toFixed(1)}`);
  await zoom(v, 1920, 945, 1);
  await v.waitForTimeout(2000);
  check('1920×945 显卡吃力：画布大小不变', (await state()).size === '1920×945', (await state()).size);
  await v.evaluate(() => (window.slow = false));
  await zoom(v, 2560, 1440, 1.5);
  await v.waitForTimeout(1500);
  check('换了显示器：重新从 2560×1440 试起', (await state()).size === '2560×1440', (await state()).size);
  await v.close();
}
// 量不到显卡用时的浏览器，也要能降：假装场景越小越快，但画布不降就到不了 60 帧。data-ratio 比实际晚一轮，所以用 0.88 判断是否降到了 0.8
{
  const v = await browser.newPage({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
  await v.addInitScript(() => {
    const get = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (n) { return n === 'EXT_disjoint_timer_query_webgl2' ? null : get.call(this, n); };
    const raf = window.requestAnimationFrame.bind(window);
    const after = (n, done) => raf((t) => (n > 1 ? after(n - 1, done) : done(t)));
    window.requestAnimationFrame = (done) => after(document.querySelector('#scene').width <= 2048 ? 1 : Number(document.documentElement.dataset.ratio ?? 1) > 0.88 ? 3 : 2, done);
  });
  await v.goto(URL);
  await settled(v);
  await v.waitForFunction(() => document.querySelector('#scene').width === 2048, null, { timeout: 20000 }).catch(() => {});
  await v.waitForTimeout(1000);
  const now = await v.evaluate(() => { const c = document.querySelector('#scene'); return { size: `${c.width}×${c.height}`, ratio: document.documentElement.dataset.ratio }; });
  check('量不到显卡用时，4K 掉帧时画布也会降', now.size === '2048×1152' && now.ratio === '0.80', `${now.size}，场景 ${now.ratio}`);
  await v.close();
}
// 量不到显卡用时的浏览器，清晰度只降不升：在高像素比时降过，换到低像素比后要重新来过，不能一直糊着
{
  const v = await browser.newPage({ viewport: { width: 1097, height: 540 }, deviceScaleFactor: 1.75 });
  await v.addInitScript(() => {
    const get = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (n) { return n === 'EXT_disjoint_timer_query_webgl2' ? null : get.call(this, n); };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (done) => raf((t) => (Number(document.documentElement.dataset.ratio) > 1 ? raf(done) : done(t))); // 清晰度高于 1 时只有 30 帧
  });
  await v.goto(URL);
  await settled(v);
  const ratio = () => v.evaluate(() => Number(document.documentElement.dataset.ratio));
  await v.waitForFunction(() => Number(document.documentElement.dataset.ratio) <= 1, null, { timeout: 30000 });
  await v.waitForTimeout(500);
  const low = await ratio();
  await zoom(v, 1920, 945, 1);
  await v.waitForTimeout(1500);
  const now = await ratio();
  check('降过清晰度后缩小网页，不会一直糊着', low <= 1 && now === 1, `${low} → ${now}`);
  await v.close();
}

for (const [name, breakIt] of [
  ['着色器编译失败', () => {
    const get = WebGL2RenderingContext.prototype.getProgramParameter;
    WebGL2RenderingContext.prototype.getProgramParameter = function (p, n) { return n === this.LINK_STATUS ? false : get.call(this, p, n); };
  }],
  ['形状读不回来', () => { WebGL2RenderingContext.prototype.readPixels = () => {}; }],
]) {
  const bad = await browser.newPage();
  await bad.addInitScript(breakIt);
  await bad.goto(URL);
  await bad.waitForTimeout(4000);
  check(`${name}时显示文字`, await captionsShown(bad));
  await bad.close();
}
await browser.close();

const plain = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--disable-gpu', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
const text = await plain.newPage();
await text.goto(URL);
await text.waitForTimeout(1500);
check('打不开 3D 时显示文字和静态图', (await captionsShown(text)) && (await stillsShown(text)));
await text.screenshot({ path: 'tools/out/no-gl.jpg', type: 'jpeg' });
await plain.close();
process.exit(failed ? 1 : 0);
