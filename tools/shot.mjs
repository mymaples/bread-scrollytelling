// 用法：node tools/shot.mjs <宽x高> <幕:进度...>   例：oven:0.5 tear:1；定格截图到 tools/out/，有控制台错误则退出码为 1
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const GPU = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const [size = '1440x810', ...ps] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
mkdirSync('tools/out', { recursive: true });

let errors = 0;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: GPU });
const page = await browser.newPage({ viewport: { width, height } });
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) { errors++; console.log(m.type(), m.text().slice(0, 1500)); } });
page.on('pageerror', (e) => { errors++; console.log('pageerror', e.message); });
for (const p of ps) {
  const [scene, at] = p.split(':');
  await page.goto(`${URL}?${scene}=${at}${process.env.Q ?? ''}`);
  await page.waitForSelector('.settled', { state: 'attached', timeout: 90000 });
  if (process.env.BARE) await page.addStyleTag({ content: '.cap,#clock{display:none}' }); // 只要画面
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `tools/out/${size}-${scene}-${at}.jpg`, type: 'jpeg', quality: 88, timeout: 90000 });
  console.log(p, await page.evaluate(() => JSON.stringify(document.documentElement.dataset)));
}
await browser.close();
process.exit(errors ? 1 : 0);
