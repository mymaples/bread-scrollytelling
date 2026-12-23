// 缓存策略检查：node tools/check-cache.mjs   （先 npm run build，再启动 npx wrangler dev；查线上用 URL= 指定地址）
const SITE = process.env.URL ?? 'http://127.0.0.1:8787/';
const FOREVER = 'public, max-age=31536000, immutable'; // 文件名带哈希，内容一变文件名就变
const FRESH = 'public, max-age=0, must-revalidate'; // Cloudflare 的默认值：每次先问有没有更新
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(ok ? '通过' : '失败', name, detail); };
const get = (path) => fetch(new URL(path, SITE));

const html = await (await get('/')).text();
const linked = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
const styles = linked.filter((p) => p.endsWith('.css'));
const css = (await Promise.all(styles.map(async (p) => (await get(p)).text()))).join('');
const fonts = [...new Set([...css.matchAll(/url\(["']?(\/[^"')]+\.woff2)/g)].map((m) => m[1]))];

for (const [name, paths, count, want] of [
  ['脚本', linked.filter((p) => p.endsWith('.js')), 2, FOREVER], // 文字一份，3D 一份
  ['样式', styles, 1, FOREVER],
  ['网页', ['/'], 1, FRESH],
  ['字体', fonts, 2, FRESH],
  ['静态图', linked.filter((p) => p.endsWith('.webp')), 6, FRESH],
]) {
  const got = await Promise.all(paths.map(async (p) => { const r = await get(p); return `${r.status} ${r.headers.get('cache-control')}`; }));
  check(`${name}：${want}`, got.length === count && got.every((g) => g === `200 ${want}`), `${got.length} 个，${[...new Set(got)].join(' | ')}`);
}
// 发布时各地同步有先后，新文件可能短暂 404；这个 404 要是也缓存一年，读者就一直打不开
const gone = await get('/assets/index-00000000.js');
check('找不到的脚本不长期缓存', gone.status === 404 && !/immutable|max-age=[1-9]/.test(gone.headers.get('cache-control') ?? ''), `${gone.status} ${gone.headers.get('cache-control')}`);
process.exit(failed ? 1 : 0);
