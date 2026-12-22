// 量滚动有多顺：node tools/smooth.mjs [宽x高]。模拟滚轮从头滚到尾，统计每一幕的掉帧和画面移动的匀称程度
import { chromium } from 'playwright-core';
const [width, height] = (process.argv[2] ?? '1920x945').split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const pg = await b.newPage({ viewport: { width, height } });
pg.on('pageerror', (e) => console.log(e.message));
await pg.goto(process.env.URL ?? 'http://127.0.0.1:5173/');
await pg.waitForSelector('.settled', { state: 'attached', timeout: 90000 });
await pg.waitForTimeout(3000);
console.log(await pg.evaluate(() => { const g = document.querySelector('#scene').getContext('webgl2'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); }));
await pg.mouse.move(700, 400);
const steps = Math.ceil(await pg.evaluate(() => (document.querySelector('#track').offsetHeight - innerHeight) / 100));
for (const [name, from, to] of [['木台三幕', 0, 7], ['进炉', 7, 12], ['掰开', 12, 16], ['天亮', 16, 18]]) {
  await pg.evaluate(() => { const log = (window.log = []); let last = 0; const tick = (t) => { if (window.log !== log) return; if (last) log.push([t - last, window.dbg?.shown ?? 0, document.documentElement.dataset.ratio]); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  for (let i = Math.round((steps * from) / 18); i < Math.round((steps * to) / 18); i++) { await pg.mouse.wheel(0, 100); await pg.waitForTimeout(i % 6 === 5 ? 260 : 70); } // 滚几格歇一下，像真人
  await pg.waitForTimeout(600);
  console.log(name, await pg.evaluate(() => {
    const gaps = window.log.map((l) => l[0]), n = gaps.length, pos = window.log.map((l) => l[1]);
    const speed = pos.slice(1).map((v, i) => (v - pos[i]) * 18 * 1000 / gaps[i + 1]); // 屏/秒
    const jolt = speed.slice(1).map((v, i) => Math.abs(v - speed[i])).sort((a, b) => a - b);
    return `平均 ${(gaps.reduce((a, b) => a + b) / n).toFixed(1)} 毫秒，掉帧 ${((gaps.filter((g) => g > 20).length / n) * 100).toFixed(0)}%，最慢 ${Math.max(...gaps).toFixed(0)}，速度突变(95%) ${jolt[Math.floor(jolt.length * 0.95)].toFixed(2)}，清晰度 ${document.documentElement.dataset.ratio}${window.dbg ? '；掉帧位置(屏:毫秒@清晰度) ' + window.log.filter((l) => l[0] > 20).map((l) => `${(l[1] * 18).toFixed(1)}:${l[0].toFixed(0)}@${l[2]}`).join(' ') : ''}`;
  }));
}
await b.close();
