import * as THREE from 'three';
import { abandon, compileFor, stopIfLost } from './bake';
import { createBench } from './bench';
import { makeNoiseTextures, type NoiseTextures } from './glsl/noise';
import { createMorning } from './morning';
import { follow } from './motion';
import { createOven } from './oven';
import { createPicture, type Picture } from './picture';
import { rewind } from './rewind';
import { canvasRatio, easeOff, FEWER_PIXELS, FRAME, lagging, MOST_PIXELS, sharp, type Sharpness } from './sharpness';
import type { Shot, Stage } from './stage';
import { benchState, captionMiddle, captionNear, dawnState, formatClock, globalProgress, ovenState, progressFromScroll, ramp, sceneAt, SCENE_NAMES, SCREENS, tearState, type SceneName } from './timeline';

const params = new URLSearchParams(location.search);
/** 定格，截图用：?p=0.5 按全程算，?bench=0.5、?oven=0.5、?tear=0.5 按本幕算 */
const pinned = (() => {
  for (const name of SCENE_NAMES) if (params.has(name)) return globalProgress(name, Number(params.get(name)) || 0);
  return params.has('p') ? Number(params.get('p')) || 0 : null;
})();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;
const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const track = document.querySelector<HTMLElement>('#track')!;
const clock = document.querySelector<HTMLElement>('#clock')!;
const again = document.querySelector<HTMLButtonElement>('#again')!;
const captions = [...document.querySelectorAll<HTMLElement>('.cap')].map((el) => ({
  el, scene: el.dataset.scene as SceneName, from: Number(el.dataset.from), to: Number(el.dataset.to),
}));
track.style.setProperty('--screens', String(SCREENS + 1));

/** 改用静态图加文字，停在进度 at 时看的那一段：页面短了很多，原来的滚动距离对不上。还在开头就不用动 */
const textOnly = (at: number) => {
  root.classList.add('no-gl');
  history.scrollRestoration = 'manual'; // 页面这时可能还没加载完，Chrome 加载完会再恢复一次位置
  if (!at) return;
  const { bottom, height } = captions[captionNear(captions, at)].el.getBoundingClientRect();
  scrollTo(0, scrollY + bottom - innerHeight + Math.max(24, (innerHeight - height) / 2)); // 居中；比屏幕还高时，保证下面的文字露出来
};
const goal = () => pinned ?? progressFromScroll(scrollY, track.offsetHeight, innerHeight);
// 上次是在静态图版本里离开的（index.html 记下了第几段）：滚到 3D 版的同一段。这次 3D 又失败的话，textOnly 也会停在这一段
if (root.dataset.caption) scrollTo(0, captionMiddle(captions[Number(root.dataset.caption)]) * (track.offsetHeight - innerHeight));
again.addEventListener('click', () => rewind(() => calm || root.classList.contains('no-gl'), document.querySelector('h1')!));
const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

/** 文字和时钟：不依赖 3D，画面还没准备好时也能先显示 */
function showText(name: SceneName, p: number): void {
  for (const c of captions) {
    const o = c.scene === name ? ramp(c.from, c.from + 0.05, p) * (1 - ramp(c.to - 0.04, c.to, p)) : 0;
    c.el.style.opacity = o.toFixed(3);
    c.el.style.transform = calm ? '' : `translateY(${((1 - o) * 14).toFixed(1)}px)`;
    if (c.el.contains(again)) again.style.visibility = o > 0.5 ? 'visible' : 'hidden'; // 看不见时也点不到
  }
  if (name === 'oven') {
    const s = ovenState(p);
    clock.textContent = `${formatClock(s.minutes)}　${s.celsius}°C`;
  } else clock.textContent = formatClock({ bench: benchState, tear: tearState, dawn: dawnState }[name](p).minutes);
}

const makeRenderer = () => new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const PATIENCE = 5; // 显卡中断后等几秒，还不恢复就改用静态图
const TRIES = 3; // 接连中断，最多重建几次
const STEADY = 20; // 正常放了这么多秒，之前的中断就不算数了

