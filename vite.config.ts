import { defineConfig } from 'vite';

export default defineConfig({
  build: { modulePreload: { polyfill: false } }, // 太旧的浏览器不认识下面那行提前下载，就等文字脚本运行后再下载，不用补
  plugins: [{
    // 生成 Cloudflare 的响应头规则：脚本和样式的文件名带内容哈希，可以长期缓存；其他文件用默认值，每次先问有没有更新。
    // 要逐个列出文件名，不能写成 /assets/*：那样 404 也会缓存一年，发布同步期间碰到一次，这个读者就一直打不开脚本
    name: 'cache-headers',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hashed = Object.keys(bundle).filter((f) => f.startsWith('assets/'));
      this.emitFile({ type: 'asset', fileName: '_headers', source: hashed.map((f) => `/${f}\n  Cache-Control: public, max-age=31536000, immutable\n`).join('') });
    },
  }, {
    // 3D 部分要等文字脚本运行后才用到。在网页里先写明，浏览器就能提前下载，画面不会因为分两次下载而变晚；优先级放低，不和文字、字体抢网速
    name: 'preload-film',
    transformIndexHtml: {
      order: 'post',
      handler: (_, { bundle }) => Object.values(bundle ?? {}).filter((f) => f.type === 'chunk' && f.isDynamicEntry)
        .map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, fetchpriority: 'low', href: `/${f.fileName}` }, injectTo: 'head' as const })),
    },
  }],
});
