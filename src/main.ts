import * as THREE from 'three';
import { compileFor, stopIfLost } from './bake';
import { createBench } from './bench';
import { makeNoiseTextures } from './glsl/noise';
import { createMorning } from './morning';
import { follow } from './motion';
import { createOven } from './oven';
import { createPicture } from './picture';
import { rewind } from './rewind';
import { canvasRatio, easeOff, FEWER_PIXELS, FRAME, lagging, MOST_PIXELS, sharp, type Sharpness } from './sharpness';
import type { Shot, Stage } from './stage';
import { benchState, captionNear, dawnState, formatClock, globalProgress, ovenState, progressFromScroll, ramp, sceneAt, SCENE_NAMES, SCREENS, tearState, type SceneName } from './timeline';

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

/** 改用静态图加文字。给了进度，就停在那时看的那一段：页面短了很多，原来的滚动距离对不上 */
const textOnly = (at?: number) => {
  root.classList.add('no-gl');
  if (at === undefined) return;
  const { bottom, height } = captions[captionNear(captions, at)].el.getBoundingClientRect();
  scrollTo(0, scrollY + bottom - innerHeight + Math.max(24, (innerHeight - height) / 2)); // 居中；比屏幕还高时，保证下面的文字露出来
};
const goal = () => pinned ?? progressFromScroll(scrollY, track.offsetHeight, innerHeight);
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

function start(renderer: THREE.WebGLRenderer) {
  let stopped = false;
  const giveUp = (reason: unknown) => {
    if (stopped) return;
    stopped = true;
    console.warn('3D 画面中断，改为只显示文字', reason);
    release();
    textOnly(shown);
  };
  /** 主动断开显卡，显存一次全放掉；后台准备发现显卡断了，也就停了 */
  const release = () => { if (!renderer.getContext().isContextLost()) renderer.forceContextLoss(); };
  renderer.debug.onShaderError = () => { throw new Error('着色器编译失败'); }; // three 默认只打印，照样画下去
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);

  const picture = createPicture(renderer);

  const stages: Partial<Record<SceneName, Stage>> = {};
  const lit = new Map<THREE.Scene, number>(); // 各场景第一次露面的时刻：来晚了就淡入，不突然蹦出来
  if (import.meta.env.DEV) Object.assign(window, { dbg: { stages, camera, picture, renderer, get shown() { return shown; } } });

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
  let born = Infinity; // 第一帧画完的时刻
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
    if (resized) resize();
    // 转屏后页面总长变了，滚动距离还是老的：按原来的进度重新对位。手机地址栏收放不影响总长，不会触发
    if (track.offsetHeight !== trackHeight) {
      trackHeight = track.offsetHeight;
      scrollTo(0, kept * (trackHeight - innerHeight));
    }
    const to = (kept = goal());
    // 刚打开时浏览器会恢复滚动位置：直接就位，不从头播放
    if (calm || !(now - born > 1000)) {
      shown = to;
      speed = 0;
    } else ({ at: shown, speed } = follow({ at: shown, speed }, to, dt));
    const { name, local } = sceneAt(shown);
    showText(name, local);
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
    if (!lit.has(stage.scene)) lit.set(stage.scene, born === Infinity || sceneAt(to).name !== name || dark > 0.5 ? -Infinity : now);
    const arrival = calm ? 1 : ramp(0, 700, now - lit.get(stage.scene)!);
    if (Math.abs(shown - drawn) > 1e-6) {
      stage.shadowLight.shadow.needsUpdate = true;
      drawn = shown;
    }
    picture.render(stage, camera, (1 - dark) * arrival, calm ? 0 : count * 7.13);
    if (born === Infinity) {
      born = performance.now();
      root.classList.add('ready');
    }
  };

  const prepare = async () => {
    const noise = makeNoiseTextures();
    let morning: ReturnType<typeof createMorning> | undefined; // 「掰开」和「天亮」共用一个场景，只建一次
    const makeMorning = () => (morning ??= createMorning(renderer, noise, calm, params.has('knife') ? 0 : 1));
    const make: Record<SceneName, () => Promise<Stage>> = {
      bench: () => createBench(renderer, noise, calm),
      oven: () => createOven(renderer, noise, calm),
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

  canvas.addEventListener('webglcontextlost', giveUp);
  canvas.addEventListener('webglcontextrestored', release); // 浏览器又把显卡还回来，可是已经改用静态图了
  const loop = (now: number) => { // 不用 renderer.setAnimationLoop：在回调里停不掉它，会一直空转
    if (stopped) return;
    try {
      frame(now);
    } catch (e) {
      giveUp(e);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  prepare().catch(giveUp);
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
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  start(renderer);
} catch (e) {
  console.warn('3D 画面无法启动，改为只显示文字', e);
  renderer?.forceContextLoss(); // 可能已经连上显卡才报错
  textOnly();
}
