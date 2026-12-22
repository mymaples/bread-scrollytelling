import {chromium} from 'playwright-core';
const [,,size='1440x810',...ps]=process.argv; const [width,height]=size.split('x').map(Number);
const b=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist']});
const pg=await b.newPage({viewport:{width,height}});
pg.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(m.type(),m.text().slice(0,1500))}); pg.on('pageerror',e=>console.log('PAGEERR',e.message));
for(const p of ps){await pg.goto('http://127.0.0.1:8791/?p='+p);await pg.waitForTimeout(5000);
 await pg.screenshot({path:`s-${size}-${p}.jpg`,type:'jpeg',quality:88,timeout:90000});
 console.log(p,'ms/frame',await pg.evaluate(()=>window.__ms));}
await b.close();