function start(first: THREE.WebGLRenderer) {
  let stopped = false;
  let waited: number | null = null; // 显卡中断后等了几秒；null 是没有中断。这几个都只算页面看得见的时间：手机把页面切到后台多久都不要紧
  let steady = 0; // 全部准备好之后，正常放了几秒
  let rebuilt = 0; // 接连重建了几次

  const giveUp = (reason: unknown) => {
    if (stopped) return;
    stopped = true;
    console.warn('3D 画面中断，改为只显示文字', reason);
    release();
    renderer.dispose(); // 撤掉 three 的监听：不再向浏览器要回显卡，万一还是还了，它也不会去接
    textOnly(shown);
  };
  /** 主动断开显卡，显存一次全放掉；后台准备发现显卡断了，也就停了 */
  const release = () => { if (!renderer.getContext().isContextLost()) renderer.forceContextLoss(); };
  /** 显卡中断了：画面停下，文字照常跟着滚动，等浏览器把显卡还回来（three 已经告诉浏览器我们想要回来） */
  const pause = () => {
    if (stopped || waited !== null) return;
    if (steady > STEADY) rebuilt = 0;
    if (rebuilt >= TRIES) return giveUp('显卡反复中断');
    waited = 0;
    abandon(renderer);
    stages = {};
    lit.clear();
    scales.clear();
    showing = false;
    settled = Infinity;
    root.classList.remove('ready', 'settled');
  };
  const resume = () => {
    if (stopped) return release(); // 已经改用静态图了，用不上
    waited = null;
    steady = 0;
    rebuilt++;
    renderer.dispose();
    build(makeRenderer);
  };
  /** 出错了。可能只是显卡刚断，通知还没到 */
  const fail = (e: unknown) => (waited !== null || renderer.getContext().isContextLost() ? pause() : giveUp(e));

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);

  let renderer = first, picture: Picture;
  let stages: Partial<Record<SceneName, Stage>> = {};
  const lit = new Map<THREE.Scene, number>(); // 各场景第一次露面的时刻：来晚了就淡入，不突然蹦出来
  if (import.meta.env.DEV) Object.assign(window, { dbg: { camera, get stages() { return stages; }, get picture() { return picture; }, get renderer() { return renderer; }, get shown() { return shown; } } });

  let density = devicePixelRatio; // 屏幕的像素比
  let ratio = 1; // 画布实际用的，由 resize 定
  let most = MOST_PIXELS; // 画布的像素上限
  let aspect = 1;
  let resized = true; // 留到下一帧里一起处理：单独改画布大小会先清空一次，造成闪烁
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    resized = false;
    aspect = w / h;
    ratio = canvasRatio(w, h, density, most);
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    picture.setSize(canvas.width, canvas.height);
    camera.aspect = aspect;
    camera.fov = aspect < 1.2 ? 46 : 32;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(() => (resized = true)).observe(canvas);

  const view: Shot = { eye: new THREE.Vector3(), look: new THREE.Vector3() };
  let trackHeight = track.offsetHeight, kept = goal();
  let shown = kept, speed = 0, drawn = -1, last = performance.now(), sum = 0, count = 0;
  let strained = 0; // 场景已经降到最低，显卡还是吃力：连续几次
  let normal = FRAME; // 这台设备不受显卡拖累时，一帧要几毫秒
  const scales = new Map<THREE.Scene, Sharpness>(); // 每个场景轻重不同，各自记住合适的清晰度
  let showing = false; // 画面亮出来了没有
  let opened = Infinity; // 第一次亮出来的时刻
  let settled = Infinity; // 各幕都准备好的时刻

  /** 掉帧就把场景画得小一点再放大，有余力再加回来：先保流畅，再保清晰 */
  const tune = (scene: THREE.Scene, now: number) => {
    const ms = sum / count, level = scales.get(scene) ?? sharp(), { scale } = level, cost = picture.cost, floor = Math.min(1, 0.8 / ratio);
    sum = count = 0;
    root.dataset.ms = ms.toFixed(1);
    root.dataset.ratio = (ratio * scale).toFixed(2);
    if (!(now - settled > 1500)) return; // 刚启动时的卡顿不算
    if (cost === null) { // 量不到显卡用时，只能等掉了帧再降
      const eased = easeOff(level, ms, normal, floor);
      scales.set(scene, eased.next);
      normal = eased.normal;
    } else if (cost > 14) scales.set(scene, sharp(Math.max(floor, Math.min(scale - 0.02, scale * Math.sqrt(13 / cost))))); // 快到 16.7 毫秒的上限了，赶在掉帧前降
    else if (cost < 11) scales.set(scene, sharp(Math.min(1, scale + 0.01))); // 一点点加回来，看不出变化
    strained = scale <= floor && (cost === null ? lagging(ms, normal) : cost > 14) ? strained + 1 : 0;
    if (strained < 3 || canvas.width * canvas.height <= FEWER_PIXELS) return;
    most = FEWER_PIXELS; // 只降不升，免得来回换。就在这一帧里换好画好，不闪黑
    const before = ratio;
    resize();
    for (const [s, { scale }] of scales) scales.set(s, sharp(Math.min(1, (scale * before) / ratio))); // 场景实际画的大小不变
  };

  const frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    sum += dt * 1000; // 用夹过的值：切走标签页的时间不算
    last = now;
    if (density !== devicePixelRatio) { // 缩放了网页，或换了显示器。页面尺寸可能没变，ResizeObserver 不一定会通知，所以每帧看一眼
      density = devicePixelRatio;
      most = MOST_PIXELS;
      scales.clear(); // 清晰度是按旧像素比试出来的，留着会一直糊
      resized = true;
    }
    if (resized && waited === null) resize();
    // 转屏后页面总长变了，滚动距离还是老的：按原来的进度重新对位。手机地址栏收放不影响总长，不会触发
    if (track.offsetHeight !== trackHeight) {
      trackHeight = track.offsetHeight;
      scrollTo(0, kept * (trackHeight - innerHeight));
    }
    const to = (kept = goal());
    // 刚打开时浏览器会恢复滚动位置：直接就位，不从头播放
    if (calm || !(now - opened > 1000)) {
      shown = to;
      speed = 0;
    } else ({ at: shown, speed } = follow({ at: shown, speed }, to, dt));
    const { name, local } = sceneAt(shown);
    showText(name, local);
    if (waited !== null) {
      waited += dt;
      if (waited > PATIENCE) giveUp('等不到显卡恢复');
      return;
    }
    if (now > settled) steady += dt;
    const stage = stages[name];
    if (!stage) { // 这一幕还没准备好：先留黑
      renderer.setRenderTarget(null);
      renderer.clear();
      return;
    }
    if (++count >= 8) tune(stage.scene, now);
    picture.scale = scales.get(stage.scene)?.scale ?? 1;
    const dark = stage.update(local, now / 1000);
    stage.aim(local, aspect, camera.fov, view);
    camera.position.copy(view.eye);
    camera.lookAt(view.look);
    if (!lit.has(stage.scene)) lit.set(stage.scene, !showing || sceneAt(to).name !== name || dark > 0.5 ? -Infinity : now);
    const arrival = calm ? 1 : ramp(0, 700, now - lit.get(stage.scene)!);
    if (Math.abs(shown - drawn) > 1e-6) {
      stage.shadowLight.shadow.needsUpdate = true;
      drawn = shown;
    }
    picture.render(stage, camera, (1 - dark) * arrival, calm ? 0 : count * 7.13);
    if (!showing) {
      showing = true;
      opened = Math.min(opened, performance.now());
      root.classList.add('ready');
    }
  };

  let noise: Promise<NoiseTextures> | undefined; // 要算好一会儿，而且不在显存里：重建时接着用，没算完也接着等
  const prepare = async (renderer: THREE.WebGLRenderer, picture: Picture) => {
    const grain = await (noise ??= makeNoiseTextures());
    stopIfLost(renderer);
    let morning: ReturnType<typeof createMorning> | undefined; // 「掰开」和「天亮」共用一个场景，只建一次
    const makeMorning = () => (morning ??= createMorning(renderer, grain, calm, params.has('knife') ? 0 : 1));
    const make: Record<SceneName, () => Promise<Stage>> = {
      bench: () => createBench(renderer, grain, calm),
      oven: () => createOven(renderer, grain, calm),
      tear: async () => (await makeMorning()).tear,
      dawn: async () => (await makeMorning()).dawn,
    };
    // 先准备读者正在看的那一幕，然后是后面的，最后才是前面的
    const first = SCENE_NAMES.indexOf(sceneAt(goal()).name);
    for (const name of [...SCENE_NAMES.slice(first), ...SCENE_NAMES.slice(0, first).reverse()]) {
      const stage = await make[name]();
      stage.shadowLight.shadow.autoUpdate = false;
      if (name === 'dawn') stage.update(1, 0); // 窗格光要另一套着色器，趁现在编译好，滚到时才不卡
      await compileFor(renderer, stage.scene, camera, picture.target);
      // 在后台把整幕先走一遍，真正滚到时才不会卡一下
      for (let p = 0; p <= 1.001; p += 0.05) {
        stage.update(Math.min(1, p), 0);
        stage.shadowLight.shadow.needsUpdate = true;
        picture.warm(stage, camera);
        drawn = -1; // 「掰开」和「天亮」共用影子，刚才可能改掉了正在显示的那一幕：下一帧重画
        await nextFrame();
        stopIfLost(renderer);
      }
      stages[name] = stage;
    }
    settled = performance.now();
    picture.timing = true;
    root.classList.add('settled');
  };

  /** 从头搭起来：刚打开时，以及显卡恢复以后。原来的贴图和形状都随显卡没了 */
  const build = (make: () => THREE.WebGLRenderer) => {
    try {
      const fresh = (renderer = make());
      renderer.debug.onShaderError = () => { throw new Error('着色器编译失败'); }; // three 默认只打印，照样画下去
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.setClearColor(0x000000);
      picture = createPicture(renderer);
      resized = true;
      prepare(renderer, picture).catch((e) => { if (renderer === fresh) fail(e); }); // 旧的那次没做完，不要紧
    } catch (e) {
      fail(e);
    }
  };

  canvas.addEventListener('webglcontextlost', pause);
  canvas.addEventListener('webglcontextrestored', resume);
  const loop = (now: number) => { // 不用 renderer.setAnimationLoop：在回调里停不掉它，会一直空转
    if (stopped) return;
    try {
      frame(now);
    } catch (e) {
      fail(e);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  build(() => first);
}

// 文字先出来，再去准备 3D
{
  const { name, local } = sceneAt(goal());
  showText(name, local);
}
// 告诉 index.html 里的兜底脚本：不用换成静态图。放在这里，前面报错由它接住，后面报错由下面的 catch 接住；再往后挪到 await 之后就来不及了
root.classList.add('running');
await nextFrame();
await nextFrame();
let renderer: THREE.WebGLRenderer | undefined;
try {
  renderer = makeRenderer();
  start(renderer);
} catch (e) {
  console.warn('3D 画面无法启动，改为只显示文字', e);
  renderer?.forceContextLoss(); // 可能已经连上显卡才报错
  textOnly(goal());
}
