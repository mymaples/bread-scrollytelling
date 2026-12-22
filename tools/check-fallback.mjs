// 3D 中途失败、改成静态图时的检查：node tools/check-fallback.mjs   （地址同 check.mjs，不测帧率，所以几个页面同时跑）
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SCREENS = 18, START = { bench: 0, oven: 7, tear: 12, dawn: 16 }, LENGTH = { bench: 7, oven: 5, tear: 4, dawn: 2 };
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const PAGES = 6; // 同时开几个页面
let free = PAGES;
const queue = [];
/** 排队跑一项，返回它的结果 */
const run = async (job) => {
  if (free) free--;
  else await new Promise((go) => queue.push(go));
  try { return await job(); } finally { if (queue.length) queue.shift()(); else free++; }
};
const jobs = [];
const part = (job) => jobs.push(run(job));

/** 数绘制调用；window.fault 可以随时让 3D 出错 */
const spy = () => {
  const gl = WebGL2RenderingContext.prototype;
  window.draws = { before: 0, after: 0 };
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'clear', 'blitFramebuffer']) {
    const real = gl[name];
    gl[name] = function (...a) { window.draws[document.documentElement.classList.contains('no-gl') ? 'after' : 'before']++; return real.apply(this, a); };
  }
  const get = gl.getProgramParameter, read = gl.readPixels;
  gl.getProgramParameter = function (p, n) {
    if (window.fault === 'compiling' && n === 0x91b1) return false; // 一直编译不完
    if (window.fault === 'shader' && n === this.LINK_STATUS) return false;
    return get.call(this, p, n);
  };
  gl.readPixels = function (...a) { if (window.fault !== 'shape') read.apply(this, a); };
};
const open = async (options = {}, fault) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, reducedMotion: 'reduce', ...options });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e?.message ?? e))); // 没人接的 Promise 错误也会到这里
  await page.addInitScript(spy);
  if (fault === 'start') await page.addInitScript(() => { delete window.ResizeObserver; }); // 这时画布已经连上显卡了
  if (fault) await page.addInitScript((f) => { window.fault = f; }, fault);
  await page.goto(URL);
  return page;
};
const has = (page, name, timeout = 60000) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout });
const scrollTo = async (page, scene, local) => {
  await page.evaluate((at) => scrollTo(0, at * (document.querySelector('#track').offsetHeight - innerHeight)), (START[scene] + local * LENGTH[scene]) / SCREENS);
  await page.waitForTimeout(300);
};
const lose = (page) => page.evaluate(() => document.querySelector('#scene').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
const lost = (page) => page.evaluate(() => document.querySelector('#scene').getContext('webgl2').isContextLost());
/** 3D 版：正显示着的标题 */
const reading = (page) => page.evaluate(() => [...document.querySelectorAll('section.cap')].filter((c) => Number(c.style.opacity) > 0.5).map((c) => c.querySelector('h1,h2').textContent).join());
/** 静态图版：标题和说明都完整露在屏幕里的那几段，离屏幕中央近的在前 */
const onScreen = (page) => page.evaluate(() => {
  const middle = (c) => { const r = c.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2); };
  return [...document.querySelectorAll('section.cap')]
    .filter((c) => [...c.querySelectorAll('h1,h2,p')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }))
    .sort((a, b) => middle(a) - middle(b)).map((c) => c.querySelector('h1,h2').textContent);
});

// 每一段说明的中间各中断一次，再加上屏幕上没有说明的几处
const READING = [['bench', 0.09, '四点'], ['bench', 0.54, '别催它'], ['bench', 0.82, '只划一刀'], ['oven', 0.12, '进炉'], ['oven', 0.29, '最后一次长大'],
  ['oven', 0.53, '开始变香'], ['oven', 0.82, '再等一分钟'], ['tear', 0.24, '听，它在响'], ['tear', 0.88, '趁热'], ['dawn', 0.55, '天亮了'], ['dawn', 1, '天亮了']];
const BETWEEN = [['bench', 0.25, '四点'], ['bench', 0.36, '别催它'], ['bench', 0.97, '只划一刀'], ['oven', 0.4, '最后一次长大'], ['tear', 0.02, '听，它在响'], ['tear', 0.5, '听，它在响'], ['tear', 0.6, '趁热'], ['dawn', 0.2, '趁热']];
for (const [screen, width, height] of [['电脑', 1440, 810], ['手机竖屏', 390, 844], ['手机横屏', 844, 390]]) {
  for (const [spots, kind] of [[READING, '停在正在看的那一段'], [BETWEEN, '没有说明时停在最接近的一段']]) {
    jobs.push(Promise.all(spots.map(([scene, local, want]) => run(async () => {
      const page = await open({ viewport: { width, height } });
      await has(page, 'ready');
      await scrollTo(page, scene, local);
      const before = await reading(page);
      await lose(page);
      await has(page, 'no-gl', 5000);
      await page.waitForTimeout(500); // 等静态图和排版稳定
      const after = await onScreen(page), ok = before === (spots === READING ? want : '') && after[0] === want && !page.errors.length;
      await page.close();
      return ok ? [] : [`\n  ${scene} ${local}：之前「${before}」，应为「${want}」，实际「${after.join('、')}」${page.errors.join()}`];
    }))).then((wrong) => check(`${screen}：${kind}`, !wrong.flat().length, wrong.flat().join('') || `${spots.length} 处`)));
  }
}

