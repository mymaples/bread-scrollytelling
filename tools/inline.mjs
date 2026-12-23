// 构建并合成一个 HTML，发布到 claude.ai 用：node tools/inline.mjs <输出>/index.html
import fs from 'fs'; import os from 'os'; import path from 'path'; import { build } from 'vite';
const out=process.argv[2]; if(!out) throw Error('要写明输出到哪里');
// 平时脚本分两份，3D 单独下载；这里只有一个文件，所以不拆，仍然是一份脚本
const d=fs.mkdtempSync(path.join(os.tmpdir(),'four-am-build-'));
await build({ base:'./', logLevel:'warn', build:{ outDir:d, emptyOutDir:true, chunkSizeWarningLimit:1000, rolldownOptions:{ output:{ codeSplitting:false } } } });
const r=f=>fs.readFileSync(path.join(d,f)), b=(f,t)=>`data:${t};base64,${r(f).toString('base64')}`;
const js=fs.readdirSync(path.join(d,'assets')).filter(f=>f.endsWith('.js')); if(js.length!==1) throw Error('脚本应该只有一份：'+js);
let h=r('index.html').toString().replace(/\r+\n/g,'\n'); // 源文件是 CRLF 时，Vite 会留下 \r\r\n：统一成 LF
const sub=(re,fn)=>{ if(!h.match(re)) throw Error('no match '+re); h=h.replace(re,fn); };
sub(/ *<link rel="preload"[^>]*>\n/,()=>'');
sub(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/,(_,f)=>'<style>'+r(f).toString().replace(/url\(\.\.\/(fonts\/[^)]+)\)/g,(_,x)=>`url(${b(x,'font/woff2')})`)+'</style>');
sub(/src="\.\/(stills\/[^"]+)"/g,(_,f)=>`src="${b(f,'image/webp')}"`);
sub(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/,(_,f)=>'<script type="module">'+r(f).toString().replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--')+'</script>');
if(/\.\/(assets|fonts|stills)\/|<link rel="(modulepreload|preload|stylesheet)"/.test(h)) throw Error('leftover path');
fs.rmSync(d,{recursive:true});
fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,h); console.log(h.length);
