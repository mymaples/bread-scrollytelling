// 噪声贴图的检查：node tools/check-noise.mjs   （需要先启动 npm run dev，要直接调用源码，正式版查不了）
// 模拟处理器慢 4 倍。先单独跑生成贴图这一步，看有没有卡住页面、数据有没有变；再打开整个页面，在贴图算到一半时滚动，或让显卡中断
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

for (const [where, setUp] of [['平常', () => {}], ['不许用后台线程时', () => { delete window.Worker; }]]) {
  const page = await browser.newPage();
  await page.addInitScript(setUp);
  await page.route(/\/src\/main\.ts/, (r) => r.abort()); // 不启动 3D，免得别的步骤混进来
  await page.route(/@vite\/client/, (r) => r.abort()); // 刚改过代码时，它会让页面刷新一次，打断下面的计算
  await page.goto(URL);
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const { stalls, took, hashes } = await page.evaluate(async () => {
    const { makeNoiseTextures } = await import('/src/glsl/noise.ts');
    await new Promise((done) => setTimeout(done, 500));
    const stalls = []; // 超过 50 毫秒的才会报上来
    new PerformanceObserver((l) => stalls.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({ type: 'longtask' });
    const from = performance.now(), made = await makeNoiseTextures(), took = Math.round(performance.now() - from);
    await new Promise((done) => setTimeout(done, 500)); // 等报告送到
    const hashes = [];
    for (const t of [made.gradient, made.pores]) hashes.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', t.image.data))].map((b) => b.toString(16).padStart(2, '0')).join(''));
    return { stalls: [...stalls], took, hashes };
  });
  check(`${where}：生成贴图时没有超过 50 毫秒的卡顿`, !stalls.length, `共 ${took} 毫秒，卡顿 ${stalls.join('、') || '无'}`);
  check(`${where}：数据和定稿时相同`, hashes.join() === 'e6b90199afd450bb43785219f26c18b61650874f7f6bbeff59dc93b595c28494,25ce97b56fdaa1c14f2e951f9d708928d54205501681faa0ee2ab22dd1fcb9c1', hashes.map((h) => h.slice(0, 8)).join('、'));
  await page.close();
}

/** 打开整个页面，等到贴图算到一半：分批时每歇一次发一条消息，数到第 15 条 */
const halfway = async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    window.rests = 0;
    MessagePort.prototype.postMessage = function (...a) { window.rests++; return post.apply(this, a); };
  });
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(URL);
  await page.waitForFunction(() => window.rests >= 15, null, { timeout: 15000 });
  return page;
};
const rests = (page) => page.evaluate(() => window.rests);
const has = (page, name, timeout = 30000) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout }).then(() => true, () => false);
{
  const page = await halfway(), from = await rests(page);
  const [clock, now] = await page.evaluate(async () => {
    const clock = document.querySelector('#clock'), before = clock.textContent;
    scrollTo(0, document.documentElement.scrollHeight / 2);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return [before, clock.textContent];
  });
  const to = await rests(page);
  check('贴图算到一半时滚动：时钟马上跟着变', clock !== now && !(await page.evaluate(() => document.documentElement.classList.contains('ready'))), `${clock} → ${now}，算到第 ${from} → ${to} 批`);
  check('贴图算到一半时滚动：画面照常出来', (await has(page, 'ready')) && !page.errors.length, page.errors.join(' | '));
  await page.close();
}
{
  const page = await halfway();
  await page.evaluate(async () => {
    const canvas = document.querySelector('#scene'), gpu = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    gpu.loseContext();
    await new Promise((done) => canvas.addEventListener('webglcontextlost', () => setTimeout(done, 50), { once: true }));
    gpu.restoreContext();
  });
  const back = await has(page, 'ready'), once = await rests(page);
  check('贴图算到一半时显卡中断又恢复：画面照常出来', back && !page.errors.length && !(await page.evaluate(() => document.documentElement.classList.contains('no-gl'))), page.errors.join(' | '));
  await page.reload();
  await has(page, 'ready');
  const usual = await rests(page);
  check('贴图算到一半时显卡中断又恢复：贴图只算一遍', once < usual * 1.5, `歇了 ${once} 次，平常 ${usual} 次`);
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
