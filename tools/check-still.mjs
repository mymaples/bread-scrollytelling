// 「减少动态效果」下画面不动就不重画的检查：node tools/check-still.mjs   （地址同 check.mjs。不测帧率，所以几个页面同时跑）
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SCREENS = 18;
const SPOTS = [['面粉', 1.5], ['割口', 5.7], ['炉膛', 9.7], ['掰开', 15.5], ['天亮', 18]]; // 从头数第几屏
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const PAGES = Number(process.env.PAGES ?? 6); // 同时跑几项
let free = PAGES;
const queue = [], jobs = [];
const part = (job) => jobs.push((async () => {
  if (free) free--;
  else await new Promise((go) => queue.push(go));
  try { await job(); } finally { if (queue.length) queue.shift()(); else free++; }
})());

/** 数绘制调用。显卡用时是假的，结果才不随电脑快慢变：默认很快，window.slow 时超时；停过之后头 9 帧也超时，和真的显卡一样；window.timer 为 false 时量不到 */
const spy = () => {
  const gl = WebGL2RenderingContext.prototype;
  window.draws = 0;
  let frame = 0, drew = 0, woke = -9; // 第几帧、最近画的是哪一帧、停过之后从哪一帧开始画
  const next = () => { frame++; requestAnimationFrame(next); };
  next();
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'clear', 'blitFramebuffer']) {
    const real = gl[name];
    gl[name] = function (...a) {
      if (frame - drew > 10) woke = frame;
      drew = frame;
      window.draws++;
      return real.apply(this, a);
    };
  }
  const begin = gl.beginQuery, query = gl.getQueryParameter, extension = gl.getExtension;
  gl.beginQuery = function (kind, q) { q.cold = frame - Math.max(woke, frame - drew > 10 ? frame : 0) < 9; return begin.call(this, kind, q); }; // 开始计时在绘制之前，这一帧可能正是刚醒来的那一帧
  gl.getQueryParameter = function (q, n) { return n === this.QUERY_RESULT ? (window.slow || q.cold ? 25 : 5) * 1e6 : query.call(this, q, n); };
  gl.getExtension = function (n) { return n === 'EXT_disjoint_timer_query_webgl2' && window.timer === false ? null : extension.call(this, n); };
};
const open = async ({ setUp, at = 0, ...options } = {}) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, reducedMotion: 'reduce', ...options });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(spy);
  if (setUp) await page.addInitScript(setUp);
  await page.goto(at ? `${URL}?p=${at / SCREENS}` : URL);
  return page;
};
const has = (page, name) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout: 90000 });
const go = (page, screen) => page.evaluate((at) => scrollTo(0, at * (document.querySelector('#track').offsetHeight - innerHeight)), screen / SCREENS);
const ratio = (page) => page.evaluate(() => Number(document.documentElement.dataset.ratio));
/** 1 秒里画了几次 */
const drawing = (page) => page.evaluate(async () => { const from = window.draws; await new Promise((done) => setTimeout(done, 1000)); return window.draws - from; });
/** 等到不再画，返回等了几毫秒；一直在画就返回 null */
const rest = (page, limit = 8000) => page.evaluate(async (limit) => {
  const from = performance.now();
  let seen = window.draws, since = from;
  while (performance.now() - from < limit) {
    await new Promise(requestAnimationFrame);
    if (window.draws !== seen) [seen, since] = [window.draws, performance.now()];
    else if (performance.now() - since > 500) return Math.round(since - from);
  }
  return null;
}, limit);
/** 做一件事，看三帧之内有没有画 */
const answers = (page, act) => page.evaluate(async (act) => {
  const from = window.draws;
  (0, eval)(act);
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  return window.draws - from;
}, act);
/** 两张截图平均差多少（0 到 255） */
const differ = (page, a, b) => page.evaluate(async (shots) => {
  const [p, q] = await Promise.all(shots.map(async (s) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
    c.drawImage(image, 0, 0);
    return c.getImageData(0, 0, image.width, image.height).data;
  }));
  if (p.length !== q.length) return 255;
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]);
  return sum / (p.length * 0.75);
}, [a, b].map((s) => s.toString('base64')));
/** 直接打开到这一处的画面，用来核对滚过去、停下以后的画面对不对 */
const fresh = async (at, options) => {
  const page = await open({ at, ...options });
  await has(page, 'settled');
  await rest(page);
  const shot = await page.screenshot();
  await page.close();
  return shot;
};

for (const [name, screen] of SPOTS) part(async () => {
  const page = await open();
  await has(page, 'settled');
  await go(page, screen);
  const right = fresh(screen), took = await rest(page), idle = await drawing(page), off = await differ(page, await right, await page.screenshot());
  check(`停在「${name}」：不再画，画面是对的`, took !== null && idle === 0 && off < 0.5, `${took === null ? '一直在画' : `${took} 毫秒后停下`}，1 秒里 ${idle} 次，与直接打开时相差 ${off.toFixed(2)}`);
  await page.close();
});

