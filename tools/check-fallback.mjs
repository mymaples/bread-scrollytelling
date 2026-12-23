// 显卡中断后恢复、以及 3D 中途失败改成静态图时的检查：node tools/check-fallback.mjs   （地址同 check.mjs，不测帧率，所以几个页面同时跑）
// 只跑一组：后面加上 位置、失败 或 恢复
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SCREENS = 18, START = { bench: 0, oven: 7, tear: 12, dawn: 16 }, LENGTH = { bench: 7, oven: 5, tear: 4, dawn: 2 };
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const PAGES = Number(process.env.PAGES ?? 6); // 同时开几个页面
const only = process.argv[2];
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

/** 数绘制调用；window.fault 可以随时让 3D 出错；window.away 为真时像切到后台一样，不再给新的一帧 */
const spy = () => {
  const raf = window.requestAnimationFrame.bind(window);
  const back = (f) => raf((now) => (window.away ? back(f) : f(now)));
  window.requestAnimationFrame = back;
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
  const extension = gl.getExtension;
  gl.getExtension = function (name) {
    if (window.fault === 'picture' && name === 'EXT_disjoint_timer_query_webgl2') throw new Error('检查用的报错'); // 只有搭画面时会要这个
    return extension.call(this, name);
  };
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
/** 中断以后就拿不到恢复用的接口了，所以先存下来 */
const lose = (page) => page.evaluate(() => { (window.gpu ??= document.querySelector('#scene').getContext('webgl2').getExtension('WEBGL_lose_context')).loseContext(); });
const restore = (page) => page.evaluate(() => new Promise((back) => { document.querySelector('#scene').addEventListener('webglcontextrestored', back, { once: true }); window.gpu.restoreContext(); }));
const GIVE_UP = 12000; // 等不到恢复，最迟这时该改成静态图了。几个页面同时跑，帧率低，留宽一点
const lost = (page) => page.evaluate(() => document.querySelector('#scene').getContext('webgl2').isContextLost());
/** 画到一半报错：马上改成静态图 */
const breakDrawing = (page) => page.evaluate(() => { WebGL2RenderingContext.prototype.viewport = () => { throw new Error('检查用的报错'); }; });
/** 3D 版：正显示着的标题 */
const reading = (page) => page.evaluate(() => [...document.querySelectorAll('section.cap')].filter((c) => Number(c.style.opacity) > 0.5).map((c) => c.querySelector('h1,h2').textContent).join());
/** 静态图版：标题和说明都完整露在屏幕里的那几段，离屏幕中央近的在前 */
const onScreen = (page) => page.evaluate(() => {
  const middle = (c) => { const r = c.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2); };
  return [...document.querySelectorAll('section.cap')]
    .filter((c) => [...c.querySelectorAll('h1,h2,p')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }))
    .sort((a, b) => middle(a) - middle(b)).map((c) => c.querySelector('h1,h2').textContent);
});

// 位置：每一段说明的中间各失败一次，再加上屏幕上没有说明的几处。电脑上是显卡一直不恢复，手机上是画到一半报错，不用每处都等几秒
const READING = [['bench', 0.09, '四点'], ['bench', 0.54, '别催它'], ['bench', 0.82, '只划一刀'], ['oven', 0.12, '进炉'], ['oven', 0.29, '最后一次长大'],
  ['oven', 0.53, '开始变香'], ['oven', 0.82, '再等一分钟'], ['tear', 0.24, '听，它在响'], ['tear', 0.88, '趁热'], ['dawn', 0.55, '天亮了'], ['dawn', 1, '天亮了']];
