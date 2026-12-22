import {chromium} from 'playwright-core';
const b=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=d3d11','--enable-gpu','--ignore-gpu-blocklist']});
const pg=await b.newPage({viewport:{width:1440,height:810},deviceScaleFactor:1.5});
pg.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(m.type(),m.text().slice(0,800))});pg.on('pageerror',e=>console.log('PAGEERR',e.message));
const st=()=>pg.evaluate(()=>({y:Math.round(scrollY),clock:document.getElementById('clock').textContent,caps:[...document.querySelectorAll('.cap')].map(c=>+(+c.style.opacity).toFixed(2)).join(),ms:+window.__ms?.toFixed(1),buf:document.getElementById('c').width,overflowX:document.documentElement.scrollWidth>innerWidth}));
await pg.goto('http://127.0.0.1:8791/');await pg.waitForTimeout(6000);console.log('top',await st());
await pg.mouse.move(700,400);
for(let i=0;i<4;i++){for(let j=0;j<12;j++){await pg.mouse.wheel(0,102);await pg.waitForTimeout(60);}await pg.waitForTimeout(1500);console.log(await st());}
await pg.mouse.wheel(0,-9999);await pg.waitForTimeout(2500);console.log('back',await st());
await b.close();
