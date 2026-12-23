// 脚本分两部分下载：先是文字和时钟，再是 3D。查哪一部分慢了、坏了会怎样：node tools/check-script.mjs   （地址同 check.mjs，几种情况同时跑）
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
// 前面是开发版，后面是正式版
const MAIN = /\/(src\/main\.ts|assets\/index-[^/]+\.js)/, FILM = /\/(src\/film\.ts|assets\/film-[^/]+\.js)/;
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const serve = (script, answer) => (page) => page.route(script, answer);
const lacks = (breakIt) => (page) => page.addInitScript(breakIt); // 脚本照常下载，但浏览器缺了它要用的功能
const is = (page, name) => page.evaluate((c) => document.documentElement.classList.contains(c), name);
const has = (page, name, timeout = 5000) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout }).then(() => true, () => false); // 没等到也往下走，由检查来报
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const clock = (page) => page.textContent('#clock');
/** 3D 版：正显示着的标题 */
const reading = (page) => page.evaluate(() => [...document.querySelectorAll('section.cap')].filter((c) => Number(c.style.opacity) > 0.5).map((c) => c.querySelector('h1,h2').textContent).join());
const scrollTo = async (page, screen) => { // 一共 18 屏
  await page.evaluate((at) => scrollTo(0, at * (document.querySelector('#track').offsetHeight - innerHeight)), screen / 18);
  await frames(page);
};

const broken = async (name, breakIt, shot) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  await breakIt(page);
  await page.goto(URL);
  await has(page, 'no-gl');
  check(`${name}时显示文字和静态图`, (await captionsShown(page)) && (await stillsShown(page)));
  if (shot) await page.screenshot({ path: shot, type: 'jpeg', fullPage: true });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const low = await page.evaluate(() => scrollY);
  await page.click('#again', { timeout: 2000 }).catch(() => {});
  const back = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  check(`${name}时「从头再看一遍」能用`, low > 1000 && back.y === 0 && back.focus === 'H1', `${low} → ${back.y}`);
};
const late = async () => {
  const page = await browser.newPage();
  await page.route(MAIN, async (r) => { await new Promise((done) => setTimeout(done, 4000)); await r.continue(); });
  await page.goto(URL);
  await has(page, 'ready', 30000);
  check('文字部分下载很慢时仍然等到 3D', (await is(page, 'ready')) && !(await is(page, 'no-gl')));
};