const BETWEEN = [['bench', 0.25, '四点'], ['bench', 0.36, '别催它'], ['bench', 0.97, '只划一刀'], ['oven', 0.4, '最后一次长大'], ['tear', 0.02, '听，它在响'], ['tear', 0.5, '听，它在响'], ['tear', 0.6, '趁热'], ['dawn', 0.2, '趁热']];
if (!only || only === '位置') for (const [screen, width, height] of [['电脑', 1440, 810], ['手机竖屏', 390, 844], ['手机横屏', 844, 390]]) {
  for (const [spots, kind] of [[READING, '停在正在看的那一段'], [BETWEEN, '没有说明时停在最接近的一段']]) {
    jobs.push(Promise.all(spots.map(([scene, local, want]) => run(async () => {
      const page = await open({ viewport: { width, height } });
      await has(page, 'ready');
      await scrollTo(page, scene, local);
      const before = await reading(page);
      await (screen === '电脑' ? lose : breakDrawing)(page);
      await has(page, 'no-gl', GIVE_UP);
      await page.waitForTimeout(500); // 等静态图和排版稳定
      const after = await onScreen(page), ok = before === (spots === READING ? want : '') && after[0] === want && !page.errors.length;
      await page.close();
      return ok ? [] : [`\n  ${scene} ${local}：之前「${before}」，应为「${want}」，实际「${after.join('、')}」${page.errors.join()}`];
    }))).then((wrong) => check(`${screen}：${kind}`, !wrong.flat().length, wrong.flat().join('') || `${spots.length} 处`)));
  }
}

// 失败：切换之后不再绘制，显卡资源释放，没有没人接的错误。按出错的时机分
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
if (!only || only === '失败') {
part(async () => after('一开始着色器就出错', await open({}, 'shader')));
part(async () => after('一开始形状就读不回来', await open({}, 'shape')));
part(async () => after('启动 3D 途中报错', await open({}, 'start')));
part(async () => {
  const page = await open({}, 'picture');
  await has(page, 'no-gl', 15000);
  await page.evaluate(() => scrollTo(0, 3000));
  await page.waitForTimeout(7000);
  const y = await page.evaluate(() => scrollY);
  check('搭画面时报错：改成静态图后不再动读者的位置', y === 3000, `3000 → ${y}`);
  await after('搭画面时报错', page);
});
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
  await breakDrawing(page);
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
  await lose(page);
  await has(page, 'no-gl', GIVE_UP);
  await restore(page);
  await after('改成静态图后显卡才恢复', page);
});
part(async () => {
  const page = await open();
  await has(page, 'ready');
  await lose(page);
  await page.waitForTimeout(200);
  await restore(page);
  await has(page, 'ready');
  await lose(page);
  await has(page, 'no-gl', GIVE_UP);
  await restore(page);
  await after('重建过一次，改成静态图后显卡才又恢复', page);
});

// 「从头再看一遍」
part(async () => {
  const page = await open();
  await has(page, 'ready');
  await scrollTo(page, 'dawn', 1);
  await lose(page);
  await has(page, 'no-gl', GIVE_UP);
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
  await breakDrawing(page);
  await has(page, 'no-gl', 5000);
  await page.waitForTimeout(200);
  const now = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  await page.waitForTimeout(4000);
  check('回放途中改成静态图：直接到开头', now.y === 0 && now.focus === 'H1' && (await page.evaluate(() => scrollY)) === 0, `${now.y}，焦点在 ${now.focus}`);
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
}

// 恢复：显卡恢复后，画面从原处接着放
const is = (page, name) => page.evaluate((c) => document.documentElement.classList.contains(c), name);
const place = (page) => page.evaluate(() => ({ y: scrollY, long: document.documentElement.scrollHeight, clock: document.querySelector('#clock').textContent }));
const drawn = (page) => page.evaluate(() => window.draws.before);
/** 两张截图平均差多少（0 到 255）。黑屏时差 30 以上；几个页面同时跑，清晰度可能自动降一点，会差 1 左右 */
const differ = (page, a, b) => page.evaluate(async (shots) => {
  const [p, q] = await Promise.all(shots.map(async (s) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
    c.drawImage(image, 0, 0);
    return c.getImageData(0, 0, image.width, image.height).data;
  }));
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]);
  return sum / (p.length * 0.75);
}, [a, b].map((s) => s.toString('base64')));