part(async () => {
  const page = await open();
  await has(page, 'settled');
  await go(page, 9.7);
  await rest(page);
  const nudged = await answers(page, 'scrollBy(0, 1)');
  check('停下以后滚 1 像素：马上画', (await drawing(page).then(() => rest(page))) !== null && nudged > 0, `三帧之内 ${nudged} 次`);

  const narrow = { viewport: { width: 1100, height: 700 } };
  const from = await page.evaluate(() => window.draws);
  await page.setViewportSize(narrow.viewport);
  await go(page, 9.7);
  await page.waitForTimeout(200);
  const drew = (await page.evaluate(() => window.draws)) - from, width = await page.evaluate(() => document.querySelector('#scene').width);
  const took = await rest(page), off = await differ(page, await fresh(9.7, narrow), await page.screenshot());
  check('停下以后改变窗口大小：马上按新尺寸画，然后又停下', drew > 0 && width === 1100 && took !== null && off < 0.5, `0.2 秒里 ${drew} 次，画布宽 ${width}，与直接打开时相差 ${off.toFixed(2)}`);

  // 切走再回来：浏览器可能已经丢掉了画好的那一张。这里只发通知，真的切标签页要另外试
  const back = await answers(page, "document.dispatchEvent(new Event('visibilitychange'))");
  check('切走标签页再回来：重新画一遍，然后又停下', back > 0 && (await rest(page)) !== null, `三帧之内 ${back} 次`);
  check('没有脚本错误', !page.errors.length, page.errors.join(' | '));
  await page.close();
});

part(async () => { // 滚到还没准备好的一幕等着：准备好就要出现
  const page = await open();
  await has(page, 'ready');
  await go(page, 15.5);
  const early = !(await page.evaluate(() => document.documentElement.classList.contains('settled')));
  await has(page, 'settled');
  const took = await rest(page), off = await differ(page, await fresh(15.5), await page.screenshot());
  check('停在还没准备好的一幕：准备好就出现', early && took !== null && off < 0.5, `与直接打开时相差 ${off.toFixed(2)}`);
  await page.close();
});

part(async () => { // 滚动时显卡吃力，清晰度降了。停下以后要先加回来，不能让读者一直看着糊的
  const page = await open();
  await has(page, 'settled');
  await page.waitForTimeout(1800);
  await page.evaluate(() => { window.slow = true; });
  for (let i = 0; i < 60; i++) { await page.evaluate(() => scrollBy(0, 2)); await page.waitForTimeout(16); }
  const low = await ratio(page);
  await page.evaluate(() => { window.slow = false; });
  await page.evaluate(() => scrollBy(0, 2));
  const took = await rest(page, 15000), high = await ratio(page);
  check('滚动时降过清晰度：停下后先恢复清晰，再停', low < 0.9 && high === 1 && took !== null, `${low} → ${high}，${took === null ? '一直在画' : `${took} 毫秒后停下`}`);
  await page.close();
});

part(async () => { // 停过之后显卡降了速，头几帧偏慢，这不算吃力：再滚动时不能变糊
  const page = await open();
  await has(page, 'settled');
  let lowest = 9, rested = true;
  for (let i = 0; i < 3; i++) {
    rested &&= (await rest(page)) !== null;
    lowest = Math.min(lowest, await page.evaluate(async () => {
      let low = 9;
      for (let f = 0; f < 60; f++) { scrollBy(0, 4); await new Promise(requestAnimationFrame); low = Math.min(low, Number(document.documentElement.dataset.ratio)); }
      return low;
    }));
  }
  check('停下以后再滚动：不会变糊', rested && lowest === 1, `最低 ${lowest}`);
  await page.close();
});

part(async () => { // iPhone 低电量模式：限制 30 帧，而且量不到显卡用时。这时会先试着降清晰度，发现没用再恢复。试到一半不能停
  const page = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, setUp: () => {
    window.timer = false;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (done) => raf(() => raf(done));
  } });
  await has(page, 'settled');
  const took = await rest(page, 25000), now = await ratio(page);
  check('限制 30 帧时：试完清晰度才停，不会停在糊的画面上', took !== null && now === 1.75, `清晰度 ${now}，${took === null ? '一直在画' : `${took} 毫秒后停下`}`);
  await page.close();
});

part(async () => {
  const page = await open({ reducedMotion: 'no-preference' });
  await has(page, 'settled');
  await page.waitForTimeout(4000);
  const { frames, draws } = await page.evaluate(async () => {
    let frames = 0, on = true;
    const tick = () => { if (on) { frames++; requestAnimationFrame(tick); } };
    requestAnimationFrame(tick);
    const from = window.draws;
    await new Promise((done) => setTimeout(done, 1000));
    on = false;
    return { frames, draws: window.draws - from };
  });
  check('没有开启「减少动态效果」：停住时每帧照画，热气和颗粒还在动', draws >= frames * 10, `${frames} 帧，${draws} 次`);
  await page.close();
});
await Promise.all(jobs);
await browser.close();
process.exit(failed ? 1 : 0);
