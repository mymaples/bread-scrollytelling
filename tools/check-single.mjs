// 单文件版本（发布到 claude.ai 用的那份）的检查：node tools/check-single.mjs   （不用启动服务器，会自己并一份到临时文件夹里查）
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { captionsShown, stillsShown } from './shown.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const dir = mkdtempSync(join(tmpdir(), 'four-am-')), file = join(dir, 'index.html');
execFileSync(process.execPath, ['tools/inline.mjs', file], { stdio: ['ignore', 'ignore', 'inherit'] });
const html = readFileSync(file, 'utf8');
check('只有一个 HTML', readdirSync(dir).join() === 'index.html', `${readdirSync(dir).join('、')}，${(html.length / 1e6).toFixed(2)} MB`);

const open = async (args) => {
  const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true, args });
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  page.errors = [];
  page.asked = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('request', (r) => { if (!/^(data|blob):/.test(r.url())) page.asked.push(r.url()); });
  await page.goto(pathToFileURL(file).href);
  return page;
};
const has = (page, name, timeout) => page.waitForFunction((c) => document.documentElement.classList.contains(c), name, { timeout }).then(() => true, () => false);
{
  const page = await open(['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']);
  const came = await has(page, 'settled', 60000);
  await page.waitForTimeout(1500);
  check('3D 正常显示', came && !(await has(page, 'no-gl', 100)) && !page.errors.length, page.errors.join(' | ').slice(0, 400));
  await page.screenshot({ path: 'tools/out/single.jpg', type: 'jpeg' });
  await page.evaluate(() => scrollTo(0, (document.querySelector('#track').offsetHeight - innerHeight) * (12 + 4 * 0.88) / 18));
  await page.waitForTimeout(2500);
  check('滚动时文字和时钟跟着变', await page.evaluate(() => [...document.querySelectorAll('.cap')].find((c) => c.style.opacity === '1')?.querySelector('h2')?.textContent === '趁热' && /^06:/.test(document.querySelector('#clock').textContent)), await page.textContent('#clock'));
  await page.screenshot({ path: 'tools/out/single-tear.jpg', type: 'jpeg' });
  check('用上了打包的字体', await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').length === 2; }));
  check('不向外要任何文件', page.asked.length === 1, page.asked.slice(1).join(' | ').slice(0, 400));
  await page.context().browser().close();
}
{
  const page = await open(['--disable-gpu', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis']);
  await has(page, 'no-gl', 10000);
  check('打不开 3D 时显示文字和静态图', (await captionsShown(page)) && (await stillsShown(page)));
  await page.context().browser().close();
}
rmSync(dir, { recursive: true });
process.exit(failed ? 1 : 0);
