import { goal, nextFrame, place, root, showText, textOnly } from './page';

showText(goal());
// 告诉 index.html 里的兜底脚本：不用换成静态图。前面报错由它接住，后面 3D 下载失败或启动不了，由下面的 catch 接住
root.classList.add('running');

let alone = true; // 3D 还没接手：文字和时钟先自己跟着滚动
const tick = () => {
  if (!alone) return;
  showText(place());
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

/** 文字先出来，再去准备 3D。不能写成顶层 await：打包后 3D 那份脚本要引用文字这一份，两边互相等，3D 永远出不来 */
const begin = async () => {
  await nextFrame();
  await nextFrame();
  try {
    const { play } = await import('./film');
    alone = false;
    play();
  } catch (e) {
    alone = false;
    console.warn('3D 画面无法启动，改为只显示文字', e);
    textOnly(goal());
  }
};
void begin();