/** 扣住 3D 部分不给，等文字出来。返回页面和放行的办法 */
const withoutFilm = async (options) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, ...options });
  let release, asked = false;
  const held = new Promise((done) => { release = done; });
  await page.route(FILM, async (r) => { asked = true; await (await held)(r); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' }); // 不能等 load：3D 部分没下载完，它可能一直不来
  await page.waitForFunction(() => document.querySelector('.cap').style.opacity === '1', null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  return { page, release, asked: () => asked };
};
const waiting = async () => {
  const { page, release, asked } = await withoutFilm();
  check('3D 部分还没到：第一句文案和时钟已经出现', asked() && (await reading(page)) === '四点' && (await clock(page)) === '04:00' && !(await is(page, 'ready')) && !(await is(page, 'no-gl')), `「${await reading(page)}」${await clock(page)}，${asked() ? '3D 部分正在下载' : '没有单独下载 3D 部分'}`);
  await scrollTo(page, 7 + 5 * 0.29);
  const [oven, warm] = [await reading(page), await clock(page)];
  await scrollTo(page, 12 + 4 * 0.24);
  const [tear, later] = [await reading(page), await clock(page)];
  check('3D 部分还没到：滚动时文字和时钟照常变化', oven === '最后一次长大' && /^05:\d\d　2\d\d°C$/.test(warm) && tear === '听，它在响' && /^06:\d\d$/.test(later), `「${oven}」${warm} → 「${tear}」${later}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  check('3D 部分还没到：手机转屏后停在原处', (await clock(page)) === later && (await reading(page)) === tear, `${later} → ${await clock(page)}`);
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.waitForTimeout(300); // 先等它对好位，不然下面的滚动会被拉回来
  await scrollTo(page, 18);
  await page.click('#again', { timeout: 2000 }).catch(() => {});
  await page.waitForFunction(() => scrollY === 0 && document.activeElement.tagName === 'H1', null, { timeout: 8000 }).catch(() => {}); // 只看位置不够：最后几帧已经是 0，但还没走完
  await frames(page);
  const back = await page.evaluate(() => ({ y: scrollY, focus: document.activeElement.tagName }));
  check('3D 部分还没到：「从头再看一遍」能用', back.y === 0 && back.focus === 'H1' && (await reading(page)) === '四点', `${back.y}，焦点在 ${back.focus}`);
  await scrollTo(page, 12 + 4 * 0.24);
  release((r) => r.continue());
  const came = await has(page, 'ready', 30000);
  check('3D 部分终于到了：画面出现，停在正在看的那一段', came && !(await is(page, 'no-gl')) && (await reading(page)) === tear && (await clock(page)) === later, `「${await reading(page)}」${await clock(page)}`);
};
const gone = async () => {
  const { page, release } = await withoutFilm();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await scrollTo(page, 12 + 4 * 0.24);
  const before = await reading(page);
  release((r) => r.abort('connectionreset'));
  await has(page, 'no-gl');
  await page.waitForTimeout(500);
  const middle = await page.evaluate(() => {
    const away = (c) => { const r = c.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2); };
    return [...document.querySelectorAll('section.cap')].sort((a, b) => away(a) - away(b))[0].querySelector('h1,h2').textContent;
  });
  check('往下读了以后 3D 部分才下载失败：换成静态图，停在原来那一段', before === '听，它在响' && middle === before && (await captionsShown(page)) && !errors.length, `「${before}」→「${middle}」${errors.join(' | ')}`);
};
/** 模拟慢手机：慢 4G，处理器慢 4 倍 */
const slow = async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  for (const c of browser.contexts()) if (c !== page.context()) await c.close();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 90000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    const look = () => { if (document.querySelector('.cap')?.style.opacity === '1') window.textAt = performance.now(); else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await page.goto(URL);
  await has(page, 'ready', 60000);
  const { text, film, size } = await page.evaluate(() => {
    const got = performance.getEntriesByType('resource'), three = got.filter((e) => /\/assets\/film-|\/three/.test(e.name)), main = got.find((e) => /\/assets\/index-.*\.js/.test(e.name));
    return { text: window.textAt, film: Math.max(...three.map((e) => e.responseEnd)), size: main?.decodedBodySize };
  });
  check('慢网络下：第一句文案在 3D 部分下载完之前就已出现', text < film, `文字 ${text?.toFixed(0)} 毫秒，3D 部分下载完 ${film.toFixed(0)} 毫秒`);
  if (size === undefined) console.log('跳过 文字部分够小（需用正式版地址）');
  else check('文字部分够小，没有混进 3D', size < 20000, `${(size / 1000).toFixed(1)} KB`);
};
await Promise.all([
  ...[['文字部分', MAIN], ['3D 部分', FILM]].flatMap(([name, script], i) => [
    broken(`${name} 404`, serve(script, (r) => r.fulfill({ status: 404, body: '' })), i ? undefined : 'tools/out/no-script.jpg'),
    broken(`${name}下载中断`, serve(script, (r) => r.abort('connectionreset'))),
    broken(`浏览器读不懂${name}`, serve(script, (r) => r.fulfill({ contentType: 'text/javascript', body: 'let = ;' }))),
  ]),
  // 一运行就报错，按先后分三处：前两处由 index.html 的兜底接住，最后一处由 main.ts 的 catch 接住
  broken('脚本一开头就报错', lacks(() => { delete window.matchMedia; })),
  broken('脚本准备文字报错', lacks(() => { CSSStyleDeclaration.prototype.setProperty = () => { throw new Error('检查用的报错'); }; })),
  broken('脚本启动 3D 报错', lacks(() => { delete window.ResizeObserver; })),
  late(), waiting(), gone(),
]);
await slow(); // 比的是先后，别的页面都关掉再量
await browser.close();
process.exit(failed ? 1 : 0);
