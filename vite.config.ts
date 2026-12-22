import { defineConfig } from 'vite';

// 生成 Cloudflare 的响应头规则：脚本和样式的文件名带内容哈希，可以长期缓存；其他文件用默认值，每次先问有没有更新。
// 要逐个列出文件名，不能写成 /assets/*：那样 404 也会缓存一年，发布同步期间碰到一次，这个读者就一直打不开脚本
export default defineConfig({
  plugins: [{
    name: 'cache-headers',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hashed = Object.keys(bundle).filter((f) => f.startsWith('assets/'));
      this.emitFile({ type: 'asset', fileName: '_headers', source: hashed.map((f) => `/${f}\n  Cache-Control: public, max-age=31536000, immutable\n`).join('') });
    },
  }],
});
