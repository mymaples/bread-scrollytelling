/** 3D 画面：全部要用 three 的东西都从这里引入，等文字出来以后才单独下载 */
import * as THREE from 'three';
import { abandon, compileFor, stopIfLost } from './bake';
import { createBench } from './bench';
import { makeNoiseTextures, type NoiseTextures } from './glsl/noise';
import { createMorning } from './morning';
import { follow } from './motion';
import { createOven } from './oven';
import { calm, canvas, goal, nextFrame, params, place, root, showText, textOnly } from './page';
import { createPicture, type Picture } from './picture';
import { canvasRatio, crawl, easeOff, FEWER_PIXELS, FRAME, lagging, MOST_PIXELS, NOT_CRAWLING, rescue, sharp, type Sharpness } from './sharpness';
import type { Shot, Stage } from './stage';
import { ramp, sceneAt, SCENE_NAMES, type SceneName } from './timeline';

const makeRenderer = () => new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const PATIENCE = 5; // 显卡中断后等几秒，还不恢复就改用静态图
const TRIES = 3; // 接连中断，最多重建几次
const STEADY = 20; // 正常放了这么多秒，之前的中断就不算数了
const WAKE = 16; // 停过之后显卡降了速，再画时头几帧偏慢：这么多帧不算数，免得误以为显卡吃力、把画面调糊
const ENOUGH = 32; // 「减少动态效果」时，连续画了这么多帧都没变，就不再画。清晰度每 8 帧看一次，最多看 3 次才动一下，要等它调完：滚动时降了清晰度，不能停在糊的画面上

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
    waking = 0;
    crawling = NOT_CRAWLING;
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
    same = 0;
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
  let shown = goal(), speed = 0, drawn = -1, last = performance.now(), sum = 0, count = 0;
  let strained = 0; // 场景已经降到最低，显卡还是吃力：连续几次
  let same = 0; // 连续画了几帧没变的：位置、画布大小和清晰度都没动
  let waking = 0; // 停过之后刚开始画，还有几帧不算数
  let normal = FRAME; // 这台设备不受显卡拖累时，一帧要几毫秒
  const scales = new Map<THREE.Scene, Sharpness>(); // 每个场景轻重不同，各自记住合适的清晰度
  let initial = sharp(); // 还没记住的场景从这里开始
  let crawling = NOT_CRAWLING; // 是不是慢得没法看，已经多久了
  let blurred = false; // 因为太慢，降到最糊试过了。只试一次：显卡不忙时清晰度会慢慢加回来，不能反复降、一直不换
  let showing = false; // 画面亮出来了没有
  let opened = Infinity; // 第一次亮出来的时刻
  let settled = Infinity; // 各幕都准备好的时刻

  const lowest = () => Math.min(1, 0.8 / ratio);
  /** 掉帧就把场景画得小一点再放大，有余力再加回来：先保流畅，再保清晰 */
  const tune = (scene: THREE.Scene, now: number) => {
    const ms = sum / count, level = scales.get(scene) ?? initial, { scale } = level, cost = picture.cost, floor = lowest();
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

  /** 慢得没法看，等不及一点点降了：所有场景直接降到最糊 */
  const blur = () => {
    crawling = NOT_CRAWLING;
    blurred = true;
    most = FEWER_PIXELS;
    resize();
    scales.clear();
    initial = sharp(lowest());
  };

  const frame = (now: number) => {
    const gap = now - last, dt = Math.min(0.1, Math.max(0, gap / 1000));
    sum += dt * 1000; // 用夹过的值：切走标签页的时间不算
    last = now;
    if (density !== devicePixelRatio) { // 缩放了网页，或换了显示器。页面尺寸可能没变，ResizeObserver 不一定会通知，所以每帧看一眼
      density = devicePixelRatio;
      most = MOST_PIXELS;
      scales.clear(); // 清晰度是按旧像素比试出来的，留着会一直糊
      initial = sharp();
      blurred = false;
      resized = true;
    }
    if (resized && waited === null) resize();
    const to = place();
    // 刚打开时浏览器会恢复滚动位置：直接就位，不从头播放
    if (calm || !(now - opened > 1000)) {
      shown = to;
      speed = 0;
    } else ({ at: shown, speed } = follow({ at: shown, speed }, to, dt));
    showText(shown);
    if (waited !== null) {
      waited += dt;
      if (waited > PATIENCE) giveUp('等不到显卡恢复');
      return;
    }
    if (now > settled) steady += dt;
    const { name, local } = sceneAt(shown), stage = stages[name];
    if (showing) { // 没有显卡加速时要靠处理器硬算，后台一两分钟都准备不完，所以画面一出来就开始看
      crawling = crawl(crawling, gap);
      const next = rescue(crawling, gap, (stage && scales.get(stage.scene) || initial).scale, lowest());
      if (next === 'quit' || (next === 'blur' && blurred)) return giveUp('设备太慢');
      if (next === 'blur') blur();
    }
    if (!stage) { // 这一幕还没准备好：先留黑
      renderer.setRenderTarget(null);
      renderer.clear();
      return;
    }
    const moved = Math.abs(shown - drawn) > 1e-6;
    if (moved || !(now - settled > 1500)) same = 0; // 还在准备，或者清晰度还没开始调
    if (calm && same >= ENOUGH) { // 再画也是同一张，省电
      waking = WAKE;
      picture.timing = false;
      return;
    }
    if (waking) {
      if (!--waking) picture.timing = true;
      same = sum = count = 0;
    } else if (++count >= 8) tune(stage.scene, now);
    const { scale } = scales.get(stage.scene) ?? initial;
    if (scale !== picture.scale) same = 0;
    picture.scale = scale;
    same++;
    const dark = stage.update(local, now / 1000);
    stage.aim(local, aspect, camera.fov, view);
    camera.position.copy(view.eye);
    camera.lookAt(view.look);
    if (!lit.has(stage.scene)) lit.set(stage.scene, !showing || sceneAt(to).name !== name || dark > 0.5 ? -Infinity : now);
    const arrival = calm ? 1 : ramp(0, 700, now - lit.get(stage.scene)!);
    if (moved) {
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

  document.addEventListener('visibilitychange', () => {
    same = 0; // 切走再回来，浏览器可能已经丢掉了画好的那一张：重新画
    crawling = NOT_CRAWLING;
  });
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

/** 连上显卡，开始放。启动不了就报错，由 main.ts 接住 */
export function play(): void {
  const renderer = makeRenderer();
  try {
    start(renderer);
  } catch (e) {
    renderer.forceContextLoss(); // 已经连上显卡了才报错
    throw e;
  }
}
