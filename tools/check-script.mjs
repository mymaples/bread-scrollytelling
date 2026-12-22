// 主脚本没跑起来时的检查：node tools/check-script.mjs   （地址同 check.mjs，几种情况同时跑）
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SCRIPT = /\/(src\/main\.ts|assets\/[^/]+\.js)/; // 开发版和正式版的主脚本
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const serve = (answer) => (page) => page.route(SCRIPT, answer);
const lacks = (breakIt) => (page) => page.addInitScript(breakIt); // 脚本照常下载，但浏览器缺了它要用的功能
const broken = async (name, breakIt, shot) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  await breakIt(page);
  await page.goto(URL);
  await page.waitForFunction(() => document.documentElement.classList.contains('no-gl'), null, { timeout: 5000 }).catch(() => {}); // 没换成也往下走，由检查来报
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
  await page.route(SCRIPT, async (r) => { await new Promise((done) => setTimeout(done, 4000)); await r.continue(); });
  await page.goto(URL);
  await page.waitForFunction(() => document.documentElement.classList.contains('ready'), null, { timeout: 30000 });
  check('脚本下载很慢时仍然等到 3D', await page.evaluate(() => !document.documentElement.classList.contains('no-gl')));
};
await Promise.all([
  broken('脚本 404', serve((r) => r.fulfill({ status: 404, body: '' })), 'tools/out/no-script.jpg'),
  broken('脚本下载中断', serve((r) => r.abort('connectionreset'))),
  broken('浏览器读不懂脚本', serve((r) => r.fulfill({ contentType: 'text/javascript', body: 'let = ;' }))),
  // 一运行就报错，按先后分三处：前两处由 index.html 的兜底接住，最后一处由 main.ts 的 catch 接住
  broken('脚本一开头就报错', lacks(() => { delete window.matchMedia; })),
  broken('脚本准备文字报错', lacks(() => { CSSStyleDeclaration.prototype.setProperty = () => { throw new Error('检查用的报错'); }; })),
  broken('脚本启动 3D 报错', lacks(() => { delete window.ResizeObserver; })),
  late(),
]);
await browser.close();
process.exit(failed ? 1 : 0);
