// 显卡中断后恢复、以及 3D 中途失败改成静态图时的检查：node tools/check-fallback.mjs   （地址同 check.mjs，不测帧率，所以几个页面同时跑）
// 只跑一组：后面加上 位置、失败、恢复、太慢 或 刷新
// 各家浏览器恢复滚动位置的办法不一样，「刷新」可以再用和 Safari 同一套的引擎跑一次：前面加 ENGINE=webkit。它在 Windows 上跑不了 3D，只查静态图
// 第一次用要先装：npx playwright-core install webkit
import * as engines from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SCREENS = 18, START = { bench: 0, oven: 7, tear: 12, dawn: 16 }, LENGTH = { bench: 7, oven: 5, tear: 4, dawn: 2 };
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const ENGINE = process.env.ENGINE ?? 'chromium';
const browser = await engines[ENGINE].launch(ENGINE === 'chromium' ? { channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] } : { headless: true });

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

/** 数绘制调用；window.fault 可以随时让 3D 出错；window.away 为真时像切到后台一样，不再给新的一帧；window.pace 返回几，就隔几毫秒才给一帧 */
const spy = () => {
  const raf = window.requestAnimationFrame.bind(window);
  let seen = 0, slot = 0, due = true;
  const skip = (now) => {
    if (window.away) return true;
    if (!window.pace) return false;
    if (now !== seen) { // 同一帧里的几个回调，要给就都给
      const next = Math.floor(now / window.pace());
      due = next !== slot;
      slot = next;
      seen = now;
    }
    return !due;
  };
  const back = (f) => raf((now) => (skip(now) ? back(f) : f(now)));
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
const open = async (options = {}, fault, setUp = () => {}, from = browser) => {
  const page = await from.newPage({ viewport: { width: 1440, height: 810 }, reducedMotion: 'reduce', ...options });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e?.message ?? e))); // 没人接的 Promise 错误也会到这里
  await page.addInitScript(spy);
  if (fault === 'start') await page.addInitScript(() => { delete window.ResizeObserver; }); // 这时画布已经连上显卡了
  if (fault) await page.addInitScript((f) => { window.fault = f; }, fault);
  await setUp(page);
  await page.goto(URL);
  return page;
};
const has = (page, name, timeout = 60000) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout });
const is = (page, name) => page.evaluate((c) => document.documentElement.classList.contains(c), name);
const place = (page) => page.evaluate(() => ({ y: scrollY, long: document.documentElement.scrollHeight, clock: document.querySelector('#clock').textContent }));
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
// 刷新：静态图版本里刷新，无论这次是静态图还是 3D，都停在原来那一段
if (!only || only === '刷新') {
const TITLES = ['四点', '别催它', '只划一刀', '进炉', '最后一次长大', '开始变香', '再等一分钟', '听，它在响', '趁热', '天亮了'];
/** sessionStorage.broken 有值时打不开 3D；第一次打开时是坏的 */
const breakable = (page) => page.addInitScript(() => {
  if (!sessionStorage.begun) sessionStorage.begun = sessionStorage.broken = 'yes';
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return kind === 'webgl2' && sessionStorage.broken ? null : get.call(this, kind, ...a); };
});
const noScript = (page) => page.route(/\/(src\/main\.ts|assets\/[^/]+\.js)/, (r) => r.fulfill({ status: 404, body: '' }));
/** 静态图版：把一段的文字滚到屏幕中间 */
const read = async (page, title) => {
  await page.evaluate((t) => {
    const words = [...document.querySelectorAll('section.cap')].find((c) => c.querySelector('h1,h2').textContent === t).querySelectorAll('h1,h2,p');
    scrollTo(0, scrollY + (words[0].getBoundingClientRect().top + words[1].getBoundingClientRect().bottom) / 2 - innerHeight / 2);
  }, title);
  await page.waitForTimeout(100);
};
const refresh = async (page, name) => {
  await page.reload();
  await has(page, name, 20000);
  await page.waitForTimeout(400);
};
const has3D = ENGINE === 'chromium', SCREENS_TO_TRY = [['电脑', 1440, 810], ['手机竖屏', 390, 844], ['手机横屏', 844, 390]];
for (const [why, fault, setUp, screens] of [['打不开 3D', undefined, breakable, SCREENS_TO_TRY], ['主脚本下载失败', undefined, noScript, SCREENS_TO_TRY], ['每次都是准备途中才失败', 'shape', undefined, SCREENS_TO_TRY.slice(0, has3D ? 1 : 0)]]) {
  for (const [screen, width, height] of screens) part(async () => {
    const page = await open({ viewport: { width, height } }, fault, setUp), wrong = [];
    await has(page, 'no-gl', 20000);
    for (const title of TITLES) {
      await read(page, title);
      await refresh(page, 'no-gl');
      const [now] = await onScreen(page);
      if (now !== title) wrong.push(`「${title}」→「${now}」`);
    }
    await page.click('#again', { timeout: 2000 }).catch(() => {});
    const again = await page.evaluate(() => scrollY === 0 && document.activeElement.tagName === 'H1');
    check(`${screen}，${why}：在每一段刷新都停在同一段`, !wrong.length && !page.errors.length, [...wrong, ...page.errors].join(' ') || `${TITLES.length} 段`);
    check(`${screen}，${why}：刷新后「从头再看一遍」能用`, again);
    await page.close();
  });
}
if (has3D) part(async () => {
  const page = await open({}, undefined, breakable), wrong = [];
  const mend = (ok) => page.evaluate((v) => { sessionStorage.broken = v; }, ok ? '' : 'yes');
  await has(page, 'no-gl');
  for (const title of TITLES) {
    await read(page, title);
    await mend(true);
    await refresh(page, 'running');
    const now = await reading(page);
    // 时钟该在这一段说明露面和消失的时刻之间
    const [clock, early, late] = await page.evaluate(async (t) => {
      const { scene, from, to } = [...document.querySelectorAll('section.cap')].find((c) => c.querySelector('h1,h2').textContent === t).dataset;
      const y = scrollY, start = { bench: 0, oven: 7, tear: 12, dawn: 16 }[scene], long = { bench: 7, oven: 5, tear: 4, dawn: 2 }[scene], times = [document.querySelector('#clock').textContent.slice(0, 5)];
      for (const at of [Math.max(0, from), Math.min(1, to)]) {
        scrollTo(0, ((start + at * long) / 18) * (document.querySelector('#track').offsetHeight - innerHeight));
        await new Promise((done) => setTimeout(done, 200));
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); // 电脑忙时，0.2 秒里可能一帧都没画
        times.push(document.querySelector('#clock').textContent.slice(0, 5));
      }
      scrollTo(0, y);
      return times;
    }, title);
    if (now !== title || !(early <= clock && clock <= late) || (await is(page, 'no-gl'))) wrong.push(`「${title}」→「${now}」${clock}，应在 ${early} 到 ${late}`);
    await mend(false);
    await refresh(page, 'no-gl');
  }
  check('刷新后 3D 恢复正常：每一段都停在同一段，时钟对得上', !wrong.length && !page.errors.length, [...wrong, ...page.errors].join(' ') || `${TITLES.length} 段`);
  await read(page, '趁热');
  await mend(true);
  await refresh(page, 'ready');
  check('刷新后 3D 恢复正常：画面出来后还在原处', (await reading(page)) === '趁热', await reading(page));
  await scrollTo(page, 'oven', 0.82);
  const before = await place(page);
  await refresh(page, 'ready');
  check('之后在 3D 版里刷新：位置一点不变', JSON.stringify(await place(page)) === JSON.stringify(before), `${JSON.stringify(before)} → ${JSON.stringify(await place(page))}`);
  await scrollTo(page, 'dawn', 1);
  await page.click('#again');
  await page.waitForTimeout(300);
  check('刷新后回到 3D，「从头再看一遍」能用', await page.evaluate(() => scrollY === 0 && document.activeElement.tagName === 'H1'));
  await page.close();
});
part(async () => {
  const page = await open({}, undefined, breakable);
  if (has3D) {
    await page.evaluate(() => { sessionStorage.broken = ''; });
    await refresh(page, 'running');
    await scrollTo(page, 'tear', 0.24);
    await page.evaluate(() => { sessionStorage.broken = 'yes'; });
    await page.route(/woff2/, async (r) => { await new Promise((done) => setTimeout(done, 1500)); await r.continue(); }); // 下载慢时，换成静态图以后页面才加载完
    await refresh(page, 'no-gl');
    await page.unroute(/woff2/);
    check('在 3D 版里刷新，这次却打不开 3D：停在同一段', (await onScreen(page))[0] === '听，它在响', (await onScreen(page)).join('、'));
  }
  await read(page, '趁热');
  await page.goto('about:blank');
  await page.goto(URL);
  await has(page, 'no-gl');
  await page.waitForTimeout(400);
  check('从别处重新打开：从开头开始', (await page.evaluate(() => scrollY)) === 0, String(await page.evaluate(() => scrollY)));
  await read(page, '趁热');
  await page.goto('about:blank');
  await page.goBack();
  await has(page, 'no-gl');
  await page.waitForTimeout(400);
  check('去了别处再后退回来：停在同一段', (await onScreen(page))[0] === '趁热', (await onScreen(page)).join('、'));
  await page.close();
});
for (const [why, setUp] of [['打不开 3D', breakable], ['主脚本下载失败', noScript]]) part(async () => { // 没有样式时排版完全不同，不能按那时的排版算位置
  const page = await open({}, undefined, setUp), wrong = [];
  await has(page, 'no-gl');
  await page.route(/\.css/, async (r) => { await new Promise((done) => setTimeout(done, 1000)); await r.continue(); });
  for (const title of ['只划一刀', '再等一分钟', '趁热']) {
    await read(page, title);
    await refresh(page, 'no-gl');
    const [now] = await onScreen(page);
    if (now !== title) wrong.push(`「${title}」→「${now}」`);
  }
  check(`样式下载慢，${why}：刷新后仍停在同一段`, !wrong.length && !page.errors.length, [...wrong, ...page.errors].join(' '));
  await page.close();
});
part(async () => { // 网慢，页面还空着就又刷新一次
  const page = await open({}, undefined, breakable), script = /\/(src\/main\.ts|assets\/[^/]+\.js)/;
  await has(page, 'no-gl');
  await read(page, '趁热');
  await page.route(script, async (r) => { await new Promise((done) => setTimeout(done, 3000)); await r.continue().catch(() => {}); });
  await page.reload({ waitUntil: 'commit' });
  await page.waitForTimeout(800);
  const blank = !(await is(page, 'running')) && !(await is(page, 'no-gl'));
  await page.unroute(script);
  await refresh(page, 'no-gl');
  check('还没显示出来就又刷新：仍停在同一段', blank && (await onScreen(page))[0] === '趁热', (await onScreen(page)).join('、'));
  await page.close();
});
for (const [why, fault, setUp] of [['打不开 3D', undefined, breakable], ['主脚本下载失败', undefined, noScript], ...(has3D ? [['3D 正常'], ['准备途中才失败', 'shape']] : [])]) part(async () => {
  const page = await open({}, fault, setUp);
  await has(page, why === '3D 正常' ? 'ready' : 'no-gl', 20000);
  await page.waitForTimeout(400);
  const y = await page.evaluate(() => scrollY);
  check(`第一次打开，${why}：从开头开始`, y === 0, String(y));
  if (why === '3D 正常') {
    const [now, first] = await page.evaluate(() => { const t = document.querySelector('#track'), long = t.offsetHeight; t.style.removeProperty('--screens'); return [long, t.offsetHeight]; });
    check('脚本运行前，页面就有正确的长度', now === first, `${first}，应为 ${now}`); // Safari 那时就恢复滚动位置，页面短了会停错地方
  }
  await page.close();
});
part(async () => { // 有些内嵌页面不许用 sessionStorage
  const page = await open({}, undefined, async (p) => {
    await p.addInitScript(() => { Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('不许用'); } }); HTMLCanvasElement.prototype.getContext = () => null; });
  });
  await has(page, 'no-gl');
  await read(page, '趁热');
  await refresh(page, 'no-gl');
  check('不许存东西时：照样能看，没有脚本错误', (await captionsShown(page)) && !page.errors.length, page.errors.join(' | '));
  await page.close();
});
}
// 太慢：几秒都不到 10 帧才改用静态图
if (!only || only === '太慢') {
const paced = (page, pace) => page.addInitScript(`window.pace = ${pace}`);
part(async () => {
  const page = await open({ reducedMotion: 'no-preference' }, undefined, (p) => paced(p, () => 33));
  await has(page, 'ready');
  for (let i = 0; i < 3; i++) { // 准备途中卡几下
    await page.evaluate(() => { const t = performance.now(); while (performance.now() - t < 1500); });
    await page.waitForTimeout(500);
  }
  const jammed = await is(page, 'no-gl');
  for (let i = 0; i < 3; i++) { // 切走再回来几次
    await page.evaluate(() => { window.away = true; });
    await page.waitForTimeout(4500);
    await page.evaluate(() => { window.away = false; });
    await page.waitForTimeout(500);
  }
  const back = await is(page, 'no-gl');
  await page.waitForTimeout(6000);
  check('30 帧的设备，启动时卡几下：仍是 3D', !jammed);
  check('30 帧的设备，切走再回来：仍是 3D', !back);
  check('30 帧的设备，稳定放着：仍是 3D', !(await is(page, 'no-gl')) && !page.errors.length, page.errors.join(' | '));
  await page.close();
});
part(async () => { // 高清屏的旧手机：全清晰度时 7 帧，降下来就有 30 帧。data-ratio 每 8 帧才更新一次
  const page = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }, undefined, (p) => paced(p, () => (Number(document.documentElement.dataset.ratio ?? 2) > 1 ? 140 : 33)));
  await has(page, 'ready');
  await page.waitForFunction(() => Number(document.documentElement.dataset.ratio) <= 1, null, { timeout: 10000 }).catch(() => {});
  const ratio = await page.evaluate(() => document.documentElement.dataset.ratio);
  await page.waitForTimeout(6000);
  check('降了清晰度就不慢的手机：先降清晰度，仍是 3D', ratio === '0.80' && !(await is(page, 'no-gl')) && !(page.errors.length), `清晰度 ${ratio}`);
  await page.close();
});
part(async () => { // 处理器太慢，降清晰度也没用
  const page = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }, undefined, (p) => paced(p, () => 140));
  await has(page, 'ready');
  const began = Date.now();
  await scrollTo(page, 'bench', 0.54);
  await has(page, 'no-gl', 20000).catch(() => {});
  const took = Date.now() - began;
  await page.waitForTimeout(500);
  check('降了清晰度还是慢：改用静态图，停在原来那一段', took < 13000 && (await onScreen(page))[0] === '别催它', `${took} 毫秒，${(await onScreen(page)).join('、')}`);
  await after('降了清晰度还是慢', page);
});
part(async () => { // 发热降频之类：全部准备好以后才变慢。显卡不忙，自动清晰度会一点点加回来，不能因此反复降、一直不换
  const page = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, reducedMotion: 'no-preference' });
  await has(page, 'settled');
  await scrollTo(page, 'tear', 0.88);
  await page.waitForTimeout(2500);
  const before = await reading(page), began = Date.now();
  await page.evaluate(() => { window.pace = () => 112; });
  await has(page, 'no-gl', 20000).catch(() => {});
  const took = Date.now() - began;
  await page.waitForTimeout(500);
  check('看到一半才变慢：改用静态图，停在原来那一段', took < 14000 && before === '趁热' && (await onScreen(page))[0] === before, `${took} 毫秒，「${before}」→「${(await onScreen(page)).slice(0, 2).join('、')}」`);
  await page.close();
});
}
await Promise.all(jobs);
await browser.close();
// 软件渲染会占满处理器，拖慢别的页面，所以等别的都跑完再单独开
if (ENGINE === 'chromium' && (!only || only === '太慢')) {
  const soft = await engines.chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await open({ viewport: { width: 1920, height: 945 }, reducedMotion: 'no-preference' }, undefined, (p) => p.addInitScript(() => { // 在页面里计时：软件渲染时，从外面问一次要等很久
    window.at = {};
    new MutationObserver(() => { for (const name of ['ready', 'no-gl']) if (document.documentElement.classList.contains(name)) window.at[name] ??= performance.now(); }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }), soft);
  const card = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); });
  await has(page, 'ready');
  await scrollTo(page, 'bench', 0.54);
  await has(page, 'no-gl', 20000).catch(() => {});
  await page.waitForTimeout(500);
  const took = Math.round(await page.evaluate(() => window.at['no-gl'] - window.at.ready));
  check('软件渲染：出画面后约 10 秒内改用静态图', card.includes('SwiftShader') && took < 12000, `${took} 毫秒，${card}`); // 平时 6 到 10 秒，电脑忙时会慢一点
  check('软件渲染：停在读者看到的那一段', (await onScreen(page))[0] === '别催它', (await onScreen(page)).join('、'));
  await after('软件渲染', page);
  await soft.close();
}
process.exit(failed ? 1 : 0);