if (!only || only === '恢复') {
part(async () => { // 这一项最久，排在最前面。手机上一天切几次后台很正常：每次都好好放了一阵，就不算反复
  const page = await open();
  await has(page, 'ready');
  for (let i = 0; i < 3; i++) {
    await lose(page);
    await page.waitForTimeout(200);
    await restore(page);
    await has(page, 'ready', 30000).catch(() => {});
  }
  await has(page, 'settled', 30000).catch(() => {});
  await page.waitForTimeout(23000);
  await lose(page);
  await page.waitForTimeout(200);
  await restore(page);
  await has(page, 'ready', 20000).catch(() => {});
  check('恢复后正常放了一阵再中断：重新数次数', (await is(page, 'ready')) && !(await is(page, 'no-gl')) && !page.errors.length, page.errors.join(' | '));
  await page.close();
});
for (const [scene, local] of [['bench', 0.54], ['oven', 0.82], ['tear', 0.88], ['dawn', 0.55]]) part(async () => {
  const page = await open();
  await has(page, 'settled');
  await scrollTo(page, scene, local);
  await page.waitForTimeout(1200);
  const from = await place(page), text = await reading(page), before = await page.screenshot(), sharp = await page.evaluate(() => document.documentElement.dataset.ratio);
  await lose(page);
  await page.waitForTimeout(1200);
  const waiting = await place(page), dark = await differ(page, before, await page.screenshot());
  await restore(page);
  await has(page, 'settled', 30000).catch(() => {});
  await page.waitForTimeout(1200);
  const to = await place(page), off = await differ(page, before, await page.screenshot());
  const same = [waiting, to].every((p) => JSON.stringify(p) === JSON.stringify(from)) && (await reading(page)) === text;
  check(`在「${text}」中断又恢复：画面重新出现`, dark > 20 && off < 3 && !(await is(page, 'no-gl')), `中断时与原来平均相差 ${dark.toFixed(1)}，恢复后 ${off.toFixed(2)}（清晰度 ${sharp} → ${await page.evaluate(() => document.documentElement.dataset.ratio)}）`);
  check(`在「${text}」中断又恢复：滚动位置和时钟不变`, same, `${JSON.stringify(from)} → ${JSON.stringify(to)}`);
  check(`在「${text}」中断又恢复：没有脚本错误`, !page.errors.length, page.errors.join(' | '));
  await page.close();
});
part(async () => {
  const page = await open({ reducedMotion: 'no-preference' });
  await has(page, 'ready');
  await page.waitForTimeout(1000);
  await scrollTo(page, 'oven', 0.29);
  await page.waitForTimeout(1500);
  const text = await reading(page), { clock } = await place(page);
  await lose(page);
  await page.waitForTimeout(100);
  const count = await drawn(page);
  await scrollTo(page, 'tear', 0.24);
  await page.waitForTimeout(1500);
  const now = await place(page);
  check('等显卡恢复时，文字和时钟仍跟着滚动', text === '最后一次长大' && (await reading(page)) === '听，它在响' && now.clock !== clock && !(await is(page, 'no-gl')), `「${text}」${clock} → 「${await reading(page)}」${now.clock}`);
  check('等显卡恢复时不绘制', (await drawn(page)) === count, `${(await drawn(page)) - count} 次`);
  await has(page, 'no-gl', GIVE_UP);
  await page.waitForTimeout(500);
  check('等的时候往下读了，改成静态图后停在新的那一段', (await onScreen(page))[0] === '听，它在响', (await onScreen(page)).join('、'));
  await page.close();
});
part(async () => {
  const page = await open();
  await has(page, 'ready');
  const began = Date.now();
  await lose(page);
  await has(page, 'no-gl', GIVE_UP).catch(() => {});
  const took = Date.now() - began;
  check('一直不恢复：几秒后改用静态图', took > 3000 && took < 9000, `${took} 毫秒`);
  await page.close();
});
part(async () => { // 手机切到后台时显卡被收回，回来才还：在后台待多久都不该算进等待时间
  const page = await open();
  await has(page, 'ready');
  await scrollTo(page, 'tear', 0.88);
  await page.evaluate(() => { window.away = true; });
  await lose(page);
  await page.waitForTimeout(8000);
  await page.evaluate(() => { window.away = false; });
  await page.waitForTimeout(500);
  await restore(page);
  await has(page, 'ready', 30000).catch(() => {});
  check('在后台待了很久，回来后显卡才恢复：画面回来', (await is(page, 'ready')) && !(await is(page, 'no-gl')) && (await reading(page)) === '趁热' && !page.errors.length, `「${await reading(page)}」${page.errors.join(' | ')}`);
  await page.close();
});
part(async () => {
  const page = await open();
  await has(page, 'ready');
  await scrollTo(page, 'oven', 0.82);
  let back = 0;
  while (back < 10) {
    await lose(page);
    await page.waitForTimeout(300);
    if (await is(page, 'no-gl')) break;
    await restore(page);
    if (!(await has(page, 'ready', 20000).then(() => true, () => false))) break;
    back++;
  }
  check('反复中断：恢复几次后就改用静态图', back >= 2 && back <= 5, `恢复了 ${back} 次`);
  check('反复中断：停在原来那一段', (await onScreen(page))[0] === '再等一分钟', (await onScreen(page)).join('、'));
  await after('反复中断', page);
});
part(async () => {
  const page = await open();
  await has(page, 'ready');
  await scrollTo(page, 'tear', 0.88);
  await lose(page);
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.fault = 'shader'; });
  const waited = !(await is(page, 'no-gl'));
  await restore(page);
  await has(page, 'no-gl', 15000).catch(() => {});
  await page.waitForTimeout(500);
  check('恢复后重建失败：改用静态图，停在原来那一段', waited && (await onScreen(page))[0] === '趁热', (await onScreen(page)).join('、'));
  await after('恢复后重建失败', page);
});
// 还没准备完就中断又马上恢复：旧的准备要停干净，不能和新的抢着用显卡
const blink = (page) => page.evaluate(() => new Promise((back) => {
  const scene = document.querySelector('#scene'), gpu = (window.gpu ??= scene.getContext('webgl2').getExtension('WEBGL_lose_context'));
  scene.addEventListener('webglcontextlost', () => setTimeout(() => gpu.restoreContext()), { once: true });
  scene.addEventListener('webglcontextrestored', back, { once: true });
  gpu.loseContext();
}));
const normal = run(async () => {
  const page = await open();
  await has(page, 'settled');
  await page.waitForTimeout(1200);
  const picture = await page.screenshot();
  await page.close();
  return picture;
});
jobs.push(normal);
for (const [name, again] of [['着色器编译途中'], ['后台准备途中'], ['刚恢复、正在重建时', true]]) part(async () => {
  const compiling = name === '着色器编译途中', page = await open({}, compiling ? 'compiling' : undefined);
  await (compiling ? page.waitForTimeout(1500) : has(page, 'ready'));
  await blink(page);
  await page.evaluate(() => { window.fault = ''; });
  if (again) {
    await page.waitForTimeout(400);
    await blink(page);
  }
  await has(page, 'settled', 30000).catch(() => {});
  await page.waitForTimeout(1200);
  const off = await differ(page, await normal, await page.screenshot());
  check(`${name}中断又马上恢复：画面正常`, off < 3 && !page.errors.length, `与正常打开时平均相差 ${off.toFixed(2)} ${page.errors.join(' | ')}`);
  await page.close();
});
part(async () => {
  const page = await open({ reducedMotion: 'no-preference' });
  await has(page, 'ready');
  await page.waitForTimeout(1000);
  await scrollTo(page, 'dawn', 1);
  await page.waitForTimeout(2500);
  await page.click('#again');
  await page.waitForTimeout(1500);
  await lose(page);
  await page.waitForTimeout(500);
  await restore(page);
  await page.waitForFunction(() => scrollY === 0 && document.activeElement.tagName === 'H1', null, { timeout: 8000 }).catch(() => {});
  await has(page, 'ready', 20000).catch(() => {});
  const now = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  check('回放途中中断又恢复：接着放到开头', now.y === 0 && now.focus === 'H1' && (await is(page, 'ready')) && !(await is(page, 'no-gl')), `${now.y}，焦点在 ${now.focus}`);
  await page.close();
});
}
await Promise.all(jobs);
await browser.close();
process.exit(failed ? 1 : 0);
