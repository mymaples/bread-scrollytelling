// 逐个藏掉物体，量显卡画一帧的时间（毫秒）：node tools/prof.mjs oven:0.3 tear:1
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const pg = await b.newPage({ viewport: { width: Number(process.env.W ?? 1440), height: Number(process.env.H ?? 810) } });
pg.on('pageerror', (e) => console.log(e.message));
for (const arg of process.argv.slice(2)) {
  const [scene, at] = arg.split(':');
  await pg.goto(`http://127.0.0.1:5173/?${scene}=${at}`);
  await pg.waitForSelector('.settled', { state: 'attached', timeout: 60000 });
  await pg.waitForTimeout(1500);
  console.log(`== ${arg}\n` + await pg.evaluate((scene) => {
    const { stages, picture, renderer: r, camera } = window.dbg, s = stages[scene], shot = picture.target;
    const time = (post, shadow) => {
      const draw = () => { s.shadowLight.shadow.needsUpdate = !!shadow; if (post) picture.render(s, camera, 1, 0); else { r.setRenderTarget(shot); r.render(s.scene, camera); } };
      const gl = r.getContext(), sync = () => { r.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); };
      for (let i = 0; i < 3; i++) draw(); sync();
      const t = performance.now(); for (let i = 0; i < 20; i++) { draw(); sync(); }
      return ((performance.now() - t) / 20).toFixed(1);
    };
    const all = time(), out = [`场景 ${all}　加阴影 ${time(false, true)}　加后期 ${time(true)}`];
    s.scene.children.forEach((o, i) => { if (!(o.isMesh || o.isPoints || o.isGroup)) return; o.visible = false; out.push(`${o.type}${i} 占 ${(all - time()).toFixed(1)}`); o.visible = true; });
    return out.join('\n');
  }, scene));
}
await b.close();
