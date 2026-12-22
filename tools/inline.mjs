// 把构建结果并成一个 HTML，发布到 claude.ai 用：
// npx vite build --base=./ --outDir <临时目录>，再 node tools/inline.mjs <临时目录> <输出>/index.html
import fs from 'fs'; import path from 'path';
const d=process.argv[2], out=process.argv[3], r=f=>fs.readFileSync(path.join(d,f)), b=(f,t)=>`data:${t};base64,${r(f).toString('base64')}`;
let h=r('index.html').toString();
const sub=(re,fn)=>{ if(!h.match(re)) throw Error('no match '+re); h=h.replace(re,fn); };
sub(/ *<link rel="preload"[^>]*>\n/,()=>'');
sub(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/,(_,f)=>'<style>'+r(f).toString().replace(/url\(\.\.\/(fonts\/[^)]+)\)/g,(_,x)=>`url(${b(x,'font/woff2')})`)+'</style>');
sub(/src="\.\/(stills\/[^"]+)"/g,(_,f)=>`src="${b(f,'image/webp')}"`);
sub(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/,(_,f)=>'<script type="module">'+r(f).toString().replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--')+'</script>');
if(/\.\/(assets|fonts|stills)\//.test(h)) throw Error('leftover path');
fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,h); console.log(h.length);