// 切换之后不再绘制，显卡资源释放，没有没人接的错误。按出错的时机分
const after = async (name, page) => {
  await has(page, 'no-gl', 15000);
  await page.waitForTimeout(4000);
  const { before, after } = await page.evaluate(() => window.draws);
  check(`${name}：之后不再绘制`, after === 0, `之前 ${before} 次，之后 ${after} 次`);
  check(`${name}：显卡资源已释放`, await lost(page));
  check(`${name}：没有脚本错误`, page.errors.length === 0, page.errors.join(' | '));
  check(`${name}：文字和静态图都在`, (await captionsShown(page)) && (await stillsShown(page)));
  await page.close();
};
part(async () => after('一开始着色器就出错', await open({}, 'shader')));
part(async () => after('一开始形状就读不回来', await open({}, 'shape')));
part(async () => after('启动 3D 途中报错', await open({}, 'start')));
for (const [name, fault] of [['后台准备时着色器出错', 'shader'], ['后台准备时形状读不回来', 'shape'], ['后台准备时显卡中断', '']]) part(async () => {
  const page = await open();
  await has(page, 'ready');
  await page.evaluate((f) => { window.fault = f; }, fault);
  if (!fault) await lose(page);
  await after(name, page);
});
part(async () => { // 着色器还没编译完就中断：three 每 10 毫秒查一次编译好没有，显卡断了以后不能查出错来
  const page = await open({}, 'compiling');
  await page.waitForTimeout(1500);
  await lose(page);
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.fault = ''; });
  await after('着色器编译途中显卡中断', page);
});
part(async () => {
  const page = await open();
  await has(page, 'settled');
  await page.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.asked = 0; window.requestAnimationFrame = (f) => { window.asked++; return raf(f); }; });
  await page.evaluate(() => { WebGL2RenderingContext.prototype.viewport = () => { throw new Error('检查用的报错'); }; }); // 画到一半报错
  await has(page, 'no-gl', 5000);
  await page.waitForTimeout(300);
  const asked = await page.evaluate(() => window.asked);
  await page.waitForTimeout(1000);
  check('画到一半报错：每帧的循环也停了', (await page.evaluate(() => window.asked)) === asked, `1 秒里又预约 ${(await page.evaluate(() => window.asked)) - asked} 次`);
  await after('画到一半报错', page);
});
part(async () => { // 浏览器过一会儿把显卡还回来：已经是静态图了，用不上，再放掉
  const page = await open();
  await has(page, 'ready');
  await page.evaluate(() => { window.gpu = document.querySelector('#scene').getContext('webgl2').getExtension('WEBGL_lose_context'); window.gpu.loseContext(); }); // 中断以后就拿不到这个接口了
  await has(page, 'no-gl', 5000);
  await page.evaluate(() => new Promise((back) => { document.querySelector('#scene').addEventListener('webglcontextrestored', back); window.gpu.restoreContext(); }));
  await after('中断后显卡又恢复', page);
});

// 「从头再看一遍」
part(async () => {
  const page = await open();
  await has(page, 'ready');
  await scrollTo(page, 'dawn', 1);
  await lose(page);
  await has(page, 'no-gl', 5000);
  await page.waitForTimeout(300);
  const from = await page.evaluate(() => scrollY);
  await page.click('#again', { timeout: 2000 }).catch(() => {});
  const now = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  check('改成静态图后「从头再看一遍」能用', from > 1000 && now.y === 0 && now.focus === 'H1', `${from} → ${now.y}，焦点在 ${now.focus}`);
  await page.close();
});
part(async () => {
  const page = await open({ reducedMotion: 'no-preference' });
  await has(page, 'settled');
  await scrollTo(page, 'dawn', 1);
  await page.waitForTimeout(2500);
  await page.click('#again');
  await page.waitForTimeout(2000);
  await lose(page);
  await has(page, 'no-gl', 5000);
  await page.waitForTimeout(200);
  const now = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  await page.waitForTimeout(4000);
  check('回放途中中断：直接到开头', now.y === 0 && now.focus === 'H1' && (await page.evaluate(() => scrollY)) === 0, `${now.y}，焦点在 ${now.focus}`);
  await page.close();
});

// 画面还没出来就失败
part(async () => {
  const page = await open({}, 'compiling');
  await page.waitForTimeout(1000);
  await scrollTo(page, 'tear', 0.24);
  const before = await reading(page);
  await page.evaluate(() => { window.fault = 'shader'; });
  await has(page, 'no-gl', 5000);
  await page.waitForTimeout(500);
  const now = await onScreen(page);
  check('等画面时已经往下读了：停在读到的那一段', before === '听，它在响' && now[0] === before, `之前「${before}」，现在「${now.join('、')}」`);
  await page.close();
});
await Promise.all(jobs);
await browser.close();
process.exit(failed ? 1 : 0);
